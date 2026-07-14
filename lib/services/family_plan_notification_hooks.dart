import '../models/family_calendar_plan.dart';

/// Extension points for push / email when family calendar plans change.
/// Wire FCM topics or Cloud Functions triggers here later — no-ops for now.
class FamilyPlanNotificationHooks {
  FamilyPlanNotificationHooks._();

  static void onPlanCreated(FamilyCalendarPlan plan) {}

  static void onPlanUpdated(FamilyCalendarPlan before, FamilyCalendarPlan after) {}

  static void onPlanCancelled(FamilyCalendarPlan plan) {}
}
