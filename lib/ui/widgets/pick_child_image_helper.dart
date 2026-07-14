import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:image_cropper/image_cropper.dart';
import 'package:image_picker/image_picker.dart';

import '../../services/image_compress_util.dart';

/// Picks from camera or gallery, compresses (HEIC/JPEG → JPEG), then optional square crop.
/// If the crop UI fails or is cancelled, returns the compressed file when the user picked an image.
Future<File?> pickAndPrepareChildPhotoFile(ImageSource source) async {
  final picker = ImagePicker();
  final picked = await picker.pickImage(
    source: source,
    maxWidth: 4096,
    maxHeight: 4096,
    imageQuality: 92,
  );
  if (picked == null) return null;

  final original = File(picked.path);
  File prepared = await ImageCompressUtil.compressToJpeg(original);

  CroppedFile? cropped;
  try {
    cropped = await ImageCropper().cropImage(
      sourcePath: prepared.path,
      aspectRatio: const CropAspectRatio(ratioX: 1, ratioY: 1),
      uiSettings: [
        AndroidUiSettings(
          toolbarTitle: 'Crop photo',
          lockAspectRatio: true,
        ),
        IOSUiSettings(title: 'Crop photo'),
      ],
    );
  } on PlatformException catch (e, st) {
    if (kDebugMode) {
      debugPrint('[pick_child_image] crop unavailable, using prepared: $e\n$st');
    }
  } catch (e, st) {
    if (kDebugMode) {
      debugPrint('[pick_child_image] crop error, using prepared: $e\n$st');
    }
  }

  if (cropped != null) {
    return File(cropped.path);
  }
  return prepared;
}
