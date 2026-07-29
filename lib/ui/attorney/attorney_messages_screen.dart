import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';

import '../../models/attorney_message.dart';
import '../../services/attorney_messaging_service.dart';
import 'attorney_message_compose_screen.dart';
import 'attorney_message_detail_screen.dart';
import 'counsel_light_theme.dart';

/// Counsel one-way Messages inbox: list, search, filters, compose.
class AttorneyMessagesScreen extends StatefulWidget {
  const AttorneyMessagesScreen({
    super.key,
    this.initialClientId,
    this.initialCaseId,
  });

  final String? initialClientId;
  final String? initialCaseId;

  @override
  State<AttorneyMessagesScreen> createState() => _AttorneyMessagesScreenState();
}

class _AttorneyMessagesScreenState extends State<AttorneyMessagesScreen> {
  final _searchCtrl = TextEditingController();
  AttorneyMessageListFilter _filter = AttorneyMessageListFilter.all;
  String? _clientFilterId;
  List<LinkedClientOption> _clients = const [];
  bool _loadingClients = true;

  @override
  void initState() {
    super.initState();
    _clientFilterId = widget.initialClientId;
    _loadClients();
    _searchCtrl.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadClients() async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      setState(() => _loadingClients = false);
      return;
    }
    try {
      final list = await AttorneyMessagingService.loadLinkedClients(uid);
      if (!mounted) return;
      setState(() {
        _clients = list;
        _loadingClients = false;
      });
    } catch (_) {
      if (mounted) setState(() => _loadingClients = false);
    }
  }

  Future<void> _openCompose() async {
    await Navigator.push<void>(
      context,
      MaterialPageRoute<void>(
        builder: (_) => AttorneyMessageComposeScreen(
          initialClientId: _clientFilterId ?? widget.initialClientId,
          initialCaseId: widget.initialCaseId,
          linkedClients: _clients,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return const SizedBox.shrink();

    return CounselLightSurface(
      child: Scaffold(
        backgroundColor: CounselPalette.canvas,
        appBar: AppBar(
          title: const Text('Messages'),
          backgroundColor: CounselPalette.surface,
          foregroundColor: CounselPalette.navy,
          elevation: 0,
          actions: [
            IconButton(
              tooltip: 'New message (N)',
              onPressed: _openCompose,
              icon: const Icon(Icons.edit_outlined),
            ),
          ],
        ),
        floatingActionButton: FloatingActionButton.extended(
          onPressed: _openCompose,
          backgroundColor: CounselPalette.navy,
          foregroundColor: Colors.white,
          icon: const Icon(Icons.add),
          label: const Text('New Message'),
        ),
        body: CallbackShortcuts(
          bindings: {
            const SingleActivator(LogicalKeyboardKey.keyN): _openCompose,
          },
          child: Focus(
            autofocus: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
                  child: TextField(
                    controller: _searchCtrl,
                    decoration: InputDecoration(
                      hintText: 'Search subject, body, client, category…',
                      prefixIcon: const Icon(Icons.search),
                      filled: true,
                      fillColor: Colors.white,
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(10),
                        borderSide: const BorderSide(color: CounselPalette.border),
                      ),
                      enabledBorder: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(10),
                        borderSide: const BorderSide(color: CounselPalette.border),
                      ),
                    ),
                  ),
                ),
                SizedBox(
                  height: 44,
                  child: ListView(
                    scrollDirection: Axis.horizontal,
                    padding: const EdgeInsets.symmetric(horizontal: 12),
                    children: [
                      _FilterChip(
                        label: _loadingClients
                            ? 'Client…'
                            : (_clientFilterId == null
                                ? 'All clients'
                                : (_clients
                                        .where((c) => c.clientId == _clientFilterId)
                                        .map((c) => c.displayName)
                                        .followedBy(const ['Client'])
                                        .first)),
                        selected: _clientFilterId != null,
                        onTap: _pickClientFilter,
                      ),
                      ...AttorneyMessageListFilter.values.map(
                        (f) => _FilterChip(
                          label: f.label,
                          selected: _filter == f,
                          onTap: () => setState(() => _filter = f),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(height: 4),
                Expanded(
                  child: StreamBuilder<List<AttorneyMessage>>(
                    stream: AttorneyMessagingService.watchAttorneyMessages(
                      attorneyId: uid,
                      clientId: _clientFilterId,
                      limit: 80,
                    ),
                    builder: (context, snap) {
                      if (snap.hasError) {
                        return Center(
                          child: Text(
                            'Unable to load messages.\n${snap.error}',
                            textAlign: TextAlign.center,
                            style: CounselPalette.caption,
                          ),
                        );
                      }
                      if (!snap.hasData) {
                        return const Center(child: CircularProgressIndicator());
                      }
                      var items = snap.data!;
                      items = items.where(_filter.matches).toList();
                      items = AttorneyMessagingService.applyLocalSearch(
                        items,
                        _searchCtrl.text,
                      );
                      if (items.isEmpty) {
                        return Center(
                          child: Padding(
                            padding: const EdgeInsets.all(32),
                            child: Text(
                              _searchCtrl.text.trim().isNotEmpty
                                  ? 'No messages match your search.'
                                  : 'No messages yet. Send a one-way message to a linked client.',
                              textAlign: TextAlign.center,
                              style: CounselPalette.body.copyWith(
                                color: CounselPalette.muted,
                              ),
                            ),
                          ),
                        );
                      }
                      return ListView.separated(
                        padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
                        itemCount: items.length,
                        separatorBuilder: (_, __) => const SizedBox(height: 8),
                        itemBuilder: (context, i) {
                          final m = items[i];
                          return _MessageRow(
                            message: m,
                            onTap: () {
                              Navigator.push<void>(
                                context,
                                MaterialPageRoute<void>(
                                  builder: (_) => AttorneyMessageDetailScreen(
                                    messageId: m.id,
                                  ),
                                ),
                              );
                            },
                          );
                        },
                      );
                    },
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _pickClientFilter() async {
    final choice = await showModalBottomSheet<String?>(
      context: context,
      showDragHandle: true,
      builder: (ctx) {
        return SafeArea(
          child: ListView(
            shrinkWrap: true,
            children: [
              ListTile(
                title: const Text('All clients'),
                onTap: () => Navigator.pop(ctx, ''),
              ),
              ..._clients.map(
                (c) => ListTile(
                  title: Text(c.displayName),
                  subtitle: Text(c.caseId, style: CounselPalette.caption),
                  onTap: () => Navigator.pop(ctx, c.clientId),
                ),
              ),
            ],
          ),
        );
      },
    );
    if (!mounted || choice == null) return;
    setState(() => _clientFilterId = choice.isEmpty ? null : choice);
  }
}

class _FilterChip extends StatelessWidget {
  const _FilterChip({
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 4),
      child: FilterChip(
        label: Text(label),
        selected: selected,
        onSelected: (_) => onTap(),
        selectedColor: CounselPalette.accent.withValues(alpha: 0.15),
        checkmarkColor: CounselPalette.accent,
        labelStyle: TextStyle(
          color: selected ? CounselPalette.navy : CounselPalette.muted,
          fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
          fontSize: 13,
        ),
        side: BorderSide(
          color: selected ? CounselPalette.accent : CounselPalette.border,
        ),
        backgroundColor: Colors.white,
      ),
    );
  }
}

class _MessageRow extends StatelessWidget {
  const _MessageRow({required this.message, required this.onTap});

  final AttorneyMessage message;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final m = message;
    final date = m.sentAt ?? m.createdAt;
    final dateStr =
        date == null ? '' : DateFormat.MMMd().add_jm().format(date.toLocal());

    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 12),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: CounselPalette.border),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (m.showsUrgentBadge)
                const Padding(
                  padding: EdgeInsets.only(right: 8, top: 2),
                  child: Icon(Icons.priority_high, color: Color(0xffb91c1c), size: 20),
                )
              else if (m.priority == 'important')
                const Padding(
                  padding: EdgeInsets.only(right: 8, top: 2),
                  child: Icon(Icons.label_important_outline,
                      color: Color(0xffc2410c), size: 18),
                ),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      m.subject.isEmpty ? '(No subject)' : m.subject,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: CounselPalette.body.copyWith(
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      m.clientName,
                      style: CounselPalette.caption,
                    ),
                    if (m.preview.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        m.preview,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: CounselPalette.caption.copyWith(height: 1.3),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 10),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(dateStr, style: CounselPalette.caption),
                  const SizedBox(height: 6),
                  _StatusPill(label: m.deliveryLabel, draft: m.isDraft),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _StatusPill extends StatelessWidget {
  const _StatusPill({required this.label, this.draft = false});

  final String label;
  final bool draft;

  @override
  Widget build(BuildContext context) {
    final color = draft
        ? CounselPalette.muted
        : label == 'Read'
            ? const Color(0xff15803d)
            : CounselPalette.accent;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w700,
          color: color,
        ),
      ),
    );
  }
}
