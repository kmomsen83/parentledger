import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import '../../design/pl_brand_mark.dart';
import 'web_layout.dart';

/// Centers onboarding / legal flows on wide browsers without mobile full-bleed UI.
///
/// Set [fillViewport] for screens that already own a [Scaffold] with an
/// [Expanded] scroll body (e.g. Terms). Nesting those inside an unbounded
/// [SingleChildScrollView] collapses the document area so users cannot read
/// or scroll to the bottom.
Widget webOnboardingFrame(
  BuildContext context,
  Widget child, {
  bool fillViewport = false,
}) {
  if (!kIsWeb) return child;
  final maxW = webFormMaxWidth(context) + 160;
  if (fillViewport) {
    return Scaffold(
      backgroundColor: const Color(0xfff8fafc),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const _BrandBar(),
          Expanded(
            child: Align(
              alignment: Alignment.topCenter,
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 24),
                child: ConstrainedBox(
                  constraints: BoxConstraints(maxWidth: maxW),
                  child: child,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
  return Scaffold(
    backgroundColor: const Color(0xfff8fafc),
    body: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const _BrandBar(),
        Expanded(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: ConstrainedBox(
                constraints: BoxConstraints(maxWidth: maxW),
                child: child,
              ),
            ),
          ),
        ),
      ],
    ),
  );
}

/// Fixed top-left ParentLedger identity anchor for onboarding / legal frames.
class _BrandBar extends StatelessWidget {
  const _BrandBar();

  @override
  Widget build(BuildContext context) {
    return DecoratedBox(
      decoration: const BoxDecoration(
        color: Colors.white,
        border: Border(bottom: BorderSide(color: Color(0xffe2e8f0))),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 12),
        child: Row(
          children: const [
            PLBrandMark(size: 32, radius: 8),
            SizedBox(width: 12),
            Text(
              'ParentLedger',
              style: TextStyle(
                color: Color(0xff0f172a),
                fontWeight: FontWeight.w700,
                fontSize: 16,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
