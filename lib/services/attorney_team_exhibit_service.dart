import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';

/// Team-shared attorney exhibit workspaces (Phase 3.1).
///
/// Reads are firm + matter + permission scoped by security rules; every
/// mutation goes through a flag-gated callable that enforces permissions and
/// optimistic concurrency server-side. References and overlays only — source
/// evidence is never copied or modified.
class AttorneyTeamExhibitService {
  AttorneyTeamExhibitService._();

  static final _functions =
      FirebaseFunctions.instanceFor(region: 'us-central1');
  static final _db = FirebaseFirestore.instance;

  /// Firm binding written server-side on `users/{uid}`.
  static Stream<String?> watchOrganizationId() {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return Stream.value(null);
    return _db.collection('users').doc(uid).snapshots().map((snap) {
      final id = (snap.data() ?? const {})['organizationId'];
      final s = (id ?? '').toString().trim();
      return s.isEmpty ? null : s;
    });
  }

  /// The caller's own firm membership row (role + effective permissions).
  static Stream<TeamMembership?> watchMembership(String organizationId) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return Stream.value(null);
    return _db
        .collection('attorneyOrganizations')
        .doc(organizationId)
        .collection('members')
        .doc(uid)
        .snapshots()
        .map((snap) => snap.exists ? TeamMembership.fromDoc(snap) : null);
  }

  static CollectionReference<Map<String, dynamic>> _setsCol(
    String organizationId,
    String caseId,
  ) {
    return _db
        .collection('attorneyOrganizations')
        .doc(organizationId)
        .collection('matters')
        .doc(caseId)
        .collection('exhibitSets');
  }

  static Stream<List<TeamExhibitSet>> watchSets({
    required String organizationId,
    required String caseId,
    bool includeArchived = false,
  }) {
    return _setsCol(organizationId, caseId)
        .orderBy('updatedAt', descending: true)
        .snapshots()
        .map((snap) {
      final list = snap.docs.map(TeamExhibitSet.fromDoc).toList();
      if (includeArchived) return list;
      return list.where((s) => s.status != 'archived').toList();
    });
  }

  static Stream<List<TeamExhibitItem>> watchItems({
    required String organizationId,
    required String caseId,
    required String exhibitSetId,
  }) {
    return _setsCol(organizationId, caseId)
        .doc(exhibitSetId)
        .collection('items')
        .orderBy('sortIndex')
        .snapshots()
        .map((snap) => snap.docs.map(TeamExhibitItem.fromDoc).toList());
  }

  static Stream<List<TeamExhibitVersion>> watchVersions({
    required String organizationId,
    required String caseId,
    required String exhibitSetId,
  }) {
    return _setsCol(organizationId, caseId)
        .doc(exhibitSetId)
        .collection('versions')
        .orderBy('version', descending: true)
        .limit(50)
        .snapshots()
        .map((snap) => snap.docs.map(TeamExhibitVersion.fromDoc).toList());
  }

  static Stream<List<TeamExhibitActivity>> watchActivity({
    required String organizationId,
    required String caseId,
    required String exhibitSetId,
  }) {
    return _setsCol(organizationId, caseId)
        .doc(exhibitSetId)
        .collection('activity')
        .orderBy('timestamp', descending: true)
        .limit(100)
        .snapshots()
        .map((snap) => snap.docs.map(TeamExhibitActivity.fromDoc).toList());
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
      final conflict = TeamEditConflict.tryParse(e);
      if (conflict != null) throw conflict;
      rethrow;
    }
  }

  // --- Organization ---------------------------------------------------------

  static Future<Map<String, dynamic>> provisionOrganization({
    required String displayName,
  }) =>
      _call('provisionAttorneyOrganization', {'displayName': displayName});

  // --- Sets ----------------------------------------------------------------

  static Future<Map<String, dynamic>> createSet({
    required String caseId,
    required String title,
    String labelScheme = 'letters',
    String visibility = 'team',
  }) =>
      _call('createTeamExhibitSet', {
        'caseId': caseId,
        'title': title,
        'labelScheme': labelScheme,
        'visibility': visibility,
      });

  static Future<Map<String, dynamic>> updateSet({
    required String caseId,
    required String exhibitSetId,
    required int expectedVersion,
    String? title,
    String? status,
    bool overrideLock = false,
  }) =>
      _call('updateTeamExhibitSet', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'expectedVersion': expectedVersion,
        if (title != null) 'title': title,
        if (status != null) 'status': status,
        'overrideLock': overrideLock,
      });

  static Future<Map<String, dynamic>> archiveSet({
    required String caseId,
    required String exhibitSetId,
    required int expectedVersion,
  }) =>
      _call('deleteOrArchiveTeamExhibitSet', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'expectedVersion': expectedVersion,
      });

  static Future<Map<String, dynamic>> restoreSet({
    required String caseId,
    required String exhibitSetId,
    required int expectedVersion,
  }) =>
      _call('restoreTeamExhibitSet', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'expectedVersion': expectedVersion,
      });

  // --- Items ---------------------------------------------------------------

  static Future<Map<String, dynamic>> addItem({
    required String caseId,
    required String exhibitSetId,
    required int expectedVersion,
    required String recordType,
    required String recordId,
    String? recordPath,
    String? sourceContextNote,
    bool overrideLock = false,
  }) =>
      _call('addTeamExhibitItem', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'expectedVersion': expectedVersion,
        'recordType': recordType,
        'recordId': recordId,
        if (recordPath != null) 'recordPath': recordPath,
        if (sourceContextNote != null) 'sourceContextNote': sourceContextNote,
        'overrideLock': overrideLock,
      });

  static Future<Map<String, dynamic>> removeItem({
    required String caseId,
    required String exhibitSetId,
    required String itemId,
    required int expectedVersion,
    bool overrideLock = false,
  }) =>
      _call('removeTeamExhibitItem', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'itemId': itemId,
        'expectedVersion': expectedVersion,
        'overrideLock': overrideLock,
      });

  static Future<Map<String, dynamic>> reorderItems({
    required String caseId,
    required String exhibitSetId,
    required List<String> orderedItemIds,
    required int expectedVersion,
    bool overrideLock = false,
  }) =>
      _call('reorderTeamExhibitItems', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'orderedItemIds': orderedItemIds,
        'expectedVersion': expectedVersion,
        'overrideLock': overrideLock,
      });

  static Future<Map<String, dynamic>> addNote({
    required String caseId,
    required String exhibitSetId,
    required String note,
    required int expectedVersion,
    String? itemId,
  }) =>
      _call('addTeamExhibitNote', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'note': note,
        'expectedVersion': expectedVersion,
        if (itemId != null) 'itemId': itemId,
      });

  // --- Collaborators -------------------------------------------------------

  static Future<Map<String, dynamic>> addCollaborator({
    required String caseId,
    required String exhibitSetId,
    required String collaboratorUserId,
    required int expectedVersion,
    String? role,
    List<String>? permissions,
  }) =>
      _call('addTeamExhibitCollaborator', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'collaboratorUserId': collaboratorUserId,
        'expectedVersion': expectedVersion,
        if (role != null) 'role': role,
        if (permissions != null) 'permissions': permissions,
      });

  static Future<Map<String, dynamic>> removeCollaborator({
    required String caseId,
    required String exhibitSetId,
    required String collaboratorUserId,
    required int expectedVersion,
  }) =>
      _call('removeTeamExhibitCollaborator', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'collaboratorUserId': collaboratorUserId,
        'expectedVersion': expectedVersion,
      });

  static Future<Map<String, dynamic>> updateCollaboratorPermissions({
    required String caseId,
    required String exhibitSetId,
    required String collaboratorUserId,
    required List<String> permissions,
    required int expectedVersion,
    String? role,
  }) =>
      _call('updateTeamExhibitCollaboratorPermissions', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'collaboratorUserId': collaboratorUserId,
        'permissions': permissions,
        'expectedVersion': expectedVersion,
        if (role != null) 'role': role,
      });

  static Future<Map<String, dynamic>> assignLeadAttorney({
    required String caseId,
    required String exhibitSetId,
    required String leadAttorneyUserId,
    required int expectedVersion,
  }) =>
      _call('assignTeamExhibitLeadAttorney', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'leadAttorneyUserId': leadAttorneyUserId,
        'expectedVersion': expectedVersion,
      });

  static Future<Map<String, dynamic>> transferOwnership({
    required String caseId,
    required String exhibitSetId,
    required String newOwnerUserId,
    required int expectedVersion,
  }) =>
      _call('transferTeamExhibitOwnership', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'newOwnerUserId': newOwnerUserId,
        'expectedVersion': expectedVersion,
      });

  // --- Locking -------------------------------------------------------------

  static Future<Map<String, dynamic>> lockSet({
    required String caseId,
    required String exhibitSetId,
    required int expectedVersion,
    String lockState = 'soft_locked',
  }) =>
      _call('lockTeamExhibitSet', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'expectedVersion': expectedVersion,
        'lockState': lockState,
      });

  static Future<Map<String, dynamic>> unlockSet({
    required String caseId,
    required String exhibitSetId,
    required int expectedVersion,
  }) =>
      _call('unlockTeamExhibitSet', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'expectedVersion': expectedVersion,
      });

  static Future<Map<String, dynamic>> overrideLock({
    required String caseId,
    required String exhibitSetId,
    required int expectedVersion,
    String? reason,
  }) =>
      _call('overrideTeamExhibitLock', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'expectedVersion': expectedVersion,
        if (reason != null) 'reason': reason,
      });

  // --- Versions ------------------------------------------------------------

  static Future<Map<String, dynamic>> restoreVersion({
    required String caseId,
    required String exhibitSetId,
    required String versionId,
    required int expectedVersion,
  }) =>
      _call('restoreTeamExhibitVersion', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'versionId': versionId,
        'expectedVersion': expectedVersion,
      });

  // --- Legacy private-set compatibility ------------------------------------

  static Future<Map<String, dynamic>> clonePrivateToTeam({
    required String caseId,
    required String legacySetId,
  }) =>
      _call('clonePrivateExhibitToTeam', {
        'caseId': caseId,
        'legacySetId': legacySetId,
        'confirm': true,
      });

  static Future<Map<String, dynamic>> convertPrivateToTeam({
    required String caseId,
    required String legacySetId,
  }) =>
      _call('convertPrivateExhibitToTeam', {
        'caseId': caseId,
        'legacySetId': legacySetId,
        'confirm': true,
      });

  static Future<Map<String, dynamic>> shareWithTeam({
    required String caseId,
    required String exhibitSetId,
    required int expectedVersion,
  }) =>
      _call('sharePrivateExhibitWithTeam', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        'expectedVersion': expectedVersion,
        'confirm': true,
      });

  // --- Manifest / export ---------------------------------------------------

  static Future<Map<String, dynamic>> generateManifest({
    required String caseId,
    required String exhibitSetId,
    String? idempotencyKey,
  }) =>
      _call('generateTeamExhibitManifest', {
        'caseId': caseId,
        'exhibitSetId': exhibitSetId,
        if (idempotencyKey != null) 'idempotencyKey': idempotencyKey,
      });
}

