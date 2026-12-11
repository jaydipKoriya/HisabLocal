import type { Budget, Category, RecurringSeries, Transaction } from "../../types";
import { formatINR } from "../../utils/currency";
import { formatDateShort, formatMonthLabel } from "../../utils/dates";
import { getEffectiveBudgetsForMonth } from "../../database/repositories";
import {
  computeCategoryComparison,
  computeSingleMonthOverview,
  getPreviousYearMonth,
  groupTransactionsByMonth,
} from "./overviewAnalytics";
import { derivePayeeKeyForSeries, detectRecurringSeries } from "./recurringDetector";
import {
  countsAsSpend,
  getEffectiveYearMonth,
  getSpendDeltaPaise,
  resolveEffectiveCategoryId,
} from "./transactionRules";

export type InsightKind =
  | "category_change"
  | "new_recurring"
  | "biggest_expense"
  | "uncategorized_share"
  | "budget_at_risk";

export interface DeterministicInsight {
  id: string;
  kind: InsightKind;
  title: string;
  description: string;
  /** Integer paise used to rank insights by amount */
  amountPaise: number;
  severity: "info" | "warning" | "alert";
  categoryId?: string;
}

const MIN_CATEGORY_CHANGE_DIFF_PAISE = 50_000; // Rs 500
const MIN_CATEGORY_CHANGE_RATIO = 0.2; // 20%
const MAX_INSIGHTS_PER_MONTH = 3;

