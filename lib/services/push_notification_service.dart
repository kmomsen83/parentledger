import 'dart:async';
import 'dart:convert';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../firebase_options.dart';
import '../ui/conversation_thread_screen.dart';
import '../ui/finance/finance_expense_detail_screen.dart';
import '../ui/finance/finance_nav.dart';
import '../ui/messages_inbox_screen.dart';
import '../ui/notifications_center_screen.dart';
import '../ui/parent/client_attorney_message_detail_screen.dart';
import '../ui/parent/client_attorney_messages_screen.dart';
import 'case_messaging_service.dart';
import 'case_thread_catalog.dart';

/// Top-level background handler (must be a top-level or static function).
@pragma('vm:entry-point')
Future<void> parentLedgerFirebaseMessagingBackgroundHandler(
  RemoteMessage message,
) async {
  // Ensure Firebase is available in the background isolate.
  try {
    if (Firebase.apps.isEmpty) {
      await Firebase.initializeApp(
        options: DefaultFirebaseOptions.currentPlatform,
      );
    }
  } catch (_) {}
  if (kDebugMode) {
    debugPrint(
      '[PushBackground] ${message.messageId} '
      '${message.notification?.title}',
    );
  }
}

/// Registers device FCM tokens and routes notification taps into the right screen.
///
/// Covers iOS (APNs via FCM) and Android (FCM + default notification channel).
class PushNotificationService {
  PushNotificationService._();

  static const _androidChannel = AndroidNotificationChannel(
    'parentledger_default',
    'ParentLedger',
    description: 'Messages, expenses, and co-parent updates',
    importance: Importance.high,
  );

  static const _prefsTokenKey = 'pl_fcm_last_token';
  static const _prefsUidKey = 'pl_fcm_last_uid';

  static final FirebaseMessaging _messaging = FirebaseMessaging.instance;
  static final FlutterLocalNotificationsPlugin _local =
      FlutterLocalNotificationsPlugin();

  static StreamSubscription<String>? _tokenRefreshSub;
  static StreamSubscription<User?>? _authSub;
  static StreamSubscription<RemoteMessage>? _foregroundSub;
  static StreamSubscription<RemoteMessage>? _openedSub;
  static GlobalKey<NavigatorState>? _navKey;
  static bool _initialized = false;
  static String? _lastToken;
  static String? _boundUid;
  static Map<String, String>? _pendingDeepLink;

  /// Call once from app bootstrap with the root navigator key.
  static void bindNavigator(GlobalKey<NavigatorState> key) {
    _navKey = key;
    _flushPendingDeepLink();
  }

  static Future<void> start() async {
    if (kIsWeb) return;
    if (_initialized) return;
    _initialized = true;

    try {
      FirebaseMessaging.onBackgroundMessage(
        parentLedgerFirebaseMessagingBackgroundHandler,
      );

      await _initLocalNotifications();

      _foregroundSub ??=
          FirebaseMessaging.onMessage.listen(_onForegroundMessage);
      _openedSub ??=
          FirebaseMessaging.onMessageOpenedApp.listen(_openFromMessage);
      unawaited(_messaging.getInitialMessage().then((msg) {
        if (msg != null) _openFromMessage(msg);
      }));

      _authSub?.cancel();
      _authSub = FirebaseAuth.instance.authStateChanges().listen((user) {
        if (user == null) {
          unawaited(_clearCurrentToken());
          _tokenRefreshSub?.cancel();
          _tokenRefreshSub = null;
          _boundUid = null;
          return;
        }
        _boundUid = user.uid;
        unawaited(_registerForUser(user.uid));
      });
    } catch (e, st) {
      // Allow a later start() retry if bootstrap failed mid-init.
      _initialized = false;
      if (kDebugMode) {
        debugPrint('[PushNotificationService] start failed: $e\n$st');
      }
    }
  }

