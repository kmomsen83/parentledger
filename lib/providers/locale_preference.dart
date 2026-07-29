import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _prefsKey = 'app_locale_override';

/// In-app language override. `null` means follow the device locale.
///
/// Persisted locally so counsel/web and parents keep their choice.
class LocalePreference extends ChangeNotifier {
  LocalePreference() {
    _restore();
  }

  Locale? _override;
  bool _ready = false;

  Locale? get override => _override;
  bool get ready => _ready;

  /// Locales we ship store listings + ARBs for.
  static const List<Locale> supported = <Locale>[
    Locale('en'),
    Locale('es', '419'),
    Locale('es', 'ES'),
    Locale('de', 'DE'),
    Locale('fr', 'FR'),
    Locale('it', 'IT'),
    Locale('pt', 'BR'),
  ];

  static String labelFor(Locale locale) {
    final tag = locale.toLanguageTag();
    switch (tag) {
      case 'en':
        return 'English';
      case 'es-419':
        return 'Español (Latinoamérica)';
      case 'es-ES':
        return 'Español (España)';
      case 'de-DE':
        return 'Deutsch';
      case 'fr-FR':
        return 'Français';
      case 'it-IT':
        return 'Italiano';
      case 'pt-BR':
        return 'Português (Brasil)';
      default:
        return tag;
    }
  }

  /// Resolve device/override into a supported app locale.
  static Locale resolve(Locale? device, Locale? override) {
    if (override != null) {
      return _matchSupported(override) ?? const Locale('en');
    }
    return _matchSupported(device) ?? const Locale('en');
  }

  /// BCP-47 tag for AI callables (default `en`).
  static String languageTag(Locale? device, Locale? override) =>
      resolve(device, override).toLanguageTag();

  /// Human language name for Ryno system prompts.
  static String languageNameForAi(String languageTag) {
    switch (languageTag) {
      case 'es-419':
        return 'Spanish (Latin America)';
      case 'es-ES':
        return 'Spanish (Spain)';
      case 'de':
      case 'de-DE':
        return 'German';
      case 'fr':
      case 'fr-FR':
        return 'French';
      case 'it':
      case 'it-IT':
        return 'Italian';
      case 'pt':
      case 'pt-BR':
        return 'Portuguese (Brazil)';
      case 'en':
      default:
        return 'English';
    }
  }

  static Locale? _matchSupported(Locale? locale) {
    if (locale == null) return null;
    // Exact language+country first (es-ES, pt-BR, es-419).
    for (final s in supported) {
      if (s.languageCode == locale.languageCode &&
          (s.countryCode ?? '') == (locale.countryCode ?? '') &&
          (s.scriptCode ?? '') == (locale.scriptCode ?? '')) {
        return s;
      }
    }
    // Spanish without region → Latin America default (store + product default).
    if (locale.languageCode == 'es') {
      return const Locale('es', '419');
    }
    if (locale.languageCode == 'pt') {
      return const Locale('pt', 'BR');
    }
    if (locale.languageCode == 'de') {
      return const Locale('de', 'DE');
    }
    if (locale.languageCode == 'fr') {
      return const Locale('fr', 'FR');
    }
    if (locale.languageCode == 'it') {
      return const Locale('it', 'IT');
    }
    if (locale.languageCode == 'en') {
      return const Locale('en');
    }
    return null;
  }

  Future<void> _restore() async {
    try {
      final p = await SharedPreferences.getInstance();
      final raw = p.getString(_prefsKey)?.trim();
      if (raw != null && raw.isNotEmpty) {
        _override = _parseTag(raw);
      }
    } catch (_) {}
    _ready = true;
    notifyListeners();
  }

  static Locale? _parseTag(String tag) {
    final normalized = tag.replaceAll('_', '-');
    final parts = normalized.split('-');
    if (parts.isEmpty || parts.first.isEmpty) return null;
    if (parts.length == 1) return Locale(parts[0]);
    // es-419 uses a UN M.49 region code.
    return Locale(parts[0], parts[1]);
  }

  Future<void> setOverride(Locale? locale) async {
    _override = locale;
    notifyListeners();
    try {
      final p = await SharedPreferences.getInstance();
      if (locale == null) {
        await p.remove(_prefsKey);
      } else {
        await p.setString(_prefsKey, locale.toLanguageTag());
      }
    } catch (_) {}
  }
}
