import 'package:parentledger/l10n/context_l10n.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_contacts/flutter_contacts.dart'
    show Contact, FlutterContacts;
import 'package:phone_numbers_parser/phone_numbers_parser.dart';
import 'package:url_launcher/url_launcher.dart';

import '../design/design.dart';
import '../services/coparent_invite_code_service.dart';
import 'widgets/us_phone_input_formatter.dart';

/// Phone-backed co-parent invite: creates or updates a secure `coparentInvites` token,
/// binds the recipient E.164 when provided, then opens the system SMS composer with the invite URL.
Future<void> showInvitePhoneSheet(
  BuildContext context, {
  required String role,
  String? initialFormattedPhone,
  CoparentInviteLinkResult? reuseSecureInvite,
}) {
  return showModalBottomSheet<void>(
    context: context,
    backgroundColor: Colors.transparent,
    isScrollControlled: true,
    builder: (ctx) => _InvitePhoneSheet(
      role: role,
      initialFormattedPhone: initialFormattedPhone,
      reuseSecureInvite: reuseSecureInvite,
    ),
  );
}

class _InvitePhoneSheet extends StatefulWidget {
  const _InvitePhoneSheet({
    required this.role,
    this.initialFormattedPhone,
    this.reuseSecureInvite,
  });

  final String role;
  final String? initialFormattedPhone;
  final CoparentInviteLinkResult? reuseSecureInvite;

  @override
  State<_InvitePhoneSheet> createState() => _InvitePhoneSheetState();
}

class _InvitePhoneSheetState extends State<_InvitePhoneSheet> {
  late final TextEditingController _phone;
  bool _sending = false;
  bool _usFormat = true;

  @override
  void initState() {
    super.initState();
    _phone = TextEditingController(text: widget.initialFormattedPhone ?? '');
    _usFormat = _inferUsFormat(widget.initialFormattedPhone);
  }

  static bool _inferUsFormat(String? s) {
    if (s == null || s.trim().isEmpty) return true;
    final t = s.trim();
    return t.startsWith('+1') || t.startsWith('1') || t.startsWith('(');
  }

  @override
  void dispose() {
    _phone.dispose();
    super.dispose();
  }

  String get _title => 'Invite Co-Parent';

  String? _e164FromField() {
    final raw = _phone.text.trim();
    if (raw.isEmpty) return null;
    if (_usFormat) {
      return normalizeUsPhoneToE164(_phone.text);
    }
    try {
      final n = PhoneNumber.parse(raw);
      if (!n.isValid()) return null;
      return n.international;
    } catch (_) {
      try {
        final n = PhoneNumber.parse(raw, callerCountry: IsoCode.US);
        if (!n.isValid()) return null;
        return n.international;
      } catch (_) {
        return null;
      }
    }
  }

  bool get _valid => _e164FromField() != null;

  Future<String> _inviterShortNameResolved() async {
    final u = FirebaseAuth.instance.currentUser;
    final d = u?.displayName?.trim();
    if (d != null && d.isNotEmpty) {
      return d.split(RegExp(r'\s+')).first;
    }
    if (u == null) return 'A parent';
    try {
      final doc =
          await FirebaseFirestore.instance.collection('users').doc(u.uid).get();
      final fn = doc.data()?['firstName']?.toString().trim() ?? '';
      if (fn.isNotEmpty) return fn;
    } catch (_) {}
    return 'A parent';
  }

