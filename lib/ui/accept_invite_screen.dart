import 'dart:async';
import 'dart:developer' as developer;
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:parentledger/l10n/context_l10n.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_functions/cloud_functions.dart';

import '../app_router.dart';
import '../design/design.dart';
import 'entry_screen.dart';
import '../services/invite_flow_telemetry.dart';
import '../services/invite_service.dart';

class AcceptInviteScreen extends StatefulWidget {
  final String inviteId;

  const AcceptInviteScreen({super.key, required this.inviteId});

  @override
  State<AcceptInviteScreen> createState() => _AcceptInviteScreenState();
}

class _AcceptInviteScreenState extends State<AcceptInviteScreen> {
  bool loading = true;
  bool joining = false;
  bool _autoAcceptTried = false;

  Map<String, dynamic>? inviteData;
  String? error;

  @override
  void initState() {
    super.initState();
    loadInvite();
  }

  Future<void> loadInvite() async {
    if (!mounted) return;
    setState(() {
      error = null;
      loading = true;
    });
    InviteFlowTelemetry.event(
      'invite_code_submit_started',
      context: _telemetryContext(inviteId: widget.inviteId),
    );
    try {
      inviteData = await InviteService.validateInvite(widget.inviteId);
      if (!mounted) return;
      final status = (inviteData?['status'] ?? 'pending').toString();
      InviteFlowTelemetry.event(
        'invite_lookup_success',
        context: _telemetryContext(
          inviteId: widget.inviteId,
          inviteStatus: status,
        ),
      );
      setState(() => loading = false);
      if (!_autoAcceptTried && FirebaseAuth.instance.currentUser != null) {
        _autoAcceptTried = true;
        unawaited(acceptInvite());
      }
    } catch (e, st) {
      await InviteFlowTelemetry.failure(
        'invite_lookup_failed',
        error: e,
        stack: st,
        context: _telemetryContext(inviteId: widget.inviteId),
      );
      if (!mounted) return;
      setState(() {
        error = _inviteErrorMessage(e);
        loading = false;
      });
    }
  }

  Map<String, String?> _telemetryContext({
    String? inviteId,
    String? workspaceId,
    String? inviteStatus,
  }) {
    final user = FirebaseAuth.instance.currentUser;
    return {
      'auth': user == null ? 'signed_out' : 'signed_in',
      'uid': user?.uid,
      'invite_id': inviteId ?? widget.inviteId,
      'workspace_id': workspaceId,
      'invite_status': inviteStatus,
    };
  }

  Future<void> acceptInvite() async {
    final user = FirebaseAuth.instance.currentUser;

    if (user == null) {
      if (!mounted) return;
      Navigator.pushReplacement(
        context,
        MaterialPageRoute(
          builder: (_) => const EntryScreen(),
        ),
      );
      return;
    }

    if (!mounted) return;
    setState(() => joining = true);

    try {
      await InviteService.acceptInvite(widget.inviteId);
      developer.log(
        'acceptInvite ok inviteId=${widget.inviteId}',
        name: 'InviteDeepLink',
      );
      InviteFlowTelemetry.event(
        'invite_join_success',
        context: _telemetryContext(inviteId: widget.inviteId),
      );
      if (!mounted) return;
      Navigator.of(context).pushAndRemoveUntil(
        MaterialPageRoute(builder: (_) => const AppRouter()),
        (_) => false,
      );
    } catch (e, st) {
      await InviteFlowTelemetry.failure(
        'invite_join_failed',
        error: e,
        stack: st,
        context: _telemetryContext(inviteId: widget.inviteId),
      );
      final message = _inviteErrorMessage(e);
      if (mounted) {
        try {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(message)),
          );
        } catch (_) {}
      }
    } finally {
      if (mounted) setState(() => joining = false);
    }
  }

  void _backToSignIn() {
    Navigator.pushReplacement(
      context,
      MaterialPageRoute(builder: (_) => const EntryScreen()),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.transparent,
      body: Stack(
        fit: StackFit.expand,
        children: [
          Container(decoration: PLDesign.screenGradient),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 24),
              child: loading
                  ? const Center(
                      child: CircularProgressIndicator(color: Colors.white),
                    )
                  : error != null
                      ? _ErrorView(
                          message: error ?? 'Invite code invalid or expired.',
                          onBack: _backToSignIn,
                          onRetry: loadInvite,
                        )
                      : _InviteView(
                          inviteData: inviteData,
                          joining: joining,
                          onAccept: acceptInvite,
                        ),
            ),
          ),
        ],
      ),
    );
  }

  String _inviteErrorMessage(Object error) {
    if (error is SocketException || error is TimeoutException) {
      return 'Network problem. Check your connection and try again.';
    }
    if (error is FirebaseFunctionsException) {
      final serverMsg = error.message?.trim();
      final hasMsg = serverMsg != null && serverMsg.isNotEmpty;
      switch (error.code) {
        case 'not-found':
          return 'Invite code invalid or expired.';
        case 'failed-precondition':
          return hasMsg
              ? serverMsg
              : 'Invite code invalid or expired.';
        case 'permission-denied':
          return hasMsg
              ? serverMsg
              : 'This invite is assigned to a different account.';
        case 'unauthenticated':
          return 'Sign in first to accept this invite.';
        case 'unavailable':
        case 'deadline-exceeded':
          return 'Service temporarily unavailable. Try again shortly.';
      }
    }
    return 'Invite code invalid or expired.';
  }
}

