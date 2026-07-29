import 'dart:async';
import 'dart:developer' as developer;
import 'dart:io';

import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../app_router.dart';
import '../design/design.dart';
import '../services/case_messaging_service.dart';
import '../services/coparent_invite_code_service.dart';
import '../services/invite_flow_telemetry.dart';
import '../services/invite_link_service.dart';
import '../services/invite_service.dart';
import 'accept_invite_screen.dart';

/// Manual invite entry: **co-parent short codes** (6–8 chars) via HTTPS callable,
/// or **legacy** Firestore invite document IDs (long) via [InviteService.validateInvite].
class EnterInviteCodeScreen extends StatefulWidget {
  const EnterInviteCodeScreen({
    super.key,
    this.initialCode,
    this.promptConfirmFromDeepLink = false,
  });

  /// Prefill from deep link ([InviteLinkService.pendingInviteCode]).
  final String? initialCode;

  /// When true (e.g. opened from [AppRouter] after `https://parentledger.org/invite?code=`),
  /// shows a one-time confirmation before the user continues.
  final bool promptConfirmFromDeepLink;

  @override
  State<EnterInviteCodeScreen> createState() => _EnterInviteCodeScreenState();
}

class _EnterInviteCodeScreenState extends State<EnterInviteCodeScreen> {
  static const _callableTimeout = Duration(seconds: 60);

  late final TextEditingController _controller;
  bool _submitting = false;
  String? _error;
  bool _deepLinkConfirmScheduled = false;

