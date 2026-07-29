import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:provider/provider.dart';

import '../../providers/locale_preference.dart';
import '../../services/attorney_ryno_service.dart';
import '../legal_export_center_screen.dart';
import 'counsel_light_theme.dart';

/// Ryno hearing-prep synthesis for counsel — organizes records into a prep memo.
class AttorneyHearingPrepSheet extends StatefulWidget {
  const AttorneyHearingPrepSheet({super.key, required this.caseId});

  final String caseId;

  static Future<void> open(BuildContext context, {required String caseId}) {
    return showCounselModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (_) => AttorneyHearingPrepSheet(caseId: caseId),
    );
  }

  @override
  State<AttorneyHearingPrepSheet> createState() =>
      _AttorneyHearingPrepSheetState();
}

class _AttorneyHearingPrepSheetState extends State<AttorneyHearingPrepSheet> {
  final _focus = TextEditingController(text: 'Upcoming hearing');
  bool _busy = false;
  String? _error;
  RynoHearingPrepResult? _result;

  @override
  void dispose() {
    _focus.dispose();
    super.dispose();
  }

  Future<void> _prepare() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final localePrefs = context.read<LocalePreference>();
      final languageTag = LocalePreference.languageTag(
        Localizations.localeOf(context),
        localePrefs.override,
      );
      final result = await AttorneyRynoService.prepareHearingPrep(
        caseId: widget.caseId,
        hearingFocus: _focus.text.trim(),
        locale: languageTag,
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
        height: MediaQuery.sizeOf(context).height * 0.82,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('Ryno hearing prep', style: CounselPalette.sectionTitle),
            const SizedBox(height: 4),
            Text(
              'Organizes messages, timeline events, and expenses into a hearing-ready '
              'memo so you spend minutes — not hours — gathering the record. '
              'Not legal advice. Verify citations before use.',
              style: CounselPalette.caption.copyWith(height: 1.35),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _focus,
              style: CounselPalette.body,
              decoration: const InputDecoration(
                labelText: 'Hearing focus (optional)',
                hintText: 'e.g. custody modification — May calendar',
              ),
            ),
            const SizedBox(height: 10),
            FilledButton.icon(
              onPressed: _busy ? null : _prepare,
              icon: _busy
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.auto_awesome),
              label: Text(_busy ? 'Building prep…' : 'Build hearing prep'),
            ),
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(
                _error!,
                style: CounselPalette.caption.copyWith(
                  color: CounselPalette.danger,
                ),
              ),
            ],
            const SizedBox(height: 12),
            Expanded(
              child: _result == null
                  ? Center(
                      child: Text(
                        'Ryno will synthesize a chronology, exhibit checklist, '
                        'and gaps from this matter’s documented records.',
                        textAlign: TextAlign.center,
                        style: CounselPalette.caption.copyWith(height: 1.4),
                      ),
                    )
                  : Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          children: [
                            TextButton.icon(
                              onPressed: () async {
                                await Clipboard.setData(
                                  ClipboardData(text: _result!.markdown),
                                );
                                if (!context.mounted) return;
                                ScaffoldMessenger.of(context).showSnackBar(
                                  const SnackBar(
                                    content: Text('Copied prep memo'),
                                  ),
                                );
                              },
                              icon: const Icon(Icons.copy, size: 18),
                              label: const Text('Copy'),
                            ),
                            TextButton.icon(
                              onPressed: () {
                                Navigator.of(context).push<void>(
                                  MaterialPageRoute<void>(
                                    builder: (_) =>
                                        const LegalExportCenterScreen(),
                                  ),
                                );
                              },
                              icon: const Icon(
                                Icons.folder_special_outlined,
                                size: 18,
                              ),
                              label: const Text('Export center'),
                            ),
                          ],
                        ),
                        const SizedBox(height: 6),
                        Text(
                          _result!.disclaimer,
                          style: CounselPalette.caption.copyWith(height: 1.3),
                        ),
                        const SizedBox(height: 8),
                        Expanded(
                          child: SingleChildScrollView(
                            child: MarkdownBody(
                              data: _result!.markdown,
                              selectable: true,
                              styleSheet: MarkdownStyleSheet.fromTheme(
                                Theme.of(context),
                              ).copyWith(
                                p: CounselPalette.body,
                                h1: CounselPalette.sectionTitle,
                                h2: CounselPalette.sectionTitle
                                    .copyWith(fontSize: 16),
                                h3: CounselPalette.body.copyWith(
                                  fontWeight: FontWeight.w700,
                                ),
                                listBullet: CounselPalette.body,
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
            ),
          ],
        ),
      ),
    );
  }
}