class _ErrorView extends StatelessWidget {
  const _ErrorView({
    required this.message,
    required this.onBack,
    required this.onRetry,
  });

  final String message;
  final VoidCallback onBack;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Column(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Icon(Icons.link_off,
            size: 56, color: Colors.white.withValues(alpha: 0.35)),
        const SizedBox(height: 20),
        Text(
          message,
          textAlign: TextAlign.center,
          style: PLDesign.body.copyWith(height: 1.45),
        ),
        const SizedBox(height: 28),
        FilledButton(
          onPressed: onRetry,
          style: FilledButton.styleFrom(
            minimumSize: const Size.fromHeight(50),
            backgroundColor: PLDesign.primary,
          ),
          child: const Text('Try again'),
        ),
        const SizedBox(height: 12),
        OutlinedButton(
          onPressed: onBack,
          style: OutlinedButton.styleFrom(
            minimumSize: const Size.fromHeight(50),
            foregroundColor: Colors.white70,
            side: BorderSide(color: Colors.white.withValues(alpha: 0.25)),
          ),
          child: Text(context.tTone('backToSignIn')),
        ),
      ],
    );
  }
}

class _InviteView extends StatelessWidget {
  const _InviteView({
    required this.inviteData,
    required this.joining,
    required this.onAccept,
  });

  final Map<String, dynamic>? inviteData;
  final bool joining;
  final VoidCallback onAccept;

  @override
  Widget build(BuildContext context) {
    final name = inviteData?['fromDisplayName'] as String?;
    final inviterLine = name != null && name.trim().isNotEmpty
        ? '$name invited you to join their ParentLedger workspace.'
        : 'You’ve been invited to join a shared ParentLedger workspace.';

    return Column(
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        Icon(
          Icons.mark_email_read_outlined,
          size: 56,
          color: PLDesign.primary.withValues(alpha: 0.95),
        ),
        const SizedBox(height: 24),
        const Text(
          'Join workspace',
          style: PLDesign.pageTitle,
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 16),
        Text(
          inviterLine,
          style: PLDesign.body.copyWith(height: 1.45),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 16),
        Text(
          'Next you’ll confirm your profile, agree to terms, and review your children. You can add Pro later.',
          style: PLDesign.caption.copyWith(height: 1.4),
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 36),
        FilledButton(
          onPressed: joining ? null : onAccept,
          style: FilledButton.styleFrom(
            minimumSize: const Size.fromHeight(54),
            backgroundColor: PLDesign.primary,
          ),
          child: Text(joining ? 'Joining…' : 'Accept & continue'),
        ),
      ],
    );
  }
}
