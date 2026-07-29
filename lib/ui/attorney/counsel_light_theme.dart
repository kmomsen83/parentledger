import 'package:flutter/material.dart';

/// Light institutional theme for counsel-portal surfaces.
///
/// The global [appTheme] is a dark scheme, so Material buttons default to a
/// dark `onPrimary` label. On the navy counsel action buttons that renders as
/// an unreadable dark-on-dark bar. Counsel screens that use the light
/// institutional palette wrap themselves in this theme instead of restating
/// foreground colors on every button and dialog.
abstract final class CounselPalette {
  static const Color navy = Color(0xff0f172a);
  static const Color accent = Color(0xff2563eb);
  static const Color surface = Colors.white;
  static const Color canvas = Color(0xfff8fafc);
  static const Color border = Color(0xffe2e8f0);
  static const Color muted = Color(0xff64748b);
  static const Color danger = Color(0xffb91c1c);

  static const TextStyle sectionTitle = TextStyle(
    fontSize: 18,
    fontWeight: FontWeight.w800,
    color: navy,
    height: 1.25,
  );

  static const TextStyle body = TextStyle(
    fontSize: 14,
    fontWeight: FontWeight.w500,
    color: navy,
    height: 1.4,
  );

  static const TextStyle caption = TextStyle(
    fontSize: 12.5,
    fontWeight: FontWeight.w500,
    color: muted,
    height: 1.35,
  );
}

ThemeData counselLightTheme() {
  final base = ThemeData.light(useMaterial3: true);
  final outline = OutlineInputBorder(
    borderRadius: BorderRadius.circular(12),
    borderSide: const BorderSide(color: CounselPalette.border),
  );
  return base.copyWith(
    colorScheme: base.colorScheme.copyWith(
      primary: CounselPalette.navy,
      onPrimary: Colors.white,
      secondary: CounselPalette.accent,
      onSecondary: Colors.white,
      surface: CounselPalette.surface,
      onSurface: CounselPalette.navy,
      error: CounselPalette.danger,
      onError: Colors.white,
    ),
    scaffoldBackgroundColor: CounselPalette.canvas,
    dividerColor: CounselPalette.border,
    dialogTheme: const DialogThemeData(
      backgroundColor: CounselPalette.surface,
      surfaceTintColor: Colors.transparent,
      titleTextStyle: CounselPalette.sectionTitle,
      contentTextStyle: CounselPalette.body,
    ),
    bottomSheetTheme: const BottomSheetThemeData(
      backgroundColor: CounselPalette.surface,
      surfaceTintColor: Colors.transparent,
      modalBackgroundColor: CounselPalette.surface,
    ),
    // Explicit styles so TextFields stay navy-on-canvas even when a parent
    // route still paints a dark PLDesign sheet/dialog chrome.
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: CounselPalette.canvas,
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      labelStyle: CounselPalette.caption.copyWith(color: CounselPalette.muted),
      floatingLabelStyle: CounselPalette.caption.copyWith(
        color: CounselPalette.navy,
        fontWeight: FontWeight.w600,
      ),
      hintStyle: CounselPalette.caption.copyWith(
        color: CounselPalette.muted.withValues(alpha: 0.9),
      ),
      helperStyle: CounselPalette.caption,
      errorStyle: CounselPalette.caption.copyWith(color: CounselPalette.danger),
      prefixIconColor: CounselPalette.muted,
      suffixIconColor: CounselPalette.muted,
      border: outline,
      enabledBorder: outline,
      disabledBorder: outline,
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: CounselPalette.accent, width: 1.5),
      ),
      errorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: CounselPalette.danger),
      ),
      focusedErrorBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(12),
        borderSide: const BorderSide(color: CounselPalette.danger, width: 1.5),
      ),
    ),
    textSelectionTheme: TextSelectionThemeData(
      cursorColor: CounselPalette.accent,
      selectionColor: CounselPalette.accent.withValues(alpha: 0.25),
      selectionHandleColor: CounselPalette.accent,
    ),
    radioTheme: RadioThemeData(
      fillColor: WidgetStateProperty.resolveWith((states) {
        if (states.contains(WidgetState.selected)) {
          return CounselPalette.accent;
        }
        return CounselPalette.muted;
      }),
    ),
    listTileTheme: const ListTileThemeData(
      textColor: CounselPalette.navy,
      iconColor: CounselPalette.navy,
      selectedColor: CounselPalette.accent,
      selectedTileColor: Color(0xffeff6ff),
      contentPadding: EdgeInsets.symmetric(horizontal: 8),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: CounselPalette.navy,
        foregroundColor: Colors.white,
        disabledBackgroundColor: CounselPalette.navy.withValues(alpha: 0.45),
        disabledForegroundColor: Colors.white70,
      ),
    ),
    textButtonTheme: TextButtonThemeData(
      style: TextButton.styleFrom(foregroundColor: CounselPalette.accent),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: CounselPalette.navy,
        side: const BorderSide(color: CounselPalette.border),
      ),
    ),
    progressIndicatorTheme: const ProgressIndicatorThemeData(
      color: CounselPalette.accent,
    ),
  );
}

/// Modal bottom sheet with [counselLightTheme] and a light surface.
///
/// Use for counsel sheets that contain TextFields/radios. Case OS and other
/// matter screens still paint dark PLDesign chrome while inheriting light
/// navy [onSurface] from [CounselLightSurface] — a dark sheet + navy field
/// text is nearly invisible without this wrapper.
Future<T?> showCounselModalBottomSheet<T>({
  required BuildContext context,
  required WidgetBuilder builder,
  bool isScrollControlled = false,
  bool useSafeArea = false,
}) {
  return showModalBottomSheet<T>(
    context: context,
    isScrollControlled: isScrollControlled,
    useSafeArea: useSafeArea,
    backgroundColor: CounselPalette.surface,
    shape: const RoundedRectangleBorder(
      borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
    ),
    builder: (ctx) => Theme(
      data: counselLightTheme(),
      child: builder(ctx),
    ),
  );
}

/// Applies [counselLightTheme] to a counsel-portal subtree, including any
/// dialogs opened from it.
class CounselLightSurface extends StatelessWidget {
  const CounselLightSurface({super.key, required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Theme(data: counselLightTheme(), child: child);
  }
}
