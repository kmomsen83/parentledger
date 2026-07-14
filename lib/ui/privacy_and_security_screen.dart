import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../design/design.dart';
import '../legal/legal_consent_version.dart';

/// In-app summary of privacy practices plus access to the full legal bundle.
///
/// **Note:** This screen is informational. Your counsel should review public
/// store listings, data safety forms, and any jurisdiction-specific requirements.
class PrivacyAndSecurityScreen extends StatelessWidget {
  const PrivacyAndSecurityScreen({super.key});

  static Uri _supportMail() => Uri.parse(
        'mailto:support@parentledger.org?subject=${Uri.encodeComponent('ParentLedger privacy request')}',
      );

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Privacy & security'),
        backgroundColor: PLDesign.surface,
        foregroundColor: PLDesign.textPrimary,
        elevation: 0,
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 40),
        children: [
          Text(
            'How we handle your data',
            style: PLDesign.heroTitle.copyWith(fontSize: 24),
          ),
          const SizedBox(height: 10),
          Text(
            'ParentLedger helps you document co-parenting activity. We use industry-standard '
            'cloud providers (for example Firebase) for authentication, storage, and related '
            'services. Crash and analytics data may be collected to improve reliability.',
            style: PLDesign.body.copyWith(
              color: PLDesign.textMuted,
              height: 1.45,
            ),
          ),
          const SizedBox(height: 8),
          Text(
            'Document version: $kLegalConsentDocumentVersion',
            style: PLDesign.caption.copyWith(color: PLDesign.textMuted),
          ),
          const SizedBox(height: 24),
          _card(
            icon: Icons.article_outlined,
            title: 'Terms of Service & Privacy Policy',
            subtitle: 'Full in-app legal text you accepted during onboarding',
            onTap: () {
              Navigator.of(context).push<void>(
                MaterialPageRoute<void>(
                  builder: (_) => const LegalDocumentReaderScreen(),
                ),
              );
            },
          ),
          const SizedBox(height: 12),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: PLDesign.card,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: PLDesign.border),
            ),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(Icons.delete_outline_rounded, color: PLDesign.primary, size: 26),
                const SizedBox(width: 14),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Account deletion',
                        style: PLDesign.sectionTitle.copyWith(fontSize: 17),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        'When signed in, open Profile and use Delete account to remove your '
                        'sign-in and account data handled by our servers, subject to the full policy.',
                        style: PLDesign.caption.copyWith(height: 1.35),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          _card(
            icon: Icons.mail_outline_rounded,
            title: 'Privacy requests',
            subtitle: 'Contact support for access, correction, or deletion questions',
            onTap: () async {
              final ok = await launchUrl(_supportMail());
              if (!context.mounted || ok) return;
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(content: Text('Could not open email app')),
              );
            },
          ),
          const SizedBox(height: 28),
          Text(
            'Disclaimer',
            style: PLDesign.sectionTitle.copyWith(fontSize: 16),
          ),
          const SizedBox(height: 8),
          Text(
            'ParentLedger is not a law firm and does not provide legal advice. Nothing in this '
            'screen or in the app replaces advice from a qualified professional in your jurisdiction.',
            style: PLDesign.caption.copyWith(height: 1.45, color: PLDesign.textMuted),
          ),
        ],
      ),
    );
  }

  Widget _card({
    required IconData icon,
    required String title,
    required String subtitle,
    required VoidCallback onTap,
  }) {
    return Material(
      color: PLDesign.card,
      borderRadius: BorderRadius.circular(16),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
          child: Row(
            children: [
              Icon(icon, color: PLDesign.primary, size: 26),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(title, style: PLDesign.sectionTitle.copyWith(fontSize: 17)),
                    const SizedBox(height: 4),
                    Text(subtitle, style: PLDesign.caption.copyWith(height: 1.3)),
                  ],
                ),
              ),
              Icon(Icons.chevron_right_rounded, color: PLDesign.textMuted),
            ],
          ),
        ),
      ),
    );
  }
}

/// Read-only viewer for [assets/legal/terms_of_service.md] (no consent UI).
class LegalDocumentReaderScreen extends StatefulWidget {
  const LegalDocumentReaderScreen({super.key});

  @override
  State<LegalDocumentReaderScreen> createState() => _LegalDocumentReaderScreenState();
}

class _LegalDocumentReaderScreenState extends State<LegalDocumentReaderScreen> {
  final _scroll = ScrollController();
  String _markdown = _readerFallback;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final s = await rootBundle.loadString('assets/legal/terms_of_service.md');
      if (mounted) {
        setState(() {
          _markdown = s;
          _loading = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Terms & Privacy Policy'),
        backgroundColor: PLDesign.surface,
        foregroundColor: PLDesign.textPrimary,
        elevation: 0,
      ),
      body: SafeArea(
        child: _loading
            ? const Center(child: CircularProgressIndicator())
            : Scrollbar(
                controller: _scroll,
                thumbVisibility: true,
                child: SingleChildScrollView(
                  controller: _scroll,
                  padding: const EdgeInsets.fromLTRB(20, 12, 20, 32),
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
    );
  }
}

const String _readerFallback = '# Terms & Privacy\n\nCould not load the legal document from assets.';
