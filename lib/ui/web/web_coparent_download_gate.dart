import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../util/app_download_links.dart';

/// Shown on web when a co-parent needs to finish account setup in the mobile app.
class WebCoparentDownloadGate extends StatelessWidget {
  const WebCoparentDownloadGate({
    super.key,
    this.hasPendingInvite = false,
  });

  final bool hasPendingInvite;

  @override
  Widget build(BuildContext context) {
    final wide = MediaQuery.sizeOf(context).width >= 720;

    return Scaffold(
      backgroundColor: const Color(0xfff8fafc),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 520),
              child: Card(
                elevation: 0,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(16),
                  side: const BorderSide(color: Color(0xffe2e8f0)),
                ),
                child: Padding(
                  padding: EdgeInsets.all(wide ? 36 : 24),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      const Icon(
                        Icons.smartphone_rounded,
                        size: 48,
                        color: Color(0xff1f4f9e),
                      ),
                      const SizedBox(height: 20),
                      Text(
                        hasPendingInvite
                            ? 'Open your invite in the app'
                            : 'Set up your account in the app',
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          fontSize: 24,
                          fontWeight: FontWeight.w800,
                          color: Color(0xff0f172a),
                          height: 1.2,
                        ),
                      ),
                      const SizedBox(height: 12),
                      Text(
                        hasPendingInvite
                            ? 'Co-parent invites and new accounts are completed in the '
                                'ParentLedger mobile app. Download the app, then open '
                                'your invite link again on this phone.'
                            : 'Co-parent accounts are created in the ParentLedger mobile '
                                'app — not on the website. Download the app on your phone, '
                                'sign in with your number, and finish setup there.',
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          color: Color(0xff64748b),
                          fontSize: 15,
                          height: 1.5,
                        ),
                      ),
                      const SizedBox(height: 28),
                      FilledButton.icon(
                        onPressed: () => AppDownloadLinks.openStoreListing(),
                        icon: const Icon(Icons.android_rounded),
                        label: const Padding(
                          padding: EdgeInsets.symmetric(vertical: 4),
                          child: Text('Get it on Google Play'),
                        ),
                        style: FilledButton.styleFrom(
                          backgroundColor: const Color(0xff1f4f9e),
                          minimumSize: const Size.fromHeight(48),
                        ),
                      ),
                      const SizedBox(height: 10),
                      OutlinedButton.icon(
                        onPressed: () => launchUrl(
                          AppDownloadLinks.appStoreSearch,
                          mode: LaunchMode.externalApplication,
                        ),
                        icon: const Icon(Icons.apple_rounded),
                        label: const Padding(
                          padding: EdgeInsets.symmetric(vertical: 4),
                          child: Text('Download on the App Store'),
                        ),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: const Color(0xff0f172a),
                          minimumSize: const Size.fromHeight(48),
                        ),
                      ),
                      const SizedBox(height: 20),
                      Container(
                        padding: const EdgeInsets.all(14),
                        decoration: BoxDecoration(
                          color: const Color(0xfff1f5f9),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: const Text(
                          'Already finished setup in the app? Sign out, then sign in '
                          'here with the same phone number to open your records in the browser.',
                          style: TextStyle(
                            color: Color(0xff475569),
                            fontSize: 13,
                            height: 1.45,
                          ),
                        ),
                      ),
                      const SizedBox(height: 16),
                      TextButton(
                        onPressed: () => FirebaseAuth.instance.signOut(),
                        child: const Text('Sign out'),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
