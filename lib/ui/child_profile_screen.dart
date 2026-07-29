import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';

import '../design/design.dart';
import '../models/child_model.dart';
import '../providers/case_context.dart';
import '../services/child_service.dart';
import '../services/child_shared_photo_service.dart';
import '../services/crashlytics_service.dart';
import 'add_edit_child_screen.dart';
import 'widgets/child_photo_action_sheet.dart';
import 'widgets/pick_child_image_helper.dart';

/// Display optional Firestore text fields — empty/null → [emptyLabel].
String _fieldOrLabel(String? value, {required String emptyLabel}) {
  final t = value?.trim();
  if (t == null || t.isEmpty) return emptyLabel;
  return t;
}

class ChildProfileScreen extends StatefulWidget {
  final ChildModel child;

  const ChildProfileScreen({
    super.key,
    required this.child,
  });

  @override
  State<ChildProfileScreen> createState() => _ChildProfileScreenState();
}

class _ChildProfileScreenState extends State<ChildProfileScreen> {
  bool uploading = false;
  String? localImagePath;

  static int _ageFromDob(DateTime? dob) {
    if (dob == null) return 0;
    final now = DateTime.now();
    var age = now.year - dob.year;
    if (now.month < dob.month ||
        (now.month == dob.month && now.day < dob.day)) {
      age--;
    }
    return age;
  }

  /// Opens camera / library / remove. Shared family photo on the child document.
  Future<void> pickPhoto() async {
    final caseId = context.read<CaseContext>().caseId;
    if (caseId == null) return;

    final sheetContext = context;
    final fresh = await ChildService.watchChild(caseId, widget.child.id).first;
    if (!sheetContext.mounted) return;
    final hasPhoto = (fresh?.sharedFamilyPhotoUrl ?? '').trim().isNotEmpty;

    if (!sheetContext.mounted) return;
    final choice = await showChildPhotoActionSheet(
      sheetContext,
      hasExistingPhoto: hasPhoto,
    );
    if (!sheetContext.mounted || choice == null) return;

    if (choice == ChildPhotoSheetResult.removePhoto) {
      await _removePhoto(caseId, fresh ?? widget.child);
      return;
    }

    final source = choice == ChildPhotoSheetResult.takePhoto
        ? ImageSource.camera
        : ImageSource.gallery;
    await _uploadPicked(caseId, source);
  }

