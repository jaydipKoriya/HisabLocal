import type { Category, Transaction } from "../../types";

export const INCOME_CATEGORY_IDS = new Set([
  "salary",
  "freelance",
  "interest",
  "other_income",
]);

/**
 * Single shared rule determining whether a transaction counts toward Spend (debit positive, refund negative).
 * Excluded:
 * - duplicates (`isDuplicate`)
 * - manual rows merged into an imported row (`mergedIntoId`)
 * - split parent rows (`isSplitParent`)
 * - own-account transfers, credit card bill payments, ATM-to-cash moves (`isTransfer` or `type === "transfer"`)
 * - `personal_transfer` rows until tagged (`categoryId === "personal_transfer"` or untagged `isP2P`)
 * - credits (`type === "credit"`)
 */
export function countsAsSpend(tx: Transaction): boolean {
  if (tx.isDuplicate) return false;
  if (tx.mergedIntoId) return false;
  if (tx.isSplitParent) return false;
  if (tx.isTransfer || tx.type === "transfer") return false;
  if (tx.categoryId === "personal_transfer") return false;
  if (tx.isP2P && tx.classificationSource !== "manual") return false;
  return tx.type === "debit" || tx.type === "refund";
}

/**
 * Signed spend contribution in integer paise: +amount for debit, -amount for refund, 0 if excluded.
 */
export function getSpendDeltaPaise(tx: Transaction): number {
  if (!countsAsSpend(tx)) return 0;
  return tx.type === "refund" ? -tx.amount : tx.amount;
}

/**
 * Single shared rule determining whether a transaction counts toward Income.
 * Excluded: transfers, refunds, duplicates, merged manual rows, personal_transfer, debits.
 */
export function countsAsIncome(tx: Transaction, categories?: Category[]): boolean {
  if (tx.isDuplicate) return false;
  if (tx.mergedIntoId) return false;
  if (tx.isSplitParent) return false;
  if (tx.isTransfer || tx.type === "transfer") return false;
  if (tx.type !== "credit") return false;
  if (tx.categoryId === "personal_transfer" || tx.categoryId === "refund") return false;
  if (tx.isP2P && tx.classificationSource !== "manual") return false;

  if (!tx.categoryId || tx.categoryId === "uncategorized" || INCOME_CATEGORY_IDS.has(tx.categoryId)) {
    return true;
  }
  if (categories) {
    const cat = categories.find((c) => c.id === tx.categoryId);
    return cat ? cat.type === "income" : false;
  }
  return true;
}

/**
 * Returns the effective category ID for display and breakdowns,
 * ensuring Uncategorized rows are never hidden inside "Other".
 */
export function resolveEffectiveCategoryId(tx: Transaction): string {
  if (tx.isTransfer || tx.type === "transfer" || tx.categoryId === "personal_transfer") {
    return "personal_transfer";
  }
  if (
    !tx.categoryId ||
    tx.categoryId === "uncategorized" ||
    (tx.classificationSource === "unknown" && tx.categoryId === "other")
  ) {
    return tx.type === "credit" ? "other_income" : "uncategorized";
  }
  return tx.categoryId;
}

export function isUncategorizedTx(tx: Transaction): boolean {
  return countsAsSpend(tx) && tx.type === "debit" && resolveEffectiveCategoryId(tx) === "uncategorized";
}

export function getEffectiveYearMonth(tx: Pick<Transaction, "yearMonth" | "transactionDate">): string {
  if (tx.yearMonth && /^\d{4}-\d{2}$/.test(tx.yearMonth)) {
    return tx.yearMonth;
  }
  const d = new Date(tx.transactionDate);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}
