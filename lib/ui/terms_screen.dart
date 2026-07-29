import 'package:flutter/material.dart';
import 'package:parentledger/l10n/context_l10n.dart';
import 'package:flutter/services.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:provider/provider.dart';

import '../design/design.dart';
import '../legal/legal_consent_version.dart';
import '../onboarding/onboarding_steps.dart';
import '../providers/case_context.dart';

/// Mandatory onboarding: user must scroll the full legal bundle and check consent
/// before [onboardingStep] advances (parents → setup or children if invitee,
/// attorneys → [attorneyProfile]).
///
/// Loads [assets/legal/terms_of_service.md] with embedded fallback.
class TermsScreen extends StatefulWidget {
  const TermsScreen({super.key});

  @override
  State<TermsScreen> createState() => _TermsScreenState();
}

class _TermsScreenState extends State<TermsScreen> {
  final ScrollController _scroll = ScrollController();

  bool _hasScrolledToBottom = false;
  bool _accepted = false;
  bool _loading = false;
  bool _loadingBody = true;
  String _markdown = _fallbackTermsMarkdown;

  @override
  void initState() {
    super.initState();
    _loadTerms();
    _scroll.addListener(_onScroll);
  }

  Future<void> _loadTerms() async {
    try {
      final s = await rootBundle.loadString('assets/legal/terms_of_service.md');
      if (mounted) {
        setState(() {
          _markdown = s;
          _loadingBody = false;
        });
        _scheduleScrollFitCheck();
      }
    } catch (_) {
      if (mounted) {
        setState(() => _loadingBody = false);
        _scheduleScrollFitCheck();
      }
    }
  }

