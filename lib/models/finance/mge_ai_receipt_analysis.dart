import 'package:flutter/foundation.dart';

import 'finance_enums.dart';
import 'money.dart';

/// MGE AI receipt extraction result. Advisory only — never auto-writes money fields.
@immutable
class MgeAiReceiptAnalysis {
  const MgeAiReceiptAnalysis({
    required this.id,
    required this.expenseId,
    required this.documentId,
    required this.reviewState,
    required this.modelVersion,
    required this.processedAt,
    this.merchant,
    this.merchantConfidence,
    this.purchaseDate,
    this.purchaseDateConfidence,
    this.subtotal,
    this.subtotalConfidence,
    this.tax,
    this.taxConfidence,
    this.tip,
    this.tipConfidence,
    this.discounts,
    this.discountsConfidence,
    this.total,
    this.totalConfidence,
    this.currency,
    this.currencyConfidence,
    this.lineItems = const [],
    this.suggestedCategory,
    this.suggestedCategoryConfidence,
    this.flags = const [],
    this.userCorrections = const {},
    this.overallConfidenceLabel,
  });

  static const int schemaVersion = 1;

  final String id;
  final String expenseId;
  final String documentId;
  final MgeAiReviewState reviewState;
  final String modelVersion;
  final DateTime processedAt;

  final String? merchant;
  final double? merchantConfidence;
  final DateTime? purchaseDate;
  final double? purchaseDateConfidence;
  final Money? subtotal;
  final double? subtotalConfidence;
  final Money? tax;
  final double? taxConfidence;
  final Money? tip;
  final double? tipConfidence;
  final Money? discounts;
  final double? discountsConfidence;
  final Money? total;
  final double? totalConfidence;
  final String? currency;
  final double? currencyConfidence;
  final List<MgeAiReceiptLineItem> lineItems;
  final ExpenseCategory? suggestedCategory;
  final double? suggestedCategoryConfidence;
  final List<MgeAiReceiptFlag> flags;

  /// User corrections keyed by field name; original AI values remain on this record.
  final Map<String, dynamic> userCorrections;
  final String? overallConfidenceLabel;

  Map<String, dynamic> toMap() => {
        'schemaVersion': schemaVersion,
        'expenseId': expenseId,
        'documentId': documentId,
        'reviewState': reviewState.firestoreValue,
        'modelVersion': modelVersion,
        'processedAt': processedAt.toUtc().toIso8601String(),
        if (merchant != null) 'merchant': merchant,
        if (merchantConfidence != null)
          'merchantConfidence': merchantConfidence,
        if (purchaseDate != null)
          'purchaseDate': purchaseDate!.toUtc().toIso8601String(),
        if (purchaseDateConfidence != null)
          'purchaseDateConfidence': purchaseDateConfidence,
        if (subtotal != null) 'subtotal': subtotal!.toMap(),
        if (subtotalConfidence != null)
          'subtotalConfidence': subtotalConfidence,
        if (tax != null) 'tax': tax!.toMap(),
        if (taxConfidence != null) 'taxConfidence': taxConfidence,
        if (tip != null) 'tip': tip!.toMap(),
        if (tipConfidence != null) 'tipConfidence': tipConfidence,
        if (discounts != null) 'discounts': discounts!.toMap(),
        if (discountsConfidence != null)
          'discountsConfidence': discountsConfidence,
        if (total != null) 'total': total!.toMap(),
        if (totalConfidence != null) 'totalConfidence': totalConfidence,
        if (currency != null) 'currency': currency,
        if (currencyConfidence != null)
          'currencyConfidence': currencyConfidence,
        if (lineItems.isNotEmpty)
          'lineItems': lineItems.map((e) => e.toMap()).toList(growable: false),
        if (suggestedCategory != null)
          'suggestedCategory': suggestedCategory!.firestoreValue,
        if (suggestedCategoryConfidence != null)
          'suggestedCategoryConfidence': suggestedCategoryConfidence,
        if (flags.isNotEmpty)
          'flags': flags.map((e) => e.firestoreValue).toList(growable: false),
        if (userCorrections.isNotEmpty) 'userCorrections': userCorrections,
        if (overallConfidenceLabel != null)
          'overallConfidenceLabel': overallConfidenceLabel,
      };

