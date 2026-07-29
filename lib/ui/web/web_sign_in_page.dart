import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../app_router.dart';
import '../../design/pl_brand_mark.dart';
import 'web_email_auth_panel.dart';
import 'web_landing_gate.dart';
import 'web_login_panel.dart';

/// Browser counsel portal sign-in — attorney-only when on `/attorney`.
class WebSignInPage extends StatelessWidget {
  const WebSignInPage({super.key});

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<User?>(
      stream: FirebaseAuth.instance.authStateChanges(),
      builder: (context, snap) {
        if (snap.data != null) {
          return const AppRouter();
        }
        return const _WebSignInLayout();
      },
    );
  }
}

class _WebSignInLayout extends StatelessWidget {
  const _WebSignInLayout();

  @override
  Widget build(BuildContext context) {
    final attorneyPortal = webAttorneyPortalRequested();
    final wide = MediaQuery.sizeOf(context).width >= 900;

    return Scaffold(
      backgroundColor: const Color(0xfff8fafc),
      body: wide
          ? _WideSignIn(attorneyPortal: attorneyPortal)
          : _NarrowSignIn(attorneyPortal: attorneyPortal),
    );
  }
}

class _WideSignIn extends StatelessWidget {
  const _WideSignIn({required this.attorneyPortal});

  final bool attorneyPortal;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(
          child: Container(
            color: const Color(0xff0f172a),
            padding: const EdgeInsets.all(48),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                const PLBrandMark(size: 56, radius: 14),
                const SizedBox(height: 24),
                const Text(
                  'ParentLedger Counsel',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: 34,
                    fontWeight: FontWeight.w800,
                    height: 1.15,
                  ),
                ),
                const SizedBox(height: 16),
                Text(
                  attorneyPortal
                      ? 'Sign in to your free attorney workspace. Review linked '
                          'client matters, evidence, hearing prep with Ryno, and '
                          'court-ready exports from any computer.'
                      : 'Review client schedules, messages, expenses, and exports '
                          'from any computer — the same secure account as the mobile app.',
                  style: const TextStyle(
                    color: Color(0xff94a3b8),
                    fontSize: 17,
                    height: 1.5,
                  ),
                ),
                const SizedBox(height: 28),
                const _Bullet('Free counsel workspace for attorneys'),
                const _Bullet('Email & password or phone sign-in'),
                const _Bullet('Ryno hearing prep, evidence search, and exports'),
                const _Bullet('Read-only access to linked client matters'),
                if (attorneyPortal) ...[
                  const SizedBox(height: 28),
                  const Text(
                    'Co-parents',
                    style: TextStyle(
                      color: Color(0xff94a3b8),
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 1.1,
                    ),
                  ),
                  const SizedBox(height: 8),
                  const Text(
                    'This page is for attorneys only. Co-parents create accounts '
                    'in the ParentLedger mobile app — not here.',
                    style: TextStyle(
                      color: Color(0xff64748b),
                      fontSize: 14,
                      height: 1.5,
                    ),
                  ),
                  const SizedBox(height: 12),
                  TextButton(
                    onPressed: () async {
                      final uri = Uri.parse('https://parentledger.org/landing');
                      if (await canLaunchUrl(uri)) {
                        await launchUrl(uri, webOnlyWindowName: '_self');
                      }
                    },
                    style: TextButton.styleFrom(
                      foregroundColor: const Color(0xff94a3b8),
                    ),
                    child: const Text('← Back to ParentLedger.org'),
                  ),
                ],
              ],
            ),
          ),
        ),
        Expanded(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(vertical: 32),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 440),
                child: _AuthCard(attorneyPortal: attorneyPortal),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _NarrowSignIn extends StatelessWidget {
  const _NarrowSignIn({required this.attorneyPortal});

  final bool attorneyPortal;

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SizedBox(height: 16),
          const Align(
            alignment: Alignment.centerLeft,
            child: PLBrandMark(size: 40),
          ),
          const SizedBox(height: 20),
          const Text(
            'ParentLedger Counsel',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 26,
              fontWeight: FontWeight.w800,
              color: Color(0xff0f172a),
            ),
          ),
          const SizedBox(height: 8),
          Text(
            attorneyPortal
                ? 'Attorney sign-in only'
                : 'Attorney sign-in',
            textAlign: TextAlign.center,
            style: const TextStyle(color: Color(0xff64748b)),
          ),
          const SizedBox(height: 24),
          _AuthCard(attorneyPortal: attorneyPortal),
          if (attorneyPortal) ...[
            const SizedBox(height: 16),
            TextButton(
              onPressed: () async {
                final uri = Uri.parse('https://parentledger.org/landing');
                if (await canLaunchUrl(uri)) {
                  await launchUrl(uri, webOnlyWindowName: '_self');
                }
              },
              child: const Text('Co-parent? Go to ParentLedger.org'),
            ),
          ],
        ],
      ),
    );
  }
}

enum _AuthMode { signIn, registerAttorney }

