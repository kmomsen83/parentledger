import 'package:flutter/material.dart';
import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:provider/provider.dart';

import '../design/design.dart';
import '../providers/case_context.dart';
import '../providers/locale_preference.dart';
import '../services/ai_service.dart';
import '../services/ryno_action_navigator.dart';

/// In-app assistant: task help, record lookup, and suggested in-app actions.
/// Never legal or parenting advice (enforced server-side).
class AiAssistantScreen extends StatefulWidget {
  const AiAssistantScreen({
    super.key,
    this.caseIdOverride,
    this.attorneyMode = false,
  });

  /// When set, used instead of [CaseContext] (attorney matter picker).
  final String? caseIdOverride;
  final bool attorneyMode;

  @override
  State<AiAssistantScreen> createState() => _AiAssistantScreenState();
}

class _ChatTurn {
  _ChatTurn({
    required this.fromUser,
    required this.text,
    this.aiRequestId,
    this.actions = const [],
  });

  final bool fromUser;
  final String text;
  final String? aiRequestId;
  final List<RynoSuggestedAction> actions;
  bool feedbackSent = false;
}

class _AiAssistantScreenState extends State<AiAssistantScreen> {
  final TextEditingController _input = TextEditingController();
  final ScrollController _scroll = ScrollController();
  final List<_ChatTurn> _turns = [];
  bool _busy = false;

  String get _hint => widget.attorneyMode
      ? 'Ask Ryno to prep a hearing, find evidence, or finish a counsel task...'
      : 'Ask Ryno to help finish any in-app task, find records, or navigate ParentLedger...';

  List<(String, String)> get _starters => widget.attorneyMode
      ? const [
          ('Hearing prep', 'Prepare me for the next hearing on this matter.'),
          ('Evidence', 'Help me find messages and timeline entries about exchanges.'),
          ('Exhibit list', 'Build an exhibit checklist from documented expenses and messages.'),
          ('Court package', 'How do I build and export a court package?'),
        ]
      : const [
          ('Create expense', 'Walk me through creating an expense and attaching a receipt.'),
          ('Pending expenses', 'Where do I review and respond to pending expenses?'),
          ('Send message', 'Help me open Messages and draft a neutral logistics message.'),
          ('Find anything', 'I need help finding something in the ParentLedger app.'),
        ];

