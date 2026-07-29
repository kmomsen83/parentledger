import 'dart:typed_data';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:parentledger/l10n/context_l10n.dart';
import 'package:file_picker/file_picker.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:intl/intl.dart';

import '../design/design.dart';
import '../models/case_document_category.dart';
import '../providers/case_context.dart';
import '../services/attorney_case_access_service.dart';
import '../services/case_document_service.dart';
import '../services/case_switcher_service.dart';
import '../services/counsel_access_policy.dart';
import 'attorney/counsel_light_theme.dart';

/// Shared case document library with attorney upload support.
///
/// Pass [caseId] when opening from the attorney portal so the correct matter is used.
class DocumentsLibraryScreen extends StatefulWidget {
  const DocumentsLibraryScreen({
    super.key,
    this.caseId,
    this.embedInParent = false,
  });

  /// When set (e.g. attorney dashboard), overrides [CaseContext.caseId].
  final String? caseId;

  /// Nested under counsel [ClientCaseScreen] tabs (toolbar row instead of app bar).
  final bool embedInParent;

  @override
  State<DocumentsLibraryScreen> createState() => _DocumentsLibraryScreenState();
}

class _DocumentsLibraryScreenState extends State<DocumentsLibraryScreen> {
  bool _uploading = false;
  Map<String, String> _nameCache = {};

  /// Matter for this library. Counsel never falls back to primary `users.caseId`
  /// (stale / wrong client); only explicit prop or [CaseSwitcherService].
  String? _effectiveCaseId(BuildContext context) {
    final v = widget.caseId?.trim();
    if (v != null && v.isNotEmpty) return v;

    final session = context.watch<CaseContext>();
    if (session.isAttorney) {
      final switched =
          context.watch<CaseSwitcherService>().selectedCaseId?.trim();
      if (switched != null && switched.isNotEmpty) return switched;
      return null;
    }
    return session.caseId;
  }

  Future<String?> _clientMatterLabel(String caseId) async {
    try {
      final snap = await FirebaseFirestore.instance.collection('cases').doc(caseId).get();
      final d = snap.data();
      if (d == null) return null;
      for (final key in ['caseName', 'title', 'name', 'matterTitle']) {
        final v = (d[key] ?? '').toString().trim();
        if (v.isNotEmpty) return v;
      }
    } catch (_) {}
    return null;
  }

  Future<void> _ensureNameCache(Iterable<String> uids) async {
    final missing = uids.where((u) => !_nameCache.containsKey(u)).toSet();
    if (missing.isEmpty) return;
    final next = await CaseDocumentService.loadUploaderNames(missing);
    if (mounted) setState(() => _nameCache = {..._nameCache, ...next});
  }

