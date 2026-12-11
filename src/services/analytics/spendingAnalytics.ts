import type { Category, Transaction } from "../../types";
import { formatMonthLabel } from "../../utils/dates";
import {
  countsAsIncome,
  countsAsSpend,
  getEffectiveYearMonth,
  getSpendDeltaPaise,
  resolveEffectiveCategoryId,
} from "./transactionRules";

export { countsAsIncome, countsAsSpend, getSpendDeltaPaise, resolveEffectiveCategoryId } from "./transactionRules";

export interface MonthlySummary {
  month: string;
  label: string;
  totalExpensePaise: number;
  totalIncomePaise: number;
  totalRefundPaise: number;
  totalTransferPaise: number;
  netSavingsPaise: number;
  transactionCount: number;
}

export interface CategoryBreakdownItem {
  categoryId: string;
  categoryName: string;
  netPaise: number;
  count: number;
  sharePercent: number;
}

export interface MerchantSpendItem {
  merchantName: string;
  totalPaise: number;
  count: number;
  categoryId?: string;
}

export function computeMonthlySummary(
  transactions: Transaction[],
  monthKey?: string,
  categories?: Category[]
): MonthlySummary {
  const scoped = transactions.filter((t) => {
    if (t.isDuplicate || t.mergedIntoId || t.isSplitParent) return false;
    if (!monthKey) return true;
    return getEffectiveYearMonth(t) === monthKey;
  });

  let netSpend = 0;
  let totalIncome = 0;
  let totalRefund = 0;
  let totalTransfer = 0;

  for (const tx of scoped) {
    if (tx.isTransfer || tx.type === "transfer" || tx.categoryId === "personal_transfer") {
      totalTransfer += tx.amount;
    } else if (countsAsSpend(tx)) {
      const delta = getSpendDeltaPaise(tx);
      netSpend += delta;
      if (tx.type === "refund") {
        totalRefund += tx.amount;
      }
    } else if (countsAsIncome(tx, categories)) {
      totalIncome += tx.amount;
    }
  }

  return {
    month: monthKey ?? "all",
    label: monthKey ? formatMonthLabel(monthKey) : "All Time",
    totalExpensePaise: netSpend,
    totalIncomePaise: totalIncome,
    totalRefundPaise: totalRefund,
    totalTransferPaise: totalTransfer,
    netSavingsPaise: totalIncome - netSpend,
    transactionCount: scoped.length,
  };
}

export function computeMonthlyTrends(
  transactions: Transaction[],
  limitMonths = 6,
  categories?: Category[]
): MonthlySummary[] {
  const active = transactions.filter((t) => !t.isDuplicate && !t.mergedIntoId && !t.isSplitParent);
  const months = Array.from(new Set(active.map((t) => getEffectiveYearMonth(t)))).sort((a, b) =>
    a.localeCompare(b)
  );
  const recent = months.slice(-limitMonths);
  return recent.map((m) => computeMonthlySummary(active, m, categories));
}

export function computeCategoryBreakdown(
  transactions: Transaction[],
  categories: Category[],
  monthKey?: string
): CategoryBreakdownItem[] {
  const scoped = transactions.filter((t) => {
    if (!countsAsSpend(t)) return false;
    if (monthKey && getEffectiveYearMonth(t) !== monthKey) return false;
    return true;
  });

  const totals = new Map<string, { paise: number; count: number }>();

  for (const tx of scoped) {
    const catId = resolveEffectiveCategoryId(tx);
    const entry = totals.get(catId) ?? { paise: 0, count: 0 };
    entry.paise += getSpendDeltaPaise(tx);
    if (tx.type === "debit") {
      entry.count += 1;
    }
    totals.set(catId, entry);
  }

  const catNameMap = new Map(categories.map((c) => [c.id, c.name]));
  const items: CategoryBreakdownItem[] = [];

  let grandTotal = 0;
  for (const [categoryId, val] of totals.entries()) {
    const net = Math.max(0, val.paise);
    if (net <= 0) continue;
    grandTotal += net;
    items.push({
      categoryId,
      categoryName:
        catNameMap.get(categoryId) ?? (categoryId === "uncategorized" ? "Uncategorized" : "Other"),
      netPaise: net,
      count: val.count,
      sharePercent: 0,
    });
  }

  items.sort((a, b) => b.netPaise - a.netPaise);
  return items.map((item) => ({
    ...item,
    sharePercent: grandTotal > 0 ? Math.round((item.netPaise / grandTotal) * 1000) / 10 : 0,
  }));
}

export function computeTopMerchants(
  transactions: Transaction[],
  monthKey?: string,
  limit = 8
): MerchantSpendItem[] {
  const scoped = transactions.filter((t) => {
    if (!countsAsSpend(t)) return false;
    if (monthKey && getEffectiveYearMonth(t) !== monthKey) return false;
    return true;
  });

  const map = new Map<string, { label: string; paise: number; count: number; categoryId?: string }>();
  for (const tx of scoped) {
    const label = tx.merchantName?.trim() || tx.payeeName?.trim() || tx.description.slice(0, 28).trim();
    const key = (tx.payeeKey || label).toLowerCase();
    const cur = map.get(key) ?? { label, paise: 0, count: 0, categoryId: resolveEffectiveCategoryId(tx) };
    cur.paise += getSpendDeltaPaise(tx);
    if (tx.type === "debit") {
      cur.count += 1;
    }
    map.set(key, cur);
  }

  return Array.from(map.values())
    .map((v) => ({
      merchantName: v.label,
      totalPaise: Math.max(0, v.paise),
      count: v.count,
      categoryId: v.categoryId,
    }))
    .filter((m) => m.totalPaise > 0)
    .sort((a, b) => b.totalPaise - a.totalPaise)
    .slice(0, limit);
}
