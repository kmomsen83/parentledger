/// Lowercase, trim, collapse whitespace — for duplicate child-name checks only.
String normalizeChildNameForDedupe(String input) {
  return input
      .trim()
      .toLowerCase()
      .replaceAll(RegExp(r'\s+'), ' ');
}
