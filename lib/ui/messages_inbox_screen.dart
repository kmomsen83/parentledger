import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../design/design.dart';
import '../providers/case_context.dart';
import '../services/case_messaging_service.dart';
import '../services/case_thread_catalog.dart';
import 'conversation_thread_screen.dart';

/// Opens the case’s single primary message thread.
///
/// Topic split (schedule / expenses / disputes) was removed — Ryno finds
/// conversations inside one chronological record.
class MessagesInboxScreen extends StatefulWidget {
  const MessagesInboxScreen({super.key});

  /// Deep-link / legacy helper — prefers [conversationId], defaults to primary.
  static void openThread(
    BuildContext context, {
    required String caseId,
    String? conversationId,
    String? title,
    String? initialComposerText,
  }) {
    final id =
        conversationId ?? CaseMessagingService.defaultConversationId;
    Navigator.push(
      context,
      MaterialPageRoute<void>(
        builder: (_) => ConversationThreadScreen(
          title: title ?? CaseThreadCatalog.defaultTitleForId(id),
          caseId: caseId,
          conversationId: id,
          initialComposerText: initialComposerText,
        ),
      ),
    );
  }

  @override
  State<MessagesInboxScreen> createState() => _MessagesInboxScreenState();
}

class _MessagesInboxScreenState extends State<MessagesInboxScreen> {
  String? _boundCaseId;
  Future<void>? _threadReady;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final caseId = context.watch<CaseContext>().caseId;
    if (caseId != _boundCaseId) {
      _boundCaseId = caseId;
      _threadReady = caseId != null
          ? CaseMessagingService.ensureCaseThreads(caseId)
          : null;
    }
  }

  @override
  Widget build(BuildContext context) {
    final caseId = context.watch<CaseContext>().caseId;
    final uid = FirebaseAuth.instance.currentUser?.uid;

    if (caseId == null || uid == null) {
      return Scaffold(
        backgroundColor: PLDesign.background,
        appBar: AppBar(
          title: const Text('Messages'),
          backgroundColor: PLDesign.surface,
          foregroundColor: PLDesign.textPrimary,
        ),
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Text(
              'No case linked yet. Complete workspace setup to use messages.',
              textAlign: TextAlign.center,
              style: PLDesign.body.copyWith(height: 1.4),
            ),
          ),
        ),
      );
    }

    return FutureBuilder<void>(
      future: _threadReady,
      builder: (context, snap) {
        if (snap.hasError) {
          return Scaffold(
            backgroundColor: PLDesign.background,
            appBar: AppBar(
              title: const Text('Messages'),
              backgroundColor: PLDesign.surface,
              foregroundColor: PLDesign.textPrimary,
            ),
            body: Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      'Could not open messages. Try again.',
                      textAlign: TextAlign.center,
                      style: PLDesign.body.copyWith(color: PLDesign.danger),
                    ),
                    const SizedBox(height: 16),
                    FilledButton(
                      onPressed: () => setState(() {
                        _threadReady =
                            CaseMessagingService.ensureCaseThreads(caseId);
                      }),
                      child: const Text('Retry'),
                    ),
                  ],
                ),
              ),
            ),
          );
        }
        if (snap.connectionState != ConnectionState.done) {
          return const Scaffold(
            body: Center(child: CircularProgressIndicator()),
          );
        }

        return StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
          stream: CaseMessagingService.conversationRef(
            caseId,
            CaseMessagingService.defaultConversationId,
          ).snapshots(),
          builder: (context, convSnap) {
            final title = CaseThreadCatalog.threadTitle(
              CaseMessagingService.defaultConversationId,
              convSnap.data?.data(),
            );
            return ConversationThreadScreen(
              title: title,
              caseId: caseId,
              conversationId: CaseMessagingService.defaultConversationId,
            );
          },
        );
      },
    );
  }
}
