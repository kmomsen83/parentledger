import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/services/counsel_display_names.dart';

void main() {
  group('CounselDisplayNames', () {
    test('detects Firebase-looking UIDs', () {
      expect(
        CounselDisplayNames.looksLikeFirebaseUid('xK9mQ2pL8nR4sT6uV0wY1zA3bC5d'),
        isTrue,
      );
      expect(CounselDisplayNames.looksLikeFirebaseUid('Jordan Smith'), isFalse);
      expect(CounselDisplayNames.looksLikeFirebaseUid('parent@example.com'), isFalse);
      expect(CounselDisplayNames.looksLikeFirebaseUid('short'), isFalse);
    });

    test('firm member fields never return raw uid when name missing', () {
      final label = CounselDisplayNames.fromFirmMemberFields(
        userId: 'xK9mQ2pL8nR4sT6uV0wY1zA3bC5d',
        displayName: 'xK9mQ2pL8nR4sT6uV0wY1zA3bC5d',
        email: 'alex@firm.com',
      );
      expect(label, 'alex');
      expect(CounselDisplayNames.looksLikeFirebaseUid(label), isFalse);
    });
  });
}
