import 'package:flutter/material.dart';

import '../../services/attorney_firm_admin_service.dart';

/// Firm member directory picker for collaborator assignment.
/// Returns the selected [FirmMember], or null if canceled.
class AttorneyFirmDirectoryPicker {
  AttorneyFirmDirectoryPicker._();

  static Future<FirmMember?> show(
    BuildContext context, {
    required String organizationId,
    String title = 'Select firm member',
    String? excludeUserId,
    Set<String> excludeUserIds = const {},
  }) {
    return showModalBottomSheet<FirmMember>(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (ctx) => _DirectorySheet(
        organizationId: organizationId,
        title: title,
        excludeUserIds: {
          if (excludeUserId != null) excludeUserId,
          ...excludeUserIds,
        },
      ),
    );
  }
}

class _DirectorySheet extends StatefulWidget {
  const _DirectorySheet({
    required this.organizationId,
    required this.title,
    required this.excludeUserIds,
  });

  final String organizationId;
  final String title;
  final Set<String> excludeUserIds;

  @override
  State<_DirectorySheet> createState() => _DirectorySheetState();
}

class _DirectorySheetState extends State<_DirectorySheet> {
  final _query = TextEditingController();

  @override
  void dispose() {
    _query.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final height = MediaQuery.sizeOf(context).height * 0.72;
    return SizedBox(
      height: height,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Center(
              child: Container(
                width: 40,
                height: 4,
                decoration: BoxDecoration(
                  color: const Color(0xffcbd5e1),
                  borderRadius: BorderRadius.circular(999),
                ),
              ),
            ),
            const SizedBox(height: 14),
            Text(
              widget.title,
              style: const TextStyle(
                fontSize: 18,
                fontWeight: FontWeight.w700,
                color: Color(0xff0f172a),
              ),
            ),
            const SizedBox(height: 4),
            const Text(
              'Active members of your firm with counsel accounts.',
              style: TextStyle(fontSize: 13, color: Color(0xff64748b), height: 1.35),
            ),
            const SizedBox(height: 14),
            TextField(
              controller: _query,
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(
                hintText: 'Search by name or email',
                prefixIcon: const Icon(Icons.search, size: 20),
                filled: true,
                fillColor: const Color(0xfff8fafc),
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(10),
                  borderSide: const BorderSide(color: Color(0xffe2e8f0)),
                ),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(10),
                  borderSide: const BorderSide(color: Color(0xffe2e8f0)),
                ),
              ),
            ),
            const SizedBox(height: 12),
            Expanded(
              child: StreamBuilder<List<FirmMember>>(
                stream: AttorneyFirmAdminService.watchActiveDirectory(
                  widget.organizationId,
                ),
                builder: (context, snap) {
                  if (snap.hasError) {
                    return const Center(
                      child: Text(
                        'Could not load firm directory.',
                        style: TextStyle(color: Color(0xffb91c1c)),
                      ),
                    );
                  }
                  if (!snap.hasData) {
                    return const Center(child: CircularProgressIndicator());
                  }
                  final q = _query.text.trim().toLowerCase();
                  final members = snap.data!
                      .where((m) => !widget.excludeUserIds.contains(m.userId))
                      .where((m) {
                        if (q.isEmpty) return true;
                        return m.displayName.toLowerCase().contains(q) ||
                            (m.email ?? '').toLowerCase().contains(q) ||
                            m.role.toLowerCase().contains(q);
                      })
                      .toList();
                  if (members.isEmpty) {
                    return const Center(
                      child: Text(
                        'No matching active members.',
                        style: TextStyle(color: Color(0xff64748b)),
                      ),
                    );
                  }
                  return ListView.separated(
                    itemCount: members.length,
                    separatorBuilder: (_, __) => const Divider(height: 1),
                    itemBuilder: (context, i) {
                      final m = members[i];
                      return ListTile(
                        contentPadding: EdgeInsets.zero,
                        leading: CircleAvatar(
                          backgroundColor: const Color(0xffe2e8f0),
                          foregroundColor: const Color(0xff0f172a),
                          child: Text(
                            m.initials,
                            style: const TextStyle(
                              fontWeight: FontWeight.w700,
                              fontSize: 13,
                            ),
                          ),
                        ),
                        title: Text(
                          m.displayName,
                          style: const TextStyle(
                            fontWeight: FontWeight.w600,
                            color: Color(0xff0f172a),
                          ),
                        ),
                        subtitle: Text(
                          m.subtitle,
                          style: const TextStyle(
                            fontSize: 12.5,
                            color: Color(0xff64748b),
                          ),
                        ),
                        trailing: const Icon(
                          Icons.chevron_right,
                          color: Color(0xff94a3b8),
                        ),
                        onTap: () => Navigator.pop(context, m),
                      );
                    },
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}
