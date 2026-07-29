import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';

/// Firm organization administration (Phase 3.1 / 3.1.1).
///
/// Streams are permission-scoped by Firestore rules. Mutations go through
/// callables that enforce `manageTeamMembers` server-side.
class AttorneyFirmAdminService {
  AttorneyFirmAdminService._();

  static final _functions =
      FirebaseFunctions.instanceFor(region: 'us-central1');
  static final _db = FirebaseFirestore.instance;

  static const roleOptions = <String>[
    'firm_admin',
    'partner',
    'attorney',
    'associate',
    'paralegal',
    'readonly_reviewer',
  ];

  static const languageOptions = <String>[
    'en',
    'es',
    'fr',
    'de',
    'pt',
    'it',
  ];

  static String roleLabel(String role) {
    switch (role) {
      case 'firm_admin':
        return 'Firm admin';
      case 'partner':
        return 'Partner';
      case 'attorney':
        return 'Attorney';
      case 'associate':
        return 'Associate';
      case 'paralegal':
        return 'Paralegal';
      case 'readonly_reviewer':
        return 'Read-only reviewer';
      default:
        return role.replaceAll('_', ' ');
    }
  }

  static String statusLabel(String status) {
    switch (status) {
      case 'active':
        return 'Active';
      case 'invited':
        return 'Invited';
      case 'disabled':
        return 'Disabled';
      default:
        return status;
    }
  }

  static Future<Map<String, dynamic>> _call(
    String name,
    Map<String, dynamic> data,
  ) async {
    try {
      final result = await _functions.httpsCallable(name).call(data);
      return Map<String, dynamic>.from(
        (result.data as Map?)?.cast<String, dynamic>() ??
            const <String, dynamic>{},
      );
    } on FirebaseFunctionsException catch (e) {
      throw Exception(_safeMessage(e));
    }
  }

  static String _safeMessage(FirebaseFunctionsException e) {
    final m = (e.message ?? '').trim();
    if (m.isNotEmpty &&
        m.length < 200 &&
        !m.toUpperCase().contains('INTERNAL') &&
        !m.contains('Firebase') &&
        !m.contains('firebase_functions')) {
      return m;
    }
    return switch (e.code) {
      'permission-denied' => 'You do not have permission for this action.',
      'unauthenticated' => 'Please sign in again.',
      'failed-precondition' =>
        e.message?.trim().isNotEmpty == true
            ? e.message!.trim()
            : 'This action is not available right now.',
      'invalid-argument' => 'Some information was invalid. Check and try again.',
      'not-found' =>
        'Firm workspace setup is not available yet. Please try again after the next update.',
      'unavailable' || 'deadline-exceeded' =>
        'The server is busy. Check your connection and try again.',
      'internal' =>
        'Could not complete this firm action. If this keeps happening, contact support.',
      _ => 'Something went wrong. Please try again.',
    };
  }

  static Stream<String?> watchOrganizationId() {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return Stream.value(null);
    return _db.collection('users').doc(uid).snapshots().map((snap) {
      final id = (snap.data() ?? const {})['organizationId'];
      final s = (id ?? '').toString().trim();
      return s.isEmpty ? null : s;
    });
  }

  static Stream<FirmOrganization?> watchOrganization(String organizationId) {
    return _db
        .collection('attorneyOrganizations')
        .doc(organizationId)
        .snapshots()
        .map((snap) => snap.exists ? FirmOrganization.fromDoc(snap) : null);
  }

  static Stream<List<FirmMember>> watchMembers(String organizationId) {
    return _db
        .collection('attorneyOrganizations')
        .doc(organizationId)
        .collection('members')
        .snapshots()
        .map((snap) {
      final list = snap.docs.map(FirmMember.fromDoc).toList();
      list.sort((a, b) {
        final byStatus = a.statusRank.compareTo(b.statusRank);
        if (byStatus != 0) return byStatus;
        return a.displayName.toLowerCase().compareTo(b.displayName.toLowerCase());
      });
      return list;
    });
  }