  /// If the markdown fits on screen, there is nothing to scroll — treat as "read".
  void _scheduleScrollFitCheck() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_scroll.hasClients) return;
      final pos = _scroll.position;
      if (pos.maxScrollExtent <= 32 && !_hasScrolledToBottom) {
        setState(() => _hasScrolledToBottom = true);
      }
    });
  }

  void _onScroll() {
    if (!_scroll.hasClients) return;
    final pos = _scroll.position;
    if (pos.pixels >= pos.maxScrollExtent - 32) {
      if (!_hasScrolledToBottom) {
        setState(() => _hasScrolledToBottom = true);
      }
    }
  }

  bool _onScrollNotification(ScrollNotification n) {
    if (n.metrics.pixels >= n.metrics.maxScrollExtent - 48) {
      if (!_hasScrolledToBottom && mounted) {
        setState(() => _hasScrolledToBottom = true);
      }
    }
    return false;
  }

  Future<void> _accept() async {
    if (!_canSubmit || _loading) return;

    final user = FirebaseAuth.instance.currentUser;
    if (user == null) return;

    setState(() => _loading = true);

    try {
      final caseContext = context.read<CaseContext>();
      var joinedViaInvite = caseContext.joinedViaCoparentInvite;
      if (!joinedViaInvite) {
        final cid = caseContext.caseId?.trim() ?? '';
        if (cid.isNotEmpty) {
          try {
            final caseSnap = await FirebaseFirestore.instance
                .collection('cases')
                .doc(cid)
                .get();
            final ownerId =
                (caseSnap.data()?['ownerId'] as String?)?.trim() ?? '';
            if (ownerId.isNotEmpty && ownerId != user.uid) {
              joinedViaInvite = true;
            }
          } catch (_) {}
        }
      }

      final String nextStep;
      if (caseContext.isAttorney) {
        nextStep = OnboardingSteps.attorneyProfile;
      } else if (joinedViaInvite) {
        // Invitees already share a case — skip "Invite Co-Parent" setup.
        nextStep = OnboardingSteps.coparentInvited;
      } else {
        nextStep = OnboardingSteps.profileComplete;
      }

      await FirebaseFirestore.instance.collection('users').doc(user.uid).set(
        {
          'termsAccepted': true,
          'privacyPolicyAccepted': true,
          'legalConsentVersion': kLegalConsentDocumentVersion,
          'termsAcceptedAt': FieldValue.serverTimestamp(),
          'onboardingStep': nextStep,
          if (joinedViaInvite && !caseContext.isAttorney)
            'joinedViaCoparentInvite': true,
        },
        SetOptions(merge: true),
      );

      // Router rebuilds from Firestore snapshot (no stack to pop).
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(context.tTone('couldNotSavePleaseTry'))),
      );
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  bool get _canSubmit => _accepted && _hasScrolledToBottom;

  @override
  void dispose() {
    _scroll.removeListener(_onScroll);
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      child: Scaffold(
        backgroundColor: PLDesign.background,
        appBar: AppBar(
          automaticallyImplyLeading: false,
          title: Text(context.tTone('termsPrivacy')),
          backgroundColor: PLDesign.surface,
          foregroundColor: PLDesign.textPrimary,
          elevation: 0,
        ),
        body: SafeArea(
          child: LayoutBuilder(
            builder: (context, constraints) {
              // Unbounded height (e.g. nested under an outer scroll view) would
              // collapse the Expanded document pane — give it a usable viewport.
              final body = _buildBody(context);
              if (!constraints.hasBoundedHeight) {
                final fallbackH =
                    (MediaQuery.sizeOf(context).height * 0.85).clamp(420.0, 900.0);
                return SizedBox(height: fallbackH, child: body);
              }
              return body;
            },
          ),
        ),
      ),
    );
  }

  Widget _buildBody(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 0),
          child: Text(
            _hasScrolledToBottom
                ? 'Review the Terms of Service and Privacy Policy below, then check the box to confirm.'
                : 'Scroll through the entire document to the bottom to enable the confirmation box.',
            style: PLDesign.caption.copyWith(color: PLDesign.textMuted, height: 1.35),
          ),
        ),
        const SizedBox(height: 12),
        Expanded(
          child: Scrollbar(
            controller: _scroll,
            thumbVisibility: true,
            child: _loadingBody
                ? const Center(child: CircularProgressIndicator())
                : NotificationListener<ScrollNotification>(
                    onNotification: _onScrollNotification,
                    child: SingleChildScrollView(
                      controller: _scroll,
                      padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
                      child: MarkdownBody(
                        data: _markdown,
                        selectable: true,
                        styleSheet:
                            MarkdownStyleSheet.fromTheme(Theme.of(context)).copyWith(
                          p: TextStyle(
                            color: PLDesign.textPrimary.withValues(alpha: 0.88),
                            height: 1.45,
                            fontSize: 14,
                          ),
                          h1: TextStyle(
                            color: PLDesign.textPrimary,
                            fontSize: 22,
                            fontWeight: FontWeight.w800,
                          ),
                          h2: TextStyle(
                            color: PLDesign.textPrimary,
                            fontSize: 18,
                            fontWeight: FontWeight.w700,
                          ),
                          listBullet: TextStyle(color: PLDesign.textMuted),
                        ),
                      ),
                    ),
                  ),
          ),
        ),
        InkWell(
          onTap: _hasScrolledToBottom
              ? () => setState(() => _accepted = !_accepted)
              : null,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(12, 12, 20, 8),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Checkbox(
                  value: _accepted,
                  onChanged: _hasScrolledToBottom
                      ? (v) => setState(() => _accepted = v ?? false)
                      : null,
                  activeColor: PLDesign.primary,
                ),
                Expanded(
                  child: Padding(
                    padding: const EdgeInsets.only(top: 12),
                    child: Text(
                      context.tTone('iAgreeToTheTerms'),
                      style: TextStyle(
                        color: _hasScrolledToBottom
                            ? PLDesign.textPrimary.withValues(alpha: 0.88)
                            : PLDesign.textMuted,
                        height: 1.35,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
          child: Opacity(
            opacity: _canSubmit ? 1 : 0.45,
            child: PLDesign.primaryButton(
              label: _loading ? 'Saving…' : 'Accept & continue',
              onTap: _canSubmit && !_loading ? _accept : () {},
            ),
          ),
        ),
      ],
    );
  }
}

const String _fallbackTermsMarkdown = '''
# ParentLedger Terms of Service & Privacy

**Version:** $kLegalConsentDocumentVersion

ParentLedger provides tools for co-parents and counsel. ParentLedger is **not** a law firm or legal advisor.

See the in-app Help section for the full policy text file when assets are unavailable.

Subscriptions are processed by Apple App Store and Google Play.

By accepting, you agree to the Terms of Service and Privacy Policy and to our handling of data as described in the app and store listings.
''';
