import { getDaysInMonth, isValid, parse, subMonths } from "date-fns";
import type { Budget, Category, MonthlyRollup, Transaction } from "../../types";
import { formatMonthLabel } from "../../utils/dates";
import { getEffectiveBudgetsForMonth } from "../../database/repositories";
import {
  countsAsIncome,
  countsAsSpend,
  getEffectiveYearMonth,
  getSpendDeltaPaise,
  resolveEffectiveCategoryId,
} from "./transactionRules";
import type { CategoryBreakdownItem, MerchantSpendItem } from "./spendingAnalytics";

export type OverviewPeriodMode = "calendar" | "fy";

export interface StackedCategorySlice {
  categoryId: string;
  categoryName: string;
  netPaise: number;
  sharePercent: number;
}

export interface DailySpendPoint {
  day: number;
  label: string;
  spentPaise: number;
}

export interface CategoryPrevComparison {
  categoryId: string;
  categoryName: string;
  currentPaise: number;
  previousPaise: number;
  diffPaise: number;
  changePercent: number | null;
}

export interface MonthBudgetSummary {
  hasBudgets: boolean;
  nearLimitCount: number;
  overLimitCount: number;
  maxUsedPercent: number;
}

export interface MonthOverviewAggregate {
  yearMonth: string;
  label: string;
  spentPaise: number;
  incomePaise: number;
  refundPaise: number;
  savedPaise: number;
  savingRatePercent: number | null;
  prevMonthSpentPaise: number;
  spentChangePercent: number | null;
  transactionCount: number;
  uncategorizedPaise: number;
  uncategorizedSharePercent: number;
  categories: CategoryBreakdownItem[];
  stackedBarSlices: StackedCategorySlice[];
  top3Categories: CategoryBreakdownItem[];
  topMerchants: MerchantSpendItem[];
  dailySpend: DailySpendPoint[];
  budgetSummary: MonthBudgetSummary;
}

export interface YearlyCategoryRow {
  categoryId: string;
  categoryName: string;
  totalPaise: number;
  sharePercent: number;
  monthlyPaise: number[]; // 12 entries matching the period's monthKeys
}

export interface YearlyOverviewAggregate {
  year: number;
  periodMode: OverviewPeriodMode;
  label: string;
  monthKeys: string[];
  months: MonthOverviewAggregate[];
  totalSpentPaise: number;
  totalIncomePaise: number;
  totalSavedPaise: number;
  savingRatePercent: number | null;
  activeMonthCount: number;
  averageMonthlySpendPaise: number;
  highestMonth: { yearMonth: string; label: string; spentPaise: number } | null;
  lowestMonth: { yearMonth: string; label: string; spentPaise: number } | null;
  yearlyCategories: YearlyCategoryRow[];
  topMerchants: MerchantSpendItem[];
}

// In-memory month aggregate cache invalidated on writes
let cacheEpoch = 1;
const monthAggregateCache = new Map<string, MonthOverviewAggregate>();

export function invalidateOverviewCache(yearMonth?: string): void {
  if (!yearMonth) {
    cacheEpoch++;
    monthAggregateCache.clear();
    return;
  }
  for (const key of monthAggregateCache.keys()) {
    if (key.endsWith(`|${yearMonth}`)) {
      monthAggregateCache.delete(key);
    }
  }
  cacheEpoch++;
}

export function getOverviewCacheEpoch(): number {
  return cacheEpoch;
}

