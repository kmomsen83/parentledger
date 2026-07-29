import 'package:cloud_firestore/cloud_firestore.dart';

import 'attorney_case_priority.dart';
import '../models/user_role.dart';
import 'attorney_case_status_service.dart';
import 'counsel_portal_cache.dart';
import 'firestore_fields.dart';

/// Row model for attorney multi-client dashboard cards.
class AttorneyClientCardVm {
  const AttorneyClientCardVm({
    required this.caseId,
    required this.parentNamesLabel,
    required this.caseTitle,
    required this.isActive,
    required this.caseStatusLabel,
    required this.status,
    required this.lastActivityDisplay,
    required this.unreadNotificationsCount,
    this.childNames = const [],
  });

  final String caseId;
  final String parentNamesLabel;

  /// Matter display name from `cases/{id}` (falls back if missing).
  final String caseTitle;

  /// Derived from link metadata + whether both parents appear on the matter.
  final bool isActive;

  /// Counsel-facing badge: Active / Pending / Closed.
  final String caseStatusLabel;
  final AttorneyCaseStatus status;
  final DateTime? lastActivityDisplay;

  /// Unread in-app notifications tagged with this [caseId] (counsel inbox).
  final int unreadNotificationsCount;

  /// Children on `cases/{caseId}/children` (names counsel may review).
  final List<String> childNames;

  String get childNamesLabel {
    if (childNames.isEmpty) return 'No children on file';
    if (childNames.length == 1) return childNames.first;
    if (childNames.length == 2) {
      return '${childNames[0]} & ${childNames[1]}';
    }
    return '${childNames[0]}, ${childNames[1]} +${childNames.length - 2}';
  }

  int get childCount => childNames.length;
}

class AttorneyClientCardLoader {
  AttorneyClientCardLoader._();

  static final _db = FirebaseFirestore.instance;

  static bool _looksLikeUid(String value) {
    final v = value.trim();
    if (v.length < 20 || v.length > 36) return false;
    if (v.contains(' ') || v.contains('@')) return false;
    return RegExp(r'^[A-Za-z0-9_-]+$').hasMatch(v);
  }

  static String _nameFromUserDoc(Map<String, dynamic>? d) {
    if (d == null) return '';
    final dn = (d['displayName'] ?? '').toString().trim();
    if (dn.isNotEmpty && !_looksLikeUid(dn)) return dn;
    final fn = (d['firstName'] ?? '').toString().trim();
    final ln = (d['lastName'] ?? '').toString().trim();
    final full = '$fn $ln'.trim();
    if (full.isNotEmpty) return full;
    final em = (d['email'] ?? '').toString().trim();
    if (em.isNotEmpty) return em.split('@').first;
    return '';
  }

  static String _caseTitleFromData(Map<String, dynamic>? caseData) {
    if (caseData == null) return 'Co-parenting matter';
    for (final key in ['caseName', 'title', 'name', 'matterTitle']) {
      final v = (caseData[key] ?? '').toString().trim();
      if (v.isNotEmpty) return v;
    }
    return 'Co-parenting matter';
  }

