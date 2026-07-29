import 'package:flutter/material.dart';

import '../design/design.dart';
import 'attention/parent_attention_home.dart';
import 'widgets/ryno_entry_button.dart';

/// Parent Action Center — same authoritative Attention feed as Home.
class ActionInboxScreen extends StatelessWidget {
  const ActionInboxScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Action Center'),
        backgroundColor: PLDesign.surface,
        foregroundColor: PLDesign.textPrimary,
      ),
      floatingActionButton: const RynoEntryFab(),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(0, 8, 0, 88),
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(22, 4, 22, 8),
            child: Text(
              'Review, pay, respond, or open the source record. '
              'Items update when you complete them.',
              style: PLDesign.caption,
            ),
          ),
          const ParentAttentionHome(),
        ],
      ),
    );
  }
}