export function getPreviousYearMonth(yearMonth: string): string {
  const parsed = parse(`${yearMonth}-01`, "yyyy-MM-dd", new Date());
  if (!isValid(parsed)) return yearMonth;
  const prev = subMonths(parsed, 1);
  return `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
}

export function getNextYearMonth(yearMonth: string): string {
  const [yStr, mStr] = yearMonth.split("-");
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  if (m === 12) return `${y + 1}-01`;
  return `${y}-${String(m + 1).padStart(2, "0")}`;
}

/**
 * Returns the period year (Calendar year e.g. 2026, or FY start year e.g. 2025 for FY 2025-26)
 * that contains the given YYYY-MM.
 */
export function getPeriodYearForMonth(yearMonth: string, mode: OverviewPeriodMode): number {
  const [yStr, mStr] = yearMonth.split("-");
  const y = Number.parseInt(yStr, 10);
  const m = Number.parseInt(mStr, 10);
  if (mode === "calendar") return y;
  return m >= 4 ? y : y - 1;
}

export function formatPeriodLabel(year: number, mode: OverviewPeriodMode): string {
  if (mode === "calendar") return String(year);
  const nextShort = String((year + 1) % 100).padStart(2, "0");
  return `FY ${year}-${nextShort}`;
}

/**
 * Chronological 12 YYYY-MM keys for a Calendar year (Jan..Dec) or Financial Year (Apr..Mar).
 */
export function getMonthKeysForPeriod(year: number, mode: OverviewPeriodMode): string[] {
  if (mode === "calendar") {
    return Array.from({ length: 12 }, (_, idx) => `${year}-${String(idx + 1).padStart(2, "0")}`);
  }
  const keys: string[] = [];
  for (let m = 4; m <= 12; m++) {
    keys.push(`${year}-${String(m).padStart(2, "0")}`);
  }
  for (let m = 1; m <= 3; m++) {
    keys.push(`${year + 1}-${String(m).padStart(2, "0")}`);
  }
  return keys;
}

export function getAvailablePeriodYears(
  transactions: Transaction[],
  mode: OverviewPeriodMode,
  fallbackNow: Date = new Date()
): number[] {
  const currentMonth = `${fallbackNow.getFullYear()}-${String(fallbackNow.getMonth() + 1).padStart(2, "0")}`;
  const set = new Set<number>([getPeriodYearForMonth(currentMonth, mode)]);
  for (const tx of transactions) {
    if (tx.isDuplicate || tx.mergedIntoId || tx.isSplitParent) continue;
    const ym = getEffectiveYearMonth(tx);
    set.add(getPeriodYearForMonth(ym, mode));
  }
  return Array.from(set).sort((a, b) => b - a);
}

/**
 * Groups transactions by YYYY-MM once in O(N) for fast multi-month overview rendering.
 */
export function groupTransactionsByMonth(transactions: Transaction[]): Map<string, Transaction[]> {
  const map = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    if (tx.isDuplicate || tx.mergedIntoId || tx.isSplitParent) continue;
    const ym = getEffectiveYearMonth(tx);
    let list = map.get(ym);
    if (!list) {
      list = [];
      map.set(ym, list);
    }
    list.push(tx);
  }
  return map;
}

function buildStackedSlices(categories: CategoryBreakdownItem[]): StackedCategorySlice[] {
  const uncategorized = categories.find((c) => c.categoryId === "uncategorized");
  const regular = categories.filter((c) => c.categoryId !== "uncategorized");

  const top5 = regular.slice(0, 5);
  const rest = regular.slice(5);
  const otherTotal = rest.reduce((s, c) => s + c.netPaise, 0);
  const grandTotal = categories.reduce((s, c) => s + c.netPaise, 0);

  const slices: StackedCategorySlice[] = top5.map((c) => ({
    categoryId: c.categoryId,
    categoryName: c.categoryName,
    netPaise: c.netPaise,
    sharePercent: grandTotal > 0 ? Math.round((c.netPaise / grandTotal) * 1000) / 10 : 0,
  }));

  if (otherTotal > 0) {
    slices.push({
      categoryId: "other_slice",
      categoryName: "Other",
      netPaise: otherTotal,
      sharePercent: grandTotal > 0 ? Math.round((otherTotal / grandTotal) * 1000) / 10 : 0,
    });
  }

  // Uncategorized is ALWAYS shown as its own slice and never hidden in Other
  if (uncategorized && uncategorized.netPaise > 0) {
    slices.push({
      categoryId: "uncategorized",
      categoryName: uncategorized.categoryName,
      netPaise: uncategorized.netPaise,
      sharePercent: grandTotal > 0 ? Math.round((uncategorized.netPaise / grandTotal) * 1000) / 10 : 0,
    });
  }

  return slices;
}

export function computeSingleMonthOverview(params: {
  yearMonth: string;
  monthTxs: Transaction[];
  prevMonthSpentPaise: number;
  categories: Category[];
  budgets?: Budget[];
}): MonthOverviewAggregate {
  const { yearMonth, monthTxs, prevMonthSpentPaise, categories, budgets = [] } = params;
  const catNameMap = new Map(categories.map((c) => [c.id, c.name]));

  let spentPaise = 0;
  let incomePaise = 0;
  let refundPaise = 0;
  let uncategorizedPaise = 0;
  let transactionCount = 0;

  const catTotals = new Map<string, { paise: number; count: number }>();
  const merchantTotals = new Map<
    string,
    { label: string; paise: number; count: number; categoryId?: string }
  >();

  const parsedMonth = parse(`${yearMonth}-01`, "yyyy-MM-dd", new Date());
  const daysCount = isValid(parsedMonth) ? getDaysInMonth(parsedMonth) : 31;
  const dailyTotals = new Array<number>(daysCount).fill(0);

  for (const tx of monthTxs) {
    if (tx.isDuplicate || tx.mergedIntoId || tx.isSplitParent) continue;

    if (countsAsSpend(tx)) {
      const delta = getSpendDeltaPaise(tx);
      spentPaise += delta;
      transactionCount++;

      if (tx.type === "refund") {
        refundPaise += tx.amount;
      }

      const catId = resolveEffectiveCategoryId(tx);
      if (catId === "uncategorized" && tx.type === "debit") {
        uncategorizedPaise += tx.amount;
      }

      const catEntry = catTotals.get(catId) ?? { paise: 0, count: 0 };
      catEntry.paise += delta;
      if (tx.type === "debit") catEntry.count += 1;
      catTotals.set(catId, catEntry);

      const label =
        tx.merchantName?.trim() || tx.payeeName?.trim() || tx.description.slice(0, 28).trim() || "Manual Entry";
      const mKey = (tx.payeeKey || label).toLowerCase();
      const mEntry = merchantTotals.get(mKey) ?? {
        label,
        paise: 0,
        count: 0,
        categoryId: catId,
      };
      mEntry.paise += delta;
      if (tx.type === "debit") mEntry.count += 1;
      merchantTotals.set(mKey, mEntry);

      const day = new Date(tx.transactionDate).getDate();
      if (day >= 1 && day <= daysCount) {
        dailyTotals[day - 1] += delta;
      }
    } else if (countsAsIncome(tx, categories)) {
      incomePaise += tx.amount;
      transactionCount++;
    }
  }

  const catItems: CategoryBreakdownItem[] = [];
  let positiveCatSum = 0;
  for (const [categoryId, val] of catTotals.entries()) {
    const net = Math.max(0, val.paise);
    if (net <= 0) continue;
    positiveCatSum += net;
    catItems.push({
      categoryId,
      categoryName:
        catNameMap.get(categoryId) ?? (categoryId === "uncategorized" ? "Uncategorized" : "Other"),
      netPaise: net,
      count: val.count,
      sharePercent: 0,
    });
  }

  catItems.sort((a, b) => b.netPaise - a.netPaise);
  const categoriesBreakdown = catItems.map((item) => ({
    ...item,
    sharePercent: positiveCatSum > 0 ? Math.round((item.netPaise / positiveCatSum) * 1000) / 10 : 0,
  }));

  const topMerchants: MerchantSpendItem[] = Array.from(merchantTotals.values())
    .map((m) => ({
      merchantName: m.label,
      totalPaise: Math.max(0, m.paise),
      count: m.count,
      categoryId: m.categoryId,
    }))
    .filter((m) => m.totalPaise > 0)
    .sort((a, b) => b.totalPaise - a.totalPaise)
    .slice(0, 5);

  const savedPaise = incomePaise - spentPaise;
  const savingRatePercent =
    incomePaise > 0 ? Math.round((savedPaise / incomePaise) * 1000) / 10 : null;

  const spentChangePercent =
    prevMonthSpentPaise > 0
      ? Math.round(((spentPaise - prevMonthSpentPaise) / prevMonthSpentPaise) * 1000) / 10
      : null;

  const uncategorizedSharePercent =
    spentPaise > 0 ? Math.round((Math.max(0, uncategorizedPaise) / spentPaise) * 1000) / 10 : 0;

  // Budget status
  const effectiveBudgets = getEffectiveBudgetsForMonth(budgets, yearMonth);
  const catSpendMap = new Map(categoriesBreakdown.map((c) => [c.categoryId, c.netPaise]));
  let nearLimitCount = 0;
  let overLimitCount = 0;
  let maxUsedPercent = 0;

  for (const b of effectiveBudgets) {
    const limit = b.monthlyLimit ?? b.amount;
    if (limit <= 0) continue;
    const catSpent = b.categoryId === "__overall__" ? Math.max(0, spentPaise) : catSpendMap.get(b.categoryId) ?? 0;
    const ratio = catSpent / limit;
    const pct = Math.round(ratio * 100);
    if (pct > maxUsedPercent) maxUsedPercent = pct;
    const alertAt = b.alertAt ?? 0.8;
    if (ratio >= 1) overLimitCount++;
    else if (ratio >= alertAt) nearLimitCount++;
  }

  return {
    yearMonth,
    label: formatMonthLabel(yearMonth),
    spentPaise,
    incomePaise,
    refundPaise,
    savedPaise,
    savingRatePercent,
    prevMonthSpentPaise,
    spentChangePercent,
    transactionCount,
    uncategorizedPaise: Math.max(0, uncategorizedPaise),
    uncategorizedSharePercent,
    categories: categoriesBreakdown,
    stackedBarSlices: buildStackedSlices(categoriesBreakdown),
    top3Categories: categoriesBreakdown.slice(0, 3),
    topMerchants,
    dailySpend: dailyTotals.map((paise, idx) => ({
      day: idx + 1,
      label: String(idx + 1),
      spentPaise: Math.max(0, paise),
    })),
    budgetSummary: {
      hasBudgets: effectiveBudgets.length > 0,
      nearLimitCount,
      overLimitCount,
      maxUsedPercent,
    },
  };
}

export function computeYearlyOverview(params: {
  year: number;
  periodMode: OverviewPeriodMode;
  transactions: Transaction[];
  categories: Category[];
  budgets?: Budget[];
}): YearlyOverviewAggregate {
  const { year, periodMode, transactions, categories, budgets = [] } = params;
  const monthKeys = getMonthKeysForPeriod(year, periodMode);
  const byMonth = groupTransactionsByMonth(transactions);

  // Compute raw spend for previous months too (including month before the first month of the period)
  const monthSpentLookup = new Map<string, number>();
  const firstPrevKey = getPreviousYearMonth(monthKeys[0]);
  for (const key of [firstPrevKey, ...monthKeys]) {
    const txs = byMonth.get(key) ?? [];
    let s = 0;
    for (const tx of txs) {
      s += getSpendDeltaPaise(tx);
    }
    monthSpentLookup.set(key, s);
  }

  const months: MonthOverviewAggregate[] = monthKeys.map((ym) => {
    const prevKey = getPreviousYearMonth(ym);
    const prevSpent = monthSpentLookup.get(prevKey) ?? 0;
    return computeSingleMonthOverview({
      yearMonth: ym,
      monthTxs: byMonth.get(ym) ?? [],
      prevMonthSpentPaise: prevSpent,
      categories,
      budgets,
    });
  });

  let totalSpentPaise = 0;
  let totalIncomePaise = 0;
  let activeMonthCount = 0;
  let highestMonth: YearlyOverviewAggregate["highestMonth"] = null;
  let lowestMonth: YearlyOverviewAggregate["lowestMonth"] = null;

  const catNameMap = new Map(categories.map((c) => [c.id, c.name]));
  const yearlyCatSeries = new Map<string, number[]>();

  months.forEach((m, monthIdx) => {
    totalSpentPaise += m.spentPaise;
    totalIncomePaise += m.incomePaise;

    if (m.transactionCount > 0 || m.spentPaise > 0) {
      activeMonthCount++;
      if (!highestMonth || m.spentPaise > highestMonth.spentPaise) {
        highestMonth = { yearMonth: m.yearMonth, label: m.label, spentPaise: m.spentPaise };
      }
      if (!lowestMonth || m.spentPaise < lowestMonth.spentPaise) {
        lowestMonth = { yearMonth: m.yearMonth, label: m.label, spentPaise: m.spentPaise };
      }
    }

    for (const cat of m.categories) {
      let arr = yearlyCatSeries.get(cat.categoryId);
      if (!arr) {
        arr = new Array<number>(12).fill(0);
        yearlyCatSeries.set(cat.categoryId, arr);
      }
      arr[monthIdx] = cat.netPaise;
    }
  });

  const totalSavedPaise = totalIncomePaise - totalSpentPaise;
  const savingRatePercent =
    totalIncomePaise > 0 ? Math.round((totalSavedPaise / totalIncomePaise) * 1000) / 10 : null;
  const averageMonthlySpendPaise =
    activeMonthCount > 0 ? Math.round(totalSpentPaise / activeMonthCount) : 0;

  const yearlyCategories: YearlyCategoryRow[] = Array.from(yearlyCatSeries.entries())
    .map(([categoryId, monthlyPaise]) => {
      const totalPaise = monthlyPaise.reduce((s, v) => s + v, 0);
      return {
        categoryId,
        categoryName:
          catNameMap.get(categoryId) ?? (categoryId === "uncategorized" ? "Uncategorized" : "Other"),
        totalPaise,
        sharePercent:
          totalSpentPaise > 0 ? Math.round((totalPaise / totalSpentPaise) * 1000) / 10 : 0,
        monthlyPaise,
      };
    })
    .filter((r) => r.totalPaise > 0)
    .sort((a, b) => b.totalPaise - a.totalPaise);

  // Top merchants across the entire period
  const merchantTotals = new Map<
    string,
    { label: string; paise: number; count: number; categoryId?: string }
  >();
  for (const ym of monthKeys) {
    for (const tx of byMonth.get(ym) ?? []) {
      if (!countsAsSpend(tx)) continue;
      const delta = getSpendDeltaPaise(tx);
      const label =
        tx.merchantName?.trim() || tx.payeeName?.trim() || tx.description.slice(0, 28).trim() || "Manual Entry";
      const mKey = (tx.payeeKey || label).toLowerCase();
      const cur = merchantTotals.get(mKey) ?? {
        label,
        paise: 0,
        count: 0,
        categoryId: resolveEffectiveCategoryId(tx),
      };
      cur.paise += delta;
      if (tx.type === "debit") cur.count += 1;
      merchantTotals.set(mKey, cur);
    }
  }

  const topMerchants: MerchantSpendItem[] = Array.from(merchantTotals.values())
    .map((m) => ({
      merchantName: m.label,
      totalPaise: Math.max(0, m.paise),
      count: m.count,
      categoryId: m.categoryId,
    }))
    .filter((m) => m.totalPaise > 0)
    .sort((a, b) => b.totalPaise - a.totalPaise)
    .slice(0, 10);

  return {
    year,
    periodMode,
    label: formatPeriodLabel(year, periodMode),
    monthKeys,
    months,
    totalSpentPaise,
    totalIncomePaise,
    totalSavedPaise,
    savingRatePercent,
    activeMonthCount,
    averageMonthlySpendPaise,
    highestMonth,
    lowestMonth,
    yearlyCategories,
    topMerchants,
  };
}

export function computeCategoryComparison(
  current: MonthOverviewAggregate,
  previous: MonthOverviewAggregate,
  categories: Category[]
): CategoryPrevComparison[] {
  const prevMap = new Map(previous.categories.map((c) => [c.categoryId, c]));
  const currMap = new Map(current.categories.map((c) => [c.categoryId, c]));
  const catNameMap = new Map(categories.map((c) => [c.id, c.name]));

  const allIds = new Set([...currMap.keys(), ...prevMap.keys()]);
  const rows: CategoryPrevComparison[] = [];

  for (const id of allIds) {
    const currVal = currMap.get(id)?.netPaise ?? 0;
    const prevVal = prevMap.get(id)?.netPaise ?? 0;
    if (currVal === 0 && prevVal === 0) continue;
    const diffPaise = currVal - prevVal;
    const changePercent =
      prevVal > 0 ? Math.round((diffPaise / prevVal) * 1000) / 10 : null;
    rows.push({
      categoryId: id,
      categoryName:
        currMap.get(id)?.categoryName ??
        prevMap.get(id)?.categoryName ??
        catNameMap.get(id) ??
        (id === "uncategorized" ? "Uncategorized" : "Other"),
      currentPaise: currVal,
      previousPaise: prevVal,
      diffPaise,
      changePercent,
    });
  }

  return rows.sort((a, b) => b.currentPaise - a.currentPaise || Math.abs(b.diffPaise) - Math.abs(a.diffPaise));
}

export function summarizeFromRollups(rollups: MonthlyRollup[], yearMonth: string): {
  spentPaise: number;
  incomePaise: number;
  count: number;
} {
  let spentPaise = 0;
  let incomePaise = 0;
  let count = 0;
  for (const r of rollups) {
    if (r.yearMonth !== yearMonth) continue;
    spentPaise += r.spent;
    incomePaise += r.income;
    count += r.count;
  }
  return { spentPaise, incomePaise, count };
}
