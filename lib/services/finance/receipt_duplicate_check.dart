import 'package:cloud_firestore/cloud_firestore.dart';

/// Lightweight same-case duplicate hint (not a fraud determination).
class ReceiptDuplicateHit {
  const ReceiptDuplicateHit({
    required this.expenseId,
    required this.title,
    required this.reason,
  });

  final String expenseId;
  final String title;
  final String reason;
}

class ReceiptDuplicateCheck {
  ReceiptDuplicateCheck._();

  static final _db = FirebaseFirestore.instance;

  /// Returns possible matches among other expenses on [caseId].
  static Future<List<ReceiptDuplicateHit>> findPossibleDuplicates({
    required String caseId,
    required String excludeExpenseId,
    String? merchant,
    int? amountMinor,
    String? purchaseDate,
  }) async {
    final snap =
        await _db.collection('cases').doc(caseId).collection('expenses').limit(80).get();
    final merchantKey = (merchant ?? '').trim().toLowerCase();
    final purchaseRaw = (purchaseDate ?? '').trim();
    final dateKey =
        purchaseRaw.length >= 10 ? purchaseRaw.substring(0, 10) : purchaseRaw;
    final hits = <ReceiptDuplicateHit>[];

    for (final d in snap.docs) {
      if (d.id == excludeExpenseId) continue;
      final m = d.data();
      final otherMerchant =
          (m['merchant'] ?? '').toString().trim().toLowerCase();
      final otherTitle =
          (m['title'] ?? m['description'] ?? 'Expense').toString();
      int? otherMinor;
      final rem = m['amountRequested'] ?? m['total'] ?? m['amount'];
      if (rem is Map && rem['amountMinor'] is num) {
        otherMinor = (rem['amountMinor'] as num).round();
      } else if (m['amountMinor'] is num) {
        otherMinor = (m['amountMinor'] as num).round();
      } else if (m['amount'] is num) {
        otherMinor = ((m['amount'] as num) * 100).round();
      }
      final otherDate = (m['purchaseDate'] ?? '').toString().trim();
      final otherDateKey =
          otherDate.length >= 10 ? otherDate.substring(0, 10) : otherDate;

      final merchantMatch = merchantKey.isNotEmpty &&
          otherMerchant.isNotEmpty &&
          merchantKey == otherMerchant;
      final amountMatch =
          amountMinor != null && otherMinor != null && amountMinor == otherMinor;
      final dateMatch =
          dateKey.isNotEmpty && otherDateKey.isNotEmpty && dateKey == otherDateKey;

      if (merchantMatch && amountMatch) {
        hits.add(
          ReceiptDuplicateHit(
            expenseId: d.id,
            title: otherTitle,
            reason: dateMatch
                ? 'Same merchant, amount, and date'
                : 'Same merchant and amount',
          ),
        );
      } else if (amountMatch && dateMatch && amountMinor != null && amountMinor > 0) {
        hits.add(
          ReceiptDuplicateHit(
            expenseId: d.id,
            title: otherTitle,
            reason: 'Same amount and purchase date',
          ),
        );
      }
      if (hits.length >= 5) break;
    }
    return hits;
  }
}
