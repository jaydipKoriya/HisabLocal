import { startOfDay } from "date-fns";
import { db, type ExpenseTrackerDB } from "../../database/db";
import { recurringSeriesRepo } from "../../database/repositories";
import type { Category, RecurringSeries, Transaction } from "../../types";
import { generateId } from "../../utils/crypto";
import { formatINR } from "../../utils/currency";
import { countsAsSpend, resolveEffectiveCategoryId } from "./transactionRules";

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

function median(sortedNums: number[]): number {
  if (sortedNums.length === 0) return 0;
  const mid = Math.floor(sortedNums.length / 2);
  if (sortedNums.length % 2 === 1) return sortedNums[mid];
  return (sortedNums[mid - 1] + sortedNums[mid]) / 2;
}

function isSupportedCadenceDays(days: number): boolean {
  if (days >= 24 && days <= 35) return true; // Monthly (28..31 ± 4)
  if (days >= 5 && days <= 9) return true; // Weekly
  if (days >= 350 && days <= 380) return true; // Yearly
  return false;
}

/**
 * Legacy helper kept for backward compatibility with existing assistant & tests.
 */
export function detectRecurringPayments(
  transactions: Transaction[],
  categories: Category[]
): RecurringPayment[] {
  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const debits = transactions.filter(
    (t) => !t.isDuplicate && !t.mergedIntoId && !t.isTransfer && t.type === "debit" && Boolean(t.merchantName)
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

export function derivePayeeKeyForSeries(tx: Transaction): string {
  if (tx.payeeKey && tx.payeeKey.trim()) return tx.payeeKey.trim().toLowerCase();
  if (tx.vpa && tx.vpa.trim()) {
    return `${tx.vpa.trim().toLowerCase()}|${(tx.note ?? "").trim().toLowerCase()}`;
  }
  return (tx.merchantName || tx.payeeName || tx.description)
    .toLowerCase()
    .replace(/\d{4,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Deterministic recurring/subscription detector (Section 8):
 * 1. Groups counted debit transactions by payeeKey
 * 2. Requires >= 3 occurrences
 * 3. Computes median interval (monthly 24..35d, weekly 5..9d, yearly 350..380d)
 * 4. Requires all amounts within 5% of the median amount
 * 5. Marks series 'lapsed' after 2 missed cycles
 */
export function detectRecurringSeries(
  transactions: Transaction[],
  now: number = Date.now(),
  existingSeries: RecurringSeries[] = []
): RecurringSeries[] {
  const existingByKey = new Map(existingSeries.map((s) => [s.payeeKey, s]));
  const grouped = new Map<string, Transaction[]>();

  for (const tx of transactions) {
    if (!countsAsSpend(tx) || tx.type !== "debit") continue;
    const key = derivePayeeKeyForSeries(tx);
    if (!key) continue;
    const list = grouped.get(key) ?? [];
    list.push(tx);
    grouped.set(key, list);
  }

  const detected: RecurringSeries[] = [];
  const seenKeys = new Set<string>();

  for (const [payeeKey, list] of grouped.entries()) {
    if (list.length < 3) continue;

    const sorted = [...list].sort((a, b) => a.transactionDate - b.transactionDate);
    const intervals: number[] = [];
    for (let i = 1; i < sorted.length; i++) {
      const days = Math.round((sorted[i].transactionDate - sorted[i - 1].transactionDate) / DAY_MS);
      if (days > 0) intervals.push(days);
    }
    if (intervals.length < 2) continue;

    intervals.sort((a, b) => a - b);
    const cadenceDays = Math.round(median(intervals));
    if (!isSupportedCadenceDays(cadenceDays)) continue;

    const sortedAmounts = sorted.map((t) => t.amount).sort((a, b) => a - b);
    const typicalAmount = Math.round(median(sortedAmounts));
    if (typicalAmount <= 0) continue;

    // Require amounts within 5% of median amount
    const maxAllowedDiff = typicalAmount * 0.05;
    const allWithinFivePercent = sortedAmounts.every((amt) => Math.abs(amt - typicalAmount) <= maxAllowedDiff);
    if (!allWithinFivePercent) continue;

    const latest = sorted[sorted.length - 1];
    const lastSeen = latest.transactionDate;
    const nextExpected = lastSeen + cadenceDays * DAY_MS;
    const status: RecurringSeries["status"] =
      now - lastSeen > 2 * cadenceDays * DAY_MS ? "lapsed" : "active";

    // Never assign a category from recurrence alone; use transaction's existing category
    const categoryId = resolveEffectiveCategoryId(latest);
    const existing = existingByKey.get(payeeKey);
    seenKeys.add(payeeKey);

    detected.push({
      id: existing?.id ?? generateId(),
      payeeKey,
      merchantName: latest.merchantName || latest.payeeName || latest.description.slice(0, 32),
      categoryId,
      typicalAmount,
      cadenceDays,
      lastSeen,
      nextExpected,
      status,
      occurrences: sorted.length,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    });
  }

  // Preserve manual recurring hints that haven't reached 3 imported occurrences yet
  for (const prev of existingSeries) {
    if (prev.isManualHint && !seenKeys.has(prev.payeeKey)) {
      const status: RecurringSeries["status"] =
        now - prev.lastSeen > 2 * prev.cadenceDays * DAY_MS ? "lapsed" : "active";
      detected.push({
        ...prev,
        status,
        updatedAt: now,
      });
    }
  }

  return detected.sort((a, b) => b.typicalAmount - a.typicalAmount);
}

export async function syncRecurringSeries(
  database: ExpenseTrackerDB = db,
  now: number = Date.now()
): Promise<RecurringSeries[]> {
  const [txs, existing] = await Promise.all([
    database.transactions.toArray(),
    database.recurringSeries.toArray(),
  ]);
  const series = detectRecurringSeries(txs, now, existing);
  await database.transaction("rw", database.recurringSeries, async () => {
    await database.recurringSeries.clear();
    if (series.length > 0) {
      await database.recurringSeries.bulkPut(series);
    }
  });
  return series;
}

export async function createManualRecurringHint(
  tx: Transaction,
  cadenceDays = 30,
  database: ExpenseTrackerDB = db
): Promise<RecurringSeries> {
  const payeeKey = derivePayeeKeyForSeries(tx);
  return recurringSeriesRepo.upsertByPayeeKey(
    {
      payeeKey,
      merchantName: tx.merchantName || tx.payeeName || tx.description.slice(0, 32),
      categoryId: resolveEffectiveCategoryId(tx),
      typicalAmount: tx.amount,
      cadenceDays,
      lastSeen: tx.transactionDate,
      nextExpected: tx.transactionDate + cadenceDays * DAY_MS,
      status: "active",
      occurrences: 1,
      isManualHint: true,
    },
    database
  );
}

export function getUpcomingRecurring(
  series: RecurringSeries[],
  daysAhead = 7,
  now: number = Date.now()
): RecurringSeries[] {
  const todayStart = startOfDay(new Date(now)).getTime();
  const windowEnd = todayStart + daysAhead * DAY_MS + (DAY_MS - 1);
  return series
    .filter((s) => s.status === "active" && s.nextExpected >= todayStart && s.nextExpected <= windowEnd)
    .sort((a, b) => a.nextExpected - b.nextExpected);
}

export function formatRecurrenceCadenceLabel(cadenceDays: number): string {
  if (cadenceDays >= 24 && cadenceDays <= 35) return "Monthly";
  if (cadenceDays >= 5 && cadenceDays <= 9) return "Weekly";
  if (cadenceDays >= 350 && cadenceDays <= 380) return "Yearly";
  return `Every ${cadenceDays}d`;
}

export function formatRecurrencePromptHint(series: RecurringSeries): string {
  return `Repeats ${formatRecurrenceCadenceLabel(series.cadenceDays).toLowerCase()} (~${series.cadenceDays}d) around ${formatINR(series.typicalAmount, true)}`;
}
