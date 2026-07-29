import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../../services/attorney_bookmarks_service.dart';
import '../../services/attorney_evidence_folder_service.dart';

/// Private evidence folders for one matter (counsel only).
class AttorneyEvidenceFoldersPanel extends StatelessWidget {
  const AttorneyEvidenceFoldersPanel({super.key, required this.caseId});

  final String caseId;

  Future<void> _addFolder(BuildContext context) async {
    final ctrl = TextEditingController();
    final name = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('New evidence folder'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(
              controller: ctrl,
              autofocus: true,
              decoration: const InputDecoration(hintText: 'Folder name'),
              textCapitalization: TextCapitalization.words,
            ),
            const SizedBox(height: 12),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: AttorneyEvidenceFolderService.suggestedNames
                  .map(
                    (n) => ActionChip(
                      label: Text(n, style: const TextStyle(fontSize: 12)),
                      onPressed: () => Navigator.pop(ctx, n),
                    ),
                  )
                  .toList(),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, ctrl.text.trim()),
            child: const Text('Create'),
          ),
        ],
      ),
    );
    ctrl.dispose();
    if (name == null || name.isEmpty || !context.mounted) return;
    try {
      await AttorneyEvidenceFolderService.create(caseId: caseId, name: name);
    } catch (e) {
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not create folder: $e')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<List<AttorneyEvidenceFolder>>(
      stream: AttorneyEvidenceFolderService.watchForCase(caseId),
      builder: (context, folderSnap) {
        final folders = folderSnap.data ?? const [];
        return StreamBuilder<List<AttorneyBookmark>>(
          stream: AttorneyBookmarksService.watchForCase(caseId),
          builder: (context, bookmarkSnap) {
            final bookmarks = bookmarkSnap.data ?? const [];
            return Container(
              width: double.infinity,
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: PLDesign.card,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: PLDesign.border),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          'Evidence folders',
                          style: PLDesign.sectionTitle.copyWith(fontSize: 14),
                        ),
                      ),
                      TextButton(
                        onPressed: () => _addFolder(context),
                        child: const Text('Add'),
                      ),
                    ],
                  ),
                  Text(
                    'Private to your counsel account — parents never see these.',
                    style: PLDesign.caption,
                  ),
                  const SizedBox(height: 8),
                  if (folders.isEmpty)
                    Text(
                      'No folders yet. Create Medical, Financial, Hearing Preparation, etc.',
                      style: PLDesign.caption,
                    )
                  else
                    ...folders.map((f) {
                      final count =
                          bookmarks.where((b) => b.folderId == f.id).length;
                      final unfiled =
                          bookmarks.where((b) => b.folderId == null).length;
                      return ListTile(
                        contentPadding: EdgeInsets.zero,
                        dense: true,
                        title: Text(f.name, style: PLDesign.body),
                        subtitle: Text(
                          '$count bookmark${count == 1 ? '' : 's'}'
                          '${unfiled > 0 && identical(f, folders.first) ? ' · $unfiled unfiled' : ''}',
                          style: PLDesign.caption,
                        ),
                        trailing: IconButton(
                          icon: const Icon(Icons.delete_outline, size: 20),
                          onPressed: () async {
                            await AttorneyEvidenceFolderService.delete(f.id);
                          },
                        ),
                      );
                    }),
                  if (bookmarks.isNotEmpty) ...[
                    const Divider(height: 20),
                    Text('Bookmarks', style: PLDesign.caption),
                    const SizedBox(height: 6),
                    ...bookmarks.take(12).map((b) {
                      return Padding(
                        padding: const EdgeInsets.only(bottom: 8),
                        child: Row(
                          children: [
                            Expanded(
                              child: Text(
                                b.label,
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                                style: PLDesign.caption.copyWith(
                                  color: PLDesign.textPrimary,
                                ),
                              ),
                            ),
                            PopupMenuButton<String?>(
                              tooltip: 'Assign folder',
                              onSelected: (folderId) {
                                AttorneyEvidenceFolderService
                                    .assignBookmarkToFolder(
                                  bookmarkId: b.id,
                                  folderId: folderId,
                                );
                              },
                              itemBuilder: (_) => [
                                const PopupMenuItem(
                                  value: null,
                                  child: Text('Unfiled'),
                                ),
                                ...folders.map(
                                  (f) => PopupMenuItem(
                                    value: f.id,
                                    child: Text(f.name),
                                  ),
                                ),
                              ],
                              child: Text(
                                () {
                                  for (final f in folders) {
                                    if (f.id == b.folderId) return f.name;
                                  }
                                  return 'Folder';
                                }(),
                                style: PLDesign.caption.copyWith(
                                  color: PLDesign.primary,
                                ),
                              ),
                            ),
                          ],
                        ),
                      );
                    }),
                  ],
                ],
              ),
            );
          },
        );
      },
    );
  }
}
