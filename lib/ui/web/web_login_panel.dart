import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

import '../enter_invite_code_screen.dart';
import '../../services/invite_link_service.dart';
import 'web_phone_auth.dart';

/// Phone sign-in form tuned for desktop browsers (no full-screen mobile chrome).
class WebLoginPanel extends StatefulWidget {
  const WebLoginPanel({super.key});

  @override
  State<WebLoginPanel> createState() => _WebLoginPanelState();
}

class _WebLoginPanelState extends State<WebLoginPanel> {
  final phone = TextEditingController();
  final code = TextEditingController();

  ConfirmationResult? _confirmation;
  bool codeSent = false;
  bool busy = false;
  DateTime? _sendCooldownUntil;
  String? _statusHint;

  @override
  void initState() {
    super.initState();
    // Pre-render the invisible verification widget while the user types so
    // the SMS fires the instant they click "Send verification code".
    warmUpWebPhoneAuth();
  }

  @override
  void dispose() {
    phone.dispose();
    code.dispose();
    super.dispose();
  }

  bool get _onSendCooldown {
    final until = _sendCooldownUntil;
    return until != null && DateTime.now().isBefore(until);
  }

  String _normalizeE164(String raw) {
    final digits = raw.replaceAll(RegExp(r'[^0-9]'), '');
    if (digits.length == 10) return '+1$digits';
    if (digits.startsWith('1') && digits.length == 11) return '+$digits';
    return '+$digits';
  }

  Future<void> _sendCode() async {
    if (_onSendCooldown) {
      _snack('Please wait before requesting another code.');
      return;
    }
    final digits = phone.text.replaceAll(RegExp(r'[^0-9]'), '');
    if (digits.length < 10) {
      _snack('Enter a valid phone number');
      return;
    }
    final e164 = _normalizeE164(phone.text);

    setState(() {
      busy = true;
      _statusHint = 'Sending verification code…';
    });

    try {
      final confirmation = await sendWebPhoneSignInCode(e164);
      if (!mounted) return;
      setState(() {
        _confirmation = confirmation;
        codeSent = true;
        busy = false;
        _sendCooldownUntil = DateTime.now().add(const Duration(seconds: 60));
        _statusHint =
            'Code sent — check your text messages. It usually arrives in a few seconds.';
      });
    } on FirebaseAuthException catch (e) {
      _snack(_phoneAuthErrorMessage(e));
      if (mounted) {
        setState(() {
          busy = false;
          _statusHint = null;
        });
      }
    } catch (e) {
      _snack('Could not send verification code. Try again or use the mobile app.');
      if (mounted) {
        setState(() {
          busy = false;
          _statusHint = null;
        });
      }
    }
  }

  Future<void> _verifyCode() async {
    final confirmation = _confirmation;
    if (confirmation == null) {
      _snack('Request a verification code first.');
      return;
    }
    setState(() => busy = true);
    try {
      await confirmation.confirm(code.text.trim());
    } on FirebaseAuthException catch (e) {
      _snack(e.code == 'invalid-verification-code'
          ? 'Invalid code — check the SMS and try again.'
          : (e.message ?? 'Could not verify code.'));
    } catch (_) {
      _snack('Invalid code');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  String _phoneAuthErrorMessage(FirebaseAuthException e) {
    final errCode = e.code;
    final msg = (e.message ?? '').toLowerCase();
    if (errCode == 'captcha-check-failed' ||
        msg.contains('hostname match not found')) {
      return 'Sign-in is not allowed from this website address yet. '
          'Use https://parentledger.org or contact support@parentledger.org.';
    }
    if (errCode == 'invalid-phone-number') {
      return 'Enter a valid US mobile number with area code.';
    }
    if (errCode == 'operation-not-allowed' ||
        msg.contains('region is enabled') ||
        msg.contains('region is not enabled') ||
        msg.contains('unable to be sent until this region')) {
      return 'SMS sign-in is not enabled for this region yet. '
          'Please use the ParentLedger mobile app, or contact support@parentledger.org.';
    }
    if (errCode == 'too-many-requests' ||
        msg.contains('unusual activity') ||
        msg.contains('blocked all requests')) {
      return 'Too many sign-in attempts from this browser. Please wait a few '
          'hours, or sign in with the ParentLedger mobile app (App Store / '
          'Google Play) using the same phone number.';
    }
    return e.message ?? 'Could not send verification code.';
  }

  void _snack(String msg) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(msg)));
  }

  void _resetFlow() {
    _confirmation = null;
    setState(() {
      codeSent = false;
      code.clear();
      _statusHint = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        TextField(
          controller: codeSent ? code : phone,
          keyboardType: codeSent ? TextInputType.number : TextInputType.phone,
          decoration: InputDecoration(
            labelText: codeSent ? 'Verification code' : 'Mobile number',
            hintText: codeSent ? '6-digit SMS code' : '(555) 555-0100',
            border: const OutlineInputBorder(),
          ),
        ),
        if (_statusHint != null) ...[
          const SizedBox(height: 12),
          Text(
            _statusHint!,
            style: const TextStyle(
              color: Color(0xff475569),
              fontSize: 13,
              height: 1.4,
            ),
          ),
        ],
        const SizedBox(height: 16),
        FilledButton(
          onPressed: busy || (!codeSent && _onSendCooldown)
              ? null
              : codeSent
                  ? _verifyCode
                  : _sendCode,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: busy
                ? const SizedBox(
                    height: 20,
                    width: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : Text(codeSent ? 'Verify & sign in' : 'Send verification code'),
          ),
        ),
        if (codeSent) ...[
          const SizedBox(height: 8),
          TextButton(
            onPressed: busy ? null : _resetFlow,
            child: const Text('Use a different number'),
          ),
        ],
        const SizedBox(height: 12),
        OutlinedButton(
          onPressed: busy
              ? null
              : () {
                  Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => EnterInviteCodeScreen(
                        initialCode:
                            InviteLinkService.pendingInviteCode.value,
                      ),
                    ),
                  );
                },
          child: const Text('Enter invite code'),
        ),
      ],
    );
  }
}