  static Future<void> _initLocalNotifications() async {
    const androidInit = AndroidInitializationSettings('@mipmap/ic_launcher');
    const iosInit = DarwinInitializationSettings(
      requestAlertPermission: false,
      requestBadgePermission: false,
      requestSoundPermission: false,
    );
    await _local.initialize(
      settings: const InitializationSettings(android: androidInit, iOS: iosInit),
      onDidReceiveNotificationResponse: (response) {
        final raw = response.payload;
        if (raw == null || raw.isEmpty) return;
        try {
          final map = Map<String, dynamic>.from(
            jsonDecode(raw) as Map<dynamic, dynamic>,
          );
          _openFromData(map.map((k, v) => MapEntry(k, v?.toString() ?? '')));
        } catch (_) {}
      },
    );

    final androidPlugin = _local.resolvePlatformSpecificImplementation<
        AndroidFlutterLocalNotificationsPlugin>();
    await androidPlugin?.createNotificationChannel(_androidChannel);
  }

  static Future<void> _onForegroundMessage(RemoteMessage message) async {
    final title = message.notification?.title ??
        (message.data['title'] ?? 'ParentLedger').toString();
    final body = message.notification?.body ??
        (message.data['body'] ?? 'You have a new update.').toString();
    final payload = jsonEncode(message.data);
    await _local.show(
      id: message.hashCode & 0x7fffffff,
      title: title,
      body: body,
      notificationDetails: NotificationDetails(
        android: AndroidNotificationDetails(
          _androidChannel.id,
          _androidChannel.name,
          channelDescription: _androidChannel.description,
          importance: Importance.high,
          priority: Priority.high,
          icon: '@mipmap/ic_launcher',
        ),
        iOS: const DarwinNotificationDetails(
          presentAlert: true,
          presentBadge: true,
          presentSound: true,
        ),
      ),
      payload: payload,
    );
  }

  static void _openFromMessage(RemoteMessage message) {
    _openFromData(
      message.data.map((k, v) => MapEntry(k, v.toString())),
    );
  }