  /// Loads one counsel card.
  ///
  /// [lightweight] skips children enumeration and uses a cheaper status
  /// snapshot — intended for search pickers and large firm lists.
  static Future<AttorneyClientCardVm> load({
    required String caseId,
    required Map<String, dynamic> attorneyLinkRow,
    int unreadNotificationsCount = 0,
    bool lightweight = false,
  }) async {
    final cacheKey = CounselPortalCache.instance.keyFor(
      'card',
      caseId: caseId,
      extra: lightweight ? 'light' : 'full',
    );
    final cached = CounselPortalCache.instance.get<AttorneyClientCardVm>(cacheKey);
    if (cached != null &&
        cached.unreadNotificationsCount == unreadNotificationsCount) {
      return cached;
    }

    final caseSnap = await _db.collection('cases').doc(caseId).get();
    final caseData = caseSnap.data();
    final caseTitle = _caseTitleFromData(caseData);

    final status = lightweight
        ? await AttorneyCaseStatusService.computeLight(caseId, caseData: caseData)
        : await AttorneyCaseStatusService.compute(caseId, caseData: caseData);

    final ids = FirestoreFields.readCaseMemberIds(caseData ?? {});
    final userSnaps = await Future.wait(
      ids.map((id) async {
        try {
          return await _db.collection('users').doc(id).get();
        } catch (_) {
          return null;
        }
      }),
    );

    final namesForLabel = <String>[];
    var parentCount = 0;

    // Prefer denormalized counsel-facing labels on the attorney link (never UIDs).
    for (final key in [
      'parentNamesLabel',
      'clientDisplayName',
      'clientName',
      'partyNamesLabel',
    ]) {
      final raw = (attorneyLinkRow[key] ?? '').toString().trim();
      if (raw.isNotEmpty && !_looksLikeUid(raw)) {
        namesForLabel.add(raw);
        break;
      }
    }

    for (final s in userSnaps) {
      if (s == null || !s.exists) continue;
      final role = UserRole.fromObject(s.data()?['role']);
      if (role.isAttorney) continue;
      parentCount++;
      if (namesForLabel.length < 2) {
        final n = _nameFromUserDoc(s.data());
        if (n.isNotEmpty && !_looksLikeUid(n) && !namesForLabel.contains(n)) {
          namesForLabel.add(n);
        }
      }
    }

    final linkedClientId =
        (attorneyLinkRow['clientUserId'] ?? '').toString().trim();
    if (namesForLabel.isEmpty && linkedClientId.isNotEmpty) {
      try {
        final clientSnap =
            await _db.collection('users').doc(linkedClientId).get();
        if (clientSnap.exists) {
          final n = _nameFromUserDoc(clientSnap.data());
          if (n.isNotEmpty && !_looksLikeUid(n)) {
            namesForLabel.add(n);
          }
          parentCount = parentCount < 1 ? 1 : parentCount;
        }
      } catch (_) {}
    }

    final linkStatus =
        (attorneyLinkRow['status'] ??
                attorneyLinkRow['accessStatus'] ??
                'active')
            .toString()
            .toLowerCase();
    final isActive = linkStatus != 'pending' &&
        linkStatus != 'closed' &&
        linkStatus != 'archived' &&
        linkStatus != 'inactive' &&
        linkStatus != 'revoked' &&
        parentCount >= 1;

    final String caseStatusLabel;
    if (linkStatus == 'closed' ||
        linkStatus == 'archived' ||
        linkStatus == 'inactive' ||
        linkStatus == 'revoked') {
      caseStatusLabel = 'Closed';
    } else if (linkStatus == 'pending' || parentCount < 1) {
      caseStatusLabel = 'Pending';
    } else {
      caseStatusLabel = 'Active';
    }

    String parentNamesLabel;
    if (namesForLabel.isEmpty) {
      parentNamesLabel = 'Clients';
    } else if (namesForLabel.length == 1) {
      parentNamesLabel = namesForLabel.first;
    } else {
      parentNamesLabel = '${namesForLabel[0]} & ${namesForLabel[1]}';
    }

    final childNames = <String>[];
    if (!lightweight) {
      try {
        final childrenSnap = await _db
            .collection('cases')
            .doc(caseId)
            .collection('children')
            .limit(20)
            .get();
        for (final d in childrenSnap.docs) {
          final n = (d.data()['name'] ?? '').toString().trim();
          if (n.isNotEmpty) childNames.add(n);
        }
        childNames.sort((a, b) => a.toLowerCase().compareTo(b.toLowerCase()));
      } catch (_) {}
    }

    final vm = AttorneyClientCardVm(
      caseId: caseId,
      parentNamesLabel: parentNamesLabel,
      caseTitle: caseTitle,
      isActive: isActive,
      caseStatusLabel: caseStatusLabel,
      status: status,
      lastActivityDisplay: status.lastActivityAt,
      unreadNotificationsCount: unreadNotificationsCount,
      childNames: childNames,
    );
    CounselPortalCache.instance.set(
      cacheKey,
      vm,
      ttl: CounselPortalCache.caseListTtl,
    );
    return vm;
  }

  static Future<Map<String, int>> _unreadNotificationsByCase(
    String attorneyUid,
  ) async {
    final map = <String, int>{};
    try {
      final snap = await _db
          .collection('notifications')
          .doc(attorneyUid)
          .collection('items')
          .where('read', isEqualTo: false)
          .limit(200)
          .get();
      for (final d in snap.docs) {
        final raw = d.data()['caseId'];
        final cid = raw == null ? '' : raw.toString().trim();
        if (cid.isEmpty) continue;
        map[cid] = (map[cid] ?? 0) + 1;
      }
    } catch (_) {}
    return map;
  }

  static Future<List<AttorneyClientCardVm>> loadAll(
    List<QueryDocumentSnapshot<Map<String, dynamic>>> linkDocs,
    String attorneyUid, {
    bool lightweight = false,
  }) async {
    CounselPortalCache.instance.bindCurrentUser();
    final unreadByCase = lightweight
        ? const <String, int>{}
        : await _unreadNotificationsByCase(attorneyUid);
    final out = await Future.wait(
      linkDocs.map((doc) async {
        final data = doc.data();
        final caseId = (data['caseId'] ?? doc.id).toString();
        final unread = unreadByCase[caseId] ?? 0;
        return load(
          caseId: caseId,
          attorneyLinkRow: data,
          unreadNotificationsCount: unread,
          lightweight: lightweight,
        );
      }),
    );
    out.sort((a, b) {
      final ra = AttorneyCasePriorityResolver.sortRank(a.status.priority);
      final rb = AttorneyCasePriorityResolver.sortRank(b.status.priority);
      if (ra != rb) return ra.compareTo(rb);
      final aTs = a.lastActivityDisplay?.millisecondsSinceEpoch ?? 0;
      final bTs = b.lastActivityDisplay?.millisecondsSinceEpoch ?? 0;
      if (aTs != bTs) return bTs.compareTo(aTs);
      if (a.status.issueCount != b.status.issueCount) {
        return b.status.issueCount.compareTo(a.status.issueCount);
      }
      return a.caseId.compareTo(b.caseId);
    });
    return out;
  }
}
