import type { Category, Transaction } from "../../types";

export interface RecurringPayment {
  merchantName: string;
  categoryId: string;
  categoryName: string;
  averageAmountPaise: number;
  averageIntervalDays: number;
  occurrences: number;
  lastPaidDate: number;
  nextExpectedDate: number;
}

const DAY_MS = 86_400_000;

/**
 * Detects recurring subscriptions/bills by grouping debit transactions by merchant,
 * checking amount consistency (within 15% tolerance), and checking ~monthly intervals (23-38 days).
 */
export function detectRecurringPayments(
  transactions: Transaction[],
  categories: Category[]
): RecurringPayment[] {
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const debits = transactions.filter(
    (t) => !t.isDuplicate && !t.isTransfer && t.type === "debit" && Boolean(t.merchantName)
  );

  const grouped = new Map<string, Transaction[]>();
  for (const tx of debits) {
    const key = tx.merchantName!.trim().toUpperCase();
    const list = grouped.get(key) ?? [];
    list.push(tx);
    grouped.set(key, list);
  }

  const results: RecurringPayment[] = [];

  for (const [, list] of grouped.entries()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort((a, b) => a.transactionDate - b.transactionDate);

    // Check intervals between consecutive payments
    const intervals: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
      const days = Math.round((sorted[i].transactionDate - sorted[i - 1].transactionDate) / DAY_MS);
      if (days > 0) intervals.push(days);
    }
    if (intervals.length === 0) continue;

    const avgInterval = Math.round(intervals.reduce((s, d) => s + d, 0) / intervals.length);
    const isMonthlyLike = avgInterval >= 23 && avgInterval <= 38;
    const isWeeklyLike = avgInterval >= 6 && avgInterval <= 8;
    if (!isMonthlyLike && !isWeeklyLike) continue;

    const amounts = sorted.map((t) => t.amount);
    const avgAmount = Math.round(amounts.reduce((s, a) => s + a, 0) / amounts.length);
    const allSimilarAmount = amounts.every((a) => Math.abs(a - avgAmount) <= Math.max(avgAmount * 0.15, 1000));
    if (!allSimilarAmount) continue;

    const latest = sorted[sorted.length - 1];
    const catId = latest.categoryId ?? "other";

    results.push({
      merchantName: latest.merchantName ?? sorted[0].description,
      categoryId: catId,
      categoryName: catMap.get(catId) ?? "Other",
      averageAmountPaise: avgAmount,
      averageIntervalDays: avgInterval,
      occurrences: sorted.length,
      lastPaidDate: latest.transactionDate,
      nextExpectedDate: latest.transactionDate + avgInterval * DAY_MS,
    });
  }

  return results.sort((a, b) => b.averageAmountPaise - a.averageAmountPaise);
}
