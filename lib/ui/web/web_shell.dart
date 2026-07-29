import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../../design/pl_brand_mark.dart';
import '../../services/attorney_firm_admin_service.dart';
import '../../services/counsel_portal_cache.dart';

class WebNavItem {
  const WebNavItem({
    required this.id,
    required this.label,
    required this.icon,
    this.badge,
  });

  final String id;
  final String label;
  final IconData icon;
  final int? badge;
}

/// Browser-friendly shell: persistent sidebar + top bar + scrollable content.
class WebShell extends StatelessWidget {
  const WebShell({
    super.key,
    required this.brandTitle,
    required this.brandSubtitle,
    required this.navItems,
    required this.selectedId,
    required this.onNavSelected,
    required this.child,
    this.headerActions,
  });

  final String brandTitle;
  final String brandSubtitle;
  final List<WebNavItem> navItems;
  final String selectedId;
  final ValueChanged<String> onNavSelected;
  final Widget child;
  final List<Widget>? headerActions;

  @override
  Widget build(BuildContext context) {
    final user = FirebaseAuth.instance.currentUser;
    final phone = user?.phoneNumber ?? user?.email ?? 'Signed in';

    return Scaffold(
      backgroundColor: const Color(0xfff1f5f9),
      body: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          SizedBox(
            width: 268,
            child: ColoredBox(
              color: const Color(0xff0f172a),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(22, 28, 22, 20),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            const PLBrandMark(size: 40),
                            const SizedBox(width: 12),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text(
                                    brandTitle,
                                    style: const TextStyle(
                                      color: Colors.white,
                                      fontWeight: FontWeight.w700,
                                      fontSize: 16,
                                    ),
                                  ),
                                  Text(
                                    brandSubtitle,
                                    style: TextStyle(
                                      color: Colors.white.withValues(alpha: 0.55),
                                      fontSize: 12,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                  const Divider(height: 1, color: Color(0xff1e293b)),
                  Expanded(
                    child: ListView(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      children: [
                        for (final item in navItems)
                          _NavTile(
                            item: item,
                            selected: item.id == selectedId,
                            onTap: () => onNavSelected(item.id),
                          ),
                      ],
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          phone,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: Colors.white.withValues(alpha: 0.7),
                            fontSize: 12,
                          ),
                        ),
                        const SizedBox(height: 8),
                        TextButton.icon(
                          onPressed: () {
                            CounselPortalCache.instance.clearOnSignOut();
                            FirebaseAuth.instance.signOut();
                          },
                          icon: const Icon(Icons.logout, size: 16),
                          label: const Text('Sign out'),
                          style: TextButton.styleFrom(
                            foregroundColor: Colors.white70,
                            padding: EdgeInsets.zero,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Material(
                  color: Colors.white,
                  elevation: 0,
                  child: DecoratedBox(
                    decoration: const BoxDecoration(
                      border: Border(
                        bottom: BorderSide(color: Color(0xffe2e8f0)),
                      ),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 28,
                        vertical: 14,
                      ),
                      child: Row(
                        children: [
                          Text(
                            navItems
                                .firstWhere(
                                  (n) => n.id == selectedId,
                                  orElse: () => navItems.first,
                                )
                                .label,
                            style: const TextStyle(
                              fontSize: 20,
                              fontWeight: FontWeight.w700,
                              color: Color(0xff0f172a),
                            ),
                          ),
                          const Spacer(),
                          if (headerActions != null) ...headerActions!,
                          if (headerActions != null) const SizedBox(width: 12),
                          const _CounselHeaderIdentity(),
                        ],
                      ),
                    ),
                  ),
                ),
                Expanded(
                  child: ColoredBox(
                    color: const Color(0xfff8fafc),
                    child: child,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

/// Top-right firm + attorney identity for the counsel portal chrome.
class _CounselHeaderIdentity extends StatelessWidget {
  const _CounselHeaderIdentity();

  @override
  Widget build(BuildContext context) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return const SizedBox.shrink();

    return StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
      stream: FirebaseFirestore.instance.collection('users').doc(uid).snapshots(),
      builder: (context, snap) {
        final d = snap.data?.data() ?? const <String, dynamic>{};
        final first = (d['firstName'] ?? '').toString().trim();
        final last = (d['lastName'] ?? '').toString().trim();
        final full = (d['fullName'] ?? '').toString().trim();
        final attorneyName = full.isNotEmpty
            ? full
            : ('$first $last'.trim().isNotEmpty
                ? '$first $last'.trim()
                : (FirebaseAuth.instance.currentUser?.email ?? 'Counsel'));
        final personalFirm = (d['firmName'] ?? '').toString().trim();
        final orgId = (d['organizationId'] ?? '').toString().trim();

        Widget chip(String firm) {
          return ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 280),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  firm,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  textAlign: TextAlign.right,
                  style: const TextStyle(
                    color: Color(0xff0f172a),
                    fontWeight: FontWeight.w700,
                    fontSize: 13,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  attorneyName,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  textAlign: TextAlign.right,
                  style: const TextStyle(
                    color: Color(0xff64748b),
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ],
            ),
          );
        }

        if (orgId.isEmpty) {
          return chip(personalFirm.isEmpty ? 'Counsel workspace' : personalFirm);
        }

        return StreamBuilder<FirmOrganization?>(
          stream: AttorneyFirmAdminService.watchOrganization(orgId),
          builder: (context, orgSnap) {
            final orgName = orgSnap.data?.displayName.trim() ?? '';
            final firm = orgName.isNotEmpty
                ? orgName
                : (personalFirm.isEmpty ? 'Counsel workspace' : personalFirm);
            return chip(firm);
          },
        );
      },
    );
  }
}

class _NavTile extends StatelessWidget {
  const _NavTile({
    required this.item,
    required this.selected,
    required this.onTap,
  });

  final WebNavItem item;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 2),
      child: Material(
        color: selected
            ? PLDesign.primary.withValues(alpha: 0.18)
            : Colors.transparent,
        borderRadius: BorderRadius.circular(10),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(10),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
            child: Row(
              children: [
                Icon(
                  item.icon,
                  size: 20,
                  color: selected ? Colors.white : Colors.white70,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    item.label,
                    style: TextStyle(
                      color: selected ? Colors.white : Colors.white70,
                      fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
                      fontSize: 14,
                    ),
                  ),
                ),
                if (item.badge != null && item.badge! > 0)
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 7,
                      vertical: 2,
                    ),
                    decoration: BoxDecoration(
                      color: PLDesign.danger,
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      '${item.badge}',
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