/// Thrown when another firm member edited the set first.
class TeamEditConflict implements Exception {
  const TeamEditConflict({
    required this.currentVersion,
    required this.lastEditedByUserId,
    required this.changedFields,
  });

  final int currentVersion;
  final String? lastEditedByUserId;
  final List<String> changedFields;

  static TeamEditConflict? tryParse(FirebaseFunctionsException e) {
    if (e.code != 'aborted' && e.message != 'edit_conflict') return null;
    final details = e.details;
    if (details is! Map) return null;
    if ((details['code'] ?? '').toString() != 'edit_conflict') return null;
    final fields = details['changedFields'];
    return TeamEditConflict(
      currentVersion: (details['currentVersion'] is num)
          ? (details['currentVersion'] as num).toInt()
          : 0,
      lastEditedByUserId: details['lastEditedByUserId']?.toString(),
      changedFields:
          fields is List ? fields.map((f) => f.toString()).toList() : const [],
    );
  }

  @override
  String toString() =>
      'This exhibit set was updated by another member (now version '
      '$currentVersion). Reload before saving.';
}

class TeamMembership {
  const TeamMembership({
    required this.userId,
    required this.role,
    required this.status,
    required this.permissions,
  });

  final String userId;
  final String role;
  final String status;
  final List<String> permissions;