  factory MgeAiReceiptAnalysis.fromMap(String id, Map<String, dynamic> map) {
    final items = map['lineItems'];
    final rawFlags = map['flags'];
    return MgeAiReceiptAnalysis(
      id: id,
      expenseId: (map['expenseId'] ?? '').toString(),
      documentId: (map['documentId'] ?? '').toString(),
      reviewState: MgeAiReviewState.fromFirestore(map['reviewState']),
      modelVersion: (map['modelVersion'] ?? '').toString(),
      processedAt: DateTime.parse(map['processedAt'].toString()),
      merchant: map['merchant']?.toString(),
      merchantConfidence: (map['merchantConfidence'] as num?)?.toDouble(),
      purchaseDate: map['purchaseDate'] != null
          ? DateTime.parse(map['purchaseDate'].toString())
          : null,
      purchaseDateConfidence:
          (map['purchaseDateConfidence'] as num?)?.toDouble(),
      subtotal: map['subtotal'] is Map
          ? Money.fromMap(Map<String, dynamic>.from(map['subtotal'] as Map))
          : null,
      subtotalConfidence: (map['subtotalConfidence'] as num?)?.toDouble(),
      tax: map['tax'] is Map
          ? Money.fromMap(Map<String, dynamic>.from(map['tax'] as Map))
          : null,
      taxConfidence: (map['taxConfidence'] as num?)?.toDouble(),
      tip: map['tip'] is Map
          ? Money.fromMap(Map<String, dynamic>.from(map['tip'] as Map))
          : null,
      tipConfidence: (map['tipConfidence'] as num?)?.toDouble(),
      discounts: map['discounts'] is Map
          ? Money.fromMap(Map<String, dynamic>.from(map['discounts'] as Map))
          : null,
      discountsConfidence: (map['discountsConfidence'] as num?)?.toDouble(),
      total: map['total'] is Map
          ? Money.fromMap(Map<String, dynamic>.from(map['total'] as Map))
          : null,
      totalConfidence: (map['totalConfidence'] as num?)?.toDouble(),
      currency: map['currency']?.toString(),
      currencyConfidence: (map['currencyConfidence'] as num?)?.toDouble(),
      lineItems: items is List
          ? items
              .whereType<Map>()
              .map(
                (e) => MgeAiReceiptLineItem.fromMap(
                  Map<String, dynamic>.from(e),
                ),
              )
              .toList(growable: false)
          : const [],
      suggestedCategory: map['suggestedCategory'] != null
          ? ExpenseCategory.fromFirestore(map['suggestedCategory'])
          : null,
      suggestedCategoryConfidence:
          (map['suggestedCategoryConfidence'] as num?)?.toDouble(),
      flags: rawFlags is List
          ? rawFlags
              .map((e) => MgeAiReceiptFlag.fromFirestore(e))
              .toList(growable: false)
          : const [],
      userCorrections:
          Map<String, dynamic>.from(map['userCorrections'] as Map? ?? {}),
      overallConfidenceLabel: map['overallConfidenceLabel']?.toString(),
    );
  }
}

@immutable
class MgeAiReceiptLineItem {
  const MgeAiReceiptLineItem({
    required this.description,
    this.amount,
    this.confidence,
  });

  final String description;
  final Money? amount;
  final double? confidence;

  Map<String, dynamic> toMap() => {
        'description': description,
        if (amount != null) 'amount': amount!.toMap(),
        if (confidence != null) 'confidence': confidence,
      };

  factory MgeAiReceiptLineItem.fromMap(Map<String, dynamic> map) {
    return MgeAiReceiptLineItem(
      description: (map['description'] ?? '').toString(),
      amount: map['amount'] is Map
          ? Money.fromMap(Map<String, dynamic>.from(map['amount'] as Map))
          : null,
      confidence: (map['confidence'] as num?)?.toDouble(),
    );
  }
}

enum MgeAiReceiptFlag {
  amountMismatch('amount_mismatch'),
  dateMismatch('date_mismatch'),
  duplicateUpload('duplicate_upload'),
  lowQualityImage('low_quality_image'),
  missingTotal('missing_total'),
  possiblyIncomplete('possibly_incomplete'),
  currencyMismatch('currency_mismatch'),
  sharedReceiptAcrossExpenses('shared_receipt_across_expenses');

  const MgeAiReceiptFlag(this.firestoreValue);
  final String firestoreValue;

  static MgeAiReceiptFlag fromFirestore(Object? raw) {
    final s = raw?.toString() ?? '';
    for (final v in MgeAiReceiptFlag.values) {
      if (v.firestoreValue == s) return v;
    }
    throw FormatException('Unknown MgeAiReceiptFlag: $raw');
  }
}
