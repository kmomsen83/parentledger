import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../util/app_download_links.dart';

/// Compact call-to-action: co-parent accounts are created in the mobile app.
class WebCoparentAppCta extends StatelessWidget {
  const WebCoparentAppCta({super.key, this.compact = false});

  final bool compact;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: EdgeInsets.all(compact ? 14 : 18),
      decoration: BoxDecoration(
        color: const Color(0xfff1f5f9),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xffe2e8f0)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Icon(Icons.family_restroom_rounded,
                  color: Color(0xff1f4f9e), size: 22),
              const SizedBox(width: 10),
              Expanded(
                child: Text(
                  compact
                      ? 'New co-parent? Download the app to create your account.'
                      : 'Co-parents: download the app to set up your account. '
                          'The website is for attorneys and for co-parents who '
                          'already finished setup in the app.',
                  style: TextStyle(
                    color: const Color(0xff334155),
                    fontSize: compact ? 13 : 14,
                    height: 1.45,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: OutlinedButton(
                  onPressed: () => AppDownloadLinks.openStoreListing(),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: const Color(0xff1f4f9e),
                    padding: const EdgeInsets.symmetric(vertical: 10),
                  ),
                  child: const Text('Google Play'),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: OutlinedButton(
                  onPressed: () => launchUrl(
                    AppDownloadLinks.appStoreSearch,
                    mode: LaunchMode.externalApplication,
                  ),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: const Color(0xff1f4f9e),
                    padding: const EdgeInsets.symmetric(vertical: 10),
                  ),
                  child: const Text('App Store'),
                ),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