  Future<void> _removePhoto(String caseId, ChildModel model) async {
    setState(() => uploading = true);
    try {
      await ChildSharedPhotoService.removeSharedPhotos(
        caseId: caseId,
        childId: model.id,
        childPhotoUrl: model.childPhotoUrl,
        legacyPhotoUrl: model.photoUrl,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Photo removed')),
      );
    } catch (e, st) {
      await CrashlyticsService.recordError(
        e,
        st,
        reason: 'child_profile_photo_remove',
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not remove photo: $e')),
        );
      }
    } finally {
      if (mounted) setState(() => uploading = false);
    }
  }

  Future<void> _uploadPicked(String caseId, ImageSource source) async {
    File? prepared;
    try {
      prepared = await pickAndPrepareChildPhotoFile(source);
    } catch (e, st) {
      if (kDebugMode) {
        debugPrint('[ChildProfile] pick/prepare failed: $e\n$st');
      }
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Could not read that image. Try another photo or take a new picture.',
          ),
        ),
      );
      return;
    }

    if (prepared == null || !mounted) return;

    final pickedFile = prepared;
    setState(() {
      uploading = true;
      localImagePath = pickedFile.path;
    });

    try {
      await ChildSharedPhotoService.uploadProfileJpeg(
        caseId: caseId,
        childId: widget.child.id,
        sourceFile: pickedFile,
      ).timeout(
        const Duration(seconds: 45),
        onTimeout: () {
          throw TimeoutException('child_photo_upload', const Duration(seconds: 45));
        },
      );
      if (!mounted) return;
      setState(() => localImagePath = null);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Photo updated — your co-parent can see it on this child’s profile.',
          ),
        ),
      );
    } on TimeoutException catch (e, st) {
      await CrashlyticsService.recordError(
        e,
        st,
        reason: 'child_profile_photo_timeout',
      );
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Upload is taking too long. Check your connection and try again.',
            ),
          ),
        );
      }
    } catch (e, st) {
      final silent = e.toString().toLowerCase().contains('cancel');
      if (!silent) {
        await CrashlyticsService.recordError(
          e,
          st,
          reason: 'child_profile_photo_upload',
        );
      }
      if (!silent && mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Photo upload failed. Please try again.'),
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() => uploading = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final caseId = context.watch<CaseContext>().caseId;

    if (caseId == null) {
      return Scaffold(
        backgroundColor: PLDesign.background,
        body: Container(
          decoration: PLDesign.screenGradient,
          child: Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Text(
                'Link your workspace to view this profile.',
                textAlign: TextAlign.center,
                style: PLDesign.body,
              ),
            ),
          ),
        ),
      );
    }

    return StreamBuilder<ChildModel?>(
      stream: ChildService.watchChild(caseId, widget.child.id),
      builder: (context, snapshot) {
        final child = snapshot.data ?? widget.child;
        final photoUrl = child.sharedFamilyPhotoUrl?.trim() ?? '';
        final hasPhoto = localImagePath != null || photoUrl.isNotEmpty;

        return Scaffold(
          backgroundColor: PLDesign.background,
          body: Container(
            decoration: PLDesign.screenGradient,
            child: SafeArea(
              child: Column(
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(8, 4, 8, 8),
                    child: Row(
                      children: [
                        IconButton(
                          onPressed: () => Navigator.pop(context),
                          icon: const Icon(
                            Icons.arrow_back_ios_new_rounded,
                            color: Colors.white70,
                          ),
                        ),
                        const Expanded(
                          child: Text(
                            'Child Profile',
                            style: PLDesign.pageTitle,
                          ),
                        ),
                        IconButton(
                          tooltip: 'Edit',
                          icon: const Icon(Icons.edit_outlined,
                              color: Colors.white70),
                          onPressed: () async {
                            await Navigator.push<void>(
                              context,
                              MaterialPageRoute<void>(
                                builder: (_) =>
                                    AddEditChildScreen(initialChild: child),
                              ),
                            );
                          },
                        ),
                      ],
                    ),
                  ),
                  Expanded(
                    child: SingleChildScrollView(
                      physics: const BouncingScrollPhysics(),
                      padding: const EdgeInsets.fromLTRB(22, 8, 22, 32),
                      child: Column(
                        children: [
                          GestureDetector(
                            onTap: pickPhoto,
                            child: Stack(
                              alignment: Alignment.center,
                              children: [
                                CircleAvatar(
                                  radius: 56,
                                  backgroundColor: PLDesign.surface,
                                  backgroundImage: localImagePath != null
                                      ? FileImage(File(localImagePath!))
                                      : (hasPhoto
                                          ? NetworkImage(photoUrl)
                                              as ImageProvider
                                          : null),
                                  child: !hasPhoto
                                      ? Text(
                                          child.name.isNotEmpty
                                              ? child.name
                                                  .substring(0, 1)
                                                  .toUpperCase()
                                              : '?',
                                          style: PLDesign.pageTitle.copyWith(
                                            fontSize: 36,
                                          ),
                                        )
                                      : null,
                                ),
                                Positioned(
                                  bottom: 2,
                                  right: 2,
                                  child: Container(
                                    padding: const EdgeInsets.all(6),
                                    decoration: BoxDecoration(
                                      shape: BoxShape.circle,
                                      color: PLDesign.card,
                                      border: Border.all(
                                        color: PLDesign.border,
                                      ),
                                    ),
                                    child: const Icon(
                                      Icons.camera_alt_outlined,
                                      size: 16,
                                      color: Colors.white70,
                                    ),
                                  ),
                                ),
                                if (uploading)
                                  Positioned.fill(
                                    child: CircleAvatar(
                                      backgroundColor:
                                          Colors.black.withValues(alpha: 0.45),
                                      child: const SizedBox(
                                        width: 28,
                                        height: 28,
                                        child: CircularProgressIndicator(
                                          strokeWidth: 2,
                                          color: PLDesign.primary,
                                        ),
                                      ),
                                    ),
                                  ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 16),
                          Text(
                            child.name,
                            style: PLDesign.pageTitle.copyWith(fontSize: 26),
                            textAlign: TextAlign.center,
                          ),
                          if (child.dob != null) ...[
                            const SizedBox(height: 4),
                            Text(
                              'Age ${_ageFromDob(child.dob)}'
                              '${child.gender.trim().isNotEmpty ? ' · ${child.gender}' : ''}',
                              style: PLDesign.caption,
                            ),
                          ],
                          const SizedBox(height: 22),
                          _InfoCard(
                            title: 'School',
                            value: _fieldOrLabel(child.school,
                                emptyLabel: 'Not added'),
                          ),
                          _InfoCard(
                            title: 'Grade',
                            value: _fieldOrLabel(child.grade,
                                emptyLabel: 'Not added'),
                          ),
                          _InfoCard(
                            title: 'Activities',
                            value: _fieldOrLabel(child.activities,
                                emptyLabel: 'Not added'),
                          ),
                          _InfoCard(
                            title: 'Medical Notes',
                            value: _fieldOrLabel(child.medicalNotes,
                                emptyLabel: 'None'),
                          ),
                          _InfoCard(
                            title: 'Allergies',
                            value: _fieldOrLabel(child.allergies,
                                emptyLabel: 'None listed'),
                          ),
                          _InfoCard(
                            title: 'Medications',
                            value: _fieldOrLabel(child.medications,
                                emptyLabel: 'None listed'),
                          ),
                          _InfoCard(
                            title: 'Pediatrician',
                            value: _fieldOrLabel(child.pediatrician,
                                emptyLabel: 'Not added'),
                          ),
                          _InfoCard(
                            title: 'Insurance',
                            value: _fieldOrLabel(child.insuranceInfo,
                                emptyLabel: 'Not added'),
                          ),
                          _InfoCard(
                            title: 'Emergency contacts',
                            value: _fieldOrLabel(child.emergencyContacts,
                                emptyLabel: 'Not added'),
                          ),
                          _InfoCard(
                            title: 'School contact',
                            value: _fieldOrLabel(child.schoolContact,
                                emptyLabel: 'Not added'),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}

class _InfoCard extends StatelessWidget {
  final String title;
  final String value;

  const _InfoCard({
    required this.title,
    required this.value,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      decoration: BoxDecoration(
        color: PLDesign.card,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: PLDesign.border),
      ),
      child: Row(
        children: [
          Text(title, style: PLDesign.caption),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              value,
              textAlign: TextAlign.end,
              style: PLDesign.body.copyWith(fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );
  }
}
