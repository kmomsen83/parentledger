import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:provider/provider.dart';

import '../providers/case_context.dart';
import '../services/child_service.dart';
import '../services/child_shared_photo_service.dart';
import '../models/child_model.dart';
import '../design/design.dart';
import 'children_list_screen.dart';
import 'widgets/child_photo_action_sheet.dart';
import 'widgets/pick_child_image_helper.dart';

class AddEditChildScreen extends StatefulWidget {
  final ChildModel? initialChild;

  const AddEditChildScreen({super.key, this.initialChild});

  bool get isEditing => initialChild != null;

  @override
  State<AddEditChildScreen> createState() => _AddEditChildScreenState();
}

class _AddEditChildScreenState extends State<AddEditChildScreen> {
  final nameController = TextEditingController();
  final notesController = TextEditingController();
  final schoolController = TextEditingController();
  final gradeController = TextEditingController();
  final activitiesController = TextEditingController();
  final allergiesController = TextEditingController();
  final medicationsController = TextEditingController();
  final pediatricianController = TextEditingController();
  final insuranceController = TextEditingController();
  final emergencyController = TextEditingController();
  final schoolContactController = TextEditingController();

  DateTime? dob;
  String gender = 'Male';
  bool saving = false;
  bool _photoBusy = false;
  double _photoProgress = 0;

  @override
  void initState() {
    super.initState();

    if (widget.isEditing) {
      final c = widget.initialChild!;
      nameController.text = c.name;
      notesController.text = c.medicalNotes?.trim() ?? '';
      schoolController.text = c.school?.trim() ?? '';
      gradeController.text = c.grade?.trim() ?? '';
      activitiesController.text = c.activities?.trim() ?? '';
      allergiesController.text = c.allergies?.trim() ?? '';
      medicationsController.text = c.medications?.trim() ?? '';
      pediatricianController.text = c.pediatrician?.trim() ?? '';
      insuranceController.text = c.insuranceInfo?.trim() ?? '';
      emergencyController.text = c.emergencyContacts?.trim() ?? '';
      schoolContactController.text = c.schoolContact?.trim() ?? '';
      dob = c.dob;
      gender = c.gender;
    }
  }

  @override
  void dispose() {
    nameController.dispose();
    notesController.dispose();
    schoolController.dispose();
    gradeController.dispose();
    activitiesController.dispose();
    allergiesController.dispose();
    medicationsController.dispose();
    pediatricianController.dispose();
    insuranceController.dispose();
    emergencyController.dispose();
    schoolContactController.dispose();
    super.dispose();
  }

  bool get isValid => nameController.text.trim().isNotEmpty && dob != null;

