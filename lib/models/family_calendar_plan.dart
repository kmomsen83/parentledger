import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';

/// Co-parent shared plan on `cases/{caseId}/family_plans/{planId}`.
class FamilyCalendarPlan {
  const FamilyCalendarPlan({
    required this.id,
    required this.caseId,
    required this.dateKey,
    required this.title,
    required this.description,
    required this.category,
    required this.startAt,
    required this.endAt,
    required this.childIds,
    required this.location,
    required this.status,
    required this.createdByUid,
    required this.createdByName,
    required this.createdAt,
    required this.updatedAt,
    this.cancelledAt,
  });

  final String id;
  final String caseId;

  /// Local calendar anchor `yyyy-MM-dd` (device-local day when created from day screen).
  final String dateKey;
  final String title;
  final String description;

  /// Machine key, e.g. [FamilyPlanCategories.sleepover].
  final String category;
  final DateTime startAt;
  final DateTime? endAt;
  final List<String> childIds;
  final String location;

  /// `scheduled` | `cancelled`
  final String status;
  final String createdByUid;
  final String createdByName;
  final DateTime createdAt;
  final DateTime? updatedAt;
  final DateTime? cancelledAt;

  bool get isScheduled => status == 'scheduled';

  factory FamilyCalendarPlan.fromDoc(
    DocumentSnapshot<Map<String, dynamic>> doc,
  ) {
    final m = doc.data() ?? {};
    final startRaw = m['startAt'];
    final endRaw = m['endAt'];
    final createdRaw = m['createdAt'];
    final updatedRaw = m['updatedAt'];
    final cancelledRaw = m['cancelledAt'];
    return FamilyCalendarPlan(
      id: doc.id,
      caseId: (m['caseId'] ?? '').toString(),
      dateKey: (m['dateKey'] ?? '').toString(),
      title: (m['title'] ?? '').toString(),
      description: (m['description'] ?? '').toString(),
      category: (m['category'] ?? FamilyPlanCategories.other).toString(),
      startAt: startRaw is Timestamp
          ? startRaw.toDate()
          : DateTime.fromMillisecondsSinceEpoch(0),
      endAt: endRaw is Timestamp ? endRaw.toDate() : null,
      childIds: List<String>.from(m['childIds'] ?? const <dynamic>[]),
      location: (m['location'] ?? '').toString(),
      status: (m['status'] ?? 'scheduled').toString(),
      createdByUid: (m['createdByUid'] ?? '').toString(),
      createdByName: (m['createdByName'] ?? '').toString(),
      createdAt: createdRaw is Timestamp
          ? createdRaw.toDate()
          : DateTime.fromMillisecondsSinceEpoch(0),
      updatedAt: updatedRaw is Timestamp ? updatedRaw.toDate() : null,
      cancelledAt: cancelledRaw is Timestamp ? cancelledRaw.toDate() : null,
    );
  }

  Map<String, dynamic> toCreateMap({
    required String caseId,
    required String dateKey,
    required String createdByUid,
    required String createdByName,
  }) {
    return <String, dynamic>{
      'caseId': caseId,
      'dateKey': dateKey,
      'title': title,
      'description': description,
      'category': category,
      'startAt': Timestamp.fromDate(startAt),
      'endAt': endAt != null ? Timestamp.fromDate(endAt!) : null,
      'childIds': childIds,
      'location': location,
      'status': status,
      'createdByUid': createdByUid,
      'createdByName': createdByName,
      'createdAt': FieldValue.serverTimestamp(),
      'updatedAt': FieldValue.serverTimestamp(),
    };
  }

  Map<String, dynamic> toUpdateMap() {
    return <String, dynamic>{
      'title': title,
      'description': description,
      'category': category,
      'startAt': Timestamp.fromDate(startAt),
      'endAt': endAt != null ? Timestamp.fromDate(endAt!) : null,
      'childIds': childIds,
      'location': location,
      'status': status,
      'cancelledAt':
          cancelledAt != null ? Timestamp.fromDate(cancelledAt!) : null,
      'updatedAt': FieldValue.serverTimestamp(),
    };
  }
}

abstract final class FamilyPlanCategories {
  static const sleepover = 'sleepover';
  static const sportsPractice = 'sports_practice';
  static const game = 'game';
  static const doctor = 'doctor';
  static const school = 'school';
  static const pickupDropoff = 'pickup_dropoff';
  static const vacation = 'vacation';
  static const reminder = 'reminder';
  static const other = 'other';

  static const List<String> all = [
    sleepover,
    sportsPractice,
    game,
    doctor,
    school,
    pickupDropoff,
    vacation,
    reminder,
    other,
  ];

  static String label(String key) {
    switch (key) {
      case sleepover:
        return 'Sleepover';
      case sportsPractice:
        return 'Sports practice';
      case game:
        return 'Game / match';
      case doctor:
        return 'Doctor appointment';
      case school:
        return 'School event';
      case pickupDropoff:
        return 'Pickup / drop-off';
      case vacation:
        return 'Vacation / travel';
      case reminder:
        return 'Reminder';
      default:
        return 'General plan';
    }
  }

  static IconData iconFor(String key) {
    switch (key) {
      case sleepover:
        return Icons.night_shelter_outlined;
      case sportsPractice:
      case game:
        return Icons.sports_soccer_outlined;
      case doctor:
        return Icons.medical_services_outlined;
      case school:
        return Icons.school_outlined;
      case pickupDropoff:
        return Icons.directions_car_outlined;
      case vacation:
        return Icons.flight_takeoff_outlined;
      case reminder:
        return Icons.notifications_active_outlined;
      default:
        return Icons.event_note_outlined;
    }
  }
}
