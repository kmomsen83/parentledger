import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/services/attorney_custodian_service.dart';

void main() {
  group('Custodian status + execution labels', () {
    test('exposes all nine workflow statuses', () {
      expect(kCustodianPackageStatuses, hasLength(9));
      for (final s in [
        'draft_generated',
        'awaiting_custodian_review',
        'corrections_requested',
        'approved_for_signature',
        'rejected',
        'signed',
        'released',
        'revoked',
        'superseded',
      ]) {
        expect(kCustodianPackageStatuses, contains(s));
      }
    });

    test('only signed/released are represented as signed', () {
      for (final s in kCustodianPackageStatuses) {
        final signed = s == 'signed' || s == 'released';
        expect(custodianStatusIsSigned(s), signed, reason: s);
        expect(
          custodianExecutionLabel(s),
          signed ? kSignedExecutionLabel : kUnsignedExecutionLabel,
          reason: s,
        );
      }
    });

    test('approved_for_signature is still explicitly unsigned', () {
      expect(custodianStatusIsSigned('approved_for_signature'), isFalse);
      expect(
        custodianStatusLabel('approved_for_signature'),
        contains('unsigned'),
      );
      expect(kUnsignedExecutionLabel, contains('NOT EXECUTED'));
    });
  });

  group('CustodianPackage.fromMap', () {
    Map<String, dynamic> samplePackage() => {
          'packageId': 'pkg-1',
          'caseId': 'case-1',
          'organizationId': 'org-1',
          'status': 'draft_generated',
          'revision': 3,
          'signatureStatus': 'unsigned',
          'executionLabel': kUnsignedExecutionLabel,
          'templateId': 'builtin-records-declaration-v1',
          'templateTitle': 'Records custodian declaration (default)',
          'requestedByUserId': 'atty-1',
          'exportManifestRef': {
            'manifestId': 'man-1',
            'entryCount': 12,
          },
          'checkpointRefs': [
            {'checkpointId': 'cp-1'},
            {'checkpointId': 'cp-2'},
          ],
          'verificationResults': {'valid': true},
          'declarationDraft': {
            'body': 'I, [CUSTODIAN NAME], declare...',
            'unfilledPlaceholders': ['custodianName'],
          },
          'integrityAppendix': {
            'sections': [
              {'heading': 'Evidence manifest', 'body': '12 entries.'},
            ],
          },
          'systemProcessSummary': {
            'paragraphs': ['Records are hash-chained.'],
          },
          'accountAuthSummary': {
            'paragraphs': ['Authenticated accounts.'],
          },
          'noticeChecklist': [
            {
              'itemId': 'confirm-manifest',
              'label': 'Confirm manifest',
              'required': true,
              'completed': false,
            },
          ],
          'disclaimer': 'No admissibility guarantee.',
          'rejectionReason': null,
          'revocationReason': '',
          'supersedesPackageId': 'pkg-0',
          'supersededByPackageId': null,
          'createdAt': '2026-07-26T10:00:00.000Z',
          'updatedAt': '2026-07-26T11:30:00.000Z',
        };

    test('parses a full package map', () {
      final pkg = CustodianPackage.fromMap(samplePackage());
      expect(pkg.id, 'pkg-1');
      expect(pkg.caseId, 'case-1');
      expect(pkg.organizationId, 'org-1');
      expect(pkg.status, 'draft_generated');
      expect(pkg.revision, 3);
      expect(pkg.isSigned, isFalse);
      expect(pkg.executionLabel, kUnsignedExecutionLabel);
      expect(pkg.manifestId, 'man-1');
      expect(pkg.manifestEntryCount, 12);
      expect(pkg.checkpointCount, 2);
      expect(pkg.verificationValid, isTrue);
      expect(pkg.declarationBody, contains('[CUSTODIAN NAME]'));
      expect(pkg.unfilledPlaceholders, contains('custodianName'));
      expect(pkg.appendixSections, hasLength(1));
      expect(pkg.appendixSections.first.heading, 'Evidence manifest');
      expect(pkg.systemProcessParagraphs, hasLength(1));
      expect(pkg.accountAuthParagraphs, hasLength(1));
      expect(pkg.noticeChecklist, hasLength(1));
      expect(pkg.noticeChecklist.first.required, isTrue);
      expect(pkg.noticeChecklist.first.completed, isFalse);
      expect(pkg.rejectionReason, isNull);
      expect(pkg.revocationReason, isNull, reason: 'empty string → null');
      expect(pkg.supersedesPackageId, 'pkg-0');
      expect(pkg.supersededByPackageId, isNull);
      expect(pkg.createdAt, DateTime.utc(2026, 7, 26, 10));
    });

    test('derives unsigned execution label when missing from map', () {
      final raw = samplePackage()
        ..remove('executionLabel')
        ..['status'] = 'approved_for_signature';
      final pkg = CustodianPackage.fromMap(raw);
      expect(pkg.executionLabel, kUnsignedExecutionLabel);
      expect(pkg.isSigned, isFalse);
    });

    test('tolerates a minimal/empty map without throwing', () {
      final pkg = CustodianPackage.fromMap(const {});
      expect(pkg.id, isEmpty);
      expect(pkg.status, 'draft_generated');
      expect(pkg.isSigned, isFalse);
      expect(pkg.executionLabel, kUnsignedExecutionLabel);
      expect(pkg.verificationValid, isNull);
      expect(pkg.noticeChecklist, isEmpty);
    });
  });

  group('CustodianPackageDetail / review events', () {
    test('parses package with events', () {
      final detail = CustodianPackageDetail.fromMap({
        'package': {'packageId': 'pkg-1', 'status': 'awaiting_custodian_review'},
        'reviewEvents': [
          {
            'eventId': 'ev-1',
            'action': 'draft_generated',
            'fromStatus': null,
            'toStatus': 'draft_generated',
            'actorKind': 'requesting_attorney',
            'note': '',
            'informational': false,
            'createdAt': '2026-07-26T10:00:00.000Z',
          },
          {
            'eventId': 'ev-2',
            'action': 'signature_request_attempted',
            'fromStatus': 'approved_for_signature',
            'toStatus': 'approved_for_signature',
            'actorKind': 'custodian_signer',
            'note': 'No provider configured.',
            'informational': true,
          },
        ],
      });
      expect(detail.package.id, 'pkg-1');
      expect(detail.reviewEvents, hasLength(2));
      expect(detail.reviewEvents.first.fromStatus, isNull);
      expect(detail.reviewEvents.last.informational, isTrue);
      expect(detail.reviewEvents.last.fromStatus, 'approved_for_signature');
      expect(detail.reviewEvents.last.toStatus, 'approved_for_signature');
    });
  });

  group('CustodianTemplate', () {
    test('parses template map and approval flag', () {
      final t = CustodianTemplate.fromMap(const {
        'templateId': 'builtin-records-declaration-v1',
        'title': 'Records custodian declaration (default)',
        'status': 'approved',
        'version': 1,
        'builtIn': true,
      });
      expect(t.id, 'builtin-records-declaration-v1');
      expect(t.isApproved, isTrue);
      expect(t.builtIn, isTrue);

      final draft = CustodianTemplate.fromMap(const {'status': 'draft'});
      expect(draft.isApproved, isFalse);
      expect(draft.title, 'Untitled template');
    });
  });
}
