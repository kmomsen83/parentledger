import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../design/design.dart';
import '../../models/child_model.dart';
import '../../models/family_calendar_plan.dart';
import '../../services/case_service.dart';
import '../../services/family_calendar_plan_service.dart';

/// Lightweight bottom sheet to add a shared family plan for [localDay].
Future<void> showAddFamilyPlanSheet({
  required BuildContext context,
  required String caseId,
  required DateTime localDay,
}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    backgroundColor: Colors.transparent,
    builder: (ctx) => _AddFamilyPlanSheet(caseId: caseId, localDay: localDay),
  );
}

class _AddFamilyPlanSheet extends StatefulWidget {
  const _AddFamilyPlanSheet({
    required this.caseId,
    required this.localDay,
  });

  final String caseId;
  final DateTime localDay;

  @override
  State<_AddFamilyPlanSheet> createState() => _AddFamilyPlanSheetState();
}

class _AddFamilyPlanSheetState extends State<_AddFamilyPlanSheet> {
  final _title = TextEditingController();
  final _notes = TextEditingController();
  final _location = TextEditingController();

  String _category = FamilyPlanCategories.other;
  TimeOfDay _startTime = const TimeOfDay(hour: 9, minute: 0);
  TimeOfDay? _endTime;
  final Set<String> _childIds = {};
  List<ChildModel> _children = [];
  bool _loadingChildren = true;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    _loadChildren();
  }

  Future<void> _loadChildren() async {
    try {
      final list = await ChildService.watchChildren(widget.caseId).first;
      if (mounted) {
        setState(() {
          _children = list;
          _loadingChildren = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _loadingChildren = false);
    }
  }

  @override
  void dispose() {
    _title.dispose();
    _notes.dispose();
    _location.dispose();
    super.dispose();
  }

  DateTime _combine(DateTime day, TimeOfDay t) =>
      DateTime(day.year, day.month, day.day, t.hour, t.minute);

  Future<void> _pickTime({required bool isEnd}) async {
    final initial = isEnd ? (_endTime ?? _startTime) : _startTime;
    final picked = await showTimePicker(
      context: context,
      initialTime: initial,
    );
    if (picked == null) return;
    setState(() {
      if (isEnd) {
        _endTime = picked;
      } else {
        _startTime = picked;
      }
    });
  }

  Future<void> _save() async {
    final title = _title.text.trim();
    if (title.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Add a short title for this plan.')),
      );
      return;
    }
    setState(() => _saving = true);
    try {
      final startAt = _combine(widget.localDay, _startTime);
      DateTime? endAt;
      if (_endTime != null) {
        endAt = _combine(widget.localDay, _endTime!);
        if (!endAt.isAfter(startAt)) {
          endAt = endAt.add(const Duration(days: 1));
        }
      }
      final draft = FamilyCalendarPlan(
        id: '',
        caseId: widget.caseId,
        dateKey: FamilyCalendarPlanService.dateKeyForLocalDay(widget.localDay),
        title: title,
        description: _notes.text.trim(),
        category: _category,
        startAt: startAt,
        endAt: endAt,
        childIds: _childIds.toList(),
        location: _location.text.trim(),
        status: 'scheduled',
        createdByUid: '',
        createdByName: '',
        createdAt: DateTime.now(),
        updatedAt: null,
      );
      await FamilyCalendarPlanService.createPlan(
        caseId: widget.caseId,
        localDay: widget.localDay,
        draft: draft,
      );
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not save: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final bottom = MediaQuery.paddingOf(context).bottom;
    return DraggableScrollableSheet(
      initialChildSize: 0.88,
      minChildSize: 0.45,
      maxChildSize: 0.95,
      expand: false,
      builder: (context, scrollController) {
        return Container(
          decoration: BoxDecoration(
            color: PLDesign.card,
            borderRadius: const BorderRadius.vertical(top: Radius.circular(22)),
            border: Border.all(color: PLDesign.border),
          ),
          child: Column(
            children: [
              const SizedBox(height: 10),
              Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: PLDesign.textMuted.withValues(alpha: 0.35),
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
                child: Row(
                  children: [
                    Icon(Icons.event_available_rounded, color: PLDesign.primary),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'Add plan',
                        style: PLDesign.sectionTitle.copyWith(fontSize: 20),
                      ),
                    ),
                    IconButton(
                      onPressed: () => Navigator.pop(context),
                      icon: const Icon(Icons.close_rounded),
                    ),
                  ],
                ),
              ),
              Text(
                DateFormat.yMMMEd().format(widget.localDay),
                style: PLDesign.caption.copyWith(color: PLDesign.textMuted),
              ),
              const SizedBox(height: 8),
              Expanded(
                child: ListView(
                  controller: scrollController,
                  padding: EdgeInsets.fromLTRB(20, 8, 20, 16 + bottom),
                  children: [
                    TextField(
                      controller: _title,
                      textCapitalization: TextCapitalization.sentences,
                      decoration: _decoration('Title (required)'),
                    ),
                    const SizedBox(height: 12),
                    InputDecorator(
                      decoration: _decoration('Type'),
                      child: DropdownButtonHideUnderline(
                        child: DropdownButton<String>(
                          isExpanded: true,
                          value: _category,
                          items: [
                            for (final c in FamilyPlanCategories.all)
                              DropdownMenuItem(
                                value: c,
                                child: Text(FamilyPlanCategories.label(c)),
                              ),
                          ],
                          onChanged: (v) {
                            if (v != null) setState(() => _category = v);
                          },
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton(
                            onPressed: () => _pickTime(isEnd: false),
                            child: Text(
                              'Starts ${DateFormat.jm().format(_combine(widget.localDay, _startTime))}',
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: OutlinedButton(
                            onPressed: () => _pickTime(isEnd: true),
                            child: Text(
                              _endTime == null
                                  ? 'End (optional)'
                                  : 'Ends ${DateFormat.jm().format(_combine(widget.localDay, _endTime!))}',
                            ),
                          ),
                        ),
                      ],
                    ),
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton(
                        onPressed: () => setState(() => _endTime = null),
                        child: const Text('Clear end time'),
                      ),
                    ),
                    TextField(
                      controller: _location,
                      decoration: _decoration('Location (optional)'),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: _notes,
                      maxLines: 3,
                      decoration: _decoration('Notes (optional)'),
                    ),
                    const SizedBox(height: 16),
                    Text(
                      'Children (optional)',
                      style: PLDesign.caption.copyWith(
                        fontWeight: FontWeight.w800,
                        color: PLDesign.textMuted,
                      ),
                    ),
                    const SizedBox(height: 8),
                    if (_loadingChildren)
                      const Padding(
                        padding: EdgeInsets.all(12),
                        child: Center(child: CircularProgressIndicator()),
                      )
                    else if (_children.isEmpty)
                      Text(
                        'No child profiles on this case yet — plan will apply to the household.',
                        style: PLDesign.caption.copyWith(height: 1.35),
                      )
                    else
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: _children.map((c) {
                          final selected = _childIds.contains(c.id);
                          return FilterChip(
                            label: Text(c.name),
                            selected: selected,
                            onSelected: (v) {
                              setState(() {
                                if (v) {
                                  _childIds.add(c.id);
                                } else {
                                  _childIds.remove(c.id);
                                }
                              });
                            },
                          );
                        }).toList(),
                      ),
                    const SizedBox(height: 24),
                    FilledButton(
                      onPressed: _saving ? null : _save,
                      style: FilledButton.styleFrom(
                        padding: const EdgeInsets.symmetric(vertical: 16),
                        backgroundColor: PLDesign.primary,
                      ),
                      child: _saving
                          ? const SizedBox(
                              height: 22,
                              width: 22,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: Colors.white,
                              ),
                            )
                          : const Text('Save plan'),
                    ),
                  ],
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  InputDecoration _decoration(String label) {
    return InputDecoration(
      labelText: label,
      filled: true,
      fillColor: PLDesign.surface,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(12)),
    );
  }
}
