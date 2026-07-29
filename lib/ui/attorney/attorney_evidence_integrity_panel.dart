import 'package:flutter/material.dart';

import '../../config/feature_flags.dart';
import '../../design/design.dart';
import '../../services/evidence_integrity_service.dart';
import '../../services/finance/feature_flags_service.dart';

/// Counsel Evidence Integrity panel — hidden unless [evidenceIntegrityEnabled].
class AttorneyEvidenceIntegrityPanel extends StatefulWidget {
  const AttorneyEvidenceIntegrityPanel({super.key, required this.caseId});

  final String caseId;

  @override
  State<AttorneyEvidenceIntegrityPanel> createState() =>
      _AttorneyEvidenceIntegrityPanelState();
}

class _AttorneyEvidenceIntegrityPanelState
    extends State<AttorneyEvidenceIntegrityPanel> {
  bool _busy = false;
  String? _status;
  String? _error;
  String? _lastCheckpointId;

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _chainLine(Map<String, dynamic>? m, String label) {
    if (m == null) return '$label: —';
    final valid = m['valid'] == true;
    final count = m['eventCount'];
    final msg = m['message']?.toString();
    if (valid) return '$label: valid ($count events)';
    return '$label: INVALID${msg != null ? ' — $msg' : ''}';
  }

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    final flags = FeatureFlagsService.instance.flags;
    if (!flags.isEnabled(FeatureFlag.evidenceIntegrityEnabled)) {
      return const SizedBox.shrink();
    }
    final checkpointsOn =
        flags.isEnabled(FeatureFlag.signedCheckpointsEnabled);

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: PLDesign.surface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: PLDesign.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'Evidence Integrity',
            style: PLDesign.sectionTitle.copyWith(fontSize: 15),
          ),
          const SizedBox(height: 4),
          Text(
            'Verifies the case event ledger and sealed source-record hashes. '
            'Does not copy messages, expenses, calendars, or documents.',
            style: PLDesign.caption.copyWith(height: 1.35),
          ),
          const SizedBox(height: 10),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              _Btn(
                label: 'Verify chains',
                icon: Icons.verified_outlined,
                busy: _busy,
                onTap: () => _run(() async {
                  final r = await EvidenceIntegrityService.verify(
                    caseId: widget.caseId,
                  );
                  final ledger = (r['caseLedger'] as Map?)
                      ?.cast<String, dynamic>();
                  final integrity = (r['integrityChain'] as Map?)
                      ?.cast<String, dynamic>();
                  setState(() {
                    _status = [
                      _chainLine(ledger, 'Case ledger'),
                      _chainLine(integrity, 'Integrity events'),
                      r['valid'] == true
                          ? 'Overall: valid'
                          : 'Overall: needs attention',
                    ].join('\n');
                  });
                }),
              ),
              _Btn(
                label: 'Seal snapshot',
                icon: Icons.lock_outline,
                busy: _busy,
                onTap: () => _run(() async {
                  final r = await EvidenceIntegrityService.createSnapshot(
                    caseId: widget.caseId,
                  );
                  setState(() {
                    _status =
                        'Sealed ${r['eventsCreated'] ?? 0} hash pointers '
                        '(seq ${r['firstSequenceNumber'] ?? '—'}–'
                        '${r['lastSequenceNumber'] ?? '—'}). '
                        'Source records were not duplicated.';
                  });
                }),
              ),
              if (checkpointsOn)
                _Btn(
                  label: 'Signed checkpoint',
                  icon: Icons.draw_outlined,
                  busy: _busy,
                  onTap: () => _run(() async {
                    final r = await EvidenceIntegrityService.createCheckpoint(
                      caseId: widget.caseId,
                    );
                    _lastCheckpointId = r['checkpointId']?.toString();
                    setState(() {
                      _status =
                          'Checkpoint ${_lastCheckpointId ?? ''} '
                          '(${r['verificationStatus']}) — '
                          '${r['eventCount']} events.';
                    });
                  }),
                ),
              _Btn(
                label: 'Source manifest',
                icon: Icons.description_outlined,
                busy: _busy,
                onTap: () => _run(() async {
                  final r = await EvidenceIntegrityService.generateManifest(
                    caseId: widget.caseId,
                    checkpointId: _lastCheckpointId,
                  );
                  setState(() {
                    _status =
                        'Manifest ${r['manifestId']} '
                        '(${r['entryCount']} entries). '
                        '${r['disclaimer'] ?? ''}';
                  });
                }),
              ),
            ],
          ),
          if (_busy) ...[
            const SizedBox(height: 10),
            const LinearProgressIndicator(minHeight: 2),
          ],
          if (_status != null) ...[
            const SizedBox(height: 10),
            Text(_status!, style: PLDesign.body.copyWith(height: 1.4)),
          ],
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(
              _error!,
              style: PLDesign.caption.copyWith(color: PLDesign.danger),
            ),
          ],
        ],
      ),
    );
  }
}

class _Btn extends StatelessWidget {
  const _Btn({
    required this.label,
    required this.icon,
    required this.onTap,
    required this.busy,
  });

  final String label;
  final IconData icon;
  final VoidCallback onTap;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    return OutlinedButton.icon(
      onPressed: busy ? null : onTap,
      icon: Icon(icon, size: 16),
      label: Text(label),
      style: OutlinedButton.styleFrom(
        foregroundColor: PLDesign.textPrimary,
        side: BorderSide(color: PLDesign.border),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      ),
    );
  }
}