  static void _flushPendingDeepLink() {
    final pending = _pendingDeepLink;
    if (pending == null) return;
    if (_navKey?.currentState == null) {
      // Navigator not ready yet — retry next frame.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _flushPendingDeepLink();
      });
      return;
    }
    _pendingDeepLink = null;
    _openFromData(pending);
  }

  static void _openFromData(Map<String, String> data) {
    final nav = _navKey?.currentState;
    if (nav == null) {
      _pendingDeepLink = Map<String, String>.from(data);
      if (kDebugMode) {
        debugPrint(
          '[PushNotificationService] queued deep link until navigator ready',
        );
      }
      return;
    }

    final type = (data['type'] ?? data['notificationType'] ?? '').toString();
    final caseId = (data['caseId'] ?? '').toString().trim();
    final conversationId = (data['conversationId'] ?? '').toString().trim();
    final expenseId = (data['expenseId'] ?? '').toString().trim();
    final messageId = (data['messageId'] ?? '').toString().trim();

    Widget? screen;
    if (type == 'attorney_client_message') {
      screen = messageId.isNotEmpty
          ? ClientAttorneyMessageDetailScreen(messageId: messageId)
          : const ClientAttorneyMessagesScreen();
    } else {
    final isMessage = type == 'message' ||
        type == 'case_message' ||
        conversationId.isNotEmpty;
    if (isMessage && caseId.isNotEmpty) {
      final conv = conversationId.isNotEmpty
          ? conversationId
          : CaseMessagingService.defaultConversationId;
      screen = ConversationThreadScreen(
        title: CaseThreadCatalog.defaultTitleForId(conv),
        caseId: caseId,
        conversationId: conv,
      );
    } else if ((type == 'expense' ||
            type == 'finance' ||
            type == 'reimbursement') &&
        expenseId.isNotEmpty) {
      screen = FinanceExpenseDetailScreen(expenseId: expenseId);
    } else if (type == 'expense' || type == 'finance') {
      screen = const NotificationsCenterScreen();
    } else if (type == 'message' || type == 'case_message') {
      screen = const MessagesInboxScreen();
    } else {
      screen = const NotificationsCenterScreen();
    }
    }

    nav.push(MaterialPageRoute<void>(builder: (_) => screen!));
  }

  /// Convenience for cold-start when FinanceNav needs a context (unused above).
  static Future<void> openExpensesHub(BuildContext context) =>
      FinanceNav.openExpensesHub(context);

  /// Re-request permission (e.g. from settings screen).
  static Future<bool> requestPermissionAndRegister() async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return false;
    await _registerForUser(uid);
    final settings = await _messaging.getNotificationSettings();
    return settings.authorizationStatus == AuthorizationStatus.authorized ||
        settings.authorizationStatus == AuthorizationStatus.provisional;
  }

  static Future<void> _registerForUser(String uid) async {
    try {
      final settings = await _messaging.requestPermission(
        alert: true,
        badge: true,
        sound: true,
        provisional: false,
        announcement: false,
        carPlay: false,
        criticalAlert: false,
      );
      if (settings.authorizationStatus == AuthorizationStatus.denied) {
        if (kDebugMode) {
          debugPrint('[PushNotificationService] permission denied');
        }
        return;
      }

      // iOS: APNs token is often null briefly after permission grant.
      if (defaultTargetPlatform == TargetPlatform.iOS) {
        await _waitForApnsToken();
      }

      final token = await _messaging.getToken();
      if (token != null && token.isNotEmpty) {
        _lastToken = token;
        await _rememberLocalToken(uid, token);
        await _persistToken(uid, token);
      }

      _tokenRefreshSub?.cancel();
      _tokenRefreshSub = _messaging.onTokenRefresh.listen((newToken) {
        _lastToken = newToken;
        unawaited(_rememberLocalToken(uid, newToken));
        unawaited(_persistToken(uid, newToken));
      });
    } catch (e, st) {
      if (kDebugMode) {
        debugPrint('[PushNotificationService] register failed: $e\n$st');
      }
    }
  }

  static Future<void> _waitForApnsToken() async {
    for (var i = 0; i < 12; i++) {
      try {
        final apns = await _messaging.getAPNSToken();
        if (apns != null && apns.isNotEmpty) return;
      } catch (_) {}
      await Future<void>.delayed(Duration(milliseconds: 250 + (i * 100)));
    }
    if (kDebugMode) {
      debugPrint('[PushNotificationService] APNs token still null after wait');
    }
  }

  static Future<void> _persistToken(String uid, String token) async {
    final trimmed = token.trim();
    if (trimmed.isEmpty || trimmed.length > 512) return;

    final ref = FirebaseFirestore.instance.collection('users').doc(uid);
    await ref.set(
      <String, dynamic>{
        'fcmTokens': FieldValue.arrayUnion(<String>[trimmed]),
        'fcmTokenUpdatedAt': FieldValue.serverTimestamp(),
        'fcmPlatform': defaultTargetPlatform.name,
      },
      SetOptions(merge: true),
    );

    // Cap list length best-effort (arrayUnion cannot trim).
    try {
      final snap = await ref.get();
      final prev =
          List<String>.from(snap.data()?['fcmTokens'] ?? const <String>[]);
      if (prev.length > 10) {
        final trimmedList = prev.sublist(prev.length - 10);
        await ref.set(
          <String, dynamic>{'fcmTokens': trimmedList},
          SetOptions(merge: true),
        );
      }
    } catch (_) {}
  }

  static Future<void> _rememberLocalToken(String uid, String token) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_prefsTokenKey, token);
      await prefs.setString(_prefsUidKey, uid);
    } catch (_) {}
  }

  static Future<void> _clearCurrentToken() async {
    var token = _lastToken;
    var uid = _boundUid;
    try {
      final prefs = await SharedPreferences.getInstance();
      token ??= prefs.getString(_prefsTokenKey);
      uid ??= prefs.getString(_prefsUidKey);
      await prefs.remove(_prefsTokenKey);
      await prefs.remove(_prefsUidKey);
    } catch (_) {}
    _lastToken = null;
    try {
      await _messaging.deleteToken();
    } catch (_) {}
    if (uid == null || token == null || token.isEmpty) return;
    try {
      await FirebaseFirestore.instance.collection('users').doc(uid).set(
        <String, dynamic>{
          'fcmTokens': FieldValue.arrayRemove(<String>[token]),
        },
        SetOptions(merge: true),
      );
    } catch (_) {}
  }
}
