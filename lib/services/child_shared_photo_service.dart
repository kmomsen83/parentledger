import 'dart:io';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/foundation.dart';

import 'child_service.dart';
import 'image_compress_util.dart';

/// Shared family child portrait: Storage under the case + URL on the child doc.
///
/// Canonical Firestore field: `childPhotoUrl`. `photoUrl` is updated in sync for
/// legacy readers. Parent profile images stay on `users/{uid}` only — never here.
abstract final class ChildSharedPhotoService {
  /// Stable object key (overwrite on each upload).
  static String storagePath(String caseId, String childId) =>
      'cases/$caseId/children/$childId/profile.jpg';

  static Future<String> uploadProfileJpeg({
    required String caseId,
    required String childId,
    required File sourceFile,
    void Function(double progress)? onProgress,
  }) async {
    final compressed = await ImageCompressUtil.compressToJpeg(sourceFile);
    final ref = FirebaseStorage.instance.ref(storagePath(caseId, childId));

    Object? lastError;
    for (var attempt = 0; attempt < 2; attempt++) {
      try {
        final task = ref.putFile(
          compressed,
          SettableMetadata(contentType: 'image/jpeg'),
        );
        final sub = task.snapshotEvents.listen((e) {
          if (e.totalBytes > 0) {
            onProgress?.call(e.bytesTransferred / e.totalBytes);
          }
        });
        try {
          await task;
        } finally {
          await sub.cancel();
        }
        final url = await ref.getDownloadURL();
        await ChildService.updateChildPartial(
          caseId: caseId,
          childId: childId,
          data: <String, dynamic>{
            'childPhotoUrl': url,
            'photoUrl': url,
          },
        );
        return url;
      } catch (e, st) {
        lastError = e;
        if (kDebugMode) {
          debugPrint(
            '[ChildSharedPhotoService] upload attempt ${attempt + 1} failed: $e\n$st',
          );
        }
        if (attempt == 0) {
          await Future<void>.delayed(const Duration(milliseconds: 400));
        }
      }
    }
    if (lastError != null) {
      // ignore: only_throw_errors
      throw lastError;
    }
    throw StateError('child_photo_upload_failed');
  }

  /// Deletes stored objects referenced by URLs and clears Firestore fields.
  static Future<void> removeSharedPhotos({
    required String caseId,
    required String childId,
    String? childPhotoUrl,
    String? legacyPhotoUrl,
  }) async {
    final seen = <String>{};
    for (final raw in <String?>[childPhotoUrl, legacyPhotoUrl]) {
      final u = raw?.trim();
      if (u == null || u.isEmpty || seen.contains(u)) continue;
      seen.add(u);
      try {
        await FirebaseStorage.instance.refFromURL(u).delete();
      } catch (_) {}
    }
    try {
      await FirebaseStorage.instance
          .ref(storagePath(caseId, childId))
          .delete();
    } catch (_) {}

    await ChildService.updateChildPartial(
      caseId: caseId,
      childId: childId,
      data: <String, dynamic>{
        'childPhotoUrl': FieldValue.delete(),
        'photoUrl': FieldValue.delete(),
      },
    );
  }
}
