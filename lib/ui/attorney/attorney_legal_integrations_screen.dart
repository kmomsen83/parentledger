import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../config/feature_flags.dart';
import '../../services/attorney_firm_admin_service.dart';
import '../../services/attorney_legal_integrations_service.dart';
import '../../services/finance/feature_flags_service.dart';
import 'counsel_light_theme.dart';

/// Firm-admin Legal Practice Management Integration Hub (Phase 7).
///
/// Surfaces provider configuration status clearly. OAuth tokens are never
/// shown. Live API sync is off until a later rollout wires product exports
/// and provider credentials.
class AttorneyLegalIntegrationsScreen extends StatefulWidget {
  const AttorneyLegalIntegrationsScreen({super.key});

  @override
  State<AttorneyLegalIntegrationsScreen> createState() =>
      _AttorneyLegalIntegrationsScreenState();
}

class _AttorneyLegalIntegrationsScreenState
    extends State<AttorneyLegalIntegrationsScreen> {
  bool _busy = false;
  bool _loading = true;
  String? _error;
  String? _organizationId;
  LegalProvidersResult? _providers;
  List<LegalConnection> _connections = const [];
  List<LegalSyncJob> _jobs = const [];

  @override
  void initState() {
    super.initState();
    _bootstrap();
  }

  Future<void> _bootstrap() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final orgId = await AttorneyFirmAdminService.watchOrganizationId().first;
      if (!mounted) return;
      setState(() => _organizationId = orgId);
      if (orgId == null || orgId.isEmpty) {
        setState(() {
          _loading = false;
          _error =
              'No attorney organization is linked to this account. Provision a firm workspace first.';
        });
        return;
      }
      await _reload();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _reload() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final providers =
          await AttorneyLegalIntegrationsService.listProviders(
        organizationId: _organizationId,
      );
      final connections =
          await AttorneyLegalIntegrationsService.listConnections(
        organizationId: _organizationId,
      );
      List<LegalSyncJob> jobs = const [];
      try {
        jobs = await AttorneyLegalIntegrationsService.listSyncJobs(
          organizationId: _organizationId,
          limit: 25,
        );
      } catch (_) {
        // Jobs listing may fail before product wiring; keep providers visible.
      }
      if (!mounted) return;
      setState(() {
        _providers = providers;
        _connections = connections;
        _jobs = jobs;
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

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _busy = true);
    try {
      await action();
    } catch (e) {
      messenger.showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _beginAuth(LegalProviderStatus provider) async {
    if (!provider.flagEnabled) {
      _toast('${provider.displayName} feature flag is off.');
      return;
    }
    if (!provider.credentialsConfigured) {
      _toast(
        '${provider.displayName} is not configured. Add OAuth secrets on the server before connecting.',
      );
      return;
    }
    await _run(() async {
      final result = await AttorneyLegalIntegrationsService.beginAuth(
        provider: provider.provider,
        organizationId: _organizationId,
      );
      final uri = Uri.tryParse(result.authorizationUrl);
      if (uri == null) {
        throw Exception('Authorization URL was invalid.');
      }
      final launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
      if (!launched) {
        await Clipboard.setData(ClipboardData(text: result.authorizationUrl));
        _toast('Authorization URL copied. Live callback is not enabled yet.');
      } else {
        _toast(
          'Continue in the browser. Token exchange remains disabled until live rollout.',
        );
      }
      await _reload();
    });
  }

  Future<void> _revoke(LegalConnection connection) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Revoke connection'),
        content: Text(
          'Revoke the ${connection.provider} connection? Vaulted tokens will be deleted. Source documents in ParentLedger stay available.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Revoke'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    await _run(() async {
      await AttorneyLegalIntegrationsService.revokeConnection(
        connectionId: connection.connectionId,
        organizationId: _organizationId,
      );
      _toast('Connection revoked.');
      await _reload();
    });
  }

  void _toast(String message) {
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    return CounselLightSurface(
      child: Scaffold(
        appBar: AppBar(
          title: const Text('Legal integrations'),
          actions: [
            IconButton(
              tooltip: 'Refresh',
              onPressed: _busy || _loading ? null : _reload,
              icon: const Icon(Icons.refresh),
            ),
          ],
        ),
        body: _buildBody(),
      ),
    );
  }

  Widget _buildBody() {
    FeatureFlagsService.instance.ensureStarted();
    final flags = FeatureFlagsService.instance.flags;
    final hubOn = flags.isEnabled(FeatureFlag.legalIntegrationHubEnabled);

    if (!hubOn) {
      return _emptyState(
        icon: Icons.toggle_off_outlined,
        title: 'Integration hub is off',
        body:
            'The legalIntegrationHubEnabled flag is disabled. Firm integrations stay unavailable until an admin enables the flag.',
      );
    }

    if (_loading) {
      return const Center(child: CircularProgressIndicator());
    }

    if (_error != null) {
      return _emptyState(
        icon: Icons.error_outline,
        title: 'Unable to load integrations',
        body: _error!,
        actionLabel: 'Retry',
        onAction: _bootstrap,
      );
    }

    final providers = _providers;
    if (providers == null) {
      return _emptyState(
        icon: Icons.hub_outlined,
        title: 'No provider data',
        body: 'Provider descriptors were not returned.',
        actionLabel: 'Retry',
        onAction: _reload,
      );
    }

    return RefreshIndicator(
      onRefresh: _reload,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 32),
        children: [
          _banner(
            title: 'Practice management connectors',
            body:
                'Connect Clio, MyCase, or Smokeball when credentials are configured. OAuth tokens stay on the server. Live document sync is not enabled in this foundation build.',
          ),
          const SizedBox(height: 12),
          _metaRow(providers),
          const SizedBox(height: 24),
          Text(
            'Providers',
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
                  color: CounselPalette.navy,
                  fontWeight: FontWeight.w700,
                ),
          ),
          const SizedBox(height: 10),
          ...providers.providers.map(_providerTile),
          const SizedBox(height: 28),
          Text(
            'Connections',
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
                  color: CounselPalette.navy,
                  fontWeight: FontWeight.w700,
                ),
          ),
          const SizedBox(height: 10),
          if (_connections.isEmpty)
            _inlineNote(
              'No connections yet. Begin OAuth only after the provider shows Configured.',
            )
          else
            ..._connections.map(_connectionTile),
          const SizedBox(height: 28),
          Text(
            'Recent sync jobs',
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
                  color: CounselPalette.navy,
                  fontWeight: FontWeight.w700,
                ),
          ),
          const SizedBox(height: 10),
          if (_jobs.isEmpty)
            _inlineNote(
              'No sync jobs. Approved ParentLedger documents remain downloadable if a future sync fails.',
            )
          else
            ..._jobs.map(_jobTile),
        ],
      ),
    );
  }

  Widget _metaRow(LegalProvidersResult providers) {
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        _chip(
          providers.hubFlagEnabled ? 'Hub flag on' : 'Hub flag off',
          providers.hubFlagEnabled,
        ),
        _chip(
          providers.tokenVaultConfigured
              ? 'Token vault ready'
              : 'Token vault not configured',
          providers.tokenVaultConfigured,
        ),
        const _ChipLabel('Live API: off'),
      ],
    );
  }

  Widget _chip(String label, bool ok) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: ok ? const Color(0xffecfdf5) : const Color(0xfffff7ed),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(
          color: ok ? const Color(0xffa7f3d0) : const Color(0xfffed7aa),
        ),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 12,
          color: ok ? const Color(0xff065f46) : const Color(0xff9a3412),
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }

  Widget _providerTile(LegalProviderStatus p) {
    final canConnect = p.flagEnabled && p.credentialsConfigured;
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: CounselPalette.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  p.displayName,
                  style: const TextStyle(
                    fontWeight: FontWeight.w700,
                    color: CounselPalette.navy,
                    fontSize: 16,
                  ),
                ),
              ),
              Text(
                p.configurationLabel,
                style: TextStyle(
                  fontSize: 12,
                  fontWeight: FontWeight.w600,
                  color: canConnect
                      ? const Color(0xff065f46)
                      : CounselPalette.muted,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            p.statusMessage,
            style: const TextStyle(
              color: CounselPalette.muted,
              height: 1.35,
            ),
          ),
          const SizedBox(height: 12),
          Align(
            alignment: Alignment.centerLeft,
            child: FilledButton(
              onPressed: _busy || !canConnect ? null : () => _beginAuth(p),
              child: Text(
                canConnect ? 'Begin OAuth' : 'Not configured',
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _connectionTile(LegalConnection c) {
    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: CounselPalette.border),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  c.provider.toUpperCase(),
                  style: const TextStyle(
                    fontWeight: FontWeight.w700,
                    color: CounselPalette.navy,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  'Status: ${c.status}',
                  style: const TextStyle(color: CounselPalette.muted),
                ),
                if (c.externalAccountId != null &&
                    c.externalAccountId!.isNotEmpty)
                  Text(
                    'External account: ${c.externalAccountId}',
                    style: const TextStyle(color: CounselPalette.muted),
                  ),
              ],
            ),
          ),
          if (c.status != 'revoked')
            TextButton(
              onPressed: _busy ? null : () => _revoke(c),
              child: const Text('Revoke'),
            ),
        ],
      ),
    );
  }

  Widget _jobTile(LegalSyncJob job) {
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: CounselPalette.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            '${job.provider} · ${job.status}',
            style: const TextStyle(
              fontWeight: FontWeight.w600,
              color: CounselPalette.navy,
            ),
          ),
          const SizedBox(height: 4),
          Text(
            'Case ${job.caseId} · attempts ${job.attemptCount}/${job.maxAttempts}',
            style: const TextStyle(color: CounselPalette.muted, fontSize: 13),
          ),
          if (job.lastErrorSafe != null && job.lastErrorSafe!.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(
                job.lastErrorSafe!,
                style: const TextStyle(color: CounselPalette.danger, fontSize: 13),
              ),
            ),
          const SizedBox(height: 4),
          Text(
            job.sourcesRemainDownloadable
                ? 'Source documents remain downloadable in ParentLedger.'
                : 'Source availability unknown.',
            style: const TextStyle(color: CounselPalette.muted, fontSize: 12),
          ),
        ],
      ),
    );
  }

  Widget _banner({required String title, required String body}) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [Color(0xffeff6ff), Color(0xfff8fafc)],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: CounselPalette.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            title,
            style: const TextStyle(
              fontWeight: FontWeight.w700,
              color: CounselPalette.navy,
              fontSize: 18,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            body,
            style: const TextStyle(
              color: CounselPalette.muted,
              height: 1.4,
            ),
          ),
        ],
      ),
    );
  }

  Widget _inlineNote(String text) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: const Color(0xfff8fafc),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: CounselPalette.border),
      ),
      child: Text(
        text,
        style: const TextStyle(color: CounselPalette.muted, height: 1.35),
      ),
    );
  }

  Widget _emptyState({
    required IconData icon,
    required String title,
    required String body,
    String? actionLabel,
    VoidCallback? onAction,
  }) {
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 420),
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, size: 40, color: CounselPalette.muted),
              const SizedBox(height: 12),
              Text(
                title,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  fontWeight: FontWeight.w700,
                  color: CounselPalette.navy,
                  fontSize: 18,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                body,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: CounselPalette.muted,
                  height: 1.4,
                ),
              ),
              if (actionLabel != null && onAction != null) ...[
                const SizedBox(height: 16),
                FilledButton(onPressed: onAction, child: Text(actionLabel)),
              ],
            ],
          ),
        ),
      ),
    );
  }
}

class _ChipLabel extends StatelessWidget {
  const _ChipLabel(this.label);
  final String label;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: const Color(0xfff1f5f9),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: CounselPalette.border),
      ),
      child: Text(
        label,
        style: const TextStyle(
          fontSize: 12,
          color: CounselPalette.muted,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}