  Future<void> _importContact() async {
    try {
      final granted = await FlutterContacts.requestPermission(readonly: true);
      if (!granted) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(context.tTone('contactsPermissionIsRequiredTo')),
          ),
        );
        return;
      }
      if (!mounted) return;
      await showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.transparent,
        builder: (ctx) => _ContactPickSheet(
          onPick: (rawNumber) {
            final trimmed = rawNumber.trim();
            if (trimmed.isEmpty) {
              Navigator.pop(ctx);
              return;
            }
            try {
              final n = PhoneNumber.parse(trimmed);
              if (n.isValid()) {
                setState(() {
                  _usFormat = n.isoCode == IsoCode.US;
                  _phone.text = _usFormat ? _formatUsFromE164(n.international) : n.international;
                  _phone.selection =
                      TextSelection.collapsed(offset: _phone.text.length);
                });
                Navigator.pop(ctx);
                return;
              }
            } catch (_) {}
            final digits = trimmed.replaceAll(RegExp(r'\D'), '');
            var nsn = digits;
            if (nsn.length == 11 && nsn.startsWith('1')) {
              nsn = nsn.substring(1);
            }
            if (nsn.length == 10) {
              setState(() {
                _usFormat = true;
                _phone.text = _formatUsFromNational(nsn);
                _phone.selection =
                    TextSelection.collapsed(offset: _phone.text.length);
              });
            } else {
              setState(() {
                _usFormat = false;
                _phone.text = trimmed;
                _phone.selection =
                    TextSelection.collapsed(offset: _phone.text.length);
              });
            }
            Navigator.pop(ctx);
          },
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not open contacts: $e')),
      );
    }
  }

  String _formatUsFromNational(String tenDigits) {
    final d = tenDigits;
    return '+1 (${d.substring(0, 3)}) ${d.substring(3, 6)}-${d.substring(6)}';
  }

  String _formatUsFromE164(String international) {
    final digits = international.replaceAll(RegExp(r'\D'), '');
    var nsn = digits;
    if (nsn.length == 11 && nsn.startsWith('1')) nsn = nsn.substring(1);
    if (nsn.length == 10) return _formatUsFromNational(nsn);
    return international;
  }

  Future<void> _send() async {
    final e164 = _e164FromField();
    if (e164 == null) return;

    setState(() => _sending = true);
    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null) throw StateError('Sign in required');

      final roleLower = widget.role.trim().toLowerCase();
      if (roleLower == 'coparent') {
        CoparentInviteLinkResult invite;
        if (widget.reuseSecureInvite != null) {
          invite = widget.reuseSecureInvite!;
          await CoparentInviteCodeService.setCoparentInviteRecipientPhone(
            token: invite.token,
            recipientPhoneE164: e164,
          );
        } else {
          invite = await CoparentInviteCodeService.createInviteCode(
            recipientPhoneE164: e164,
          );
        }
        final name = await _inviterShortNameResolved();
        final body = CoparentInviteCodeService.shareMessageForInviter(
          inviterFirstName: name,
          invite: invite,
        );
        final sms = Uri(
          scheme: 'sms',
          path: e164,
          queryParameters: <String, String>{'body': body},
        );
        var launched =
            await launchUrl(sms, mode: LaunchMode.externalApplication);
        if (!launched) {
          launched = await launchUrl(sms, mode: LaunchMode.platformDefault);
        }
        if (!mounted) return;
        if (!launched) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(
              content: Text(
                'Could not open Messages. Use Share invite link from the invite screen.',
              ),
            ),
          );
          return;
        }
        Navigator.pop(context);
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(context.tTone('inviteSent'))),
        );
        return;
      }

      final functions = FirebaseFunctions.instanceFor(region: 'us-central1');
      final callable = functions.httpsCallable('createCaseInvite');
      final res = await callable.call(<String, dynamic>{
        'toPhone': e164,
        'role': widget.role,
        'intendedRecipientPhone': e164,
      });
      final map = Map<String, dynamic>.from(res.data as Map? ?? {});
      final link = (map['universalLink'] ?? '').toString().trim();
      if (link.isNotEmpty) {
        final sms = Uri(
          scheme: 'sms',
          path: e164,
          queryParameters: <String, String>{
            'body': 'Open your ParentLedger invite:\n$link',
          },
        );
        await launchUrl(sms, mode: LaunchMode.externalApplication);
      }
      if (!mounted) return;
      Navigator.pop(context);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(context.tTone('inviteSent'))),
      );
    } on FirebaseFunctionsException catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.message ?? 'Could not send invite.')),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not send invite: $e')),
      );
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final bottom = MediaQuery.of(context).viewInsets.bottom;

    return Padding(
      padding: EdgeInsets.only(bottom: bottom),
      child: Container(
        constraints: BoxConstraints(
          maxHeight: MediaQuery.of(context).size.height * 0.92,
        ),
        decoration: const BoxDecoration(
          color: PLDesign.card,
          borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
        ),
        child: SafeArea(
          top: false,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 16, 20, 20),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Center(
                  child: Container(
                    width: 40,
                    height: 4,
                    decoration: BoxDecoration(
                      color: PLDesign.textMuted.withValues(alpha: 0.5),
                      borderRadius: BorderRadius.circular(2),
                    ),
                  ),
                ),
                const SizedBox(height: 16),
                Text(_title,
                    style: PLDesign.sectionTitle.copyWith(fontSize: 20)),
                const SizedBox(height: 10),
                Text(
                  context.tTone('phoneIsRequiredForSecureInviteAcceptanceWe'),
                  style: PLDesign.caption.copyWith(
                    color: PLDesign.textMuted,
                    height: 1.35,
                  ),
                ),
                const SizedBox(height: 16),
                Text(
                  'Phone number (E.164)',
                  style: PLDesign.caption.copyWith(
                    fontWeight: FontWeight.w700,
                    color: PLDesign.textMuted,
                  ),
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _phone,
                  keyboardType: TextInputType.phone,
                  autocorrect: false,
                  style: PLDesign.body.copyWith(
                    fontSize: 18,
                    color: PLDesign.textPrimary,
                  ),
                  inputFormatters:
                      _usFormat ? <TextInputFormatter>[UsPhoneInputFormatter()] : null,
                  decoration: InputDecoration(
                    hintText: _usFormat
                        ? '+1 (555) 555-5555'
                        : '+44 7700 900123',
                    filled: true,
                    fillColor: PLDesign.surface,
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 18,
                    ),
                    border: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(16),
                      borderSide: const BorderSide(color: PLDesign.border),
                    ),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(16),
                      borderSide: const BorderSide(color: PLDesign.border),
                    ),
                    focusedBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(16),
                      borderSide:
                          const BorderSide(color: PLDesign.primary, width: 1.5),
                    ),
                    suffixIcon: IconButton(
                      tooltip: _usFormat ? 'International entry' : 'US format',
                      onPressed: () {
                        setState(() {
                          if (_usFormat) {
                            _usFormat = false;
                            final e = normalizeUsPhoneToE164(_phone.text);
                            if (e != null) {
                              _phone.text = e;
                              _phone.selection = TextSelection.collapsed(
                                offset: _phone.text.length,
                              );
                            }
                          } else {
                            _usFormat = true;
                            final raw = _phone.text.trim();
                            if (raw.isEmpty) return;
                            try {
                              final n = PhoneNumber.parse(raw);
                              if (n.isValid()) {
                                _phone.text = _formatUsFromE164(n.international);
                                _phone.selection = TextSelection.collapsed(
                                  offset: _phone.text.length,
                                );
                              }
                            } catch (_) {}
                          }
                        });
                      },
                      icon: Icon(
                        _usFormat ? Icons.public : Icons.flag,
                        color: PLDesign.textMuted,
                      ),
                    ),
                  ),
                  onChanged: (_) => setState(() {}),
                ),
                const SizedBox(height: 12),
                OutlinedButton.icon(
                  onPressed: _sending ? null : _importContact,
                  icon: const Icon(Icons.import_contacts_rounded, size: 22),
                  label: Text(context.tTone('importFromContacts')),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: PLDesign.textPrimary,
                    padding: const EdgeInsets.symmetric(vertical: 14),
                    side: const BorderSide(color: PLDesign.border),
                  ),
                ),
                const SizedBox(height: 20),
                FilledButton(
                  onPressed: (_sending || !_valid) ? null : _send,
                  style: FilledButton.styleFrom(
                    padding: const EdgeInsets.symmetric(vertical: 16),
                    backgroundColor: PLDesign.primary,
                  ),
                  child: _sending
                      ? const SizedBox(
                          height: 22,
                          width: 22,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : Text(context.tTone('sendInvite')),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _ContactPickSheet extends StatefulWidget {
  const _ContactPickSheet({required this.onPick});

  final void Function(String rawPhone) onPick;

  @override
  State<_ContactPickSheet> createState() => _ContactPickSheetState();
}

class _ContactPickSheetState extends State<_ContactPickSheet> {
  final _search = TextEditingController();
  List<Contact> _all = [];
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final list = await FlutterContacts.getContacts(
        withProperties: true,
      );
      if (mounted) {
        setState(() {
          _all = list.where((c) => c.phones.isNotEmpty).toList();
          _loading = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final q = _search.text.trim().toLowerCase();
    final filtered = _all
        .where((c) {
          if (q.isEmpty) return true;
          final name = c.displayName.toLowerCase();
          return name.contains(q);
        })
        .take(80)
        .toList();

    return Container(
      decoration: const BoxDecoration(
        color: PLDesign.card,
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      padding: const EdgeInsets.all(16),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          TextField(
            controller: _search,
            decoration: const InputDecoration(
              hintText: 'Search contacts',
              prefixIcon: Icon(Icons.search),
            ),
            onChanged: (_) => setState(() {}),
          ),
          const SizedBox(height: 12),
          SizedBox(
            height: 360,
            child: _loading
                ? const Center(child: CircularProgressIndicator())
                : ListView.builder(
                    itemCount: filtered.length,
                    itemBuilder: (context, i) {
                      final c = filtered[i];
                      final phone = c.phones.first.number.trim();
                      if (phone.isEmpty) {
                        return const SizedBox.shrink();
                      }
                      return ListTile(
                        title: Text(
                          c.displayName.isNotEmpty
                              ? c.displayName
                              : 'Contact',
                          style: PLDesign.body.copyWith(
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        subtitle: Text(
                          phone,
                          style: PLDesign.caption,
                        ),
                        onTap: () => widget.onPick(phone),
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }
}