  bool get isActive => status == 'active';

  bool can(String permission) => permissions.contains(permission);

  /// Mirrors ROLE_DEFAULT_TEAM_PERMISSIONS in team_roles.ts. The server is the
  /// authority; this only decides which controls are worth rendering.
  static const Map<String, List<String>> roleDefaults = {
    'firm_admin': _all,
    'partner': _all,
    'attorney': [
      'viewTeamExhibitSets',
      'createTeamExhibitSets',
      'editTeamExhibitSets',
      'reorderTeamExhibitItems',
      'addTeamRedactions',
      'removeTeamRedactions',
      'addTeamNotes',
      'exportTeamExhibits',
      'viewTeamExhibitHistory',
      'archiveTeamExhibitSets',
      'restoreTeamExhibitSets',
      'lockTeamExhibitSets',
      'unlockTeamExhibitSets',
    ],
    'associate': _staff,
    'paralegal': _staff,
    'readonly_reviewer': ['viewTeamExhibitSets', 'viewTeamExhibitHistory'],
  };

  static const List<String> _all = [
    'viewTeamExhibitSets',
    'createTeamExhibitSets',
    'editTeamExhibitSets',
    'reorderTeamExhibitItems',
    'addTeamRedactions',
    'removeTeamRedactions',
    'addTeamNotes',
    'manageTeamMembers',
    'exportTeamExhibits',
    'archiveTeamExhibitSets',
    'restoreTeamExhibitSets',
    'viewTeamExhibitHistory',
    'lockTeamExhibitSets',
    'unlockTeamExhibitSets',
  ];