  Future<void> _pickChildPhoto() async {
    if (!widget.isEditing) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Save this child first, then add a family photo anyone in the workspace can see.',
          ),
        ),
      );
      return;
    }

    final caseId = context.read<CaseContext>().caseId;
    if (caseId == null) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('No workspace linked.')),
      );
      return;
    }

    final childId = widget.initialChild!.id;
    final sheetContext = context;
    final fresh = await ChildService.watchChild(caseId, childId).first;
    if (!sheetContext.mounted) return;
    final hasPhoto = (fresh?.sharedFamilyPhotoUrl ?? '').trim().isNotEmpty;

    if (!sheetContext.mounted) return;
    final choice = await showChildPhotoActionSheet(
      sheetContext,
      hasExistingPhoto: hasPhoto,
    );
    if (!sheetContext.mounted || choice == null) return;

    if (choice == ChildPhotoSheetResult.removePhoto) {
      await _removeSharedPhoto(caseId, fresh ?? widget.initialChild!);
      return;
    }

    final source = choice == ChildPhotoSheetResult.takePhoto
        ? ImageSource.camera
        : ImageSource.gallery;
    await _uploadSharedPhoto(caseId, childId, source);
  }

  Future<void> _removeSharedPhoto(String caseId, ChildModel model) async {
    setState(() {
      _photoBusy = true;
      _photoProgress = 0;
    });
    try {
      await ChildSharedPhotoService.removeSharedPhotos(
        caseId: caseId,
        childId: model.id,
        childPhotoUrl: model.childPhotoUrl,
        legacyPhotoUrl: model.photoUrl,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Photo removed from this child profile.')),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not remove photo: $e')),
      );
    } finally {
      if (mounted) {
        setState(() {
          _photoBusy = false;
          _photoProgress = 0;
        });
      }
    }
  }

  Future<void> _uploadSharedPhoto(
    String caseId,
    String childId,
    ImageSource source,
  ) async {
    File? file;
    try {
      file = await pickAndPrepareChildPhotoFile(source);
    } catch (e, st) {
      if (kDebugMode) {
        debugPrint('[AddEditChild] pick/prepare failed: $e\n$st');
      }
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Could not read that image. Try another photo or take a new picture.',
          ),
        ),
      );
      return;
    }

    if (file == null || !mounted) return;

    final uploadFile = file;
    setState(() {
      _photoBusy = true;
      _photoProgress = 0;
    });
    try {
      await ChildSharedPhotoService.uploadProfileJpeg(
        caseId: caseId,
        childId: childId,
        sourceFile: uploadFile,
        onProgress: (p) {
          if (mounted) setState(() => _photoProgress = p);
        },
      ).timeout(
        const Duration(seconds: 45),
        onTimeout: () {
          throw TimeoutException('child_photo_upload', const Duration(seconds: 45));
        },
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Photo saved. Everyone in this child’s workspace can see it.',
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Upload failed. Check your connection and try again. ($e)',
          ),
        ),
      );
    } finally {
      if (mounted) {
        setState(() {
          _photoBusy = false;
          _photoProgress = 0;
        });
      }
    }
  }

  Future<void> pickDob() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: dob ?? DateTime(2015),
      firstDate: DateTime(2000),
      lastDate: DateTime.now(),
    );

    if (picked != null) {
      setState(() => dob = picked);
    }
  }

  Future<void> saveChild() async {
    if (!isValid || saving) return;

    final caseId = context.read<CaseContext>().caseId;

    if (caseId == null) return;

    setState(() => saving = true);

    final name = nameController.text.trim();
    final school = schoolController.text.trim();
    final grade = gradeController.text.trim();
    final activities = activitiesController.text.trim();
    final medicalNotes = notesController.text.trim();
    final allergies = allergiesController.text.trim();
    final medications = medicationsController.text.trim();
    final pediatrician = pediatricianController.text.trim();
    final insuranceInfo = insuranceController.text.trim();
    final emergencyContacts = emergencyController.text.trim();
    final schoolContact = schoolContactController.text.trim();

    try {
      if (widget.isEditing) {
        await ChildService.updateChild(
          caseId: caseId,
          childId: widget.initialChild!.id,
          name: name,
          dob: dob!,
          gender: gender,
          school: school,
          grade: grade,
          activities: activities,
          medicalNotes: medicalNotes,
          allergies: allergies,
          medications: medications,
          pediatrician: pediatrician,
          insuranceInfo: insuranceInfo,
          emergencyContacts: emergencyContacts,
          schoolContact: schoolContact,
        );
      } else {
        await ChildService.createChild(
          caseId: caseId,
          name: name,
          dob: dob!,
          gender: gender,
          medicalNotes: medicalNotes,
          school: school,
          grade: grade,
          activities: activities,
          allergies: allergies,
          medications: medications,
          pediatrician: pediatrician,
          insuranceInfo: insuranceInfo,
          emergencyContacts: emergencyContacts,
          schoolContact: schoolContact,
        );
      }
    } on DuplicateChildNameException {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'A child with that name is already in this family. Choose a different name or edit the existing profile.',
          ),
        ),
      );
      return;
    } finally {
      if (mounted) setState(() => saving = false);
    }

    if (!mounted) return;
    Navigator.pop(context, true);
  }

  Widget _buildChildPhotoCircle(BuildContext context) {
    final radius = 45.0;
    if (!widget.isEditing) {
      return Container(
        height: radius * 2,
        width: radius * 2,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: Colors.white.withValues(alpha: 0.08),
          border: Border.all(color: Colors.white.withValues(alpha: 0.2)),
        ),
        child: Icon(Icons.child_care,
            size: radius * 1.1, color: Colors.white.withValues(alpha: 0.45)),
      );
    }

    final caseId = context.watch<CaseContext>().caseId;
    if (caseId == null) {
      return SizedBox(
        height: radius * 2,
        width: radius * 2,
        child: Icon(Icons.child_care,
            size: radius * 1.1, color: Colors.white.withValues(alpha: 0.45)),
      );
    }

    return StreamBuilder<ChildModel?>(
      stream: ChildService.watchChild(caseId, widget.initialChild!.id),
      builder: (context, snap) {
        final live = snap.data ?? widget.initialChild!;
        final primary = live.sharedFamilyPhotoUrl;

        return GestureDetector(
          onTap: _photoBusy ? null : _pickChildPhoto,
          child: Stack(
            alignment: Alignment.center,
            children: [
              Container(
                height: radius * 2,
                width: radius * 2,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: Colors.white.withValues(alpha: 0.08),
                  border: Border.all(
                    color: Colors.white.withValues(alpha: 0.22),
                  ),
                ),
                child: _photoBusy
                    ? SizedBox(
                        width: radius,
                        height: radius,
                        child: CircularProgressIndicator(
                          strokeWidth: 2.2,
                          value: _photoProgress > 0 && _photoProgress < 1
                              ? _photoProgress
                              : null,
                          color: const Color(0xff818cf8),
                        ),
                      )
                    : buildChildAvatar(primary, radius: radius),
              ),
              Positioned(
                bottom: 2,
                right: 2,
                child: Container(
                  padding: const EdgeInsets.all(6),
                  decoration: BoxDecoration(
                    color: const Color(0xff3d7cff),
                    shape: BoxShape.circle,
                    boxShadow: [
                      BoxShadow(
                        color: Colors.black.withValues(alpha: 0.35),
                        blurRadius: 6,
                      ),
                    ],
                  ),
                  child: const Icon(Icons.camera_alt,
                      size: 16, color: Colors.white),
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: Stack(
        children: [
          Container(decoration: PLDesign.screenGradient),
          SafeArea(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  IconButton(
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.arrow_back, color: Colors.white),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    widget.isEditing ? 'Edit Child' : 'Add Child',
                    style: PLDesign.pageTitle,
                  ),
                  const SizedBox(height: 30),
                  Center(child: _buildChildPhotoCircle(context)),
                  const SizedBox(height: 12),
                  Text(
                    widget.isEditing
                        ? 'Family photo — visible to co-parents in this workspace. Tap to change, take a new picture, or pick from your library.'
                        : 'After saving, you can add a family photo that everyone in this child’s workspace can see.',
                    textAlign: TextAlign.center,
                    style: TextStyle(
                      color: Colors.white.withValues(alpha: 0.55),
                      fontSize: 13,
                      height: 1.35,
                    ),
                  ),
                  const SizedBox(height: 18),
                  _inputField(
                    controller: nameController,
                    hint: 'Child name',
                  ),
                  const SizedBox(height: 16),
                  GestureDetector(
                    onTap: pickDob,
                    child: _glassBox(
                      child: Row(
                        children: [
                          const Icon(Icons.calendar_today,
                              color: Colors.white70),
                          const SizedBox(width: 12),
                          Text(
                            dob == null
                                ? 'Date of birth'
                                : '${dob!.month}/${dob!.day}/${dob!.year}',
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 16,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 16),
                  Row(
                    children: [
                      _chip('Male'),
                      const SizedBox(width: 10),
                      _chip('Female'),
                    ],
                  ),
                  const SizedBox(height: 16),
                  _inputField(
                    controller: schoolController,
                    hint: 'School (optional)',
                  ),
                  const SizedBox(height: 16),
                  _inputField(
                    controller: gradeController,
                    hint: 'Grade (optional)',
                  ),
                  const SizedBox(height: 16),
                  _inputField(
                    controller: activitiesController,
                    hint: 'Activities (optional, e.g. soccer, piano)',
                    maxLines: 2,
                  ),
                  const SizedBox(height: 16),
                  _inputField(
                    controller: notesController,
                    hint: 'Medical notes (optional)',
                    maxLines: 3,
                  ),
                  const SizedBox(height: 16),
                  _inputField(
                    controller: allergiesController,
                    hint: 'Allergies (optional)',
                    maxLines: 2,
                  ),
                  const SizedBox(height: 16),
                  _inputField(
                    controller: medicationsController,
                    hint: 'Medications (optional)',
                    maxLines: 2,
                  ),
                  const SizedBox(height: 16),
                  _inputField(
                    controller: pediatricianController,
                    hint: 'Pediatrician / doctor (optional)',
                  ),
                  const SizedBox(height: 16),
                  _inputField(
                    controller: insuranceController,
                    hint: 'Insurance info (optional)',
                    maxLines: 2,
                  ),
                  const SizedBox(height: 16),
                  _inputField(
                    controller: emergencyController,
                    hint: 'Emergency contacts (optional)',
                    maxLines: 2,
                  ),
                  const SizedBox(height: 16),
                  _inputField(
                    controller: schoolContactController,
                    hint: 'School contact (optional)',
                  ),
                  const SizedBox(height: 40),
                  GestureDetector(
                    onTap: isValid ? saveChild : null,
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 250),
                      height: 60,
                      decoration: BoxDecoration(
                        borderRadius: BorderRadius.circular(30),
                        gradient: isValid
                            ? const LinearGradient(
                                colors: [
                                  Color(0xff76c3ff),
                                  Color(0xff3d7cff),
                                ],
                              )
                            : null,
                        color: isValid
                            ? null
                            : Colors.white.withValues(alpha: 0.08),
                      ),
                      child: Center(
                        child: saving
                            ? const CircularProgressIndicator(
                                color: Colors.white,
                              )
                            : Text(
                                widget.isEditing ? 'Save Changes' : 'Add Child',
                                style: const TextStyle(
                                  fontSize: 16,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _inputField({
    required TextEditingController controller,
    required String hint,
    int maxLines = 1,
  }) {
    return _glassBox(
      child: TextField(
        controller: controller,
        maxLines: maxLines,
        style: const TextStyle(color: Colors.white),
        decoration: InputDecoration(
          hintText: hint,
          hintStyle: const TextStyle(color: Colors.white54),
          border: InputBorder.none,
        ),
        onChanged: (_) => setState(() {}),
      ),
    );
  }

  Widget _glassBox({required Widget child}) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.06),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: Colors.white.withValues(alpha: 0.1),
        ),
      ),
      child: child,
    );
  }

  Widget _chip(String value) {
    final selected = gender == value;

    return Expanded(
      child: GestureDetector(
        onTap: () => setState(() => gender = value),
        child: AnimatedContainer(
          duration: const Duration(milliseconds: 200),
          padding: const EdgeInsets.symmetric(vertical: 14),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(14),
            color: selected
                ? const Color(0xff3d7cff)
                : Colors.white.withValues(alpha: 0.06),
          ),
          child: Center(
            child: Text(
              value,
              style: const TextStyle(color: Colors.white),
            ),
          ),
        ),
      ),
    );
  }
}
