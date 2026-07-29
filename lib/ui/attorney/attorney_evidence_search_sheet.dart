import 'dart:async';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../services/attorney_bookmarks_service.dart';
import '../../services/attorney_ryno_service.dart';
import '../conversation_thread_screen.dart';
import 'counsel_light_theme.dart';

/// Cited evidence search over authorized case records. Never invents hits.
class AttorneyEvidenceSearchSheet extends StatefulWidget {
  const AttorneyEvidenceSearchSheet({super.key, required this.caseId});

  final String caseId;

  static Future<void> open(BuildContext context, {required String caseId}) {
    return showCounselModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (_) => AttorneyEvidenceSearchSheet(caseId: caseId),
    );
  }

  @override
  State<AttorneyEvidenceSearchSheet> createState() =>
      _AttorneyEvidenceSearchSheetState();
}

class _AttorneyEvidenceSearchSheetState
    extends State<AttorneyEvidenceSearchSheet> {
  static const int minQueryLength = 2;
  static const Duration debounce = Duration(milliseconds: 300);

  final _query = TextEditingController();
  final _focus = FocusNode();
  Timer? _debounce;
  int _requestGen = 0;
  bool _busy = false;
  String? _error;
  String? _permissionNote;
  CounselEvidenceSearchResult? _result;
  List<String> _recent = const [];
  int _selectedIndex = -1;

  @override
  void initState() {
    super.initState();
    _query.addListener(_onQueryChanged);
    _loadRecent();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _query.removeListener(_onQueryChanged);
    _query.dispose();
    _focus.dispose();
    super.dispose();
  }

  String get _recentKey {
    final uid = FirebaseAuth.instance.currentUser?.uid ?? 'anon';
    return 'counsel_recent_search:$uid:${widget.caseId}';
  }

  Future<void> _loadRecent() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final list = prefs.getStringList(_recentKey) ?? const <String>[];
      if (!mounted) return;
      setState(() => _recent = list.take(8).toList());
    } catch (_) {}
  }

  Future<void> _saveRecent(String q) async {
    final next = <String>[
      q,
      ..._recent.where((e) => e.toLowerCase() != q.toLowerCase()),
    ].take(8).toList();
    setState(() => _recent = next);
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setStringList(_recentKey, next);
    } catch (_) {}
  }

  void _onQueryChanged() {
    _debounce?.cancel();
    final q = _query.text.trim();
    if (q.length < minQueryLength) {
      setState(() {
        _busy = false;
        _error = null;
        _result = null;
        _permissionNote = null;
        _selectedIndex = -1;
      });
      return;
    }
    setState(() => _busy = true);
    _debounce = Timer(debounce, () => _run(q));
  }

  Future<void> _run(String q) async {
    final gen = ++_requestGen;
    setState(() {
      _busy = true;
      _error = null;
      _permissionNote = null;
    });
    try {
      final result = await AttorneyRynoService.searchCaseEvidence(
        caseId: widget.caseId,
        query: q,
      );
      if (!mounted || gen != _requestGen) return;
      await _saveRecent(q);
      if (!mounted || gen != _requestGen) return;
      setState(() {
        _result = result;
        _selectedIndex = result.results.isEmpty ? -1 : 0;
        _busy = false;
      });
    } catch (e) {
      if (!mounted || gen != _requestGen) return;
      final msg = e.toString();
      final denied = msg.contains('permission-denied') ||
          msg.contains('PERMISSION_DENIED') ||
          msg.contains('unauthenticated');
      setState(() {
        _error = denied
            ? 'You do not have permission to search this matter.'
            : msg;
        _permissionNote = denied
            ? 'Search results are limited to authorized counsel access.'
            : null;
        _busy = false;
      });
    }
  }

  void _activateSelected() {
    final r = _result;
    if (r == null || _selectedIndex < 0 || _selectedIndex >= r.results.length) {
      return;
    }
    _openHit(r.results[_selectedIndex]);
  }

  void _openHit(CounselEvidenceHit hit) {
    Navigator.pop(context);
    if (hit.recordType == 'message') {
      Navigator.push<void>(
        context,
        MaterialPageRoute<void>(
          builder: (_) => ConversationThreadScreen(
            title: 'Messages',
            caseId: widget.caseId,
            highlightMessageId: hit.recordId,
          ),
        ),
      );
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Opened ${hit.recordType} ${hit.recordId} citation (source remains in case records).',
          ),
        ),
      );
    }
  }

  List<InlineSpan> _highlight(String text, String query) {
    final q = query.trim();
    if (q.isEmpty || text.isEmpty) {
      return [TextSpan(text: text)];
    }
    final lower = text.toLowerCase();
    final needle = q.toLowerCase();
    final spans = <InlineSpan>[];
    var start = 0;
    while (true) {
      final idx = lower.indexOf(needle, start);
      if (idx < 0) {
        spans.add(TextSpan(text: text.substring(start)));
        break;
      }
      if (idx > start) {
        spans.add(TextSpan(text: text.substring(start, idx)));
      }
      spans.add(
        TextSpan(
          text: text.substring(idx, idx + needle.length),
          style: const TextStyle(
            fontWeight: FontWeight.w800,
            backgroundColor: Color(0xfffff3bf),
            color: Color(0xff0f172a),
          ),
        ),
      );
      start = idx + needle.length;
    }
    return spans;
  }

  @override
  Widget build(BuildContext context) {
    final bottom = MediaQuery.viewInsetsOf(context).bottom;
    final q = _query.text.trim();
    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.arrowDown): () {
          final n = _result?.results.length ?? 0;
          if (n == 0) return;
          setState(() => _selectedIndex = (_selectedIndex + 1).clamp(0, n - 1));
        },
        const SingleActivator(LogicalKeyboardKey.arrowUp): () {
          final n = _result?.results.length ?? 0;
          if (n == 0) return;
          setState(() => _selectedIndex = (_selectedIndex - 1).clamp(0, n - 1));
        },
        const SingleActivator(LogicalKeyboardKey.enter): _activateSelected,
      },
      child: Focus(
        autofocus: true,
        child: Padding(
          padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + bottom),
          child: SizedBox(
            height: MediaQuery.sizeOf(context).height * 0.78,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Text(
                  'Evidence search',
                  style: CounselPalette.sectionTitle,
                ),
                const SizedBox(height: 4),
                Text(
                  'Searches authorized messages, expenses, documents, and timeline '
                  'metadata. Results cite original records. Not legal advice.',
                  style: CounselPalette.caption.copyWith(height: 1.35),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _query,
                        focusNode: _focus,
                        style: CounselPalette.body,
                        textInputAction: TextInputAction.search,
                        onSubmitted: (_) {
                          final t = _query.text.trim();
                          if (t.length >= minQueryLength) _run(t);
                        },
                        decoration: InputDecoration(
                          labelText: 'Search query',
                          hintText: 'At least $minQueryLength characters',
                          suffixIcon: _busy
                              ? const Padding(
                                  padding: EdgeInsets.all(12),
                                  child: SizedBox(
                                    width: 16,
                                    height: 16,
                                    child: CircularProgressIndicator(
                                      strokeWidth: 2,
                                    ),
                                  ),
                                )
                              : (q.isEmpty
                                  ? null
                                  : IconButton(
                                      icon: const Icon(Icons.clear),
                                      onPressed: () {
                                        _requestGen++;
                                        _query.clear();
                                      },
                                    )),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    FilledButton(
                      onPressed: _busy || q.length < minQueryLength
                          ? null
                          : () => _run(q),
                      child: const Text('Search'),
                    ),
                  ],
                ),
                if (_recent.isNotEmpty && _result == null && q.isEmpty) ...[
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: _recent
                        .map(
                          (r) => ActionChip(
                            label: Text(r, style: const TextStyle(fontSize: 12)),
                            onPressed: () {
                              _query.text = r;
                              _query.selection = TextSelection.collapsed(
                                offset: r.length,
                              );
                              _run(r);
                            },
                          ),
                        )
                        .toList(),
                  ),
                ],
                if (_error != null) ...[
                  const SizedBox(height: 10),
                  Text(
                    _error!,
                    style: CounselPalette.caption.copyWith(color: CounselPalette.danger),
                  ),
                  if (_permissionNote != null)
                    Text(_permissionNote!, style: CounselPalette.caption),
                  TextButton(
                    onPressed: q.length >= minQueryLength ? () => _run(q) : null,
                    child: const Text('Retry'),
                  ),
                ],
                const SizedBox(height: 12),
                Expanded(child: _buildResults(q)),
                if (_result != null) ...[
                  Padding(
                    padding: const EdgeInsets.only(top: 8),
                    child: Builder(
                      builder: (context) {
                        final r = _result!;
                        final joinedTypes =
                            r.byType.entries.map((e) => '${e.key}:${e.value}').join(' · ');
                        final typeSummary =
                            r.byType.isEmpty ? '' : ' · $joinedTypes';
                        final matchedExtra = r.totalMatched > r.count
                            ? ' of ${r.totalMatched} matched'
                            : '';
                        final trunc = r.truncated ? ' (truncated)' : '';
                        return Text(
                          '${r.count} shown$matchedExtra$trunc$typeSummary',
                          style: CounselPalette.caption.copyWith(fontSize: 11),
                        );
                      },
                    ),
                  ),
                  if (_result!.disclaimer.isNotEmpty)
                    Text(
                      _result!.disclaimer,
                      style: CounselPalette.caption.copyWith(fontSize: 11),
                    ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildResults(String q) {
    if (q.isNotEmpty && q.length < minQueryLength) {
      return Center(
        child: Text(
          'Type at least $minQueryLength characters to search.',
          style: CounselPalette.caption,
        ),
      );
    }
    if (_result == null) {
      return Center(
        child: Text(
          _busy
              ? 'Searching authorized records…'
              : 'Enter a query to find cited evidence.',
          style: CounselPalette.caption,
        ),
      );
    }
    if (_result!.results.isEmpty) {
      return Center(
        child: Text(
          'No matching authorized records for this query.',
          style: CounselPalette.caption,
        ),
      );
    }
    return ListView.separated(
      itemCount: _result!.results.length,
      separatorBuilder: (_, __) => const SizedBox(height: 8),
      itemBuilder: (context, i) {
        final m = _result!.results[i];
        final selected = i == _selectedIndex;
        return Material(
          key: ValueKey('${m.recordType}-${m.recordId}'),
          color: selected ? const Color(0xffeff6ff) : CounselPalette.canvas,
          borderRadius: BorderRadius.circular(12),
          child: InkWell(
            borderRadius: BorderRadius.circular(12),
            onTap: () => _openHit(m),
            onLongPress: () async {
              final citation =
                  '[${m.occurredAt}] ${m.recordType}=${m.recordId}\n${m.snippet}';
              await Clipboard.setData(ClipboardData(text: citation));
              try {
                await AttorneyBookmarksService.add(
                  caseId: widget.caseId,
                  targetType: m.recordType,
                  targetId: m.recordId,
                  label: m.snippet.length > 80
                      ? '${m.snippet.substring(0, 80)}…'
                      : m.snippet,
                );
              } catch (_) {}
              if (!context.mounted) return;
              ScaffoldMessenger.of(context).showSnackBar(
                const SnackBar(
                  content: Text('Citation copied · bookmark saved'),
                ),
              );
            },
            child: Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Text(
                        m.recordType.toUpperCase(),
                        style: CounselPalette.caption.copyWith(
                          color: CounselPalette.accent,
                          fontWeight: FontWeight.w800,
                          fontSize: 11,
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          m.title,
                          style: CounselPalette.caption.copyWith(
                            fontWeight: FontWeight.w700,
                          ),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      Text(
                        m.matchKind,
                        style: CounselPalette.caption.copyWith(fontSize: 10),
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    m.occurredAt.isEmpty ? 'Unknown time' : m.occurredAt,
                    style: CounselPalette.caption.copyWith(
                      color: CounselPalette.accent,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text.rich(
                    TextSpan(
                      style: CounselPalette.body.copyWith(fontSize: 14, height: 1.35),
                      children: _highlight(m.snippet, q),
                    ),
                    maxLines: 4,
                    overflow: TextOverflow.ellipsis,
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Cite: ${m.recordType} ${m.recordId}',
                    style: CounselPalette.caption.copyWith(fontSize: 11),
                  ),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}
