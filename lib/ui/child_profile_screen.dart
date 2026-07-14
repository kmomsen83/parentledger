import 'dart:async';
import 'dart:io';
import 'dart:ui';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';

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
        body: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Text(
              'Link your workspace to view this profile.',
              textAlign: TextAlign.center,
              style: TextStyle(color: Colors.white.withValues(alpha: 0.9)),
            ),
          ),
        ),
      );
    }

    return StreamBuilder<ChildModel?>(
      stream: ChildService.watchChild(caseId, widget.child.id),
      builder: (context, snapshot) {
        final child = snapshot.data ?? widget.child;

        return Scaffold(
          extendBodyBehindAppBar: true,
          body: Stack(
            children: [
              Positioned.fill(
                child: Image.asset(
                  'lib/design/premium_entry_screen_background.png',
                  fit: BoxFit.cover,
                ),
              ),
              Positioned.fill(
                child: Container(
                  decoration: BoxDecoration(
                    gradient: LinearGradient(
                      begin: Alignment.topCenter,
                      end: Alignment.bottomCenter,
                      colors: [
                        Colors.black.withValues(alpha: 0.35),
                        Colors.black.withValues(alpha: 0.75),
                      ],
                    ),
                  ),
                ),
              ),
              SafeArea(
                child: SingleChildScrollView(
                  physics: const BouncingScrollPhysics(),
                  child: Column(
                    children: [
                      Padding(
                        padding: const EdgeInsets.symmetric(horizontal: 12),
                        child: Row(
                          children: [
                            IconButton(
                              icon: const Icon(Icons.arrow_back_ios_new),
                              onPressed: () => Navigator.pop(context),
                            ),
                            const Spacer(),
                            const Text(
                              'Child Profile',
                              style: TextStyle(
                                fontSize: 18,
                                fontWeight: FontWeight.w800,
                              ),
                            ),
                            const Spacer(),
                            IconButton(
                              icon: const Icon(Icons.edit),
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
                      const SizedBox(height: 10),
                      GestureDetector(
                        onTap: pickPhoto,
                        child: Stack(
                          alignment: Alignment.center,
                          children: [
                            Container(
                              width: 130,
                              height: 130,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                gradient: const LinearGradient(
                                  colors: [
                                    Color(0xff76c3ff),
                                    Color(0xff3d7cff),
                                  ],
                                ),
                                boxShadow: [
                                  BoxShadow(
                                    color: Colors.blue.withValues(alpha: 0.4),
                                    blurRadius: 40,
                                  ),
                                ],
                              ),
                              child: ClipOval(
                                child: localImagePath != null
                                    ? Image.file(
                                        File(localImagePath!),
                                        fit: BoxFit.cover,
                                      )
                                    : child.sharedFamilyPhotoUrl != null &&
                                            child.sharedFamilyPhotoUrl!.isNotEmpty
                                        ? Image.network(
                                            child.sharedFamilyPhotoUrl!,
                                            fit: BoxFit.cover,
                                          )
                                        : Center(
                                            child: Text(
                                              child.name.isNotEmpty
                                                  ? child.name
                                                      .substring(0, 1)
                                                      .toUpperCase()
                                                  : '?',
                                              style: const TextStyle(
                                                fontSize: 50,
                                                fontWeight: FontWeight.w900,
                                              ),
                                            ),
                                          ),
                              ),
                            ),
                            Positioned(
                              bottom: 0,
                              right: 0,
                              child: Container(
                                padding: const EdgeInsets.all(6),
                                decoration: BoxDecoration(
                                  shape: BoxShape.circle,
                                  color: Colors.black87,
                                  border: Border.all(color: Colors.white24),
                                ),
                                child: const Icon(
                                  Icons.edit,
                                  size: 18,
                                ),
                              ),
                            ),
                            if (uploading)
                              Positioned.fill(
                                child: ClipOval(
                                  child: BackdropFilter(
                                    filter: ImageFilter.blur(
                                      sigmaX: 6,
                                      sigmaY: 6,
                                    ),
                                    child: Container(
                                      color: Colors.black38,
                                      child: const Center(
                                        child: CircularProgressIndicator(),
                                      ),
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
                        style: const TextStyle(
                          fontSize: 34,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                      if (child.dob != null)
                        Text(
                          'Age ${_ageFromDob(child.dob)}',
                          style: const TextStyle(
                            color: Colors.white70,
                            fontSize: 15,
                          ),
                        ),
                      const SizedBox(height: 26),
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
                      const SizedBox(height: 120),
                    ],
                  ),
                ),
              ),
            ],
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
    return ClipRRect(
      borderRadius: BorderRadius.circular(22),
      child: BackdropFilter(
        filter: ImageFilter.blur(sigmaX: 14, sigmaY: 14),
        child: Container(
          margin: const EdgeInsets.symmetric(horizontal: 20, vertical: 8),
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            color: Colors.white.withValues(alpha: 0.08),
            borderRadius: BorderRadius.circular(22),
            border: Border.all(
              color: Colors.white.withValues(alpha: 0.14),
            ),
          ),
          child: Row(
            children: [
              Text(
                title,
                style: const TextStyle(
                  color: Colors.white70,
                ),
              ),
              const Spacer(),
              Flexible(
                child: Text(
                  value,
                  textAlign: TextAlign.end,
                  style: const TextStyle(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