export function generateMonthlyInsights(params: {
  yearMonth: string;
  transactions: Transaction[];
  categories: Category[];
  budgets?: Budget[];
  recurringSeries?: RecurringSeries[];
  now?: number;
}): DeterministicInsight[] {
  const {
    yearMonth,
    transactions,
    categories,
    budgets = [],
    recurringSeries,
    now = Date.now(),
  } = params;

  const byMonth = groupTransactionsByMonth(transactions);
  const monthTxs = byMonth.get(yearMonth) ?? [];
  if (monthTxs.length === 0) return [];

  const prevYm = getPreviousYearMonth(yearMonth);
  const prevTxs = byMonth.get(prevYm) ?? [];
  const prevPrevYm = getPreviousYearMonth(prevYm);
  const prevPrevTxs = byMonth.get(prevPrevYm) ?? [];

  const prevPrevSpend = prevPrevTxs.reduce((s, t) => s + getSpendDeltaPaise(t), 0);
  const prevOverview = computeSingleMonthOverview({
    yearMonth: prevYm,
    monthTxs: prevTxs,
    prevMonthSpentPaise: prevPrevSpend,
    categories,
    budgets,
  });

  const currOverview = computeSingleMonthOverview({
    yearMonth,
    monthTxs,
    prevMonthSpentPaise: prevOverview.spentPaise,
    categories,
    budgets,
  });

  const catNameMap = new Map(categories.map((c) => [c.id, c.name]));
  const insights: DeterministicInsight[] = [];

  // 1. Category up or down: >20% and >Rs 500 vs previous month
  if (prevOverview.spentPaise > 0) {
    const comparisons = computeCategoryComparison(currOverview, prevOverview, categories);
    for (const cmp of comparisons) {
      if (cmp.previousPaise <= 0 || cmp.changePercent === null) continue;
      const absDiff = Math.abs(cmp.diffPaise);
      const ratio = absDiff / cmp.previousPaise;
      if (absDiff > MIN_CATEGORY_CHANGE_DIFF_PAISE && ratio > MIN_CATEGORY_CHANGE_RATIO) {
        const up = cmp.diffPaise > 0;
        const pctAbs = Math.abs(Math.round(cmp.changePercent));
        insights.push({
          id: `cat-change-${yearMonth}-${cmp.categoryId}`,
          kind: "category_change",
          title: `${cmp.categoryName} ${up ? "up" : "down"} ${pctAbs}%`,
          description: `${cmp.categoryName} is ${formatINR(absDiff, true)} ${up ? "higher" : "lower"} than ${formatMonthLabel(prevYm)} (${formatINR(cmp.currentPaise, true)} vs ${formatINR(cmp.previousPaise, true)}).`,
          amountPaise: absDiff,
          severity: up ? "warning" : "info",
          categoryId: cmp.categoryId,
        });
      }
    }
  }

  // 2. New recurring payee: series whose 3rd occurrence (first detection) falls in this month
  const activeSeries = recurringSeries ?? detectRecurringSeries(transactions, now);
  const groupedDebits = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    if (!countsAsSpend(tx) || tx.type !== "debit") continue;
    const key = derivePayeeKeyForSeries(tx);
    if (!key) continue;
    const list = groupedDebits.get(key) ?? [];
    list.push(tx);
    groupedDebits.set(key, list);
  }

  for (const series of activeSeries) {
    if ((series.occurrences ?? 0) < 3) continue;
    const list = groupedDebits.get(series.payeeKey);
    if (!list || list.length < 3) continue;
    const sorted = [...list].sort((a, b) => a.transactionDate - b.transactionDate);
    const thirdYm = getEffectiveYearMonth(sorted[2]);
    if (thirdYm === yearMonth) {
      const label = series.merchantName || series.payeeKey;
      insights.push({
        id: `new-rec-${yearMonth}-${series.id}`,
        kind: "new_recurring",
        title: `New recurring payment: ${label}`,
        description: `${label} appears every ~${series.cadenceDays} days for around ${formatINR(series.typicalAmount, true)}.`,
        amountPaise: series.typicalAmount,
        severity: "info",
        categoryId: series.categoryId,
      });
    }
  }

  // 3. Biggest expense: largest single counted debit of the month
  let biggestTx: Transaction | null = null;
  for (const tx of monthTxs) {
    if (!countsAsSpend(tx) || tx.type !== "debit") continue;
    if (!biggestTx || tx.amount > biggestTx.amount) {
      biggestTx = tx;
    }
  }
  if (biggestTx) {
    const label =
      biggestTx.merchantName || biggestTx.payeeName || biggestTx.description.slice(0, 32);
    insights.push({
      id: `biggest-${yearMonth}-${biggestTx.id}`,
      kind: "biggest_expense",
      title: `Biggest expense: ${label}`,
      description: `Single payment of ${formatINR(biggestTx.amount, true)} on ${formatDateShort(biggestTx.transactionDate)}.`,
      amountPaise: biggestTx.amount,
      severity: "info",
      categoryId: resolveEffectiveCategoryId(biggestTx),
    });
  }

  // 4. Uncategorized share > 10% of month's spend
  if (currOverview.spentPaise > 0 && currOverview.uncategorizedPaise / currOverview.spentPaise > 0.1) {
    const pct = Math.round(currOverview.uncategorizedSharePercent);
    insights.push({
      id: `uncat-${yearMonth}`,
      kind: "uncategorized_share",
      title: `${pct}% of spend is Uncategorized`,
      description: `${formatINR(currOverview.uncategorizedPaise, true)} in ${formatMonthLabel(yearMonth)} still needs a category.`,
      amountPaise: currOverview.uncategorizedPaise,
      severity: "warning",
      categoryId: "uncategorized",
    });
  }

  // 5. Budget at risk: spend crossed alertAt before the 20th of the month
  const effectiveBudgets = getEffectiveBudgetsForMonth(budgets, yearMonth);
  if (effectiveBudgets.length > 0) {
    const sortedMonthSpendTxs = monthTxs
      .filter((t) => countsAsSpend(t))
      .sort((a, b) => a.transactionDate - b.transactionDate);

    for (const budget of effectiveBudgets) {
      const limit = budget.monthlyLimit ?? budget.amount;
      if (limit <= 0) continue;
      const alertAt = budget.alertAt ?? 0.8;
      const thresholdPaise = Math.round(limit * alertAt);

      let running = 0;
      let crossedBefore20th = false;
      for (const tx of sortedMonthSpendTxs) {
        if (
          budget.categoryId !== "__overall__" &&
          resolveEffectiveCategoryId(tx) !== budget.categoryId
        ) {
          continue;
        }
        running += getSpendDeltaPaise(tx);
        const day = new Date(tx.transactionDate).getDate();
        if (running >= thresholdPaise && day < 20) {
          crossedBefore20th = true;
          break;
        }
      }

      const finalSpent =
        budget.categoryId === "__overall__"
          ? Math.max(0, currOverview.spentPaise)
          : currOverview.categories.find((c) => c.categoryId === budget.categoryId)?.netPaise ?? 0;

      if (crossedBefore20th && finalSpent >= thresholdPaise) {
        const catName =
          budget.categoryId === "__overall__"
            ? "Overall monthly budget"
            : catNameMap.get(budget.categoryId) ?? budget.categoryId;
        const pctUsed = Math.round((finalSpent / limit) * 100);
        insights.push({
          id: `budget-risk-${yearMonth}-${budget.categoryId}`,
          kind: "budget_at_risk",
          title: `${catName} at ${pctUsed}% before the 20th`,
          description: `Spent ${formatINR(finalSpent, true)} of your ${formatINR(limit, true)} limit early in ${formatMonthLabel(yearMonth)}.`,
          amountPaise: finalSpent,
          severity: finalSpent >= limit ? "alert" : "warning",
          categoryId: budget.categoryId,
        });
      }
    }
  }

  return insights
    .sort((a, b) => b.amountPaise - a.amountPaise)
    .slice(0, MAX_INSIGHTS_PER_MONTH);
}
