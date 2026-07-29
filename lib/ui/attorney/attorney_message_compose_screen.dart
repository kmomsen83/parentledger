import 'dart:typed_data';

import 'package:file_picker/file_picker.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

import '../../models/attorney_message.dart';
import '../../services/attorney_messaging_service.dart';
import '../../services/counsel_access_policy.dart';
import 'counsel_light_theme.dart';

/// Compose / edit draft / send one-way attorney message.
class AttorneyMessageComposeScreen extends StatefulWidget {
  const AttorneyMessageComposeScreen({
    super.key,
    this.draftMessageId,
    this.initialClientId,
    this.initialCaseId,
    this.linkedClients = const [],
  });

  final String? draftMessageId;
  final String? initialClientId;
  final String? initialCaseId;
  final List<LinkedClientOption> linkedClients;

  @override
  State<AttorneyMessageComposeScreen> createState() =>
      _AttorneyMessageComposeScreenState();
}

class _AttorneyMessageComposeScreenState
    extends State<AttorneyMessageComposeScreen> {
  final _subjectCtrl = TextEditingController();
  final _bodyCtrl = TextEditingController();
  final _formKey = GlobalKey<FormState>();

  List<LinkedClientOption> _clients = const [];
  LinkedClientOption? _recipient;
  String _category = 'General';
  String _priority = 'normal';
  final List<AttorneyMessageAttachment> _attachments = [];
  String? _draftId;
  bool _busy = false;
  bool _loading = true;
  String? _assistResult;
  bool _assistBusy = false;

  @override
  void initState() {
    super.initState();
    _draftId = widget.draftMessageId;
    _bootstrap();
  }

  @override
  void dispose() {
    _subjectCtrl.dispose();
    _bodyCtrl.dispose();
    super.dispose();
  }

  Future<void> _bootstrap() async {
    var clients = widget.linkedClients;
    if (clients.isEmpty) {
      final uid = FirebaseAuth.instance.currentUser?.uid;
      if (uid != null) {
        clients = await AttorneyMessagingService.loadLinkedClients(uid);
      }
    }
    LinkedClientOption? recipient;
    if (widget.initialClientId != null) {
      recipient = clients.cast<LinkedClientOption?>().firstWhere(
            (c) => c?.clientId == widget.initialClientId,
            orElse: () => null,
          );
      if (recipient == null &&
          widget.initialCaseId != null &&
          widget.initialClientId != null) {
        recipient = LinkedClientOption(
          caseId: widget.initialCaseId!,
          clientId: widget.initialClientId!,
          displayName: 'Client',
        );
        clients = [...clients, recipient];
      }
    }

    if (_draftId != null) {
      final msg = await AttorneyMessagingService.getMessage(_draftId!);
      if (msg != null && mounted) {
        _subjectCtrl.text = msg.subject;
        _bodyCtrl.text = msg.body;
        _category = msg.category;
        _priority = msg.priority;
        _attachments
          ..clear()
          ..addAll(msg.attachments);
        recipient = clients.cast<LinkedClientOption?>().firstWhere(
              (c) => c?.clientId == msg.clientId && c?.caseId == msg.caseId,
              orElse: () => LinkedClientOption(
                caseId: msg.caseId,
                clientId: msg.clientId,
                displayName: msg.clientName,
              ),
            );
      }
    }

    if (!mounted) return;
    setState(() {
      _clients = clients;
      _recipient = recipient ?? (clients.isNotEmpty ? clients.first : null);
      _loading = false;
    });
  }

  Future<bool> _confirmSend() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Send message?'),
        content: Text(
          'This sends a one-way message to ${_recipient?.displayName ?? 'the client'}. '
          'They cannot reply in ParentLedger.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Send')),
        ],
      ),
    );
    return ok == true;
  }

  Future<void> _ensureDraft() async {
    if (_draftId != null) return;
    final r = _recipient;
    if (r == null) throw Exception('Select a linked client.');
    final id = await AttorneyMessagingService.createDraft(
      caseId: r.caseId,
      clientId: r.clientId,
      subject: _subjectCtrl.text.trim(),
      body: _bodyCtrl.text,
      priority: _priority,
      category: _category,
      attachments: _attachments,
    );
    _draftId = id;
  }

  Future<void> _saveDraft() async {
    if (_recipient == null) {
      _toast('Select a linked client.');
      return;
    }
    setState(() => _busy = true);
    try {
      await _ensureDraft();
      await AttorneyMessagingService.updateDraft(
        messageId: _draftId!,
        caseId: _recipient!.caseId,
        clientId: _recipient!.clientId,
        subject: _subjectCtrl.text.trim(),
        body: _bodyCtrl.text,
        priority: _priority,
        category: _category,
        attachments: _attachments,
      );
      if (!mounted) return;
      _toast('Draft saved.');
    } catch (e) {
      if (mounted) _toast('$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _send() async {
    if (!_formKey.currentState!.validate()) return;
    if (_recipient == null) {
      _toast('Select a linked client.');
      return;
    }
    if (!await _confirmSend()) return;
    setState(() => _busy = true);
    try {
      await _ensureDraft();
      await AttorneyMessagingService.updateDraft(
        messageId: _draftId!,
        caseId: _recipient!.caseId,
        clientId: _recipient!.clientId,
        subject: _subjectCtrl.text.trim(),
        body: _bodyCtrl.text,
        priority: _priority,
        category: _category,
        attachments: _attachments,
      );
      await AttorneyMessagingService.sendMessage(messageId: _draftId!);
      if (!mounted) return;
      Navigator.pop(context, true);
      _toast('Message sent.');
    } catch (e) {
      if (mounted) _toast('$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pickFiles() async {
    try {
      await _ensureDraft();
    } catch (e) {
      _toast('$e');
      return;
    }
    final result = await FilePicker.platform.pickFiles(
      allowMultiple: true,
      withData: true,
      type: FileType.custom,
      allowedExtensions: const ['pdf', 'docx', 'png', 'jpg', 'jpeg'],
    );
    if (result == null) return;
    setState(() => _busy = true);
    try {
      for (final f in result.files) {
        final bytes = f.bytes;
        if (bytes == null || f.name.isEmpty) continue;
        if (!AttorneyMessagingService.isAllowedAttachmentName(f.name)) continue;
        final att = await AttorneyMessagingService.uploadAttachment(
          messageId: _draftId!,
          fileName: f.name,
          bytes: Uint8List.fromList(bytes),
        );
        _attachments.add(att);
      }
      await AttorneyMessagingService.updateDraft(
        messageId: _draftId!,
        attachments: _attachments,
      );
      if (mounted) setState(() {});
    } on CounselUploadLimitException {
      _toast('File exceeds the 50 MB counsel upload limit.');
    } catch (e) {
      _toast('$e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _runAssist(String action) async {
    setState(() {
      _assistBusy = true;
      _assistResult = null;
    });
    final result = await AttorneyMessagingService.assist(
      action: action,
      subject: _subjectCtrl.text,
      body: _bodyCtrl.text,
      caseId: _recipient?.caseId,
    );
    if (!mounted) return;
    setState(() {
      _assistBusy = false;
      _assistResult = result ??
          'Ryno assist is unavailable right now (AI not configured or disabled).';
    });
  }

  void _toast(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  @override
  Widget build(BuildContext context) {
    return CounselLightSurface(
      child: Scaffold(
        backgroundColor: CounselPalette.canvas,
        appBar: AppBar(
          title: Text(_draftId == null ? 'New Message' : 'Edit Draft'),
          backgroundColor: CounselPalette.surface,
          foregroundColor: CounselPalette.navy,
          elevation: 0,
          actions: [
            TextButton(
              onPressed: _busy ? null : () => Navigator.pop(context),
              child: const Text('Cancel'),
            ),
          ],
        ),
        body: _loading
            ? const Center(child: CircularProgressIndicator())
            : Form(
                key: _formKey,
                child: ListView(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
                  children: [
                    Text('Recipient', style: CounselPalette.caption.copyWith(fontWeight: FontWeight.w700)),
                    const SizedBox(height: 6),
                    DropdownButtonFormField<String>(
                      value: _recipient?.key,
                      items: _clients
                          .map(
                            (c) => DropdownMenuItem(
                              value: c.key,
                              child: Text(c.displayName),
                            ),
                          )
                          .toList(),
                      onChanged: _busy
                          ? null
                          : (v) {
                              final match = _clients.where((c) => c.key == v);
                              setState(() =>
                                  _recipient = match.isEmpty ? null : match.first);
                            },
                      decoration: _fieldDeco('Linked client'),
                      validator: (v) =>
                          v == null || v.isEmpty ? 'Select a client' : null,
                    ),
                    if (_clients.isEmpty)
                      Padding(
                        padding: const EdgeInsets.only(top: 8),
                        child: Text(
                          'No linked clients. Invite a client and wait for acceptance before messaging.',
                          style: CounselPalette.caption.copyWith(color: CounselPalette.danger),
                        ),
                      ),
                    const SizedBox(height: 14),
                    TextFormField(
                      controller: _subjectCtrl,
                      decoration: _fieldDeco('Subject'),
                      validator: (v) =>
                          (v == null || v.trim().isEmpty) ? 'Subject required' : null,
                    ),
                    const SizedBox(height: 12),
                    Row(
                      children: [
                        Expanded(
                          child: DropdownButtonFormField<String>(
                            value: _category,
                            items: kAttorneyMessageCategories
                                .map((c) => DropdownMenuItem(value: c, child: Text(c)))
                                .toList(),
                            onChanged: _busy
                                ? null
                                : (v) => setState(() => _category = v ?? 'General'),
                            decoration: _fieldDeco('Category'),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: DropdownButtonFormField<String>(
                            value: _priority,
                            items: kAttorneyMessagePriorities
                                .map(
                                  (p) => DropdownMenuItem(
                                    value: p,
                                    child: Text(p[0].toUpperCase() + p.substring(1)),
                                  ),
                                )
                                .toList(),
                            onChanged: _busy
                                ? null
                                : (v) => setState(() => _priority = v ?? 'normal'),
                            decoration: _fieldDeco('Priority'),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),
                    TextFormField(
                      controller: _bodyCtrl,
                      minLines: 8,
                      maxLines: 16,
                      decoration: _fieldDeco('Message body'),
                      validator: (v) =>
                          (v == null || v.trim().isEmpty) ? 'Body required' : null,
                    ),
                    const SizedBox(height: 12),
                    Text('Attachments', style: CounselPalette.caption.copyWith(fontWeight: FontWeight.w700)),
                    const SizedBox(height: 6),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: [
                        ..._attachments.map(
                          (a) => InputChip(
                            label: Text(a.name, overflow: TextOverflow.ellipsis),
                            onDeleted: _busy
                                ? null
                                : () => setState(() => _attachments.remove(a)),
                            avatar: Icon(
                              a.isImage
                                  ? Icons.image_outlined
                                  : Icons.insert_drive_file_outlined,
                              size: 18,
                            ),
                          ),
                        ),
                        ActionChip(
                          avatar: const Icon(Icons.attach_file, size: 18),
                          label: const Text('Add file'),
                          onPressed: _busy ? null : _pickFiles,
                        ),
                      ],
                    ),
                    const SizedBox(height: 20),
                    _RynoAssistPanel(
                      busy: _assistBusy,
                      result: _assistResult,
                      onAction: _runAssist,
                      onApplyBody: (text) {
                        setState(() => _bodyCtrl.text = text);
                      },
                    ),
                    const SizedBox(height: 24),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton(
                            onPressed: _busy ? null : _saveDraft,
                            child: const Text('Save Draft'),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: FilledButton(
                            onPressed: _busy || _clients.isEmpty ? null : _send,
                            child: _busy
                                ? const SizedBox(
                                    width: 18,
                                    height: 18,
                                    child: CircularProgressIndicator(strokeWidth: 2),
                                  )
                                : const Text('Send'),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
      ),
    );
  }

  InputDecoration _fieldDeco(String label) {
    return InputDecoration(
      labelText: label,
      filled: true,
      fillColor: Colors.white,
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: CounselPalette.border),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(10),
        borderSide: const BorderSide(color: CounselPalette.border),
      ),
    );
  }
}

class _RynoAssistPanel extends StatelessWidget {
  const _RynoAssistPanel({
    required this.busy,
    required this.result,
    required this.onAction,
    required this.onApplyBody,
  });

  final bool busy;
  final String? result;
  final void Function(String action) onAction;
  final void Function(String text) onApplyBody;

  static const _actions = <(String, String)>[
    ('summarize', 'Summarize'),
    ('plain_language', 'Plain language'),
    ('action_items', 'Action items'),
    ('calendar_tasks', 'Calendar tasks'),
    ('suggest_deadlines', 'Deadlines'),
    ('follow_up_reminder', 'Follow-up'),
  ];

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: CounselPalette.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Icon(Icons.auto_awesome, size: 18, color: CounselPalette.accent),
              const SizedBox(width: 8),
              Text(
                'Ryno assist (optional)',
                style: CounselPalette.body.copyWith(fontWeight: FontWeight.w700),
              ),
              if (busy) ...[
                const SizedBox(width: 10),
                const SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(strokeWidth: 2),
                ),
              ],
            ],
          ),
          const SizedBox(height: 4),
          Text(
            'Attorney-only helpers before send. Disabled gracefully if AI is unavailable.',
            style: CounselPalette.caption,
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: _actions
                .map(
                  (a) => ActionChip(
                    label: Text(a.$2, style: const TextStyle(fontSize: 12)),
                    onPressed: busy ? null : () => onAction(a.$1),
                  ),
                )
                .toList(),
          ),
          if (result != null) ...[
            const SizedBox(height: 10),
            Text(result!, style: CounselPalette.body.copyWith(fontSize: 13)),
            if (result!.length > 40 &&
                !result!.toLowerCase().contains('unavailable')) ...[
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton(
                  onPressed: () => onApplyBody(result!),
                  child: const Text('Replace body with this'),
                ),
              ),
            ],
          ],
        ],
      ),
    );
  }
}
