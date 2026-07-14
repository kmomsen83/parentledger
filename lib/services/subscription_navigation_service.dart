import 'dart:async';

import 'package:flutter/material.dart';
import 'package:purchases_flutter/purchases_flutter.dart';

import '../ui/subscription/manage_plan_screen.dart';
import 'revenuecat_service.dart';
import 'subscription_flow_telemetry.dart';

/// RevenueCat + Firestore-agnostic subscription lifecycle (parent accounts).
enum SubscriptionLifecycleState {
  neverSubscribed,
  active,
  trialing,
  cancelledStillActive,
  expired,
  gracePeriod,
  billingRetry,
}

/// Routes parents to the in-app offerings paywall or restore-only flows.
abstract final class SubscriptionNavigationService {
  static const _entitlementId = RevenueCatService.proEntitlementId;

  /// Interprets [CustomerInfo] for navigation / copy (App Review matrix).
  static SubscriptionLifecycleState lifecycleFromCustomerInfo(
    CustomerInfo? info,
  ) {
    if (info == null) return SubscriptionLifecycleState.neverSubscribed;

    final activeEnt = info.entitlements.active[_entitlementId];
    if (activeEnt != null) {
      if (activeEnt.periodType == PeriodType.trial) {
        return SubscriptionLifecycleState.trialing;
      }
      final billingIssue = activeEnt.billingIssueDetectedAt;
      if (billingIssue != null && billingIssue.isNotEmpty) {
        return SubscriptionLifecycleState.billingRetry;
      }
      if (activeEnt.willRenew == false) {
        return SubscriptionLifecycleState.cancelledStillActive;
      }
      return SubscriptionLifecycleState.active;
    }

    final anyEnt = info.entitlements.all[_entitlementId];
    if (anyEnt != null) {
      final grace = anyEnt.billingIssueDetectedAt;
      if (grace != null && grace.isNotEmpty && anyEnt.isActive) {
        return SubscriptionLifecycleState.gracePeriod;
      }
      if (!anyEnt.isActive) {
        return SubscriptionLifecycleState.expired;
      }
    }

    return SubscriptionLifecycleState.neverSubscribed;
  }

  static Future<SubscriptionLifecycleState> resolveLifecycleState() async {
    try {
      final info = await RevenueCatService.customerInfo();
      return lifecycleFromCustomerInfo(info);
    } catch (e, st) {
      await SubscriptionFlowTelemetry.failure(
        'entitlement_state_resolve_failed',
        error: e,
        stack: st,
      );
      return SubscriptionLifecycleState.neverSubscribed;
    }
  }

  static bool shouldEmphasizeRepurchase(SubscriptionLifecycleState state) {
    switch (state) {
      case SubscriptionLifecycleState.expired:
      case SubscriptionLifecycleState.neverSubscribed:
      case SubscriptionLifecycleState.billingRetry:
        return true;
      case SubscriptionLifecycleState.gracePeriod:
      case SubscriptionLifecycleState.cancelledStillActive:
      case SubscriptionLifecycleState.active:
      case SubscriptionLifecycleState.trialing:
        return false;
    }
  }

  static String lifecycleLabel(SubscriptionLifecycleState state) {
    switch (state) {
      case SubscriptionLifecycleState.neverSubscribed:
        return 'never_subscribed';
      case SubscriptionLifecycleState.active:
        return 'active';
      case SubscriptionLifecycleState.trialing:
        return 'trialing';
      case SubscriptionLifecycleState.cancelledStillActive:
        return 'cancelled_still_active';
      case SubscriptionLifecycleState.expired:
        return 'expired';
      case SubscriptionLifecycleState.gracePeriod:
        return 'grace_period';
      case SubscriptionLifecycleState.billingRetry:
        return 'billing_retry';
    }
  }

  /// Prefetch offerings, log entitlement state, then open manage / repurchase UI.
  static Future<void> openManagePlan(BuildContext context) async {
    SubscriptionFlowTelemetry.event('paywall_route_triggered');

    final lifecycle = await resolveLifecycleState();
    final emphasizeRepurchase = shouldEmphasizeRepurchase(lifecycle);

    SubscriptionFlowTelemetry.event(
      'entitlement_state',
      context: {
        'lifecycle': lifecycleLabel(lifecycle),
        'emphasize_repurchase': emphasizeRepurchase.toString(),
      },
    );

    if (!context.mounted) return;

    final navigator = Navigator.of(context);
    var prefetchDialogOpen = false;

    void closePrefetchDialog() {
      if (prefetchDialogOpen && navigator.mounted) {
        prefetchDialogOpen = false;
        navigator.pop();
      }
    }

    try {
      prefetchDialogOpen = true;
      unawaited(
        showDialog<void>(
          context: context,
          barrierDismissible: false,
          builder: (ctx) => const PopScope(
            canPop: false,
            child: Center(
              child: Card(
                child: Padding(
                  padding: EdgeInsets.all(28),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      CircularProgressIndicator(),
                      SizedBox(height: 16),
                      Text('Loading membership options…'),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      );

      final packages = await RevenueCatService.loadPackages()
          .timeout(const Duration(seconds: 45));
      final hasPackages =
          packages.monthly != null || packages.yearly != null;

      if (hasPackages) {
        SubscriptionFlowTelemetry.event(
          'offering_fetch_success',
          context: {
            'monthly': (packages.monthly != null).toString(),
            'yearly': (packages.yearly != null).toString(),
          },
        );
      } else {
        SubscriptionFlowTelemetry.event(
          'offering_fetch_failed',
          context: {
            'reason': RevenueCatService.offeringsFailureHint(
              RevenueCatService.lastOfferingsLoadError,
            ),
          },
        );
      }
    } catch (e, st) {
      await SubscriptionFlowTelemetry.failure(
        'offering_fetch_failed',
        error: e,
        stack: st,
      );
    } finally {
      closePrefetchDialog();
    }

    if (!context.mounted) return;

    await navigator.push<void>(
      MaterialPageRoute<void>(
        builder: (_) => ManagePlanScreen(
          initialLifecycle: lifecycle,
          emphasizeRepurchase: emphasizeRepurchase,
        ),
      ),
    );
  }

  /// Restore-only entry (Profile → Restore purchases).
  static Future<void> triggerRestoreFlow() async {
    SubscriptionFlowTelemetry.event('restore_flow_triggered');
  }
}
