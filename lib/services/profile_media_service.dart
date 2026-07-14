import 'dart:async';
import 'dart:io';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/foundation.dart';

import 'crashlytics_service.dart';
import 'image_compress_util.dart';

/// Owner-only profile / attorney logo storage: `users/{uid}/profile/avatar.jpg`.
abstract final class ProfileMediaService {
  /// Hard cap for compression (before Storage upload).
  static const Duration compressTimeout = Duration(seconds: 12);

  /// Storage upload + Firestore write budget (after compression).
  static const Duration uploadPipelineTimeout = Duration(seconds: 18);

  /// [getDownloadURL] + Firestore merge write.
  static const Duration postUploadTimeout = Duration(seconds: 12);

  static Reference _ref(String uid) =>
      FirebaseStorage.instance.ref('users/$uid/profile/avatar.jpg');

  static bool _isUserCancelled(Object e) {
    if (e is FirebaseException) {
      return e.code == 'storage/canceled' || e.code == 'canceled';
    }
    if (e is TimeoutException) return false;
    final s = e.toString().toLowerCase();
    return s.contains('cancel');
  }

  /// Uploads JPEG, updates [profilePhotoUrl] and legacy [photoUrl] on `users/{uid}`.
  static Future<String> uploadAvatarJpeg(
    File file, {
    void Function(double progress)? onProgress,
  }) async {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) {
      throw StateError('Not signed in');
    }

    StreamSubscription<TaskSnapshot>? sub;
    UploadTask? task;
    File? tempCompressed;

    try {
      final compressed = await ImageCompressUtil.compressToJpeg(file).timeout(
        compressTimeout,
        onTimeout: () {
          throw TimeoutException(
            'Image compression timed out',
            compressTimeout,
          );
        },
      );
      if (compressed.path != file.path) {
        tempCompressed = compressed;
      }

      final ref = _ref(user.uid);
      task = ref.putFile(
        compressed,
        SettableMetadata(
          contentType: 'image/jpeg',
          cacheControl: 'public, max-age=31536000',
        ),
      );

      sub = task.snapshotEvents.listen(
        (e) {
          if (e.totalBytes > 0) {
            onProgress?.call(e.bytesTransferred / e.totalBytes);
          }
        },
        onError: (Object e, StackTrace st) {
          if (kDebugMode) {
            debugPrint('[ProfileMediaService] snapshot error: $e\n$st');
          }
        },
      );

      await task.timeout(
        uploadPipelineTimeout,
        onTimeout: () {
          try {
            task?.cancel();
          } catch (_) {}
          throw TimeoutException(
            'Photo upload timed out',
            uploadPipelineTimeout,
          );
        },
      );

      final url = await ref.getDownloadURL().timeout(
        postUploadTimeout,
        onTimeout: () {
          throw TimeoutException(
            'Download URL timed out',
            postUploadTimeout,
          );
        },
      );

      await FirebaseFirestore.instance.collection('users').doc(user.uid).set(
        {
          'profilePhotoUrl': url,
          'photoUrl': url,
          'updatedAt': FieldValue.serverTimestamp(),
        },
        SetOptions(merge: true),
      ).timeout(
        postUploadTimeout,
        onTimeout: () {
          throw TimeoutException(
            'Profile save timed out',
            postUploadTimeout,
          );
        },
      );

      if (kDebugMode) {
        debugPrint('[ProfileMediaService] avatar uploaded');
      }
      return url;
    } on TimeoutException catch (e, st) {
      try {
        task?.cancel();
      } catch (_) {}
      await CrashlyticsService.recordError(
        e,
        st,
        reason: 'profile_avatar_upload_timeout',
      );
      rethrow;
    } catch (e, st) {
      if (!_isUserCancelled(e)) {
        await CrashlyticsService.recordError(
          e,
          st,
          reason: 'profile_avatar_upload',
        );
      }
      rethrow;
    } finally {
      await sub?.cancel();
      final temp = tempCompressed;
      if (temp != null) {
        try {
          if (temp.existsSync()) {
            await temp.delete();
          }
        } catch (_) {}
      }
    }
  }

  static Future<void> deleteAvatar() async {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) return;
    try {
      await _ref(user.uid).delete();
    } catch (_) {}
    await FirebaseFirestore.instance.collection('users').doc(user.uid).set(
      {
        'profilePhotoUrl': FieldValue.delete(),
        'photoUrl': FieldValue.delete(),
      },
      SetOptions(merge: true),
    );
  }
}
