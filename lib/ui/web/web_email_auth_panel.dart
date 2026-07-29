import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

/// Email + password sign-in for the website (attorneys and returning users).
class WebEmailLoginPanel extends StatefulWidget {
  const WebEmailLoginPanel({super.key, this.attorneyOnlyCopy = false});

  /// When true, error copy stays counsel-focused (no co-parent phone guidance).
  final bool attorneyOnlyCopy;

  @override
  State<WebEmailLoginPanel> createState() => _WebEmailLoginPanelState();
}

class _WebEmailLoginPanelState extends State<WebEmailLoginPanel> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;
  bool _obscure = true;
  String? _error;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _signIn() async {
    final email = _email.text.trim();
    final password = _password.text;
    if (email.isEmpty || !email.contains('@')) {
      setState(() => _error = 'Enter a valid email address.');
      return;
    }
    if (password.isEmpty) {
      setState(() => _error = 'Enter your password.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await FirebaseAuth.instance
          .signInWithEmailAndPassword(email: email, password: password);
      // Auth state change re-routes automatically.
    } on FirebaseAuthException catch (e) {
      setState(() => _error = _friendlyError(e));
    } catch (_) {
      setState(() => _error = 'Could not sign in. Please try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _resetPassword() async {
    final email = _email.text.trim();
    if (email.isEmpty || !email.contains('@')) {
      setState(() =>
          _error = 'Enter your email above, then tap "Forgot password" again.');
      return;
    }
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await FirebaseAuth.instance.sendPasswordResetEmail(email: email);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Password reset link sent to $email. '
              'Check your inbox (and spam folder).'),
        ),
      );
    } on FirebaseAuthException catch (e) {
      setState(() => _error = _friendlyError(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _friendlyError(FirebaseAuthException e) {
    switch (e.code) {
      case 'user-not-found':
        return widget.attorneyOnlyCopy
            ? 'No counsel account found with that email. Create a free counsel '
                'account below, or try the Phone tab if you registered by SMS.'
            : 'No account found with that email. If you signed up with your '
                'phone number, use the Phone tab instead.';
      case 'wrong-password':
      case 'invalid-credential':
        return 'Incorrect email or password. Use "Forgot password" if you '
            'need to reset it.';
      case 'invalid-email':
        return 'Enter a valid email address.';
      case 'user-disabled':
        return 'This account has been disabled. Contact support@parentledger.org.';
      case 'too-many-requests':
        return 'Too many attempts. Wait a few minutes and try again.';
      default:
        return e.message ?? 'Could not sign in. Please try again.';
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: _email,
          keyboardType: TextInputType.emailAddress,
          autofillHints: const [AutofillHints.email],
          decoration: const InputDecoration(
            labelText: 'Email address',
            hintText: 'you@yourfirm.com',
            border: OutlineInputBorder(),
          ),
        ),
        const SizedBox(height: 14),
        TextField(
          controller: _password,
          obscureText: _obscure,
          autofillHints: const [AutofillHints.password],
          onSubmitted: (_) => _busy ? null : _signIn(),
          decoration: InputDecoration(
            labelText: 'Password',
            border: const OutlineInputBorder(),
            suffixIcon: IconButton(
              icon: Icon(_obscure ? Icons.visibility_off : Icons.visibility),
              onPressed: () => setState(() => _obscure = !_obscure),
            ),
          ),
        ),
        if (_error != null) ...[
          const SizedBox(height: 12),
          Text(
            _error!,
            style: const TextStyle(
              color: Color(0xffb91c1c),
              fontSize: 13,
              height: 1.4,
            ),
          ),
        ],
        const SizedBox(height: 16),
        FilledButton(
          onPressed: _busy ? null : _signIn,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: _busy
                ? const SizedBox(
                    height: 20,
                    width: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : Text(
                    widget.attorneyOnlyCopy
                        ? 'Sign in to counsel workspace'
                        : 'Sign in',
                  ),
          ),
        ),
        const SizedBox(height: 8),
        TextButton(
          onPressed: _busy ? null : _resetPassword,
          child: const Text('Forgot password?'),
        ),
      ],
    );
  }
}

/// Attorney self-serve registration: creates the Firebase Auth account with
/// email + password, then provisions the counsel profile server-side.
class WebAttorneyRegisterPanel extends StatefulWidget {
  const WebAttorneyRegisterPanel({super.key});

  @override
  State<WebAttorneyRegisterPanel> createState() =>
      _WebAttorneyRegisterPanelState();
}

class _WebAttorneyRegisterPanelState extends State<WebAttorneyRegisterPanel> {
  final _firstName = TextEditingController();
  final _lastName = TextEditingController();
  final _firmName = TextEditingController();
  final _barNumber = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  bool _busy = false;
  bool _obscure = true;
  String? _error;

