/// Thin client stub for calling MGE / Ryno from ParentLedger.
///
/// Wire this into a chat screen: pass the current caseId + Firebase ID token so
/// Ryno can search messages, answer from the record, and prepare court packets.
///
/// Configure [mgeBaseUrl] and [mgeApiKey] via --dart-define or remote config.
library;

import 'dart:convert';

import 'package:http/http.dart' as http;

class RynoMgeClient {
  RynoMgeClient({
    required this.mgeBaseUrl,
    required this.mgeApiKey,
    required this.applicationId,
    required this.agentId,
  });

  /// e.g. http://localhost:8000 or https://api.mge.ai
  final String mgeBaseUrl;
  final String mgeApiKey;
  final String applicationId;
  final String agentId;

  /// Ask Ryno a case-aware question or task.
  ///
  /// [firebaseIdToken] must be the signed-in ParentLedger user's Firebase ID token.
  Future<Map<String, dynamic>> ask({
    required String message,
    required String caseId,
    required String firebaseIdToken,
    required String role, // parent | attorney
    String? conversationId,
    String locale = 'en',
  }) async {
    final uri = Uri.parse('$mgeBaseUrl/v1/chat/completions');
    final body = <String, dynamic>{
      'application_id': applicationId,
      'agent_id': agentId,
      'message': message,
      'stream': false,
      'research': {'mode': 'off'},
      if (conversationId != null) 'conversation_id': conversationId,
      'metadata': {
        'parentledger': {
          'caseId': caseId,
          'firebase_id_token': firebaseIdToken,
          'role': role,
          'locale': locale.trim().isEmpty ? 'en' : locale.trim(),
        },
      },
    };

    final resp = await http.post(
      uri,
      headers: {
        'Authorization': 'Bearer $mgeApiKey',
        'Content-Type': 'application/json',
      },
      body: jsonEncode(body),
    );

    if (resp.statusCode >= 300) {
      throw Exception('MGE/Ryno error ${resp.statusCode}: ${resp.body}');
    }
    return jsonDecode(resp.body) as Map<String, dynamic>;
  }
}
