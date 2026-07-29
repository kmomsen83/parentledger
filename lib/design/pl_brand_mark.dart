import 'package:flutter/material.dart';

import 'design.dart';

/// ParentLedger brand mark (shield + family + ledger), used as the fixed
/// top-left identity anchor across the web portals and onboarding frames.
///
/// Falls back to the `PL` monogram if the asset cannot be decoded so the brand
/// slot never renders empty.
class PLBrandMark extends StatelessWidget {
  const PLBrandMark({
    super.key,
    this.size = 40,
    this.radius,
    this.backgroundColor = const Color(0xff0f172a),
  });

  static const String assetPath = 'assets/brand/parentledger_mark.png';

  final double size;

  /// Corner radius for the clipped mark. When null, uses a slightly tighter
  /// continuous-icon radius than the asset so any silhouette fringe is cropped.
  final double? radius;

  /// Fill behind the transparent PNG so any residual AA fringe blends into
  /// the surrounding chrome instead of flashing white.
  final Color backgroundColor;

  double get _clipRadius => radius ?? size * 0.20;

  @override
  Widget build(BuildContext context) {
    final r = _clipRadius;
    final clipRadius = BorderRadius.circular(r);
    return Semantics(
      label: 'ParentLedger',
      image: true,
      child: SizedBox(
        width: size,
        height: size,
        child: DecoratedBox(
          decoration: BoxDecoration(
            color: backgroundColor,
            borderRadius: clipRadius,
          ),
          child: ClipRRect(
            borderRadius: clipRadius,
            clipBehavior: Clip.antiAliasWithSaveLayer,
            child: Image.asset(
              assetPath,
              width: size,
              height: size,
              fit: BoxFit.cover,
              alignment: Alignment.center,
              filterQuality: FilterQuality.high,
              isAntiAlias: true,
              gaplessPlayback: true,
              errorBuilder: (_, __, ___) => _Monogram(size: size, radius: r),
            ),
          ),
        ),
      ),
    );
  }
}

class _Monogram extends StatelessWidget {
  const _Monogram({required this.size, required this.radius});

  final double size;
  final double radius;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: PLDesign.primary.withValues(alpha: 0.2),
        borderRadius: BorderRadius.circular(radius),
      ),
      child: Text(
        'PL',
        style: TextStyle(
          color: Colors.white,
          fontWeight: FontWeight.w800,
          fontSize: size * 0.375,
        ),
      ),
    );
  }
}
