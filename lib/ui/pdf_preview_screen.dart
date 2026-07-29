import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:printing/printing.dart';
import 'package:share_plus/share_plus.dart';

import '../design/design.dart';

/// Full-screen PDF preview from a local file path, remote URL, or raw bytes.
///
/// Uses [PdfPreview] everywhere (including Flutter Web /attorney) so counsel
/// can View PDF before print without dart:io.
class PDFPreviewScreen extends StatefulWidget {
  const PDFPreviewScreen({
    super.key,
    this.filePath,
    this.downloadUrl,
    this.initialBytes,
    this.title = 'Preview',
  }) : assert(
          filePath != null || downloadUrl != null || initialBytes != null,
          'Provide filePath, downloadUrl, or initialBytes',
        );

  final String? filePath;
  final String? downloadUrl;
  final Uint8List? initialBytes;
  final String title;

  @override
  State<PDFPreviewScreen> createState() => _PDFPreviewScreenState();
}

class _PDFPreviewScreenState extends State<PDFPreviewScreen> {
  Uint8List? _bytes;
  Object? _error;
  bool _resolving = true;

  @override
  void initState() {
    super.initState();
    _resolveSource();
  }

  Future<void> _resolveSource() async {
    try {
      if (widget.initialBytes != null && widget.initialBytes!.isNotEmpty) {
        if (!mounted) return;
        setState(() {
          _bytes = widget.initialBytes;
          _resolving = false;
        });
        return;
      }

      final url = widget.downloadUrl;
      if (url != null && url.isNotEmpty) {
        final res = await http.get(Uri.parse(url));
        if (res.statusCode != 200) {
          throw Exception('HTTP ${res.statusCode}');
        }
        if (!mounted) return;
        setState(() {
          _bytes = res.bodyBytes;
          _resolving = false;
        });
        return;
      }

      final path = widget.filePath;
      if (path != null && path.isNotEmpty) {
        final bytes = await XFile(path).readAsBytes();
        if (bytes.isEmpty) throw StateError('Empty PDF file');
        if (!mounted) return;
        setState(() {
          _bytes = bytes;
          _resolving = false;
        });
        return;
      }

      throw StateError('No PDF source');
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e;
        _resolving = false;
      });
    }
  }

  Future<void> _share() async {
    final bytes = _bytes;
    if (bytes == null || bytes.isEmpty) return;
    await Printing.sharePdf(
      bytes: bytes,
      filename: 'parentledger_export.pdf',
    );
  }

  Future<void> _print() async {
    final bytes = _bytes;
    if (bytes == null || bytes.isEmpty) return;
    await Printing.layoutPdf(
      onLayout: (_) async => bytes,
      name: widget.title,
    );
  }

  void _close() {
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final ready = _bytes != null && !_resolving && _error == null;
    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: Text(widget.title),
        actions: [
          IconButton(
            icon: const Icon(Icons.print_outlined),
            tooltip: 'Print',
            onPressed: ready ? _print : null,
          ),
          IconButton(
            icon: const Icon(Icons.ios_share_rounded),
            tooltip: 'Share',
            onPressed: ready ? _share : null,
          ),
          IconButton(
            icon: const Icon(Icons.close_rounded),
            tooltip: 'Close',
            onPressed: _close,
          ),
        ],
      ),
      bottomNavigationBar: ready
          ? SafeArea(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                child: Row(
                  children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        onPressed: _share,
                        icon: const Icon(Icons.ios_share_rounded),
                        label: const Text('Share'),
                      ),
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: FilledButton.icon(
                        onPressed: _print,
                        icon: const Icon(Icons.print_outlined),
                        label: const Text('Print'),
                      ),
                    ),
                  ],
                ),
              ),
            )
          : null,
      body: _resolving
          ? const Center(child: CircularProgressIndicator())
          : _error != null
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          'Could not load PDF.',
                          style: PLDesign.body,
                          textAlign: TextAlign.center,
                        ),
                        if (_bytes != null) ...[
                          const SizedBox(height: 12),
                          FilledButton(
                            onPressed: _print,
                            child: const Text('Open print preview'),
                          ),
                        ],
                      ],
                    ),
                  ),
                )
              : _bytes == null
                  ? Center(child: Text('No PDF file.', style: PLDesign.body))
                  : PdfPreview(
                      build: (_) async => _bytes!,
                      allowPrinting: false,
                      allowSharing: false,
                      canChangePageFormat: false,
                      canChangeOrientation: false,
                      canDebug: false,
                      pdfFileName: 'parentledger_export.pdf',
                    ),
    );
  }
}
