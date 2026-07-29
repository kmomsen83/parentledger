import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../calendar_month_view_screen.dart';
import '../dashboard_screen.dart';
import '../documents_library_screen.dart';
import '../finance/finance_expenses_hub_screen.dart';
import '../help_center_screen.dart';
import '../messages_inbox_screen.dart';
import '../profile_screen.dart';
import 'web_shell.dart';

/// Co-parent browser portal with sidebar navigation (same data as mobile app).
class WebParentPortal extends StatefulWidget {
  const WebParentPortal({super.key});

  @override
  State<WebParentPortal> createState() => _WebParentPortalState();
}

class _WebParentPortalState extends State<WebParentPortal> {
  String _section = 'home';

  @override
  Widget build(BuildContext context) {
    return WebShell(
      brandTitle: 'ParentLedger',
      brandSubtitle: 'Co-parent workspace',
      selectedId: _section,
      onNavSelected: (id) => setState(() => _section = id),
      navItems: const [
        WebNavItem(id: 'home', label: 'Overview', icon: Icons.dashboard_outlined),
        WebNavItem(id: 'calendar', label: 'Calendar', icon: Icons.calendar_month_outlined),
        WebNavItem(id: 'messages', label: 'Messages', icon: Icons.chat_bubble_outline),
        WebNavItem(id: 'expenses', label: 'Expenses', icon: Icons.receipt_long_outlined),
        WebNavItem(id: 'documents', label: 'Documents', icon: Icons.folder_outlined),
        WebNavItem(id: 'profile', label: 'Profile', icon: Icons.person_outline),
        WebNavItem(id: 'help', label: 'Help', icon: Icons.help_outline),
      ],
      child: _framed(switch (_section) {
        'calendar' => const CalendarMonthViewScreen(),
        'messages' => const MessagesInboxScreen(),
        'expenses' => const FinanceExpensesHubScreen(),
        'documents' => const DocumentsLibraryScreen(),
        'profile' => const ProfileScreen(),
        'help' => const HelpCenterScreen(),
        _ => const DashboardScreen(),
      }),
    );
  }

  Widget _framed(Widget child) {
    return Padding(
      padding: const EdgeInsets.all(20),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(12),
        child: ColoredBox(
          color: PLDesign.background,
          child: child,
        ),
      ),
    );
  }
}
