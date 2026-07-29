import 'package:flutter/material.dart';

import '../../config/feature_flags.dart';
import '../../design/design.dart';
import '../../services/finance/feature_flags_service.dart';
import '../ai_assistant_screen.dart';

/// Restrained floating Ask Ryno entry (flag-gated).
class RynoEntryFab extends StatelessWidget {
  const RynoEntryFab({
    super.key,
    this.attorneyMode = false,
    this.caseId,
  });

  final bool attorneyMode;
  final String? caseId;

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    final flags = FeatureFlagsService.instance.flags;
    final on = flags.isEnabled(FeatureFlag.rynoGlobalEntry) &&
        (attorneyMode
            ? flags.mgeAiAttorneyWorkspaceEnabled
            : flags.mgeAiGlobalAssistantEnabled);
    if (!on) return const SizedBox.shrink();

    return FloatingActionButton.extended(
      heroTag: 'ryno_entry_fab',
      backgroundColor: PLDesign.card,
      foregroundColor: PLDesign.textPrimary,
      elevation: 2,
      extendedPadding: const EdgeInsets.symmetric(horizontal: 16),
      icon: Icon(Icons.auto_awesome, color: PLDesign.ai, size: 20),
      label: const Text('Ask Ryno'),
      onPressed: () {
        Navigator.of(context).push<void>(
          MaterialPageRoute<void>(
            builder: (_) => AiAssistantScreen(
              attorneyMode: attorneyMode,
              caseIdOverride: caseId,
            ),
          ),
        );
      },
    );
  }
}
