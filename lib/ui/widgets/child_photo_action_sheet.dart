import 'package:flutter/material.dart';

import '../../design/design.dart';

/// User choice from [showChildPhotoActionSheet].
enum ChildPhotoSheetResult {
  takePhoto,
  chooseFromLibrary,
  removePhoto,
}

/// Bottom sheet: title, Take Photo, Choose From Library, optional Remove, Cancel.
Future<ChildPhotoSheetResult?> showChildPhotoActionSheet(
  BuildContext context, {
  required bool hasExistingPhoto,
}) {
  return showModalBottomSheet<ChildPhotoSheetResult>(
    context: context,
    backgroundColor: PLDesign.card,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
    ),
    isScrollControlled: true,
    builder: (sheetContext) {
      return SafeArea(
        child: Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 18, 20, 6),
                child: Text(
                  'Add Child Photo',
                  textAlign: TextAlign.center,
                  style: PLDesign.body.copyWith(
                    fontWeight: FontWeight.w800,
                    fontSize: 17,
                  ),
                ),
              ),
              const SizedBox(height: 4),
              ListTile(
                leading: Icon(Icons.photo_camera_outlined, color: PLDesign.primary),
                title: const Text('Take Photo'),
                onTap: () => Navigator.pop(
                  sheetContext,
                  ChildPhotoSheetResult.takePhoto,
                ),
              ),
              ListTile(
                leading: Icon(
                  Icons.photo_library_outlined,
                  color: PLDesign.primary,
                ),
                title: const Text('Choose From Library'),
                onTap: () => Navigator.pop(
                  sheetContext,
                  ChildPhotoSheetResult.chooseFromLibrary,
                ),
              ),
              if (hasExistingPhoto)
                ListTile(
                  leading: Icon(
                    Icons.delete_outline_rounded,
                    color: PLDesign.danger.withValues(alpha: 0.95),
                  ),
                  title: Text(
                    'Remove Photo',
                    style: TextStyle(
                      color: PLDesign.danger.withValues(alpha: 0.95),
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  onTap: () => Navigator.pop(
                    sheetContext,
                    ChildPhotoSheetResult.removePhoto,
                  ),
                ),
              Align(
                alignment: Alignment.center,
                child: TextButton(
                  onPressed: () => Navigator.pop(sheetContext),
                  child: const Text('Cancel'),
                ),
              ),
            ],
          ),
        ),
      );
    },
  );
}
