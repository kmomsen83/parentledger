import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../services/attorney_firm_admin_service.dart';
import '../../services/counsel_display_names.dart';
import 'counsel_light_theme.dart';

/// Firm-wide activity / audit console (Phase 3.1.1).
class AttorneyFirmActivityScreen extends StatefulWidget {
  const AttorneyFirmActivityScreen({super.key});

  @override
  State<AttorneyFirmActivityScreen> createState() =>
      _AttorneyFirmActivityScreenState();
}

class _AttorneyFirmActivityScreenState
    extends State<AttorneyFirmActivityScreen> {
  final _search = TextEditingController();
  String _eventFilter = 'all';
  bool _loading = true;
  String? _error;
  List<FirmActivityEvent> _events = const [];

  static const _eventTypes = <String>[
    'all',
    'organization_created',
    'member_invited',
    'member_role_changed',
    'member_removed',
    'firm_profile_updated',
    'team_exhibit_set_created',
    'team_exhibit_locked',
    'team_exhibit_unlocked',
    'team_exhibit_version_restored',
    'team_exhibit_export_generated',
  ];

  @override
  void initState() {
    super.initState();
    _reload();
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _reload() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final events = await AttorneyFirmAdminService.fetchActivity(
        limit: 100,
        eventType: _eventFilter == 'all' ? null : _eventFilter,
      );
      if (!mounted) return;
      setState(() {
        _events = events;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  List<FirmActivityEvent> get _filtered {
    final q = _search.text.trim().toLowerCase();
    if (q.isEmpty) return _events;
    return _events.where((e) {
      final hay =
          '${e.eventType} ${e.actorUserId ?? ''} ${e.caseId ?? ''} ${e.actorRole ?? ''}'
              .toLowerCase();
      return hay.contains(q);
    }).toList();
  }

  @override
  Widget build(BuildContext context) {
    return CounselLightSurface(
      child: ColoredBox(
        color: const Color(0xfff8fafc),
        child: _buildList(context),
      ),
    );
  }

  Widget _buildList(BuildContext context) {
    return ListView(
      padding: const EdgeInsets.fromLTRB(24, 20, 24, 40),
      children: [
        Row(
          children: [
            const Expanded(
              child: Text(
                'Firm activity',
                style: TextStyle(
                  fontSize: 22,
                  fontWeight: FontWeight.w800,
                  color: Color(0xff0f172a),
                ),
              ),
            ),
            IconButton(
              onPressed: _loading ? null : _reload,
              icon: const Icon(Icons.refresh),
              tooltip: 'Refresh',
            ),
          ],
        ),
        const SizedBox(height: 6),
        const Text(
          'Organization and workspace events visible to authorized firm members.',
          style: TextStyle(color: Color(0xff64748b), height: 1.4),
        ),
        const SizedBox(height: 16),
        Wrap(
          spacing: 12,
          runSpacing: 12,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            SizedBox(
              width: 280,
              child: TextField(
                controller: _search,
                onChanged: (_) => setState(() {}),
                decoration: InputDecoration(
                  hintText: 'Search actor, matter, event…',
                  prefixIcon: const Icon(Icons.search, size: 20),
                  filled: true,
                  fillColor: Colors.white,
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(10),
                    borderSide: const BorderSide(color: Color(0xffe2e8f0)),
                  ),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(10),
                    borderSide: const BorderSide(color: Color(0xffe2e8f0)),
                  ),
                  contentPadding: const EdgeInsets.symmetric(horizontal: 12),
                ),
              ),
            ),
            DropdownButtonHideUnderline(
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: const Color(0xffe2e8f0)),
                ),
                child: DropdownButton<String>(
                  value: _eventFilter,
                  items: [
                    for (final t in _eventTypes)
                      DropdownMenuItem(
                        value: t,
                        child: Text(t == 'all'
                            ? 'All event types'
                            : t.replaceAll('_', ' ')),
                      ),
                  ],
                  onChanged: (v) {
                    if (v == null) return;
                    setState(() => _eventFilter = v);
                    _reload();
                  },
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 20),
        if (_loading)
          const Padding(
            padding: EdgeInsets.all(40),
            child: Center(child: CircularProgressIndicator()),
          )
        else if (_error != null)
          _EmptyState(
            icon: Icons.lock_outline,
            title: 'Unable to load activity',
            body: _error!,
          )
        else if (_filtered.isEmpty)
          const _EmptyState(
            icon: Icons.history_toggle_off,
            title: 'No activity yet',
            body:
                'Firm profile changes, member updates, and team exhibit events will appear here.',
          )
        else
          ..._filtered.map((e) => _ActivityTile(event: e)),
      ],
    );
  }
}

class _ActivityTile extends StatelessWidget {
  const _ActivityTile({required this.event});

  final FirmActivityEvent event;

  @override
  Widget build(BuildContext context) {
    final when = event.createdAt == null
        ? 'Unknown time'
        : DateFormat.yMMMd().add_jm().format(event.createdAt!);
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      elevation: 0,
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: const BorderSide(color: Color(0xffe2e8f0)),
      ),
      child: ListTile(
        leading: CircleAvatar(
          backgroundColor: const Color(0xff0f172a),
          child: Icon(
            _iconFor(event.eventType),
            color: Colors.white,
            size: 18,
          ),
        ),
        title: Text(
          event.label,
          style: const TextStyle(
            fontWeight: FontWeight.w700,
            color: Color(0xff0f172a),
          ),
        ),
        subtitle: FutureBuilder<String>(
          future: () async {
            final parts = <String>[];
            if (event.actorRole != null && event.actorRole!.trim().isNotEmpty) {
              parts.add(event.actorRole!);
            }
            final actorId = event.actorUserId?.trim() ?? '';
            if (actorId.isNotEmpty) {
              parts.add(
                await CounselDisplayNames.resolve(actorId, fallback: 'Counsel'),
              );
            }
            if (event.caseId != null && event.caseId!.trim().isNotEmpty) {
              parts.add('Linked matter');
            }
            parts.add(when);
            return parts.join(' · ');
          }(),
          builder: (context, snap) => Text(
            snap.data ?? when,
            style: const TextStyle(color: Color(0xff64748b), height: 1.35),
          ),
        ),
        isThreeLine: true,
      ),
    );
  }

  IconData _iconFor(String type) {
    if (type.contains('lock')) return Icons.lock_outline;
    if (type.contains('member')) return Icons.person_outline;
    if (type.contains('export')) return Icons.ios_share_outlined;
    if (type.contains('version')) return Icons.history;
    if (type.contains('organization') || type.contains('firm')) {
      return Icons.account_balance_outlined;
    }
    return Icons.event_note_outlined;
  }
}

class _EmptyState extends StatelessWidget {
  const _EmptyState({
    required this.icon,
    required this.title,
    required this.body,
  });

  final IconData icon;
  final String title;
  final String body;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(28),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: const Color(0xffe2e8f0)),
      ),
      child: Column(
        children: [
          Icon(icon, size: 36, color: const Color(0xff94a3b8)),
          const SizedBox(height: 12),
          Text(
            title,
            style: const TextStyle(
              fontWeight: FontWeight.w700,
              fontSize: 16,
              color: Color(0xff0f172a),
            ),
          ),
          const SizedBox(height: 6),
          Text(
            body,
            textAlign: TextAlign.center,
            style: const TextStyle(color: Color(0xff64748b), height: 1.4),
          ),
        ],
      ),
    );
  }
}
