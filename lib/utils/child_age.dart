/// Approximate DOB from a parent-entered age in whole years.
///
/// Uses calendar years (not `age * 365` days). Leap-year drift from day-count
/// math otherwise pushes the synthetic birthday a few days into the future,
/// so [ChildModel.age] reports one year younger until that date passes.
DateTime approximateDobFromAge(int age, [DateTime? now]) {
  final n = now ?? DateTime.now();
  final years = age.clamp(0, 120);
  // Noon local avoids rare UTC day-boundary flips when stored as a Timestamp.
  return DateTime(n.year - years, n.month, n.day, 12);
}

/// Whole-year age from a date of birth (date-only, local calendar).
int? ageFromDob(DateTime? dob, [DateTime? now]) {
  if (dob == null) return null;
  final n = now ?? DateTime.now();
  final today = DateTime(n.year, n.month, n.day);
  final birth = DateTime(dob.year, dob.month, dob.day);
  var years = today.year - birth.year;
  if (today.month < birth.month ||
      (today.month == birth.month && today.day < birth.day)) {
    years--;
  }
  return years < 0 ? 0 : years;
}