  MarkdownStyleSheet _markdownStyle(BuildContext context) {
    final base = MarkdownStyleSheet.fromTheme(Theme.of(context));
    return base.copyWith(
      p: PLDesign.body.copyWith(color: PLDesign.textPrimary, height: 1.42),
      h1: PLDesign.heroTitle.copyWith(fontSize: 20, color: PLDesign.textPrimary),
      h2: PLDesign.sectionTitle.copyWith(fontSize: 17, color: PLDesign.textPrimary),
      h3: PLDesign.sectionTitle.copyWith(fontSize: 15, color: PLDesign.textPrimary),
      listBullet: PLDesign.body.copyWith(color: PLDesign.textMuted),
      strong: PLDesign.sectionTitle.copyWith(fontSize: 14, color: PLDesign.primary),
      code: PLDesign.body.copyWith(
        fontFamily: 'monospace',
        color: PLDesign.textMuted,
        backgroundColor: PLDesign.surface,
      ),
    );
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!_scroll.hasClients) return;
      _scroll.animateTo(
        _scroll.position.maxScrollExtent + 120,
        duration: const Duration(milliseconds: 220),
        curve: Curves.easeOut,
      );
    });
  }

  Future<void> _submit([String? preset]) async {
    final q = (preset ?? _input.text).trim();
    if (q.isEmpty || _busy) return;

    FocusScope.of(context).unfocus();
    setState(() {
      _turns.add(_ChatTurn(fromUser: true, text: q));
      _busy = true;
    });
    _input.clear();
    _scrollToBottom();

    final caseIdArg = _resolvedCaseId();
    final localePrefs = context.read<LocalePreference>();
    final languageTag = LocalePreference.languageTag(
      Localizations.localeOf(context),
      localePrefs.override,
    );

    try {
      final reply = await AiService.askSmartAssistant(
        q,
        caseId: caseIdArg,
        locale: languageTag,
      );
      if (!mounted) return;
      setState(
        () => _turns.add(
          _ChatTurn(
            fromUser: false,
            text: reply.text,
            aiRequestId: reply.aiRequestId,
            actions: reply.actions,
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(AiService.userFacingMessage(e))),
      );
    } finally {
      if (mounted) {
        setState(() => _busy = false);
        _scrollToBottom();
      }
    }
  }

  String? _resolvedCaseId() {
    final override = widget.caseIdOverride?.trim();
    if (override != null && override.isNotEmpty) return override;
    try {
      final cid = context.read<CaseContext>().caseId?.trim();
      if (cid != null && cid.isNotEmpty) return cid;
    } catch (_) {
      // Attorney portal may not provide CaseContext.
    }
    return null;
  }

  Future<void> _sendFeedback(_ChatTurn turn, String rating) async {
    final id = turn.aiRequestId;
    if (id == null || id.isEmpty || turn.feedbackSent) return;
    try {
      await AiService.submitRynoFeedback(aiRequestId: id, rating: rating);
      if (!mounted) return;
      setState(() => turn.feedbackSent = true);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Thanks — your feedback helps improve Ryno.')),
      );
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not send feedback. Please try again.')),
      );
    }
  }

  @override
  void dispose() {
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: Text(widget.attorneyMode ? 'Ask Ryno · Counsel' : 'Ask Ryno'),
        backgroundColor: PLDesign.surface,
        foregroundColor: PLDesign.textPrimary,
        elevation: 0,
      ),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
            child: Text(
              widget.attorneyMode
                  ? 'Ryno · Powered by MGE AI. Hearing prep and matter tasks from documented records. '
                      'Not legal advice — verify citations before use.'
                  : 'Ryno · Powered by MGE AI. Helps you finish ParentLedger tasks and find records. '
                      'Never legal or parenting advice.',
              style: PLDesign.caption.copyWith(color: PLDesign.textMuted, height: 1.35),
            ),
          ),
          if (_turns.isEmpty)
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
              child: Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  for (final starter in _starters)
                    ActionChip(
                      label: Text(starter.$1),
                      onPressed: _busy ? null : () => _submit(starter.$2),
                    ),
                ],
              ),
            ),
          Expanded(
            child: ListView.builder(
              controller: _scroll,
              padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
              itemCount: _turns.length + 1,
              itemBuilder: (context, i) {
                if (i == _turns.length) {
                  return const SizedBox(height: 8);
                }

                final t = _turns[i];
                final bg = t.fromUser ? PLDesign.primary.withValues(alpha: 0.15) : PLDesign.card;
                final radius = BorderRadius.only(
                  topLeft: const Radius.circular(18),
                  topRight: const Radius.circular(18),
                  bottomLeft: Radius.circular(t.fromUser ? 18 : 6),
                  bottomRight: Radius.circular(t.fromUser ? 6 : 18),
                );
                final align = t.fromUser ? Alignment.centerRight : Alignment.centerLeft;
                final maxW = MediaQuery.sizeOf(context).width * 0.9;

                return Align(
                  alignment: align,
                  child: Container(
                    margin: const EdgeInsets.only(bottom: 10),
                    constraints: BoxConstraints(maxWidth: maxW),
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                    decoration: BoxDecoration(
                      color: bg,
                      borderRadius: radius,
                      border: Border.all(color: PLDesign.border.withValues(alpha: 0.5)),
                      boxShadow: PLDesign.softShadow,
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        t.fromUser
                            ? Text(t.text, style: PLDesign.body.copyWith(height: 1.35))
                            : MarkdownBody(
                                data: t.text,
                                selectable: true,
                                styleSheet: _markdownStyle(context),
                              ),
                        if (!t.fromUser && t.actions.isNotEmpty) ...[
                          const SizedBox(height: 10),
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            children: [
                              for (final action in t.actions)
                                ActionChip(
                                  avatar: const Icon(Icons.bolt, size: 16),
                                  label: Text(action.label),
                                  onPressed: _busy
                                      ? null
                                      : () => RynoActionNavigator.open(
                                            context,
                                            action,
                                            caseId: _resolvedCaseId(),
                                          ),
                                ),
                            ],
                          ),
                        ],
                        if (!t.fromUser &&
                            t.aiRequestId != null &&
                            !t.feedbackSent) ...[
                          const SizedBox(height: 8),
                          Row(
                            children: [
                              TextButton.icon(
                                onPressed: () => _sendFeedback(t, 'helpful'),
                                icon: const Icon(Icons.thumb_up_alt_outlined, size: 16),
                                label: const Text('Helpful'),
                              ),
                              TextButton.icon(
                                onPressed: () => _sendFeedback(t, 'notHelpful'),
                                icon: const Icon(Icons.thumb_down_alt_outlined, size: 16),
                                label: const Text('Not helpful'),
                              ),
                            ],
                          ),
                        ],
                      ],
                    ),
                  ),
                );
              },
            ),
          ),
          if (_busy)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: SizedBox(
                width: 22,
                height: 22,
                child: CircularProgressIndicator(strokeWidth: 2.2, color: PLDesign.primary),
              ),
            ),
          Padding(
            padding: EdgeInsets.fromLTRB(12, 0, 12, 12 + MediaQuery.paddingOf(context).bottom),
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: PLDesign.surface,
                borderRadius: BorderRadius.circular(22),
                border: Border.all(color: PLDesign.border),
                boxShadow: PLDesign.softShadow,
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Expanded(
                    child: TextField(
                      controller: _input,
                      minLines: 1,
                      maxLines: 5,
                      textInputAction: TextInputAction.send,
                      onSubmitted: (_) => _submit(),
                      style: PLDesign.body,
                      decoration: InputDecoration(
                        hintText: _hint,
                        hintStyle: PLDesign.caption.copyWith(color: PLDesign.textMuted),
                        border: InputBorder.none,
                        contentPadding: const EdgeInsets.fromLTRB(16, 12, 8, 12),
                      ),
                    ),
                  ),
                  IconButton(
                    onPressed: _busy ? null : () => _submit(),
                    icon: Icon(Icons.send_rounded, color: _busy ? PLDesign.textMuted : PLDesign.primary),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