  static const List<String> _staff = [
    'viewTeamExhibitSets',
    'editTeamExhibitSets',
    'reorderTeamExhibitItems',
    'addTeamRedactions',
    'removeTeamRedactions',
    'addTeamNotes',
    'viewTeamExhibitHistory',
  ];

  factory TeamMembership.fromDoc(DocumentSnapshot<Map<String, dynamic>> doc) {
    final m = doc.data() ?? const {};
    final role = (m['role'] ?? 'readonly_reviewer').toString();
    final explicit = m['teamPermissions'];
    final overrides = explicit is List
        ? explicit.map((p) => p.toString()).toList()
        : const <String>[];
    return TeamMembership(
      userId: doc.id,
      role: role,
      status: (m['status'] ?? '').toString(),
      permissions: overrides.isNotEmpty
          ? overrides
          : (roleDefaults[role] ?? const <String>[]),
    );
  }
}

class TeamExhibitSet {
  const TeamExhibitSet({
    required this.id,
    required this.caseId,
    required this.title,
    required this.visibility,
    required this.status,
    required this.lockState,
    required this.version,
    required this.itemCount,
    required this.ownerUserId,
    required this.createdByDisplayName,
    required this.assignedLeadAttorneyUserId,
    required this.collaboratorUserIds,
    required this.lastEditedByUserId,
    required this.lastEditedAt,
    required this.legacySourceSetId,
  });

  final String id;
  final String caseId;
  final String title;
  final String visibility;
  final String status;
  final String lockState;
  final int version;
  final int itemCount;
  final String ownerUserId;
  final String createdByDisplayName;
  final String? assignedLeadAttorneyUserId;
  final List<String> collaboratorUserIds;
  final String? lastEditedByUserId;
  final DateTime? lastEditedAt;
  final String? legacySourceSetId;

  bool get isTeamVisible => visibility == 'team';
  bool get isArchived => status == 'archived';
  bool get isExportLocked => lockState == 'export_locked';
  bool get isSoftLocked => lockState == 'soft_locked';
  bool get isLocked => lockState != 'unlocked';

