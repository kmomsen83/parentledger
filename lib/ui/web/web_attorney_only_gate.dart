import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../util/app_download_links.dart';

/// Shown when a non-attorney signs into `/attorney`.
/// Keeps the counsel portal strictly for attorneys.
class WebAttorneyOnlyGate extends StatelessWidget {
  const WebAttorneyOnlyGate({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: const Color(0xff0f172a),
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 480),
          child: Padding(
            padding: const EdgeInsets.all(28),
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: const Color(0xffe2e8f0)),
              ),
              child: Padding(
                padding: const EdgeInsets.all(28),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Text(
                      'Attorney portal only',
                      style: TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w800,
                        color: Color(0xff0f172a),
                      ),
                    ),
                    const SizedBox(height: 12),
                    const Text(
                      'This sign-in is for family law attorneys and legal staff. '
                      'Co-parent accounts use the ParentLedger mobile app — '
                      'not this counsel workspace.',
                      style: TextStyle(
                        color: Color(0xff475569),
                        height: 1.45,
                        fontSize: 15,
                      ),
                    ),
                    const SizedBox(height: 22),
                    FilledButton(
                      onPressed: () async {
                        await FirebaseAuth.instance.signOut();
                      },
                      style: FilledButton.styleFrom(
                        backgroundColor: const Color(0xff1f4f9e),
                        padding: const EdgeInsets.symmetric(vertical: 14),
                      ),
                      child: const Text('Sign out and use attorney login'),
                    ),
                    const SizedBox(height: 10),
                    OutlinedButton(
                      onPressed: () => AppDownloadLinks.openStoreListing(),
                      child: const Text('Get the co-parent app'),
                    ),
                    const SizedBox(height: 8),
                    TextButton(
                      onPressed: () async {
                        final uri = Uri.parse('https://parentledger.org/landing');
                        if (await canLaunchUrl(uri)) {
                          await launchUrl(uri, webOnlyWindowName: '_self');
                        }
                      },
                      child: const Text('Back to ParentLedger.org'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