  Future<void> _uploadFlow(BuildContext context, String caseId) async {
    final titleCtrl = TextEditingController();
    final notesCtrl = TextEditingController();
    try {
      final session = context.read<CaseContext>();
      final uid = FirebaseAuth.instance.currentUser?.uid;
      if (session.isAttorney) {
        if (uid == null || uid.isEmpty) return;
        final linked = await AttorneyCaseAccessService.attorneyHasAccess(
          attorneyUid: uid,
          caseId: caseId,
        );
        if (!linked) {
          if (context.mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(
                content: Text(
                  'You can only upload to a client matter you are linked to.',
                ),
              ),
            );
          }
          return;
        }
      }

      final categoryHolder = <CaseDocumentCategory>[CaseDocumentCategory.evidence];
      final matterLabel =
          session.isAttorney ? await _clientMatterLabel(caseId) : null;
      if (!context.mounted) return;
      // Attorney portal is wrapped in [CounselLightSurface] (light navy text).
      // A dark PLDesign dialog there made category labels/radios near-invisible.
      final counselUi = session.isAttorney;

      final metaOk = await showDialog<bool>(
        context: context,
        builder: (ctx) {
          final dialogChild = StatefulBuilder(
            builder: (ctx, setLocal) {
              final selected = categoryHolder[0];
              return AlertDialog(
                backgroundColor:
                    counselUi ? CounselPalette.surface : PLDesign.surface,
                title: Text(
                  'Upload document',
                  style: counselUi
                      ? CounselPalette.sectionTitle
                      : PLDesign.sectionTitle,
                ),
                content: SingleChildScrollView(
                  child: SizedBox(
                    width: 420,
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        if (session.isAttorney) ...[
                          Text(
                            matterLabel != null && matterLabel.isNotEmpty
                                ? 'Saves only to this client: $matterLabel'
                                : 'Saves only to this linked client matter',
                            style: CounselPalette.caption.copyWith(
                              color: CounselPalette.accent,
                              height: 1.35,
                            ),
                          ),
                          const SizedBox(height: 14),
                        ],
                        Text(
                          'Document type',
                          style: counselUi
                              ? CounselPalette.body.copyWith(
                                  fontWeight: FontWeight.w700,
                                )
                              : PLDesign.body.copyWith(
                                  color: PLDesign.textPrimary,
                                  fontWeight: FontWeight.w700,
                                ),
                        ),
                        const SizedBox(height: 6),
                        RadioGroup<CaseDocumentCategory>(
                          groupValue: selected,
                          onChanged: (v) {
                            if (v != null) {
                              setLocal(() => categoryHolder[0] = v);
                            }
                          },
                          child: Column(
                            children: CaseDocumentCategory.values.map((c) {
                              final isSelected = c == selected;
                              return Padding(
                                padding: const EdgeInsets.only(bottom: 8),
                                child: RadioListTile<CaseDocumentCategory>(
                                  value: c,
                                  dense: true,
                                  selected: isSelected,
                                  activeColor: counselUi
                                      ? CounselPalette.accent
                                      : PLDesign.primary,
                                  fillColor: WidgetStateProperty.resolveWith(
                                    (states) {
                                      if (states
                                          .contains(WidgetState.selected)) {
                                        return counselUi
                                            ? CounselPalette.accent
                                            : PLDesign.primary;
                                      }
                                      return counselUi
                                          ? CounselPalette.muted
                                          : PLDesign.textMuted;
                                    },
                                  ),
                                  title: Text(
                                    c.label,
                                    style: TextStyle(
                                      color: counselUi
                                          ? CounselPalette.navy
                                          : PLDesign.textPrimary,
                                      fontWeight: isSelected
                                          ? FontWeight.w700
                                          : FontWeight.w500,
                                    ),
                                  ),
                                  shape: RoundedRectangleBorder(
                                    borderRadius: BorderRadius.circular(10),
                                    side: BorderSide(
                                      color: isSelected
                                          ? (counselUi
                                              ? CounselPalette.accent
                                              : PLDesign.primary)
                                          : (counselUi
                                              ? CounselPalette.border
                                              : PLDesign.border),
                                    ),
                                  ),
                                  tileColor: isSelected
                                      ? (counselUi
                                          ? const Color(0xffeff6ff)
                                          : PLDesign.primary
                                              .withValues(alpha: 0.12))
                                      : (counselUi
                                          ? CounselPalette.canvas
                                          : PLDesign.card),
                                ),
                              );
                            }).toList(),
                          ),
                        ),
                        const SizedBox(height: 14),
                        TextField(
                          controller: titleCtrl,
                          style: TextStyle(
                            color: counselUi
                                ? CounselPalette.navy
                                : Colors.white,
                          ),
                          decoration: InputDecoration(
                            labelText: 'Title',
                            hintText:
                                'e.g. Temporary custody order — Aug 2026',
                            labelStyle: counselUi
                                ? null
                                : TextStyle(
                                    color: Colors.white.withValues(alpha: 0.7),
                                  ),
                            hintStyle: counselUi
                                ? null
                                : TextStyle(
                                    color:
                                        Colors.white.withValues(alpha: 0.35),
                                  ),
                            enabledBorder: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(12),
                              borderSide: BorderSide(
                                color: counselUi
                                    ? CounselPalette.border
                                    : PLDesign.border,
                              ),
                            ),
                            focusedBorder: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(12),
                              borderSide: BorderSide(
                                color: counselUi
                                    ? CounselPalette.accent
                                    : PLDesign.primary,
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(height: 14),
                        TextField(
                          controller: notesCtrl,
                          maxLines: 3,
                          style: TextStyle(
                            color: counselUi
                                ? CounselPalette.navy
                                : Colors.white,
                          ),
                          decoration: InputDecoration(
                            labelText: 'Notes (optional)',
                            alignLabelWithHint: true,
                            labelStyle: counselUi
                                ? null
                                : TextStyle(
                                    color: Colors.white.withValues(alpha: 0.7),
                                  ),
                            enabledBorder: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(12),
                              borderSide: BorderSide(
                                color: counselUi
                                    ? CounselPalette.border
                                    : PLDesign.border,
                              ),
                            ),
                            focusedBorder: OutlineInputBorder(
                              borderRadius: BorderRadius.circular(12),
                              borderSide: BorderSide(
                                color: counselUi
                                    ? CounselPalette.accent
                                    : PLDesign.primary,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
                actions: [
                  TextButton(
                    onPressed: () => Navigator.pop(ctx, false),
                    child: const Text('Cancel'),
                  ),
                  FilledButton(
                    onPressed: () => Navigator.pop(ctx, true),
                    child: const Text('Choose file'),
                  ),
                ],
              );
            },
          );
          // Dialogs inherit the opening route's theme; counsel routes use light
          // institutional chrome so radios/labels stay high-contrast.
          if (!counselUi) return dialogChild;
          return Theme(data: counselLightTheme(), child: dialogChild);
        },
      );
      if (metaOk != true || !context.mounted) return;

      final title = titleCtrl.text.trim();
      if (title.isEmpty) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Add a title for this document.')),
        );
        return;
      }

      final result = await FilePicker.platform.pickFiles(
        type: FileType.custom,
        allowedExtensions: ['pdf', 'jpg', 'jpeg', 'png', 'heic', 'webp'],
        withData: true,
      );
      if (!context.mounted) return;
      if (result == null || result.files.isEmpty) return;
      final f = result.files.single;
      final name = f.name;
      // Web has no filesystem path; [withData: true] loads bytes on all platforms.
      final Uint8List? bytes = f.bytes;
      if (bytes == null || bytes.isEmpty) {
        if (context.mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text('Could not read that file. Try another document.'),
            ),
          );
        }
        return;
      }

      if (session.isAttorney) {
        if (CounselAccessPolicy.fileExceedsAttorneyLimit(bytes.length)) {
          if (context.mounted) {
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text('That file is too large to upload.')),
            );
          }
          return;
        }
      }

      setState(() => _uploading = true);
      try {
        await CaseDocumentService.uploadDocument(
          caseId: caseId,
          bytes: bytes,
          fileName: name,
          category: categoryHolder[0],
          title: title,
          notes: notesCtrl.text.trim().isEmpty ? null : notesCtrl.text.trim(),
        );
        if (context.mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(context.tTone('documentUploaded'))),
          );
        }
      } catch (e) {
        if (context.mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(
                e is CounselUploadLimitException
                    ? 'That file is too large to upload.'
                    : e is CounselCaseAccessException
                        ? 'You can only upload to a client matter you are linked to.'
                        : 'Upload failed: $e',
              ),
            ),
          );
        }
      } finally {
        if (mounted) setState(() => _uploading = false);
      }
    } finally {
      titleCtrl.dispose();
      notesCtrl.dispose();
    }
  }

  Future<void> _openUrl(String url) async {
    final u = Uri.tryParse(url);
    if (u == null) return;
    await launchUrl(u, mode: LaunchMode.externalApplication);
  }

  String _categoryLabel(Map<String, dynamic> d) {
    final raw = d['category'] ?? d['type'];
    return CaseDocumentCategory.fromFirestore(raw).label;
  }

  bool _isCourtOrder(Map<String, dynamic> d) =>
      CaseDocumentCategory.fromFirestore(d['category'] ?? d['type']).isCourtOrder;

  String _displayTitle(Map<String, dynamic> d) {
    final t = (d['title'] ?? '').toString().trim();
    if (t.isNotEmpty) return t;
    return (d['fileName'] ?? 'Document').toString();
  }

  String _uploaderLabel(String uid, Map<String, dynamic>? userRoleHint) {
    final name = _nameCache[uid] ?? '…';
    final role = (userRoleHint?['uploaderRole'] ?? '').toString();
    final isAttorney = role == 'attorney';
    final short =
        role.isEmpty ? '' : (isAttorney ? 'Attorney' : 'Parent');
    if (short.isEmpty) return name;
    return '$name · $short';
  }

  Future<void> _maybeSupersedeOrRemove(
    BuildContext context, {
    required String caseId,
    required String docId,
    required Map<String, dynamic> data,
    required bool isOwner,
  }) async {
    if (!isOwner) return;
    final action = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: PLDesign.surface,
      builder: (ctx) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.history_toggle_off_rounded),
              title: const Text('Mark as superseded'),
              subtitle: const Text('Keeps the file for audit; flag as replaced'),
              onTap: () => Navigator.pop(ctx, 'supersede'),
            ),
            ListTile(
              leading: Icon(Icons.delete_outline_rounded, color: PLDesign.danger),
              title: Text('Remove from library', style: TextStyle(color: PLDesign.danger)),
              subtitle: const Text('Soft-delete for your account; record retained'),
              onTap: () => Navigator.pop(ctx, 'delete'),
            ),
          ],
        ),
      ),
    );
    if (action == null || !context.mounted) return;

    try {
      if (action == 'supersede') {
        await CaseDocumentService.markSuperseded(caseId: caseId, documentId: docId);
        if (context.mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Marked as superseded.')),
          );
        }
      } else {
        await CaseDocumentService.markDeleted(caseId: caseId, documentId: docId);
        if (context.mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Document removed from library.')),
          );
        }
      }
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('$e')),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final caseId = _effectiveCaseId(context);
    final df = DateFormat.yMMMd().add_jm();
    final myUid = FirebaseAuth.instance.currentUser?.uid ?? '';

    final appBar = widget.embedInParent
        ? null
        : AppBar(
            title: Text(context.tTone('caseDocuments')),
            backgroundColor: PLDesign.surface,
            foregroundColor: PLDesign.textPrimary,
            elevation: 0,
            actions: [
              if (_uploading)
                const Center(
                  child: Padding(
                    padding: EdgeInsets.only(right: 16),
                    child: SizedBox(
                      width: 22,
                      height: 22,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                  ),
                )
              else
                IconButton(
                  tooltip: 'Upload',
                  icon: const Icon(Icons.cloud_upload_outlined),
                  onPressed:
                      caseId == null ? null : () => _uploadFlow(context, caseId),
                ),
            ],
          );

    final isAttorney = context.watch<CaseContext>().isAttorney;
    Widget bodyCore = caseId == null
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(
                  isAttorney
                      ? 'Open a client matter to view and upload documents. '
                          'Uploads only go to that client.'
                      : 'No case linked. Complete setup to manage documents.',
                  style: PLDesign.body.copyWith(height: 1.4),
                  textAlign: TextAlign.center,
                ),
              ),
            )
          : StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
              stream: CaseDocumentService.watchDocuments(caseId),
              builder: (context, snap) {
                if (snap.hasError) {
                  return Center(
                    child: Text(
                      '${snap.error}',
                      style: PLDesign.body.copyWith(color: PLDesign.danger),
                    ),
                  );
                }
                if (snap.connectionState == ConnectionState.waiting && !snap.hasData) {
                  return const Center(child: CircularProgressIndicator());
                }
                final rawDocs = snap.data?.docs ?? [];
                final docs = rawDocs.where((doc) {
                  final del = doc.data()['deleted'];
                  return del != true;
                }).toList();

                final uploaderIds = docs.map((e) => (e.data()['uploadedBy'] ?? '').toString()).where((s) => s.isNotEmpty);
                WidgetsBinding.instance.addPostFrameCallback((_) {
                  _ensureNameCache(uploaderIds);
                });

                if (docs.isEmpty) {
                  return Center(
                    child: Padding(
                      padding: const EdgeInsets.all(32),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Icon(Icons.folder_open_rounded, size: 56, color: PLDesign.textMuted),
                          const SizedBox(height: 16),
                          Text(
                            'No documents yet',
                            style: PLDesign.sectionTitle.copyWith(fontSize: 18),
                          ),
                          const SizedBox(height: 8),
                          Text(
                            'Upload court orders, filings, agreements, or evidence. '
                            'Documents are locked after upload — only lifecycle flags can change.',
                            style: PLDesign.caption.copyWith(height: 1.35),
                            textAlign: TextAlign.center,
                          ),
                          const SizedBox(height: 24),
                          FilledButton.icon(
                            onPressed: () => _uploadFlow(context, caseId),
                            icon: const Icon(Icons.add),
                            label: Text(context.tTone('uploadDocument')),
                          ),
                        ],
                      ),
                    ),
                  );
                }

                return ListView.separated(
                  padding: const EdgeInsets.all(20),
                  itemCount: docs.length,
                  separatorBuilder: (_, __) => const SizedBox(height: 12),
                  itemBuilder: (context, i) {
                    final doc = docs[i];
                    final d = doc.data();
                    final id = doc.id;
                    final url = (d['fileUrl'] ?? '').toString();
                    final uploadedBy = (d['uploadedBy'] ?? '').toString();
                    final uploaded = d['uploadedAt'] ?? d['createdAt'];
                    String when = '—';
                    if (uploaded is Timestamp) {
                      when = df.format(uploaded.toDate());
                    }
                    final court = _isCourtOrder(d);
                    final superseded = d['superseded'] == true;
                    final notes = (d['notes'] ?? '').toString().trim();
                    final isOwner = uploadedBy.isNotEmpty && uploadedBy == myUid;

                    final borderColor = court
                        ? const Color(0xfff59e0b)
                        : PLDesign.border;

                    return Material(
                      color: PLDesign.card,
                      borderRadius: BorderRadius.circular(16),
                      child: Container(
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(
                            color: superseded ? PLDesign.textMuted : borderColor,
                            width: court ? 1.6 : 1,
                          ),
                        ),
                        child: Padding(
                          padding: const EdgeInsets.all(14),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  CircleAvatar(
                                    backgroundColor: court
                                        ? const Color(0xfff59e0b).withValues(alpha: 0.2)
                                        : PLDesign.primary.withValues(alpha: 0.15),
                                    child: Icon(
                                      court ? Icons.account_balance_rounded : Icons.description_rounded,
                                      color: court ? const Color(0xfff59e0b) : PLDesign.primary,
                                      size: 22,
                                    ),
                                  ),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          _displayTitle(d),
                                          style: PLDesign.body.copyWith(
                                            fontWeight: FontWeight.w700,
                                            decoration: superseded
                                                ? TextDecoration.lineThrough
                                                : null,
                                          ),
                                        ),
                                        const SizedBox(height: 8),
                                        Wrap(
                                          spacing: 8,
                                          runSpacing: 6,
                                          crossAxisAlignment: WrapCrossAlignment.center,
                                          children: [
                                            Container(
                                              padding: const EdgeInsets.symmetric(
                                                horizontal: 10,
                                                vertical: 4,
                                              ),
                                              decoration: BoxDecoration(
                                                color: PLDesign.surface,
                                                borderRadius: BorderRadius.circular(999),
                                                border: Border.all(color: PLDesign.border),
                                              ),
                                              child: Text(
                                                _categoryLabel(d),
                                                style: PLDesign.caption.copyWith(
                                                  fontWeight: FontWeight.w700,
                                                ),
                                              ),
                                            ),
                                            if (court)
                                              Container(
                                                padding: const EdgeInsets.symmetric(
                                                  horizontal: 10,
                                                  vertical: 4,
                                                ),
                                                decoration: BoxDecoration(
                                                  color: const Color(0xfff59e0b).withValues(alpha: 0.15),
                                                  borderRadius: BorderRadius.circular(999),
                                                ),
                                                child: Text(
                                                  'Court-related',
                                                  style: PLDesign.caption.copyWith(
                                                    color: const Color(0xfff59e0b),
                                                    fontWeight: FontWeight.w800,
                                                  ),
                                                ),
                                              ),
                                            if (superseded)
                                              Container(
                                                padding: const EdgeInsets.symmetric(
                                                  horizontal: 10,
                                                  vertical: 4,
                                                ),
                                                decoration: BoxDecoration(
                                                  color: PLDesign.textMuted.withValues(alpha: 0.12),
                                                  borderRadius: BorderRadius.circular(999),
                                                ),
                                                child: Text(
                                                  'Superseded',
                                                  style: PLDesign.caption.copyWith(
                                                    fontWeight: FontWeight.w700,
                                                  ),
                                                ),
                                              ),
                                          ],
                                        ),
                                        const SizedBox(height: 6),
                                        Text(
                                          'Uploaded by ${_uploaderLabel(uploadedBy, d)}',
                                          style: PLDesign.caption.copyWith(color: PLDesign.textMuted),
                                        ),
                                        Text(
                                          when,
                                          style: PLDesign.caption.copyWith(color: PLDesign.textMuted),
                                        ),
                                        if (notes.isNotEmpty) ...[
                                          const SizedBox(height: 8),
                                          Text(
                                            notes,
                                            style: PLDesign.caption.copyWith(height: 1.35),
                                          ),
                                        ],
                                      ],
                                    ),
                                  ),
                                  if (isOwner)
                                    IconButton(
                                      tooltip: 'Lifecycle',
                                      icon: const Icon(Icons.more_vert_rounded),
                                      onPressed: superseded
                                          ? null
                                          : () => _maybeSupersedeOrRemove(
                                                context,
                                                caseId: caseId,
                                                docId: id,
                                                data: d,
                                                isOwner: isOwner,
                                              ),
                                    ),
                                ],
                              ),
                              const SizedBox(height: 12),
                              Row(
                                children: [
                                  Expanded(
                                    child: OutlinedButton.icon(
                                      onPressed: url.isEmpty ? null : () => _openUrl(url),
                                      icon: const Icon(Icons.visibility_rounded, size: 18),
                                      label: const Text('View'),
                                    ),
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: FilledButton.icon(
                                      onPressed: url.isEmpty ? null : () => _openUrl(url),
                                      icon: const Icon(Icons.download_rounded, size: 18),
                                      label: const Text('Download'),
                                      style: FilledButton.styleFrom(
                                        backgroundColor: PLDesign.primary,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),
                    );
                  },
                );
              },
            );

    final body = widget.embedInParent && caseId != null
        ? Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Material(
                color: PLDesign.surface,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(12, 6, 8, 6),
                  child: Row(
                    children: [
                      Expanded(
                        child: Text(
                          context.tTone('caseDocuments'),
                          style: PLDesign.sectionTitle.copyWith(fontSize: 16),
                        ),
                      ),
                      if (_uploading)
                        const SizedBox(
                          width: 22,
                          height: 22,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      else
                        IconButton(
                          tooltip: 'Upload',
                          icon: const Icon(Icons.cloud_upload_outlined),
                          onPressed: () => _uploadFlow(context, caseId),
                        ),
                    ],
                  ),
                ),
              ),
              Expanded(child: bodyCore),
            ],
          )
        : bodyCore;

    return Scaffold(
      primary: !widget.embedInParent,
      backgroundColor: PLDesign.background,
      appBar: appBar,
      body: body,
    );
  }
}
