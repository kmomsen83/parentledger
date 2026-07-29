import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../design/design.dart';
import '../../services/attorney_case_review_service.dart';
import '../conversation_thread_screen.dart';
import '../finance/finance_nav.dart';

/// Per-attorney “what changed since last review” — real case data only.
class AttorneyWhatChangedSheet extends StatefulWidget {
  const AttorneyWhatChangedSheet({super.key, required this.caseId});

  final String caseId;

  static Future<void> open(BuildContext context, {required String caseId}) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      backgroundColor: PLDesign.surface,
      showDragHandle: true,
      builder: (_) => AttorneyWhatChangedSheet(caseId: caseId),
    );
  }

  @override
  State<AttorneyWhatChangedSheet> createState() =>
      _AttorneyWhatChangedSheetState();
}

class _AttorneyWhatChangedSheetState extends State<AttorneyWhatChangedSheet> {
  static final _fmt = DateFormat('MMM d · h:mm a');
  bool _loading = true;
  String? _error;
  List<AttorneyCaseChangeItem> _items = const [];
  DateTime? _since;
  String _filter = 'all';
  bool _marking = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final review = await AttorneyCaseReviewService.watch(widget.caseId).first;
      final since = review.lastReviewedAt;
      final items = await AttorneyCaseReviewService.fetchChangesSince(
        caseId: widget.caseId,
        since: since,
      );
      if (!mounted) return;
      setState(() {
        _since = since;
        _items = items;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = 'Could not load changes. Try again.';
        _loading = false;
      });
    }
  }

  Future<void> _markReviewed() async {
    if (_marking) return;
    setState(() => _marking = true);
    try {
      await AttorneyCaseReviewService.markReviewed(widget.caseId);
      if (!mounted) return;
      Navigator.pop(context);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Marked reviewed for your account.')),
      );
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Could not save review state.')),
      );
    } finally {
      if (mounted) setState(() => _marking = false);
    }
  }

  List<AttorneyCaseChangeItem> get _filtered {
    if (_filter == 'all') return _items;
    return _items.where((e) => e.type == _filter).toList();
  }

  void _openItem(AttorneyCaseChangeItem item) {
    Navigator.pop(context);
    if (item.type == 'message' && item.sourceId != null) {
      Navigator.push<void>(
        context,
        MaterialPageRoute<void>(
          builder: (_) => ConversationThreadScreen(
            title: 'Messages',
            caseId: widget.caseId,
            highlightMessageId: item.sourceId,
          ),
        ),
      );
      return;
    }
    if (item.type == 'expense' && item.sourceId != null) {
      FinanceNav.openExpenseDetail(context, expenseId: item.sourceId!);
    }
  }

  @override
  Widget build(BuildContext context) {
    final h = MediaQuery.sizeOf(context).height * 0.85;
    return SizedBox(
      height: h,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('What changed?', style: PLDesign.sectionTitle),
            const SizedBox(height: 4),
            Text(
              _since == null
                  ? 'Activity in the last 14 days (first review for your account).'
                  : 'Since you last reviewed · ${_fmt.format(_since!.toLocal())}',
              style: PLDesign.caption.copyWith(height: 1.35),
            ),
            const SizedBox(height: 12),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final f in const [
                  ('all', 'All'),
                  ('message', 'Messages'),
                  ('expense', 'Expenses'),
                  ('document', 'Documents'),
                  ('timeline', 'Timeline'),
                ])
                  ChoiceChip(
                    label: Text(f.$2),
                    selected: _filter == f.$1,
                    onSelected: (_) => setState(() => _filter = f.$1),
                  ),
              ],
            ),
            const SizedBox(height: 12),
            Expanded(
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : _error != null
                      ? Center(child: Text(_error!, style: PLDesign.body))
                      : _filtered.isEmpty
                          ? Center(
                              child: Text(
                                'No new authorized activity in this window.',
                                style: PLDesign.caption,
                                textAlign: TextAlign.center,
                              ),
                            )
                          : ListView.separated(
                              itemCount: _filtered.length,
                              separatorBuilder: (_, __) =>
                                  const SizedBox(height: 8),
                              itemBuilder: (context, i) {
                                final item = _filtered[i];
                                return Material(
                                  color: PLDesign.card,
                                  borderRadius: BorderRadius.circular(12),
                                  child: InkWell(
                                    borderRadius: BorderRadius.circular(12),
                                    onTap: () => _openItem(item),
                                    child: Padding(
                                      padding: const EdgeInsets.all(12),
                                      child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Text(
                                            _fmt.format(item.at.toLocal()),
                                            style: PLDesign.caption,
                                          ),
                                          const SizedBox(height: 4),
                                          Text(
                                            item.title,
                                            style: PLDesign.body.copyWith(
                                              fontWeight: FontWeight.w600,
                                            ),
                                          ),
                                          Text(
                                            item.subtitle,
                                            style: PLDesign.caption
                                                .copyWith(height: 1.35),
                                            maxLines: 3,
                                            overflow: TextOverflow.ellipsis,
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                );
                              },
                            ),
            ),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: _marking ? null : _markReviewed,
              child: _marking
                  ? const SizedBox(
                      width: 22,
                      height: 22,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Text('Mark all reviewed'),
            ),
          ],
        ),
      ),
    );
  }
}