  @override
  void dispose() {
    _firstName.dispose();
    _lastName.dispose();
    _firmName.dispose();
    _barNumber.dispose();
    _email.dispose();
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _register() async {
    final firstName = _firstName.text.trim();
    final lastName = _lastName.text.trim();
    final email = _email.text.trim();
    final password = _password.text;

    if (firstName.isEmpty || lastName.isEmpty) {
      setState(() => _error = 'Enter your first and last name.');
      return;
    }
    if (email.isEmpty || !email.contains('@')) {
      setState(() => _error = 'Enter a valid email address.');
      return;
    }
    if (password.length < 8) {
      setState(() => _error = 'Password must be at least 8 characters.');
      return;
    }
    if (password != _confirm.text) {
      setState(() => _error = 'Passwords do not match.');
      return;
    }

    setState(() {
      _busy = true;
      _error = null;
    });

    try {
      await FirebaseAuth.instance.createUserWithEmailAndPassword(
        email: email,
        password: password,
      );
      await FirebaseAuth.instance.currentUser
          ?.updateDisplayName('$firstName $lastName');

      final callable = FirebaseFunctions.instanceFor(region: 'us-central1')
          .httpsCallable('registerAttorneyAccount');
      await callable.call(<String, dynamic>{
        'firstName': firstName,
        'lastName': lastName,
        'firmName': _firmName.text.trim(),
        'barNumber': _barNumber.text.trim(),
        'email': email,
      });
      // Auth state change re-routes into terms + counsel setup automatically.
    } on FirebaseAuthException catch (e) {
      setState(() => _error = _friendlyError(e));
    } on FirebaseFunctionsException catch (e) {
      setState(() => _error = e.message ?? 'Could not set up the counsel account.');
    } catch (_) {
      setState(() => _error = 'Could not create your account. Please try again.');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _friendlyError(FirebaseAuthException e) {
    switch (e.code) {
      case 'email-already-in-use':
        return 'An account already exists with that email. Switch to '
            '"Sign in" and use your password, or reset it.';
      case 'invalid-email':
        return 'Enter a valid email address.';
      case 'weak-password':
        return 'Choose a stronger password (at least 8 characters).';
      default:
        return e.message ?? 'Could not create your account.';
    }
  }

  InputDecoration _dec(String label, {String? hint}) => InputDecoration(
        labelText: label,
        hintText: hint,
        border: const OutlineInputBorder(),
      );

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            Expanded(
              child: TextField(
                controller: _firstName,
                textCapitalization: TextCapitalization.words,
                decoration: _dec('First name'),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: TextField(
                controller: _lastName,
                textCapitalization: TextCapitalization.words,
                decoration: _dec('Last name'),
              ),
            ),
          ],
        ),
        const SizedBox(height: 14),
        TextField(
          controller: _firmName,
          textCapitalization: TextCapitalization.words,
          decoration: _dec('Law firm (optional)'),
        ),
        const SizedBox(height: 14),
        TextField(
          controller: _barNumber,
          decoration: _dec('Bar number (optional)',
              hint: 'Shown on court-ready exports'),
        ),
        const SizedBox(height: 14),
        TextField(
          controller: _email,
          keyboardType: TextInputType.emailAddress,
          autofillHints: const [AutofillHints.email],
          decoration: _dec('Email address', hint: 'you@yourfirm.com'),
        ),
        const SizedBox(height: 14),
        TextField(
          controller: _password,
          obscureText: _obscure,
          autofillHints: const [AutofillHints.newPassword],
          decoration: InputDecoration(
            labelText: 'Password',
            helperText: 'At least 8 characters',
            border: const OutlineInputBorder(),
            suffixIcon: IconButton(
              icon: Icon(_obscure ? Icons.visibility_off : Icons.visibility),
              onPressed: () => setState(() => _obscure = !_obscure),
            ),
          ),
        ),
        const SizedBox(height: 14),
        TextField(
          controller: _confirm,
          obscureText: _obscure,
          onSubmitted: (_) => _busy ? null : _register(),
          decoration: _dec('Confirm password'),
        ),
        if (_error != null) ...[
          const SizedBox(height: 12),
          Text(
            _error!,
            style: const TextStyle(
              color: Color(0xffb91c1c),
              fontSize: 13,
              height: 1.4,
            ),
          ),
        ],
        const SizedBox(height: 18),
        FilledButton(
          onPressed: _busy ? null : _register,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: _busy
                ? const SizedBox(
                    height: 20,
                    width: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Text('Create counsel account'),
          ),
        ),
        const SizedBox(height: 10),
        const Text(
          'Free for attorneys. You will review the terms of service next, '
          'then finish your firm profile.',
          style: TextStyle(color: Color(0xff64748b), fontSize: 12.5, height: 1.4),
        ),
      ],
    );
  }
}
