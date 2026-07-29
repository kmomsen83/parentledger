import 'dart:io';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:file_picker/file_picker.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';
import 'package:uuid/uuid.dart';

import '../../design/design.dart';
import '../../models/finance/expense_split.dart';
import '../../models/finance/finance_enums.dart';
import '../../models/finance/money.dart';
import '../../providers/case_context.dart';
import '../../services/case_expense_service.dart';
import '../../services/finance/finance_expense_service.dart';
import '../../services/finance/finance_extended_services.dart';
import '../../services/finance/finance_receipt_upload_service.dart';
import '../../services/finance/feature_flags_service.dart';
import '../../services/finance/split_calculation_engine.dart';
import '../../services/notification_service.dart';
import '../widgets/premium_upgrade_sheet.dart';
import '../widgets/trust_elements.dart';
import 'finance_expense_detail_screen.dart';

/// Schema-v1 create expense flow (feature-flagged).
class CreateFinanceExpenseScreen extends StatefulWidget {
  const CreateFinanceExpenseScreen({super.key});

  @override
  State<CreateFinanceExpenseScreen> createState() =>
      _CreateFinanceExpenseScreenState();
}

class _CreateFinanceExpenseScreenState
    extends State<CreateFinanceExpenseScreen> {
  final _formKey = GlobalKey<FormState>();
  final _title = TextEditingController();
  final _description = TextEditingController();
  final _amount = TextEditingController();
  final _merchant = TextEditingController();
  final _notes = TextEditingController();
  final _courtRef = TextEditingController();
  final _insurance = TextEditingController();
  final _priorPaid = TextEditingController();
  final _customPercent = TextEditingController(text: '50');
  final _fixedAmount = TextEditingController();
  DateTime _purchaseDate = DateTime.now();
  ExpenseCategory _category = ExpenseCategory.other;
  SplitType _splitType = SplitType.fiftyFifty;
  File? _receiptFile;
  bool _submitting = false;
  bool _submitNow = true;
  bool _loadingChildren = true;
  List<Map<String, dynamic>> _children = const [];
  final Set<String> _selectedChildIds = {};

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => _loadChildren());
  }

  Future<void> _loadChildren() async {
    final caseId = context.read<CaseContext>().caseId;
    if (caseId == null) {
      if (mounted) setState(() => _loadingChildren = false);
      return;
    }
    try {
      final snap = await FirebaseFirestore.instance
          .collection('cases')
          .doc(caseId)
          .collection('children')
          .get();
      final list = snap.docs
          .map(
            (d) => <String, dynamic>{
              'id': d.id,
              'name': d.data()['name'] ?? 'Child',
            },
          )
          .toList();
      if (!mounted) return;
      setState(() {
        _children = list;
        if (list.length == 1) {
          _selectedChildIds.add(list.first['id'] as String);
        }
        _loadingChildren = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _children = const [];
        _loadingChildren = false;
      });
    }
  }

  @override
  void dispose() {
    _title.dispose();
    _description.dispose();
    _amount.dispose();
    _merchant.dispose();
    _notes.dispose();
    _courtRef.dispose();
    _insurance.dispose();
    _priorPaid.dispose();
    _customPercent.dispose();
    _fixedAmount.dispose();
    super.dispose();
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _purchaseDate,
      firstDate: DateTime(2000),
      lastDate: DateTime.now().add(const Duration(days: 1)),
    );
    if (picked != null) setState(() => _purchaseDate = picked);
  }

  Future<void> _pickReceiptImage(ImageSource source) async {
    final x = await ImagePicker().pickImage(source: source, imageQuality: 80);
    if (x == null || !mounted) return;
    setState(() => _receiptFile = File(x.path));
  }

  Future<void> _pickReceiptFile() async {
    final result = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: FinanceReceiptUploadService.allowedExtensions.toList(),
    );
    final path = result?.files.single.path;
    if (path == null || !mounted) return;
    setState(() => _receiptFile = File(path));
  }

  ExpenseSplit _buildSplit() {
    switch (_splitType) {
      case SplitType.fiftyFifty:
      case SplitType.sixtyForty:
      case SplitType.seventyThirty:
        return ExpenseSplit(type: _splitType);
      case SplitType.customPercentage:
      case SplitType.courtOrdered:
        final p = int.tryParse(_customPercent.text.trim()) ?? 50;
        return ExpenseSplit(
          type: _splitType,
          requesterPercent: p,
          respondentPercent: 100 - p,
          courtOrderReference: _splitType == SplitType.courtOrdered
              ? _courtRef.text.trim()
              : null,
        );
      case SplitType.fixedAmount:
        final money = Money.fromMajorString(_fixedAmount.text.trim());
        return ExpenseSplit(
          type: SplitType.fixedAmount,
          fixedAmountMinor: money.amountMinor,
        );
      case SplitType.byChild:
        return const ExpenseSplit(type: SplitType.fiftyFifty);
    }
  }

  Money? _optionalMoney(TextEditingController c) {
    final t = c.text.trim();
    if (t.isEmpty) return null;
    return Money.fromMajorString(t);
  }

  Future<void> _submit() async {
    if (_submitting) return;
    if (!_formKey.currentState!.validate()) return;

    if (_receiptFile == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('A receipt photo or PDF is required — no exceptions.'),
        ),
      );
      return;
    }

    final session = context.read<CaseContext>();
    final caseId = session.caseId;
    if (caseId == null) return;

    final ok = await CaseExpenseService.canAddExpense(
      caseId,
      hasFullSubscriptionAccess: session.hasFullAccess,
    );
    if (!ok) {
      if (!mounted) return;
      await showPremiumUpgradeSheet(
        context,
        feature: DashboardPremiumFeature.expenseLedger,
      );
      return;
    }

    setState(() => _submitting = true);
    try {
      final total = Money.fromMajorString(_amount.text.trim());
      final split = _buildSplit();
      final insurance = _optionalMoney(_insurance);
      final prior = _optionalMoney(_priorPaid);
      final breakdown = const SplitCalculationEngine().calculate(
        original: total,
        split: split,
        insuranceReimbursement: insurance,
        amountAlreadyPaid: prior,
      );

      final created = await FinanceExpenseService.createExpense(
        caseId: caseId,
        title: _title.text.trim(),
        description:
            _description.text.trim().isEmpty ? null : _description.text.trim(),
        total: total,
        purchaseDate: _purchaseDate,
        category: _category,
        childIds: _selectedChildIds.toList(),
        split: split,
        merchant: _merchant.text.trim().isEmpty ? null : _merchant.text.trim(),
        notes: _notes.text.trim().isEmpty ? null : _notes.text.trim(),
        courtOrderReference:
            _courtRef.text.trim().isEmpty ? null : _courtRef.text.trim(),
        insuranceReimbursement: insurance,
        amountAlreadyPaidByRequester: prior,
        receiptExceptionReason: ReceiptExceptionReason.none,
        submit: false,
        idempotencyKey: const Uuid().v4(),
      );

      final upload = await FinanceReceiptUploadService.upload(
        file: _receiptFile!,
        caseId: caseId,
        expenseId: created.expenseId,
      );
      if (upload == null) {
        throw StateError('Could not upload receipt. Try again.');
      }
      await FinanceExpenseService.uploadAndAttachDocument(
        caseId: caseId,
        expenseId: created.expenseId,
        upload: upload,
      );

      // Ryno verifies the receipt against the claimed amount (best-effort).
      try {
        await FinanceAiAssistService.verifyReceiptWithRyno(
          caseId: caseId,
          expenseId: created.expenseId,
          documentId: null,
        );
      } catch (_) {
        // Never block expense creation if verification is unavailable.
      }

      final uid = FirebaseAuth.instance.currentUser?.uid;
      if (_submitNow) {
        await FinanceExpenseService.submitExpense(
          caseId: caseId,
          expenseId: created.expenseId,
        );
        if (uid != null) {
          await NotificationService.notifyFinanceReimbursementRequest(
            caseId: caseId,
            createdBy: uid,
            expenseId: created.expenseId,
          );
        }
      }

      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            _submitNow
                ? 'Reimbursement request submitted '
                    '(\$${breakdown.finalReimbursementRequested.formatMajor()}).'
                : 'Expense draft saved.',
          ),
        ),
      );
      await Navigator.pushReplacement(
        context,
        MaterialPageRoute(
          builder: (_) =>
              FinanceExpenseDetailScreen(expenseId: created.expenseId),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not save expense: $e')),
      );
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Create expense'),
        backgroundColor: PLDesign.surface,
      ),
      body: Container(
        decoration: PLDesign.screenGradient,
        child: Form(
          key: _formKey,
          child: ListView(
            padding: const EdgeInsets.all(16),
            children: [
              const TrustNote(
                text: 'Amounts are calculated in cents on the server. '
                    'ParentLedger does not move money in this step.',
              ),
              const SizedBox(height: 12),
              _field(_title, 'Title', required: true),
              _field(_description, 'Description'),
              _field(
                _amount,
                'Total amount',
                required: true,
                keyboard: const TextInputType.numberWithOptions(decimal: true),
                inputFormatters: [
                  FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
                ],
              ),
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Purchase date'),
                subtitle: Text(
                  '${_purchaseDate.year}-'
                  '${_purchaseDate.month.toString().padLeft(2, '0')}-'
                  '${_purchaseDate.day.toString().padLeft(2, '0')}',
                ),
                trailing: IconButton(
                  icon: const Icon(Icons.calendar_today),
                  onPressed: _pickDate,
                ),
              ),
              DropdownButtonFormField<ExpenseCategory>(
                // ignore: deprecated_member_use
                value: _category,
                decoration: const InputDecoration(labelText: 'Category'),
                items: ExpenseCategory.values
                    .map(
                      (c) => DropdownMenuItem(
                        value: c,
                        child: Text(c.firestoreValue.replaceAll('_', ' ')),
                      ),
                    )
                    .toList(),
                onChanged: (v) => setState(() => _category = v ?? _category),
              ),
              const SizedBox(height: 8),
              Text('Children (optional)', style: PLDesign.sectionTitle),
              const SizedBox(height: 6),
              if (_loadingChildren)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 8),
                  child: LinearProgressIndicator(),
                )
              else if (_children.isEmpty)
                Text(
                  'No children on this case yet.',
                  style: PLDesign.caption,
                )
              else
                Wrap(
                  spacing: 8,
                  runSpacing: 4,
                  children: _children.map((c) {
                    final id = c['id'] as String;
                    final selected = _selectedChildIds.contains(id);
                    return FilterChip(
                      label: Text((c['name'] ?? 'Child').toString()),
                      selected: selected,
                      onSelected: (v) {
                        setState(() {
                          if (v) {
                            _selectedChildIds.add(id);
                          } else {
                            _selectedChildIds.remove(id);
                          }
                        });
                      },
                    );
                  }).toList(),
                ),
              _field(_merchant, 'Merchant'),
              const SizedBox(height: 8),
              DropdownButtonFormField<SplitType>(
                // ignore: deprecated_member_use
                value: _splitType,
                decoration: const InputDecoration(labelText: 'Split'),
                items: const [
                  DropdownMenuItem(
                    value: SplitType.fiftyFifty,
                    child: Text('50 / 50'),
                  ),
                  DropdownMenuItem(
                    value: SplitType.sixtyForty,
                    child: Text('60 / 40 (you / other)'),
                  ),
                  DropdownMenuItem(
                    value: SplitType.seventyThirty,
                    child: Text('70 / 30 (you / other)'),
                  ),
                  DropdownMenuItem(
                    value: SplitType.customPercentage,
                    child: Text('Custom percentage'),
                  ),
                  DropdownMenuItem(
                    value: SplitType.fixedAmount,
                    child: Text('Fixed dollar amount'),
                  ),
                  DropdownMenuItem(
                    value: SplitType.courtOrdered,
                    child: Text('Court-ordered split'),
                  ),
                ],
                onChanged: (v) => setState(() => _splitType = v ?? _splitType),
              ),
              if (_splitType == SplitType.customPercentage ||
                  _splitType == SplitType.courtOrdered)
                _field(
                  _customPercent,
                  'Your share %',
                  required: true,
                  keyboard: TextInputType.number,
                ),
              if (_splitType == SplitType.fixedAmount)
                _field(
                  _fixedAmount,
                  'Fixed reimbursement amount',
                  required: true,
                  keyboard:
                      const TextInputType.numberWithOptions(decimal: true),
                ),
              if (_splitType == SplitType.courtOrdered)
                _field(_courtRef, 'Court-order reference'),
              _field(
                _insurance,
                'Insurance reimbursement (optional)',
                keyboard: const TextInputType.numberWithOptions(decimal: true),
              ),
              _field(
                _priorPaid,
                'Already paid by you (optional)',
                keyboard: const TextInputType.numberWithOptions(decimal: true),
              ),
              _field(_notes, 'Notes', maxLines: 3),
              const SizedBox(height: 8),
              Text('Receipt', style: PLDesign.sectionTitle),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                children: [
                  OutlinedButton.icon(
                    onPressed: () => _pickReceiptImage(ImageSource.camera),
                    icon: const Icon(Icons.photo_camera),
                    label: const Text('Camera'),
                  ),
                  OutlinedButton.icon(
                    onPressed: () => _pickReceiptImage(ImageSource.gallery),
                    icon: const Icon(Icons.photo_library),
                    label: const Text('Gallery'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _pickReceiptFile,
                    icon: const Icon(Icons.attach_file),
                    label: const Text('File (PDF/HEIC)'),
                  ),
                ],
              ),
              if (_receiptFile != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Text(
                    _receiptFile!.path.split(RegExp(r'[\\/]')).last,
                    style: PLDesign.caption,
                  ),
                ),
              Text(
                'A receipt is required before a payment request can be sent. '
                'Partial payments are allowed after your co-parent approves.',
                style: PLDesign.caption,
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: const Text('Submit request now'),
                subtitle: const Text(
                  'Off saves a draft (receipt still required). '
                  'On sends the request to your co-parent.',
                ),
                value: _submitNow,
                onChanged: (v) => setState(() => _submitNow = v),
              ),
              const SizedBox(height: 16),
              FilledButton(
                onPressed: _submitting ? null : _submit,
                child: _submitting
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Text(_submitNow ? 'Submit request' : 'Save draft'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _field(
    TextEditingController c,
    String label, {
    bool required = false,
    TextInputType? keyboard,
    List<TextInputFormatter>? inputFormatters,
    int maxLines = 1,
  }) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: TextFormField(
        controller: c,
        keyboardType: keyboard,
        inputFormatters: inputFormatters,
        maxLines: maxLines,
        decoration: InputDecoration(labelText: label),
        validator: required
            ? (v) => (v == null || v.trim().isEmpty) ? 'Required' : null
            : null,
      ),
    );
  }
}