enum _SignInMethod { email, phone }

class _AuthCard extends StatefulWidget {
  const _AuthCard({required this.attorneyPortal});

  final bool attorneyPortal;

  @override
  State<_AuthCard> createState() => _AuthCardState();
}

class _AuthCardState extends State<_AuthCard> {
  late _AuthMode _mode;
  late _SignInMethod _method;

  @override
  void initState() {
    super.initState();
    final register = webAttorneyRegisterRequested();
    _mode = register ? _AuthMode.registerAttorney : _AuthMode.signIn;
    // Attorney portal defaults to email (counsel accounts). Phone is secondary.
    _method = widget.attorneyPortal
        ? _SignInMethod.email
        : _SignInMethod.phone;
  }

  @override
  Widget build(BuildContext context) {
    final isRegister = _mode == _AuthMode.registerAttorney;
    final attorneyOnly = widget.attorneyPortal;

    return Card(
      elevation: 0,
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: const BorderSide(color: Color(0xffe2e8f0)),
      ),
      child: Padding(
        padding: const EdgeInsets.all(28),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(
              isRegister
                  ? 'Create your counsel account'
                  : attorneyOnly
                      ? 'Attorney sign in'
                      : 'Sign in',
              style: const TextStyle(
                fontSize: 22,
                fontWeight: FontWeight.w700,
                color: Color(0xff0f172a),
              ),
            ),
            const SizedBox(height: 8),
            Text(
              isRegister
                  ? 'For attorneys and legal professionals. Register with your '
                      'work email — free, no credit card required.'
                  : _method == _SignInMethod.email
                      ? 'Use the work email and password for your counsel account.'
                      : 'Attorneys who registered with a phone number can verify by SMS.',
              style: const TextStyle(color: Color(0xff64748b), height: 1.4),
            ),
            const SizedBox(height: 20),
            if (!isRegister) ...[
              _MethodToggle(
                method: _method,
                onChanged: (m) => setState(() => _method = m),
                emailFirst: attorneyOnly,
              ),
              const SizedBox(height: 20),
              if (_method == _SignInMethod.email)
                const WebEmailLoginPanel(attorneyOnlyCopy: true)
              else
                const WebLoginPanel(),
            ] else
              const WebAttorneyRegisterPanel(),
            const SizedBox(height: 16),
            const Divider(height: 1, color: Color(0xffe2e8f0)),
            const SizedBox(height: 12),
            TextButton(
              onPressed: () => setState(() {
                _mode =
                    isRegister ? _AuthMode.signIn : _AuthMode.registerAttorney;
                if (!isRegister) _method = _SignInMethod.email;
              }),
              child: Text(
                isRegister
                    ? 'Already have a counsel account? Sign in'
                    : 'New attorney? Create a free counsel account',
                style: const TextStyle(fontWeight: FontWeight.w600),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _MethodToggle extends StatelessWidget {
  const _MethodToggle({
    required this.method,
    required this.onChanged,
    this.emailFirst = true,
  });

  final _SignInMethod method;
  final ValueChanged<_SignInMethod> onChanged;
  final bool emailFirst;

  @override
  Widget build(BuildContext context) {
    Widget seg(String label, IconData icon, _SignInMethod value) {
      final selected = method == value;
      return Expanded(
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: () => onChanged(value),
          child: Container(
            padding: const EdgeInsets.symmetric(vertical: 10),
            decoration: BoxDecoration(
              color: selected ? Colors.white : Colors.transparent,
              borderRadius: BorderRadius.circular(10),
              border: selected
                  ? Border.all(color: const Color(0xffcbd5e1))
                  : null,
              boxShadow: selected
                  ? const [
                      BoxShadow(
                        color: Color(0x14000000),
                        blurRadius: 4,
                        offset: Offset(0, 1),
                      ),
                    ]
                  : null,
            ),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Icon(
                  icon,
                  size: 17,
                  color: selected
                      ? const Color(0xff0f172a)
                      : const Color(0xff64748b),
                ),
                const SizedBox(width: 8),
                Text(
                  label,
                  style: TextStyle(
                    fontWeight: FontWeight.w600,
                    fontSize: 14,
                    color: selected
                        ? const Color(0xff0f172a)
                        : const Color(0xff64748b),
                  ),
                ),
              ],
            ),
          ),
        ),
      );
    }

    final email = seg('Email', Icons.alternate_email_rounded, _SignInMethod.email);
    final phone = seg('Phone', Icons.smartphone_rounded, _SignInMethod.phone);

    return Container(
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: const Color(0xfff1f5f9),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: emailFirst ? [email, phone] : [phone, email],
      ),
    );
  }
}

class _Bullet extends StatelessWidget {
  const _Bullet(this.text);

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.check_circle_outline, color: Color(0xff4f7cff), size: 20),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              text,
              style: const TextStyle(color: Color(0xffcbd5e1), fontSize: 15),
            ),
          ),
        ],
      ),
    );
  }
}
