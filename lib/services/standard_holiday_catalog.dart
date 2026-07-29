/// Built-in US holidays commonly used in custody schedules (computed per year).
class StandardHolidayTemplate {
  const StandardHolidayTemplate({
    required this.id,
    required this.name,
    required this.dateLocal,
    this.subtitle,
  });

  /// Stable id within a year, e.g. `christmas_day`.
  final String id;
  final String name;
  final DateTime dateLocal;
  final String? subtitle;

  String get dateKey =>
      '${dateLocal.year.toString().padLeft(4, '0')}-'
      '${dateLocal.month.toString().padLeft(2, '0')}-'
      '${dateLocal.day.toString().padLeft(2, '0')}';
}

/// Generates main holiday dates for a calendar year (local dates, no time).
class StandardHolidayCatalog {
  StandardHolidayCatalog._();

  static List<StandardHolidayTemplate> forYear(int year) {
    final list = <StandardHolidayTemplate>[
      StandardHolidayTemplate(
        id: 'new_years_day',
        name: "New Year's Day",
        dateLocal: DateTime(year, 1, 1),
      ),
      StandardHolidayTemplate(
        id: 'easter',
        name: 'Easter Sunday',
        dateLocal: _easterSunday(year),
      ),
      StandardHolidayTemplate(
        id: 'mothers_day',
        name: "Mother's Day",
        dateLocal: _nthWeekday(year, 5, DateTime.sunday, 2),
        subtitle: '2nd Sunday in May',
      ),
      StandardHolidayTemplate(
        id: 'memorial_day',
        name: 'Memorial Day',
        dateLocal: _lastWeekday(year, 5, DateTime.monday),
        subtitle: 'Last Monday in May',
      ),
      StandardHolidayTemplate(
        id: 'fathers_day',
        name: "Father's Day",
        dateLocal: _nthWeekday(year, 6, DateTime.sunday, 3),
        subtitle: '3rd Sunday in June',
      ),
      StandardHolidayTemplate(
        id: 'independence_day',
        name: 'Independence Day',
        dateLocal: DateTime(year, 7, 4),
      ),
      StandardHolidayTemplate(
        id: 'labor_day',
        name: 'Labor Day',
        dateLocal: _nthWeekday(year, 9, DateTime.monday, 1),
        subtitle: '1st Monday in September',
      ),
      StandardHolidayTemplate(
        id: 'halloween',
        name: 'Halloween',
        dateLocal: DateTime(year, 10, 31),
      ),
      StandardHolidayTemplate(
        id: 'thanksgiving',
        name: 'Thanksgiving',
        dateLocal: _nthWeekday(year, 11, DateTime.thursday, 4),
        subtitle: '4th Thursday in November',
      ),
      StandardHolidayTemplate(
        id: 'christmas_eve',
        name: 'Christmas Eve',
        dateLocal: DateTime(year, 12, 24),
      ),
      StandardHolidayTemplate(
        id: 'christmas_day',
        name: 'Christmas Day',
        dateLocal: DateTime(year, 12, 25),
      ),
      StandardHolidayTemplate(
        id: 'new_years_eve',
        name: "New Year's Eve",
        dateLocal: DateTime(year, 12, 31),
      ),
    ];
    list.sort((a, b) => a.dateLocal.compareTo(b.dateLocal));
    return list;
  }

  static Set<String> dateKeysForYear(int year) =>
      forYear(year).map((h) => h.dateKey).toSet();

  /// [weekday]: DateTime.monday … DateTime.sunday; [n] is 1-based.
  static DateTime _nthWeekday(int year, int month, int weekday, int n) {
    var d = DateTime(year, month, 1);
    while (d.weekday != weekday) {
      d = d.add(const Duration(days: 1));
    }
    d = d.add(Duration(days: 7 * (n - 1)));
    return DateTime(d.year, d.month, d.day);
  }

  static DateTime _lastWeekday(int year, int month, int weekday) {
    var d = DateTime(year, month + 1, 0);
    while (d.weekday != weekday) {
      d = d.subtract(const Duration(days: 1));
    }
    return DateTime(d.year, d.month, d.day);
  }

  /// Anonymous Gregorian algorithm for Western Easter.
  static DateTime _easterSunday(int year) {
    final a = year % 19;
    final b = year ~/ 100;
    final c = year % 100;
    final d = b ~/ 4;
    final e = b % 4;
    final f = (b + 8) ~/ 25;
    final g = (b - f + 1) ~/ 3;
    final h = (19 * a + b - d - g + 15) % 30;
    final i = c ~/ 4;
    final k = c % 4;
    final l = (32 + 2 * e + 2 * i - h - k) % 7;
    final m = (a + 11 * h + 22 * l) ~/ 451;
    final month = (h + l - 7 * m + 114) ~/ 31;
    final day = ((h + l - 7 * m + 114) % 31) + 1;
    return DateTime(year, month, day);
  }
}