  static Stream<FirmMember?> watchMyMembership(String organizationId) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return Stream.value(null);
    return _db
        .collection('attorneyOrganizations')
        .doc(organizationId)
        .collection('members')
        .doc(uid)
        .snapshots()
        .map((snap) => snap.exists ? FirmMember.fromDoc(snap) : null);
  }

  /// Active members only — for collaborator pickers.
  static Stream<List<FirmMember>> watchActiveDirectory(String organizationId) {
    return watchMembers(organizationId).map(
      (all) => all.where((m) => m.isActive).toList(),
    );
  }

  static Future<Map<String, dynamic>> provisionOrganization({
    required String displayName,
  }) =>
      _call('provisionAttorneyOrganization', {'displayName': displayName});

  static Future<Map<String, dynamic>> updateProfile({
    String? displayName,
    String? logoUrl,
    String? address,
    String? phone,
    String? website,
    String? timeZone,
    String? defaultLanguage,
  }) =>
      _call('updateAttorneyOrganizationProfile', {
        if (displayName != null) 'displayName': displayName,
        if (logoUrl != null) 'logoUrl': logoUrl,
        if (address != null) 'address': address,
        if (phone != null) 'phone': phone,
        if (website != null) 'website': website,
        if (timeZone != null) 'timeZone': timeZone,
        if (defaultLanguage != null) 'defaultLanguage': defaultLanguage,
      });

  static Future<FirmOrganizationStats> fetchStatistics() async {
    final data = await _call('getAttorneyOrganizationStatistics', {});
    return FirmOrganizationStats.fromMap(data);
  }

  static Future<List<FirmActivityEvent>> fetchActivity({
    int limit = 50,
    String? eventType,
    String? actorUserId,
    String? caseId,
    DateTime? start,
    DateTime? end,
  }) async {
    final data = await _call('listAttorneyOrganizationActivity', {
      'limit': limit,
      if (eventType != null && eventType.isNotEmpty) 'eventType': eventType,
      if (actorUserId != null && actorUserId.isNotEmpty)
        'actorUserId': actorUserId,
      if (caseId != null && caseId.isNotEmpty) 'caseId': caseId,
      if (start != null) 'startMs': start.millisecondsSinceEpoch,
      if (end != null) 'endMs': end.millisecondsSinceEpoch,
    });
    final raw = data['events'];
    if (raw is! List) return const [];
    return raw
        .whereType<Map>()
        .map((e) => FirmActivityEvent.fromMap(Map<String, dynamic>.from(e)))
        .toList();
  }

  static Future<Map<String, dynamic>> upsertMember({
    String? targetUserId,
    String? inviteeEmail,
    required String role,
    String status = 'active',
    List<String>? teamPermissions,
  }) =>
      _call('upsertAttorneyOrganizationMember', {
        if (targetUserId != null && targetUserId.isNotEmpty)
          'targetUserId': targetUserId,
        if (inviteeEmail != null && inviteeEmail.isNotEmpty)
          'inviteeEmail': inviteeEmail,
        'role': role,
        'status': status,
        if (teamPermissions != null) 'teamPermissions': teamPermissions,
      });

  static Future<Map<String, dynamic>> setMemberStatus({
    required String targetUserId,
    required String status,
    required String role,
  }) =>
      upsertMember(
        targetUserId: targetUserId,
        role: role,
        status: status,
      );

  static Future<Map<String, dynamic>> setMemberRole({
    required String targetUserId,
    required String role,
    required String status,
  }) =>
      upsertMember(
        targetUserId: targetUserId,
        role: role,
        status: status,
      );
}

class FirmOrganization {
  const FirmOrganization({
    required this.id,
    required this.displayName,
    required this.status,
    required this.createdByUserId,
    this.logoUrl,
    this.address,
    this.phone,
    this.website,
    this.timeZone,
    this.defaultLanguage,
  });

  final String id;
  final String displayName;
  final String status;
  final String createdByUserId;
  final String? logoUrl;
  final String? address;
  final String? phone;
  final String? website;
  final String? timeZone;
  final String? defaultLanguage;

  factory FirmOrganization.fromDoc(
    DocumentSnapshot<Map<String, dynamic>> doc,
  ) {
    final m = doc.data() ?? const {};
    String? opt(String key) {
      final v = (m[key] ?? '').toString().trim();
      return v.isEmpty ? null : v;
    }

    return FirmOrganization(
      id: doc.id,
      displayName: (m['displayName'] ?? 'Firm').toString(),
      status: (m['status'] ?? 'active').toString(),
      createdByUserId: (m['createdByUserId'] ?? '').toString(),
      logoUrl: opt('logoUrl'),
      address: opt('address'),
      phone: opt('phone'),
      website: opt('website'),
      timeZone: opt('timeZone'),
      defaultLanguage: opt('defaultLanguage'),
    );
  }
}

class FirmOrganizationStats {
  const FirmOrganizationStats({
    required this.totalAttorneys,
    required this.activeMembers,
    required this.pendingInvitations,
    required this.disabledMembers,
    required this.totalCases,
    required this.totalExhibits,
    required this.teamActivityThisWeek,
  });

  final int totalAttorneys;
  final int activeMembers;
  final int pendingInvitations;
  final int disabledMembers;
  final int totalCases;
  final int totalExhibits;
  final int teamActivityThisWeek;

  factory FirmOrganizationStats.fromMap(Map<String, dynamic> m) {
    int n(String k) => (m[k] is num) ? (m[k] as num).round() : 0;
    return FirmOrganizationStats(
      totalAttorneys: n('totalAttorneys'),
      activeMembers: n('activeMembers'),
      pendingInvitations: n('pendingInvitations'),
      disabledMembers: n('disabledMembers'),
      totalCases: n('totalCases'),
      totalExhibits: n('totalExhibits'),
      teamActivityThisWeek: n('teamActivityThisWeek'),
    );
  }
}

