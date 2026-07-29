import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';

import 'attorney_client_card_loader.dart';
import 'counsel_portal_cache.dart';

/// Shared memoized case-card loader for counsel screens.
///
/// Prevents [FutureBuilder] from re-firing [AttorneyClientCardLoader.loadAll]
/// on every Firestore snapshot rebuild. Uses [CounselPortalCache] so navigating
/// between Dashboard / Cases / Search feels instant on warm data.
class AttorneyCaseCardsScope extends StatefulWidget {
  const AttorneyCaseCardsScope({
    super.key,
    required this.uid,
    required this.linkDocs,
    required this.builder,
    this.lightweight = false,
    this.refreshToken = 0,
  });

  final String uid;
  final List<QueryDocumentSnapshot<Map<String, dynamic>>> linkDocs;
  final bool lightweight;
  /// Bump to force a reload (e.g. pull-to-refresh).
  final int refreshToken;
  final Widget Function(
    BuildContext context,
    List<AttorneyClientCardVm> models,
    bool loading,
    Object? error,
  ) builder;

  @override
  State<AttorneyCaseCardsScope> createState() => _AttorneyCaseCardsScopeState();
}

class _AttorneyCaseCardsScopeState extends State<AttorneyCaseCardsScope> {
  Future<List<AttorneyClientCardVm>>? _future;
  String? _signature;
  List<AttorneyClientCardVm>? _lastGood;

  String _sig() {
    final ids = widget.linkDocs.map((d) {
      final data = d.data();
      final caseId = (data['caseId'] ?? d.id).toString();
      final st = (data['status'] ?? data['accessStatus'] ?? '').toString();
      return '$caseId|$st';
    }).join(',');
    return '${widget.uid}|${widget.lightweight}|${widget.refreshToken}|$ids';
  }

  void _ensureFuture({bool force = false}) {
    final next = _sig();
    if (!force && _signature == next && _future != null) return;
    _signature = next;
    final cacheKey = CounselPortalCache.instance.keyFor(
      'cases',
      extra: '${widget.lightweight}|${widget.linkDocs.length}|${next.hashCode}',
    );
    final cached =
        CounselPortalCache.instance.get<List<AttorneyClientCardVm>>(cacheKey);
    if (cached != null && !force) {
      _lastGood = cached;
      _future = Future.value(cached);
      return;
    }
    _future = AttorneyClientCardLoader.loadAll(
      widget.linkDocs,
      widget.uid,
      lightweight: widget.lightweight,
    ).then((models) {
      CounselPortalCache.instance.set(
        cacheKey,
        models,
        ttl: CounselPortalCache.caseListTtl,
      );
      _lastGood = models;
      return models;
    });
  }

  @override
  void didUpdateWidget(covariant AttorneyCaseCardsScope oldWidget) {
    super.didUpdateWidget(oldWidget);
    _ensureFuture();
  }

  @override
  void initState() {
    super.initState();
    _ensureFuture();
  }

  @override
  Widget build(BuildContext context) {
    _ensureFuture();
    return FutureBuilder<List<AttorneyClientCardVm>>(
      future: _future,
      builder: (context, snap) {
        final loading = snap.connectionState != ConnectionState.done &&
            _lastGood == null;
        final models = snap.data ?? _lastGood ?? const <AttorneyClientCardVm>[];
        return widget.builder(context, models, loading, snap.error);
      },
    );
  }
}

/// Lightweight skeleton used while counsel lists hydrate.
class CounselListSkeleton extends StatelessWidget {
  const CounselListSkeleton({super.key, this.rows = 4});

  final int rows;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: List.generate(rows, (i) {
        return Container(
          margin: const EdgeInsets.only(bottom: 10),
          height: 64,
          decoration: BoxDecoration(
            color: const Color(0xffe2e8f0),
            borderRadius: BorderRadius.circular(10),
          ),
        );
      }),
    );
  }
}