  @override
  void initState() {
    super.initState();
    _controller = TextEditingController(text: widget.initialCode ?? '');
    if (widget.promptConfirmFromDeepLink) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _promptDeepLinkConfirm());
    }
  }

  Future<void> _promptDeepLinkConfirm() async {
    if (!mounted || _deepLinkConfirmScheduled) return;
    final code = widget.initialCode?.trim();
    if (code == null || code.isEmpty) return;
    _deepLinkConfirmScheduled = true;
    final go = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        backgroundColor: PLDesign.surface,
        title: Text(
          'Use this invite code?',
          style: PLDesign.sectionTitle.copyWith(fontSize: 18),
        ),
        content: Text(
          'You opened an invite link. Continue to join using code '
          '${code.toUpperCase()}?',
          style: PLDesign.body.copyWith(height: 1.35),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Not now'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Continue'),
          ),
        ],
      ),
    );
    if (!mounted) return;
    if (go != true) {
      await _abandonDeepLinkAndExit();
    }
  }

  Future<void> _abandonDeepLinkAndExit() async {
    InviteLinkService.consumeCoparentCode();
    if (!mounted) return;
    if (Navigator.of(context).canPop()) {
      Navigator.of(context).pop();
    } else {
      Navigator.of(context).pushAndRemoveUntil(
        MaterialPageRoute<void>(builder: (_) => const AppRouter()),
        (_) => false,
      );
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _setSubmitting(bool value) {
    if (!mounted) return;
    setState(() => _submitting = value);
  }

  void _setError(String? message) {
    if (!mounted) return;
    setState(() => _error = message);
  }

  bool _looksLikeCoparentCode(String raw) {
    final compact =
        raw.toUpperCase().replaceAll(RegExp(r'[^A-Z0-9]'), '');
    return compact.length >= 6 && compact.length <= 8;
  }

  Map<String, String?> _baseTelemetryContext({
    String? inviteId,
    String? workspaceId,
    String? inviteStatus,
  }) {
    final user = FirebaseAuth.instance.currentUser;
    return {
      'auth': user == null ? 'signed_out' : 'signed_in',
      'uid': user?.uid,
      'invite_id': inviteId,
      'workspace_id': workspaceId,
      'invite_status': inviteStatus,
    };
  }

  void _debugNullFailure({
    required String variable,
    required String line,
    String? firestorePath,
  }) {
    final msg =
        'invite_submit null variable=$variable line=$line path=${firestorePath ?? 'n/a'}';
    developer.log(msg, name: 'InviteFlow');
    InviteFlowTelemetry.event(
      'invite_submit_null_guard',
      context: {
        'null_variable': variable,
        'failing_line': line,
        'firestore_path': firestorePath,
      },
    );
  }

  Future<void> _submit() async {
    final raw = _controller.text.trim();
    if (raw.isEmpty) {
      _setError('Enter your invite code.');
      return;
    }

    final user = FirebaseAuth.instance.currentUser;
    if (user == null) {
      InviteFlowTelemetry.event(
        'invite_code_submit_started',
        context: {
          ..._baseTelemetryContext(inviteId: raw),
          'reason': 'queued_until_sign_in',
        },
      );
      await InviteLinkService.queuePendingInviteCode(raw);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Sign in to finish joining with this invite code.'),
          behavior: SnackBarBehavior.floating,
        ),
      );
      if (Navigator.of(context).canPop()) {
        Navigator.of(context).pop();
      }
      return;
    }

    _setSubmitting(true);
    _setError(null);

    final isCoparentCode = _looksLikeCoparentCode(raw);
    InviteFlowTelemetry.event(
      'invite_code_submit_started',
      context: {
        ..._baseTelemetryContext(inviteId: raw),
        'flow': isCoparentCode ? 'coparent_short_code' : 'legacy_invite_id',
      },
    );

    try {
      if (isCoparentCode) {
        await _submitCoparentCode(raw);
      } else {
        await _submitLegacyInvite(raw);
      }
    } on FirebaseFunctionsException catch (e, st) {
      await _handleSubmitFailure(
        phase: 'invite_lookup_failed',
        error: e,
        stack: st,
        inviteId: raw,
        userFacing: _mapFirebaseError(e),
      );
    } on TimeoutException catch (e, st) {
      await _handleSubmitFailure(
        phase: 'invite_lookup_failed',
        error: e,
        stack: st,
        inviteId: raw,
        userFacing: 'Request timed out. Check your connection and try again.',
      );
    } on SocketException catch (e, st) {
      await _handleSubmitFailure(
        phase: 'invite_lookup_failed',
        error: e,
        stack: st,
        inviteId: raw,
        userFacing: 'You appear to be offline. Check your connection and try again.',
      );
    } catch (e, st) {
      await _handleSubmitFailure(
        phase: isCoparentCode ? 'invite_join_failed' : 'invite_lookup_failed',
        error: e,
        stack: st,
        inviteId: raw,
        userFacing: _messageForGenericError(e),
      );
    } finally {
      _setSubmitting(false);
    }
  }

  Future<void> _submitCoparentCode(String raw) async {
    final normalized =
        raw.toUpperCase().replaceAll(RegExp(r'[^A-Z0-9]'), '');
    final codeDocPath = 'coparentInviteCodes/$normalized';

    AcceptCoparentCodeResult result;
    try {
      result = await CoparentInviteCodeService.acceptCode(raw)
          .timeout(_callableTimeout);
    } catch (e, st) {
      if (kDebugMode) {
        developer.log(
          'acceptCoparentInviteCode failed path=$codeDocPath',
          name: 'InviteFlow',
          error: e,
          stackTrace: st,
        );
      }
      rethrow;
    }

    if (!mounted) return;

    if (!result.ok) {
      _debugNullFailure(
        variable: 'acceptCode.ok',
        line: '_submitCoparentCode',
        firestorePath: codeDocPath,
      );
      await InviteFlowTelemetry.failure(
        'invite_join_failed',
        error: StateError('acceptCoparentInviteCode returned ok=false'),
        context: {
          ..._baseTelemetryContext(
            inviteId: normalized,
            workspaceId: result.caseId,
          ),
          'firestore_path': codeDocPath,
        },
      );
      _setError('Invite code invalid or expired.');
      return;
    }

    InviteFlowTelemetry.event(
      'invite_lookup_success',
      context: _baseTelemetryContext(
        inviteId: normalized,
        workspaceId: result.caseId,
        inviteStatus: result.alreadyMember ? 'already_member' : 'accepted',
      ),
    );
    InviteFlowTelemetry.event(
      'invite_join_success',
      context: _baseTelemetryContext(
        inviteId: normalized,
        workspaceId: result.caseId,
        inviteStatus: result.alreadyMember ? 'already_member' : 'joined',
      ),
    );

    InviteLinkService.consumeCoparentCode();

    final cid = result.caseId?.trim();
    if (cid != null && cid.isNotEmpty) {
      try {
        await CaseMessagingService.ensureCaseThreads(cid)
            .timeout(const Duration(seconds: 30));
      } catch (e, st) {
        if (kDebugMode) {
          developer.log(
            'ensureCaseThreads failed caseId=$cid',
            name: 'InviteFlow',
            error: e,
            stackTrace: st,
          );
        }
      }
    } else if (kDebugMode) {
      _debugNullFailure(
        variable: 'result.caseId',
        line: '_submitCoparentCode',
        firestorePath: codeDocPath,
      );
    }

    if (!mounted) return;

    final msg = result.alreadyMember
        ? 'You are already connected to this case.'
        : 'You have joined the case.';
    _showSnackBar(msg);

    if (!mounted) return;
    _navigateHome();
  }

  Future<void> _submitLegacyInvite(String raw) async {
    final inviteDocPath = 'caseInvites/$raw';

    Map<String, dynamic> data;
    try {
      data = await InviteService.validateInvite(raw).timeout(_callableTimeout);
    } catch (e, st) {
      if (kDebugMode) {
        developer.log(
          'validateInvite failed path=$inviteDocPath',
          name: 'InviteFlow',
          error: e,
          stackTrace: st,
        );
      }
      rethrow;
    }

    if (!mounted) return;

    final inviteId = (data['inviteId'] ?? raw).toString().trim();
    if (inviteId.isEmpty) {
      _debugNullFailure(
        variable: 'validateInvite.inviteId',
        line: '_submitLegacyInvite',
        firestorePath: inviteDocPath,
      );
      await InviteFlowTelemetry.failure(
        'invite_lookup_failed',
        error: StateError('validateInvite missing inviteId'),
        context: {
          ..._baseTelemetryContext(inviteId: raw),
          'firestore_path': inviteDocPath,
        },
      );
      _setError('Invite code invalid or expired.');
      return;
    }

    final status = (data['status'] ?? 'pending').toString();
    InviteFlowTelemetry.event(
      'invite_lookup_success',
      context: _baseTelemetryContext(
        inviteId: inviteId,
        inviteStatus: status,
      ),
    );

    if (!mounted) return;

    Navigator.pushReplacement(
      context,
      MaterialPageRoute<void>(
        builder: (_) => AcceptInviteScreen(inviteId: inviteId),
      ),
    );
  }

  Future<void> _handleSubmitFailure({
    required String phase,
    required Object error,
    required StackTrace stack,
    required String inviteId,
    required String userFacing,
  }) async {
    await InviteFlowTelemetry.failure(
      phase,
      error: error,
      stack: stack,
      context: _baseTelemetryContext(inviteId: inviteId),
    );
    if (!mounted) return;
    _setError(userFacing);
  }

  void _showSnackBar(String message) {
    if (!mounted) return;
    try {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(message), behavior: SnackBarBehavior.floating),
      );
    } catch (e, st) {
      if (kDebugMode) {
        developer.log(
          'ScaffoldMessenger unavailable after invite join',
          name: 'InviteFlow',
          error: e,
          stackTrace: st,
        );
      }
    }
  }

  void _navigateHome() {
    if (!mounted) return;
    try {
      Navigator.of(context).pushAndRemoveUntil(
        MaterialPageRoute<void>(builder: (_) => const AppRouter()),
        (_) => false,
      );
    } catch (e, st) {
      if (kDebugMode) {
        developer.log(
          'Navigator unavailable after invite join',
          name: 'InviteFlow',
          error: e,
          stackTrace: st,
        );
      }
    }
  }

  String _mapFirebaseError(FirebaseFunctionsException e) {
    final serverMsg = e.message?.trim();
    final hasMsg = serverMsg != null && serverMsg.isNotEmpty;
    switch (e.code) {
      case 'not-found':
        return 'Invite code invalid or expired.';
      case 'failed-precondition':
        return hasMsg ? serverMsg : 'Invite code invalid or expired.';
      case 'permission-denied':
        return hasMsg ? serverMsg : 'You cannot use this invite.';
      case 'invalid-argument':
        return hasMsg ? serverMsg : 'Check the code and try again.';
      case 'unauthenticated':
        return 'Sign in to use this invite code.';
      case 'unavailable':
      case 'deadline-exceeded':
        return 'Service temporarily unavailable. Try again shortly.';
      default:
        return hasMsg ? serverMsg : 'Invite code could not be validated.';
    }
  }

  String _messageForGenericError(Object e) {
    final raw = e.toString().replaceFirst('Exception: ', '').trim();
    if (raw.isEmpty) {
      return 'Invite code invalid or expired.';
    }
    final lower = raw.toLowerCase();
    if (lower.contains('not authenticated') || lower.contains('sign in')) {
      return 'Sign in to use this invite code.';
    }
    if (lower.contains('expired') ||
        lower.contains('invalid') ||
        lower.contains('not found')) {
      return 'Invite code invalid or expired.';
    }
    return raw;
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: !widget.promptConfirmFromDeepLink,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        await _abandonDeepLinkAndExit();
      },
      child: Scaffold(
        backgroundColor: PLDesign.background,
        appBar: AppBar(
          elevation: 0,
          backgroundColor: Colors.transparent,
          foregroundColor: PLDesign.textPrimary,
          title: Text(
            'Enter Invite Code',
            style: PLDesign.sectionTitle.copyWith(fontSize: 18),
          ),
          centerTitle: true,
        ),
        body: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Enter the co-parent invite code from your partner, or a longer legacy invite ID.',
                style: PLDesign.body.copyWith(height: 1.35),
              ),
              const SizedBox(height: 20),
              TextField(
                controller: _controller,
                textCapitalization: TextCapitalization.characters,
                autocorrect: false,
                textInputAction: TextInputAction.done,
                enabled: !_submitting,
                style: PLDesign.body.copyWith(
                  fontSize: 18,
                  letterSpacing: 1.2,
                  fontWeight: FontWeight.w700,
                ),
                decoration: InputDecoration(
                  labelText: 'Invite code',
                  hintText: 'e.g. ABC12XY',
                  errorText: _error,
                  filled: true,
                  fillColor: PLDesign.surface,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(14),
                    borderSide: const BorderSide(color: PLDesign.border),
                  ),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(14),
                    borderSide: const BorderSide(color: PLDesign.border),
                  ),
                  focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(14),
                    borderSide: const BorderSide(
                      color: PLDesign.primary,
                      width: 1.4,
                    ),
                  ),
                ),
                onSubmitted: _submitting ? null : (_) => _submit(),
              ),
              if (_error != null) ...[
                const SizedBox(height: 12),
                TextButton(
                  onPressed: _submitting ? null : _submit,
                  child: const Text('Try again'),
                ),
              ],
              const SizedBox(height: 20),
              FilledButton(
                onPressed: _submitting ? null : _submit,
                style: FilledButton.styleFrom(
                  minimumSize: const Size.fromHeight(52),
                  backgroundColor: PLDesign.primary,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(14),
                  ),
                ),
                child: _submitting
                    ? const SizedBox(
                        height: 22,
                        width: 22,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Text('Continue'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
