import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../services/attorney_ryno_service.dart';
import '../legal_export_center_screen.dart';
import 'counsel_light_theme.dart';

/// Prepares a grounded court packet from case records via Ryno bridge.
class AttorneyCourtPacketSheet extends StatefulWidget {
  const AttorneyCourtPacketSheet({super.key, required this.caseId});

  final String caseId;

  static Future<void> open(BuildContext context, {required String caseId}) {
    return showCounselModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (_) => AttorneyCourtPacketSheet(caseId: caseId),
    );
  }

  @override
  State<AttorneyCourtPacketSheet> createState() =>
      _AttorneyCourtPacketSheetState();
}

class _AttorneyCourtPacketSheetState extends State<AttorneyCourtPacketSheet> {
  final _title = TextEditingController(text: 'ParentLedger Court Packet');
  bool _busy = false;
  String? _error;
  RynoCourtPacketResult? _result;

  @override
  void dispose() {
    _title.dispose();
    super.dispose();
  }

  Future<void> _prepare() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final result = await AttorneyRynoService.prepareCourtPacket(
        caseId: widget.caseId,
        title: _title.text.trim(),
      );
      if (!mounted) return;
      setState(() => _result = result);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final bottom = MediaQuery.viewInsetsOf(context).bottom;
    return Padding(
      padding: EdgeInsets.fromLTRB(16, 16, 16, 16 + bottom),
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.72,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('Court package', style: CounselPalette.sectionTitle),
            const SizedBox(height: 4),
            Text(
              'Builds a packet from documented messages for this matter. '
              'Logged on the case. Not a court filing and not legal advice.',
              style: CounselPalette.caption.copyWith(height: 1.35),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _title,
              style: CounselPalette.body,
              decoration: const InputDecoration(labelText: 'Packet title'),
            ),
            const SizedBox(height: 12),
            FilledButton(
              onPressed: _busy ? null : _prepare,
              child: _busy
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Text('Prepare packet'),
            ),
            if (_error != null) ...[
              const SizedBox(height: 10),
              Text(
                _error!,
                style: CounselPalette.caption.copyWith(
                  color: CounselPalette.danger,
                ),
              ),
            ],
            if (_result != null) ...[
              const SizedBox(height: 14),
              Text(
                'Packet ${_result!.packetId} · ${_result!.messageCount} messages',
                style: CounselPalette.caption.copyWith(
                  fontWeight: FontWeight.w700,
                  color: CounselPalette.navy,
                ),
              ),
              const SizedBox(height: 8),
              Expanded(
                child: Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: CounselPalette.canvas,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: CounselPalette.border),
                  ),
                  child: SingleChildScrollView(
                    child: SelectableText(
                      _result!.markdown.isEmpty
                          ? 'Packet created. Open Export center for branded PDFs.'
                          : _result!.markdown,
                      style: CounselPalette.caption.copyWith(
                        height: 1.4,
                        color: CounselPalette.navy,
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 8),
              Row(
                children: [
                  OutlinedButton(
                    onPressed: () async {
                      await Clipboard.setData(
                        ClipboardData(text: _result!.markdown),
                      );
                      if (!context.mounted) return;
                      ScaffoldMessenger.of(context).showSnackBar(
                        const SnackBar(content: Text('Markdown copied')),
                      );
                    },
                    child: const Text('Copy'),
                  ),
                  const SizedBox(width: 8),
                  FilledButton(
                    onPressed: () {
                      Navigator.pop(context);
                      Navigator.push<void>(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) => const LegalExportCenterScreen(),
                        ),
                      );
                    },
                    child: const Text('Open export center'),
                  ),
                ],
              ),
            ] else
              const Spacer(),
          ],
        ),
      ),
    );
  }
}
