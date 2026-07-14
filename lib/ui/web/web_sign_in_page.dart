import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

import '../../app_router.dart';
import 'web_coparent_app_cta.dart';
import 'web_email_auth_panel.dart';
import 'web_landing_gate.dart';
import 'web_login_panel.dart';

/// Browser-friendly sign-in: counsel-focused copy + phone or email auth,
/// plus self-serve attorney registration.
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
    final wide = MediaQuery.sizeOf(context).width >= 900;

    return Scaffold(
      backgroundColor: const Color(0xfff8fafc),
      body: wide ? const _WideSignIn() : const _NarrowSignIn(),
    );
  }
}

class _WideSignIn extends StatelessWidget {
  const _WideSignIn();

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(
          child: Container(
            color: const Color(0xff0f172a),
            padding: const EdgeInsets.all(48),
            child: const Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                Text(
                  'ParentLedger Counsel',
                  style: TextStyle(
                    color: Colors.white,
                    fontSize: 34,
                    fontWeight: FontWeight.w800,
                    height: 1.15,
                  ),
                ),
                SizedBox(height: 16),
                Text(
                  'Review client schedules, messages, expenses, and exports '
                  'from any computer — the same secure account as the mobile app.',
                  style: TextStyle(
                    color: Color(0xff94a3b8),
                    fontSize: 17,
                    height: 1.5,
                  ),
                ),
                SizedBox(height: 28),
                _Bullet('Free counsel workspace for attorneys'),
                _Bullet('Sign in with email and password, or phone'),
                _Bullet('Court-ready, date-filtered PDF exports'),
                _Bullet('Read-only access to linked client matters'),
                SizedBox(height: 24),
                Text(
                  'Co-parents',
                  style: TextStyle(
                    color: Color(0xff94a3b8),
                    fontSize: 12,
                    fontWeight: FontWeight.w700,
                    letterSpacing: 1.1,
                  ),
                ),
                SizedBox(height: 8),
                Text(
                  'Download the ParentLedger app on your phone to create your account. '
                  'After setup, you can sign in here with the same phone number to '
                  'view your records in a browser.',
                  style: TextStyle(color: Color(0xff64748b), fontSize: 14, height: 1.5),
                ),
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
                child: const _AuthCard(),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _NarrowSignIn extends StatelessWidget {
  const _NarrowSignIn();

  @override
  Widget build(BuildContext context) {
    return SingleChildScrollView(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const SizedBox(height: 24),
          const Text(
            'ParentLedger',
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 28,
              fontWeight: FontWeight.w800,
              color: Color(0xff0f172a),
            ),
          ),
          const SizedBox(height: 8),
          const Text(
            'Attorney sign-in · Returning co-parent sign-in',
            textAlign: TextAlign.center,
            style: TextStyle(color: Color(0xff64748b)),
          ),
          const SizedBox(height: 20),
          const WebCoparentAppCta(compact: true),
          const SizedBox(height: 24),
          const _AuthCard(),
        ],
      ),
    );
  }
}

enum _AuthMode { signIn, registerAttorney }

enum _SignInMethod { phone, email }

class _AuthCard extends StatefulWidget {
  const _AuthCard();

  @override
  State<_AuthCard> createState() => _AuthCardState();
}

class _AuthCardState extends State<_AuthCard> {
  _AuthMode _mode = _AuthMode.signIn;
  _SignInMethod _method = _SignInMethod.phone;

  @override
  void initState() {
    super.initState();
    if (webAttorneyRegisterRequested()) {
      _mode = _AuthMode.registerAttorney;
    }
  }

  @override
  Widget build(BuildContext context) {
    final isRegister = _mode == _AuthMode.registerAttorney;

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
              isRegister ? 'Create your counsel account' : 'Sign in',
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
                      'work email — no credit card required.'
                  : _method == _SignInMethod.phone
                      ? 'Attorneys and co-parents who already set up in the app: '
                          'sign in with your phone number. New co-parents must '
                          'download the app first.'
                      : 'Use the email and password from your counsel account.',
              style: const TextStyle(color: Color(0xff64748b), height: 1.4),
            ),
            const SizedBox(height: 20),
            if (!isRegister) ...[
              _MethodToggle(
                method: _method,
                onChanged: (m) => setState(() => _method = m),
              ),
              const SizedBox(height: 20),
              if (_method == _SignInMethod.phone)
                const WebLoginPanel()
              else
                const WebEmailLoginPanel(),
            ] else
              const WebAttorneyRegisterPanel(),
            if (!isRegister) ...[
              const SizedBox(height: 16),
              const WebCoparentAppCta(compact: true),
            ],
            const SizedBox(height: 16),
            const Divider(height: 1, color: Color(0xffe2e8f0)),
            const SizedBox(height: 12),
            TextButton(
              onPressed: () => setState(() {
                _mode = isRegister ? _AuthMode.signIn : _AuthMode.registerAttorney;
                if (!isRegister) _method = _SignInMethod.email;
              }),
              child: Text(
                isRegister
                    ? 'Already have an account? Sign in'
                    : 'Attorney? Create a free counsel account',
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
  const _MethodToggle({required this.method, required this.onChanged});

  final _SignInMethod method;
  final ValueChanged<_SignInMethod> onChanged;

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

    return Container(
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: const Color(0xfff1f5f9),
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          seg('Phone', Icons.smartphone_rounded, _SignInMethod.phone),
          seg('Email', Icons.alternate_email_rounded, _SignInMethod.email),
        ],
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