class FirmActivityEvent {
  const FirmActivityEvent({
    required this.eventId,
    required this.eventType,
    this.actorUserId,
    this.actorRole,
    this.caseId,
    this.createdAtMs = 0,
    this.metadata = const {},
  });

  final String eventId;
  final String eventType;
  final String? actorUserId;
  final String? actorRole;
  final String? caseId;
  final int createdAtMs;
  final Map<String, dynamic> metadata;

  DateTime? get createdAt =>
      createdAtMs > 0 ? DateTime.fromMillisecondsSinceEpoch(createdAtMs) : null;

  String get label => eventType.replaceAll('_', ' ');

  factory FirmActivityEvent.fromMap(Map<String, dynamic> m) {
    final meta = m['metadata'];
    return FirmActivityEvent(
      eventId: (m['eventId'] ?? '').toString(),
      eventType: (m['eventType'] ?? '').toString(),
      actorUserId: (m['actorUserId'] ?? '').toString().trim().isEmpty
          ? null
          : (m['actorUserId'] ?? '').toString(),
      actorRole: (m['actorRole'] ?? '').toString().trim().isEmpty
          ? null
          : (m['actorRole'] ?? '').toString(),
      caseId: (m['caseId'] ?? '').toString().trim().isEmpty
          ? null
          : (m['caseId'] ?? '').toString(),
      createdAtMs: m['createdAtMs'] is num ? (m['createdAtMs'] as num).round() : 0,
      metadata: meta is Map
          ? Map<String, dynamic>.from(meta)
          : const <String, dynamic>{},
    );
  }
}

class FirmMember {
  const FirmMember({
    required this.userId,
    required this.displayName,
    required this.email,
    required this.role,
    required this.status,
    required this.teamPermissions,
    this.title,
    this.practiceArea,
    this.officeLocation,
    this.phone,
    this.photoUrl,
    this.lastLoginAt,
    this.lastActivityAt,
    this.joinedAt,
  });

  final String userId;
  final String displayName;
  final String? email;
  final String role;
  final String status;
  final List<String> teamPermissions;
  final String? title;
  final String? practiceArea;
  final String? officeLocation;
  final String? phone;
  final String? photoUrl;
  final DateTime? lastLoginAt;
  final DateTime? lastActivityAt;
  final DateTime? joinedAt;

  bool get isActive => status == 'active';
  bool get canManage =>
      role == 'firm_admin' ||
      role == 'partner' ||
      teamPermissions.contains('manageTeamMembers');

  int get statusRank {
    switch (status) {
      case 'active':
        return 0;
      case 'invited':
        return 1;
      case 'disabled':
        return 2;
      default:
        return 3;
    }
  }

  String get initials {
    final parts = displayName.trim().split(RegExp(r'\s+'));
    if (parts.isEmpty || parts.first.isEmpty) {
      final e = email ?? userId;
      return e.isEmpty ? '?' : e.substring(0, 1).toUpperCase();
    }
    if (parts.length == 1) return parts.first.substring(0, 1).toUpperCase();
    return (parts.first.substring(0, 1) + parts.last.substring(0, 1))
        .toUpperCase();
  }

  String get subtitle {
    final bits = <String>[
      AttorneyFirmAdminService.roleLabel(role),
      if (title != null && title!.isNotEmpty) title!,
      if (practiceArea != null && practiceArea!.isNotEmpty) practiceArea!,
      if (email != null && email!.isNotEmpty) email!,
    ];
    return bits.join(' · ');
  }

  static DateTime? _ts(dynamic v) {
    if (v is Timestamp) return v.toDate();
    return null;
  }

  factory FirmMember.fromDoc(DocumentSnapshot<Map<String, dynamic>> doc) {
    final m = doc.data() ?? const {};
    final perms = m['teamPermissions'];
    final emailRaw = (m['email'] ?? '').toString().trim();
    String? opt(String key) {
      final v = (m[key] ?? '').toString().trim();
      return v.isEmpty ? null : v;
    }

    return FirmMember(
      userId: doc.id,
      displayName: (m['displayName'] ?? 'Counsel').toString(),
      email: emailRaw.isEmpty ? null : emailRaw,
      role: (m['role'] ?? 'readonly_reviewer').toString(),
      status: (m['status'] ?? '').toString(),
      teamPermissions: perms is List
          ? perms.map((p) => p.toString()).toList()
          : const <String>[],
      title: opt('title'),
      practiceArea: opt('practiceArea'),
      officeLocation: opt('officeLocation'),
      phone: opt('phone'),
      photoUrl: opt('photoUrl'),
      lastLoginAt: _ts(m['lastLoginAt']),
      lastActivityAt: _ts(m['lastActivityAt']),
      joinedAt: _ts(m['joinedAt'] ?? m['createdAt']),
    );
  }
}
