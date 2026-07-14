import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:share_plus/share_plus.dart';

/// Reliable share UX for invite text (iPad popover anchor, fallbacks).
class InviteShareHelper {
  InviteShareHelper._();

  static Rect? _shareOrigin(BuildContext context) {
    final renderObject = context.findRenderObject();
    if (renderObject is RenderBox) {
      final box = renderObject;
      if (box.hasSize && box.attached) {
        final topLeft = box.localToGlobal(Offset.zero);
        return topLeft & box.size;
      }
    }
    final size = MediaQuery.sizeOf(context);
    final w = size.width;
    final h = size.height;
    if (w <= 0 || h <= 0) return null;
    return Rect.fromLTWH(w / 2 - 1, h - 2, 2, 2);
  }

  static Future<InviteShareOutcome> sharePlainText(
    BuildContext context,
    String text, {
    String? subject,
  }) async {
    try {
      final origin = _shareOrigin(context);
      final result = await Share.share(
        text,
        subject: subject,
        sharePositionOrigin: origin,
      );
      switch (result.status) {
        case ShareResultStatus.success:
          return InviteShareOutcome.shared;
        case ShareResultStatus.dismissed:
          return InviteShareOutcome.dismissed;
        case ShareResultStatus.unavailable:
          return InviteShareOutcome.unavailable;
      }
    } catch (e, st) {
      assert(() {
        debugPrint('InviteShareHelper.sharePlainText failed: $e\n$st');
        return true;
      }());
      return InviteShareOutcome.error;
    }
  }

  /// Opens the native share sheet when possible; otherwise copies [text] and shows a snackbar.
  static Future<void> shareWithClipboardFallback(
    BuildContext context,
    String text, {
    String? subject,
    required void Function(String message) showSnack,
  }) async {
    final outcome = await sharePlainText(context, text, subject: subject);
    if (outcome == InviteShareOutcome.shared ||
        outcome == InviteShareOutcome.dismissed) {
      return;
    }
    await Clipboard.setData(ClipboardData(text: text));
    if (!context.mounted) return;
    showSnack(
      outcome == InviteShareOutcome.error
          ? 'Share failed — link copied to clipboard.'
          : 'Could not open share — link copied to clipboard.',
    );
  }
}

enum InviteShareOutcome { shared, dismissed, unavailable, error }
