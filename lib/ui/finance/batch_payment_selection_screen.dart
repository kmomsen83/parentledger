import 'dart:async';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:provider/provider.dart';
import 'package:uuid/uuid.dart';

import '../../design/design.dart';
import '../../models/finance/batch_payment.dart';
import '../../models/finance/money.dart';
import '../../providers/case_context.dart';
import '../../services/finance/batch_payment_service.dart';
import '../../services/finance/feature_flags_service.dart';
import '../widgets/empty_state_panel.dart';
import 'batch_payment_review_screen.dart';
import 'finance_expense_detail_screen.dart';

enum _BatchSort { oldest, newest, due, amount }

/// Multi-select unpaid approved receipts for one batch payment.
class BatchPaymentSelectionScreen extends StatefulWidget {
  const BatchPaymentSelectionScreen({
    super.key,
    this.preselectedExpenseIds = const [],
    this.rynoAssisted = false,
  });

  final List<String> preselectedExpenseIds;
  final bool rynoAssisted;

  @override
  State<BatchPaymentSelectionScreen> createState() =>
      _BatchPaymentSelectionScreenState();
}

class _BatchPaymentSelectionScreenState
    extends State<BatchPaymentSelectionScreen> {
  final _search = TextEditingController();
  Timer? _debounce;
  bool _loading = true;
  String? _error;
  List<EligibleBatchExpense> _all = [];
  final Set<String> _selected = {};
  String? _filterChild;
  String? _filterCategory;
  _BatchSort _sort = _BatchSort.oldest;
  String _query = '';

  @override
  void initState() {
    super.initState();
    _selected.addAll(widget.preselectedExpenseIds);
    _load();
    _search.addListener(_onSearchChanged);
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    super.dispose();
  }

  void _onSearchChanged() {
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 250), () {
      if (!mounted) return;
      setState(() => _query = _search.text.trim().toLowerCase());
      _announceSelection();
    });
  }

  Future<void> _load() async {
    final caseId = context.read<CaseContext>().caseId;
    if (caseId == null) {
      setState(() {
        _loading = false;
        _error = 'No active case';
      });
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final list = await BatchPaymentService.listEligible(caseId: caseId);
      if (!mounted) return;
      setState(() {
        _all = list;
        _loading = false;
        // Drop selections that are no longer eligible.
        _selected.removeWhere((id) => !list.any((e) => e.expenseId == id));
      });
      _announceSelection();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString();
      });
    }
  }

  List<EligibleBatchExpense> get _visible {
    var list = _all.where((e) {
      if (_filterChild != null && e.childId != _filterChild) return false;
      if (_filterCategory != null && e.category != _filterCategory) return false;
      if (_query.isEmpty) return true;
      final hay =
          '${e.title} ${e.category ?? ''} ${e.childId ?? ''} ${e.requestStatus}'
              .toLowerCase();
      return hay.contains(_query);
    }).toList();

    switch (_sort) {
      case _BatchSort.oldest:
        break; // server already desc; reverse for oldest
      case _BatchSort.newest:
        list = list.reversed.toList();
        break;
      case _BatchSort.due:
        list.sort((a, b) => (a.dueDate ?? '9999').compareTo(b.dueDate ?? '9999'));
        break;
      case _BatchSort.amount:
        list.sort(
          (a, b) => b.remainingBalanceMinor.compareTo(a.remainingBalanceMinor),
        );
        break;
    }
    if (_sort == _BatchSort.oldest) {
      list = list.reversed.toList();
    }
    return list;
  }

  int get _selectedTotal {
    var t = 0;
    for (final e in _all) {
      if (_selected.contains(e.expenseId)) t += e.remainingBalanceMinor;
    }
    return t;
  }

  String? get _commonPayee {
    String? payee;
    for (final e in _all) {
      if (!_selected.contains(e.expenseId)) continue;
      payee ??= e.payeeUserId;
      if (e.payeeUserId != payee) return null;
    }
    return payee;
  }

  void _announceSelection() {
    final count = _selected.length;
    final total = Money(amountMinor: _selectedTotal).formatMajor();
    SemanticsService.announce(
      '$count expenses selected. Total payment \$$total.',
      TextDirection.ltr,
    );
  }

  void _selectAllEligible() {
    final payee = _commonPayee ??
        (_visible.isNotEmpty ? _visible.first.payeeUserId : null);
    if (payee == null) return;
    setState(() {
      for (final e in _visible) {
        if (e.payeeUserId == payee) _selected.add(e.expenseId);
      }
    });
    _announceSelection();
  }

  Future<void> _reviewAndPay() async {
    final caseId = context.read<CaseContext>().caseId;
    if (caseId == null || _selected.isEmpty) return;
    if (_commonPayee == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Select expenses with the same recipient.'),
        ),
      );
      return;
    }
    final lines = _all
        .where((e) => _selected.contains(e.expenseId))
        .map(
          (e) => {
            'expenseId': e.expenseId,
            'amountAllocatedMinor': e.remainingBalanceMinor,
          },
        )
        .toList();
    try {
      final draft = await BatchPaymentService.createDraft(
        caseId: caseId,
        lines: lines,
        idempotencyKey: const Uuid().v4(),
        rynoAssisted: widget.rynoAssisted,
      );
      if (!mounted) return;
      if (draft.removed.isNotEmpty) {
        final reasons = draft.removed
            .map((r) => '${r['expenseId']}: ${r['reason']}')
            .join('\n');
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Some expenses were removed:\n$reasons')),
        );
        setState(() {
          for (final r in draft.removed) {
            _selected.remove(r['expenseId']?.toString());
          }
        });
      }
      if (draft.allocations.isEmpty) return;
      await Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => BatchPaymentReviewScreen(
            caseId: caseId,
            batchPaymentId: draft.batchPaymentId,
            initialDraft: draft,
          ),
        ),
      );
      if (mounted) await _load();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not prepare batch: $e')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    final children = _all
        .map((e) => e.childId)
        .whereType<String>()
        .where((s) => s.isNotEmpty)
        .toSet()
        .toList()
      ..sort();
    final categories = _all
        .map((e) => e.category)
        .whereType<String>()
        .where((s) => s.isNotEmpty)
        .toSet()
        .toList()
      ..sort();
    final visible = _visible;
    final uid = FirebaseAuth.instance.currentUser?.uid;

    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Pay multiple receipts'),
        backgroundColor: PLDesign.surface,
        actions: [
          IconButton(
            tooltip: 'Refresh',
            onPressed: _loading ? null : _load,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: Container(
        decoration: PLDesign.screenGradient,
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
              child: TextField(
                controller: _search,
                decoration: const InputDecoration(
                  hintText: 'Search expenses',
                  prefixIcon: Icon(Icons.search),
                  border: OutlineInputBorder(),
                ),
              ),
            ),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
              child: Row(
                children: [
                  TextButton(
                    onPressed: _selectAllEligible,
                    child: const Text('Select all eligible'),
                  ),
                  TextButton(
                    onPressed: () {
                      setState(() => _selected.clear());
                      _announceSelection();
                    },
                    child: const Text('Clear'),
                  ),
                  const SizedBox(width: 8),
                  DropdownButton<_BatchSort>(
                    value: _sort,
                    items: const [
                      DropdownMenuItem(
                        value: _BatchSort.oldest,
                        child: Text('Oldest'),
                      ),
                      DropdownMenuItem(
                        value: _BatchSort.newest,
                        child: Text('Newest'),
                      ),
                      DropdownMenuItem(
                        value: _BatchSort.due,
                        child: Text('Due date'),
                      ),
                      DropdownMenuItem(
                        value: _BatchSort.amount,
                        child: Text('Amount'),
                      ),
                    ],
                    onChanged: (v) {
                      if (v != null) setState(() => _sort = v);
                    },
                  ),
                  if (children.isNotEmpty) ...[
                    const SizedBox(width: 8),
                    DropdownButton<String?>(
                      value: _filterChild,
                      hint: const Text('Child'),
                      items: [
                        const DropdownMenuItem(
                          value: null,
                          child: Text('All children'),
                        ),
                        ...children.map(
                          (c) => DropdownMenuItem(value: c, child: Text(c)),
                        ),
                      ],
                      onChanged: (v) => setState(() => _filterChild = v),
                    ),
                  ],
                  if (categories.isNotEmpty) ...[
                    const SizedBox(width: 8),
                    DropdownButton<String?>(
                      value: _filterCategory,
                      hint: const Text('Category'),
                      items: [
                        const DropdownMenuItem(
                          value: null,
                          child: Text('All categories'),
                        ),
                        ...categories.map(
                          (c) => DropdownMenuItem(value: c, child: Text(c)),
                        ),
                      ],
                      onChanged: (v) => setState(() => _filterCategory = v),
                    ),
                  ],
                ],
              ),
            ),
            Expanded(
              child: _loading
                  ? const Center(child: CircularProgressIndicator())
                  : _error != null
                      ? Center(child: Text(_error!))
                      : visible.isEmpty
                          ? const Padding(
                              padding: EdgeInsets.all(16),
                              child: EmptyStatePanel(
                                icon: Icons.payments_outlined,
                                title: 'No eligible receipts',
                                message:
                                    'Approved unpaid expenses you can pay will appear here.',
                              ),
                            )
                          : ListView.separated(
                              padding: const EdgeInsets.fromLTRB(16, 8, 16, 120),
                              itemCount: visible.length,
                              separatorBuilder: (_, __) =>
                                  const SizedBox(height: 8),
                              itemBuilder: (context, i) {
                                final e = visible[i];
                                final selected =
                                    _selected.contains(e.expenseId);
                                final payeeMismatch = _selected.isNotEmpty &&
                                    _commonPayee != null &&
                                    e.payeeUserId != _commonPayee;
                                return Material(
                                  color: PLDesign.card,
                                  borderRadius: BorderRadius.circular(14),
                                  child: InkWell(
                                    borderRadius: BorderRadius.circular(14),
                                    onTap: () {
                                      Navigator.push(
                                        context,
                                        MaterialPageRoute(
                                          builder: (_) =>
                                              FinanceExpenseDetailScreen(
                                            expenseId: e.expenseId,
                                          ),
                                        ),
                                      );
                                    },
                                    child: Padding(
                                      padding: const EdgeInsets.all(12),
                                      child: Row(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Checkbox(
                                            value: selected,
                                            onChanged: payeeMismatch
                                                ? null
                                                : (v) {
                                                    setState(() {
                                                      if (v == true) {
                                                        _selected
                                                            .add(e.expenseId);
                                                      } else {
                                                        _selected
                                                            .remove(e.expenseId);
                                                      }
                                                    });
                                                    _announceSelection();
                                                  },
                                          ),
                                          Expanded(
                                            child: Column(
                                              crossAxisAlignment:
                                                  CrossAxisAlignment.start,
                                              children: [
                                                Row(
                                                  children: [
                                                    Expanded(
                                                      child: Text(
                                                        e.title,
                                                        style: PLDesign
                                                            .sectionTitle,
                                                      ),
                                                    ),
                                                    if (e.hasReceipt)
                                                      const Tooltip(
                                                        message: 'Receipt on file',
                                                        child: Icon(
                                                          Icons
                                                              .receipt_long_outlined,
                                                          size: 18,
                                                          color: PLDesign
                                                              .textMuted,
                                                        ),
                                                      ),
                                                  ],
                                                ),
                                                const SizedBox(height: 4),
                                                Text(
                                                  [
                                                    if (e.childId != null)
                                                      'Child: ${e.childId}',
                                                    if (e.category != null)
                                                      e.category!,
                                                    e.requestStatus,
                                                  ].join(' · '),
                                                  style: PLDesign.caption,
                                                ),
                                                const SizedBox(height: 6),
                                                Text(
                                                  'Original \$${Money(amountMinor: e.originalExpenseAmountMinor, currency: e.currency).formatMajor()} · '
                                                  'Your share \$${Money(amountMinor: e.payerShareMinor, currency: e.currency).formatMajor()} · '
                                                  'Paid \$${Money(amountMinor: e.amountPreviouslyPaidMinor, currency: e.currency).formatMajor()} · '
                                                  'Remaining \$${e.remaining.formatMajor()}',
                                                  style: PLDesign.caption,
                                                ),
                                                if (e.dueDate != null)
                                                  Text(
                                                    'Due ${e.dueDate}',
                                                    style: PLDesign.caption,
                                                  ),
                                                if (payeeMismatch)
                                                  const Text(
                                                    'Different recipient — cannot mix in one payment',
                                                    style: TextStyle(
                                                      color: Colors.orange,
                                                      fontSize: 12,
                                                    ),
                                                  ),
                                              ],
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                );
                              },
                            ),
            ),
          ],
        ),
      ),
      bottomNavigationBar: Material(
        elevation: 8,
        color: PLDesign.surface,
        child: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Semantics(
                  liveRegion: true,
                  label:
                      '${_selected.length} expenses selected. Total payment \$${Money(amountMinor: _selectedTotal).formatMajor()}.',
                  child: Text(
                    '${_selected.length} expenses selected · Total payment: \$${Money(amountMinor: _selectedTotal).formatMajor()}',
                    style: PLDesign.sectionTitle,
                  ),
                ),
                const SizedBox(height: 8),
                FilledButton(
                  onPressed: _selected.isEmpty || uid == null
                      ? null
                      : _reviewAndPay,
                  child: const Text('Review and Pay'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
