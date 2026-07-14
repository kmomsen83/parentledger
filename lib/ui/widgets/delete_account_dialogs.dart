import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:parentledger/l10n/context_l10n.dart';
import '../../design/design.dart';
import '../../services/crashlytics_service.dart';
import '../../services/revenuecat_service.dart';
import '../../services/invite_callable_utils.dart';
import '../entry_screen.dart';

/// Two-step confirmation then server-side account deletion (callable + Auth delete).
class DeleteAccountDialogs {
  DeleteAccountDialogs._();

  static void start(BuildContext context) {
    if (!context.mounted) return;
    final host = context;
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: PLDesign.card,
        title: Text(
          dialogContext.tTone('deleteAccountWarnTitle'),
          style: PLDesign.sectionTitle.copyWith(fontSize: 20),
        ),
        content: SingleChildScrollView(
          child: Text(
            dialogContext.tTone('deleteAccountWarnBody'),
            style: PLDesign.caption.copyWith(height: 1.4),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: Text(dialogContext.tTone('cancel')),
          ),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: PLDesign.primary,
              foregroundColor: Colors.white,
            ),
            onPressed: () {
              Navigator.pop(dialogContext);
              if (!host.mounted) return;
              _finalConfirm(host);
            },
            child: Text(dialogContext.tTone('deleteAccountContinueButton')),
          ),
        ],
      ),
    );
  }

  static void _finalConfirm(BuildContext host) {
    showDialog<void>(
      context: host,
      barrierDismissible: false,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: PLDesign.card,
        title: Text(
          dialogContext.tTone('deleteAccountFinalTitle'),
          style: PLDesign.sectionTitle.copyWith(fontSize: 20),
        ),
        content: Text(
          dialogContext.tTone('deleteAccountFinalBody'),
          style: PLDesign.caption.copyWith(height: 1.4),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext),
            child: Text(dialogContext.tTone('cancel')),
          ),
          FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: PLDesign.danger,
              foregroundColor: Colors.white,
            ),
            onPressed: () async {
              Navigator.pop(dialogContext);
              if (!host.mounted) return;
              await _execute(host);
            },
            child: Text(dialogContext.tTone('deleteAccountFinalButton')),
          ),
        ],
      ),
    );
  }

  static Future<void> _execute(BuildContext host) async {
    final messenger = ScaffoldMessenger.of(host);
    showDialog<void>(
      context: host,
      barrierDismissible: false,
      builder: (ctx) => PopScope(
        canPop: false,
        child: AlertDialog(
          backgroundColor: PLDesign.card,
          content: Row(
            children: [
              const SizedBox(
                width: 28,
                height: 28,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
              const SizedBox(width: 18),
              Expanded(
                child: Text(
                  ctx.tTone('deleteAccountInProgress'),
                  style: PLDesign.caption,
                ),
              ),
            ],
          ),
        ),
      ),
    );

    try {
      try {
        await RevenueCatService.logOut();
      } catch (_) {}
      final fn = FirebaseFunctions.instanceFor(region: 'us-central1');
      await fn.httpsCallable('deleteMyAccount').call();
    } on FirebaseFunctionsException catch (e) {
      if (host.mounted) {
        Navigator.of(host, rootNavigator: true).pop();
        messenger.showSnackBar(
          SnackBar(
            content: Text(InviteCallableUtils.userMessageFor(e)),
          ),
        );
      }
      return;
    } catch (e, st) {
      await CrashlyticsService.recordError(
        e,
        st,
        reason: 'delete_account_dialogs',
      );
      if (host.mounted) {
        Navigator.of(host, rootNavigator: true).pop();
        messenger.showSnackBar(
          SnackBar(content: Text(host.tTone('deleteAccountFailed'))),
        );
      }
      return;
    }

    if (!host.mounted) return;
    Navigator.of(host, rootNavigator: true).pop();

    await FirebaseAuth.instance.signOut();
    if (!host.mounted) return;
    Navigator.of(host, rootNavigator: true).pushAndRemoveUntil(
      MaterialPageRoute<void>(builder: (_) => const EntryScreen()),
      (_) => false,
    );
  }
}