  factory TeamExhibitSet.fromDoc(DocumentSnapshot<Map<String, dynamic>> doc) {
    final m = doc.data() ?? const {};
    final collaborators = m['collaboratorUserIds'];
    final edited = m['lastEditedAt'];
    String? nonEmpty(Object? v) {
      final s = (v ?? '').toString().trim();
      return s.isEmpty ? null : s;
    }

    return TeamExhibitSet(
      id: doc.id,
      caseId: (m['caseId'] ?? '').toString(),
      title: (m['title'] ?? '').toString(),
      visibility: (m['visibility'] ?? 'team').toString(),
      status: (m['status'] ?? 'draft').toString(),
      lockState: (m['lockState'] ?? 'unlocked').toString(),
      version: (m['version'] is num) ? (m['version'] as num).toInt() : 1,
      itemCount: (m['itemCount'] is num) ? (m['itemCount'] as num).toInt() : 0,
      ownerUserId: (m['ownerUserId'] ?? '').toString(),
      createdByDisplayName: (m['createdByDisplayName'] ?? '').toString(),
      assignedLeadAttorneyUserId: nonEmpty(m['assignedLeadAttorneyUserId']),
      collaboratorUserIds: collaborators is List
          ? collaborators.map((c) => c.toString()).toList()
          : const <String>[],
      lastEditedByUserId: nonEmpty(m['lastEditedByUserId']),
      lastEditedAt: edited is Timestamp ? edited.toDate() : null,
      legacySourceSetId: nonEmpty(m['legacySourceSetId']),
    );
  }
}

class TeamExhibitItem {
  const TeamExhibitItem({
    required this.id,
    required this.recordType,
    required this.recordId,
    required this.exhibitLabel,
    required this.sortIndex,
    required this.redactionCount,
  });

  final String id;
  final String recordType;
  final String recordId;
  final String exhibitLabel;
  final int sortIndex;
  final int redactionCount;

  factory TeamExhibitItem.fromDoc(DocumentSnapshot<Map<String, dynamic>> doc) {
    final m = doc.data() ?? const {};
    final redactions = m['redactionIds'];
    return TeamExhibitItem(
      id: doc.id,
      recordType: (m['recordType'] ?? '').toString(),
      recordId: (m['recordId'] ?? '').toString(),
      exhibitLabel: (m['exhibitLabel'] ?? '').toString(),
      sortIndex: (m['sortIndex'] is num) ? (m['sortIndex'] as num).toInt() : 0,
      redactionCount: redactions is List ? redactions.length : 0,
    );
  }
}

class TeamExhibitVersion {
  const TeamExhibitVersion({
    required this.id,
    required this.version,
    required this.reason,
    required this.createdByDisplayName,
    required this.createdAt,
    required this.restoredFromVersion,
  });

  final String id;
  final int version;
  final String reason;
  final String createdByDisplayName;
  final DateTime? createdAt;
  final int? restoredFromVersion;

  factory TeamExhibitVersion.fromDoc(
    DocumentSnapshot<Map<String, dynamic>> doc,
  ) {
    final m = doc.data() ?? const {};
    final created = m['createdAt'];
    return TeamExhibitVersion(
      id: doc.id,
      version: (m['version'] is num) ? (m['version'] as num).toInt() : 0,
      reason: (m['reason'] ?? '').toString(),
      createdByDisplayName: (m['createdByDisplayName'] ?? '').toString(),
      createdAt: created is Timestamp ? created.toDate() : null,
      restoredFromVersion: (m['restoredFromVersion'] is num)
          ? (m['restoredFromVersion'] as num).toInt()
          : null,
    );
  }
}

class TeamExhibitActivity {
  const TeamExhibitActivity({
    required this.id,
    required this.eventType,
    required this.actorDisplayName,
    required this.actorRole,
    required this.newVersion,
    required this.timestamp,
  });

  final String id;
  final String eventType;
  final String actorDisplayName;
  final String actorRole;
  final int? newVersion;
  final DateTime? timestamp;

  factory TeamExhibitActivity.fromDoc(
    DocumentSnapshot<Map<String, dynamic>> doc,
  ) {
    final m = doc.data() ?? const {};
    final ts = m['timestamp'];
    return TeamExhibitActivity(
      id: doc.id,
      eventType: (m['eventType'] ?? '').toString(),
      actorDisplayName: (m['actorDisplayName'] ?? '').toString(),
      actorRole: (m['actorRole'] ?? '').toString(),
      newVersion:
          (m['newVersion'] is num) ? (m['newVersion'] as num).toInt() : null,
      timestamp: ts is Timestamp ? ts.toDate() : null,
    );
  }
}
