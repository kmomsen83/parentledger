import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/design/design.dart';
import 'package:parentledger/ui/attorney/counsel_light_theme.dart';

/// Regression guard: the global [appTheme] is a dark scheme, so a navy
/// `FilledButton` on a counsel screen inherited a dark `onPrimary` label and
/// rendered as an unreadable black bar. Counsel surfaces wrap themselves in
/// [CounselLightSurface] to force a legible light-on-dark label.
void main() {
  Future<Color?> labelColor(
    WidgetTester tester, {
    required bool wrapped,
  }) async {
    final button = FilledButton(
      onPressed: () {},
      style: FilledButton.styleFrom(
        backgroundColor: CounselPalette.navy,
      ),
      child: const Text('Create firm workspace'),
    );

    await tester.pumpWidget(
      MaterialApp(
        theme: appTheme,
        home: Scaffold(
          body: Center(
            child: wrapped ? CounselLightSurface(child: button) : button,
          ),
        ),
      ),
    );

    final text = tester.widget<Text>(find.text('Create firm workspace'));
    final style = DefaultTextStyle.of(
      tester.element(find.text('Create firm workspace')),
    ).style;
    return text.style?.color ?? style.color;
  }

  testWidgets('counsel surface renders navy button labels in white',
      (tester) async {
    expect(await labelColor(tester, wrapped: true), Colors.white);
  });

  testWidgets('unwrapped navy button inherits an illegible dark label',
      (tester) async {
    final color = await labelColor(tester, wrapped: false);
    expect(color, isNotNull);
    expect(
      color,
      isNot(Colors.white),
      reason: 'documents the dark-on-dark defect the wrapper fixes',
    );
    // Very low luminance against the navy fill is what made the button look
    // like a solid black bar.
    expect(color!.computeLuminance(), lessThan(0.2));
  });

  testWidgets('counsel surface keeps dialog action labels legible',
      (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        theme: appTheme,
        home: CounselLightSurface(
          child: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () => showDialog<void>(
                  context: context,
                  builder: (_) => AlertDialog(
                    title: const Text('Firm profile'),
                    actions: [
                      FilledButton(onPressed: () {}, child: const Text('Save')),
                    ],
                  ),
                ),
                child: const Text('open'),
              ),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();

    final style = DefaultTextStyle.of(tester.element(find.text('Save'))).style;
    expect(style.color, Colors.white);
  });
}
