import type { Category, Transaction } from "../../types";
import { formatMonthLabel, getMonthKey } from "../../utils/dates";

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

export function computeMonthlySummary(transactions: Transaction[], monthKey?: string): MonthlySummary {
  const scoped = transactions.filter((t) => {
    if (t.isDuplicate) return false;
    if (!monthKey) return true;
    return getMonthKey(t.transactionDate) === monthKey;
  });

  let grossDebit = 0;
  let totalIncome = 0;
  let totalRefund = 0;
  let totalTransfer = 0;

  for (const tx of scoped) {
    if (tx.isTransfer || tx.type === "transfer") {
      totalTransfer += tx.amount;
    } else if (tx.type === "refund") {
      totalRefund += tx.amount;
    } else if (tx.type === "credit") {
      totalIncome += tx.amount;
    } else {
      grossDebit += tx.amount;
    }
  }

  // Refunds reduce expenses rather than inflating income
  const totalExpense = Math.max(0, grossDebit - totalRefund);

  return {
    month: monthKey ?? "all",
    label: monthKey ? formatMonthLabel(monthKey) : "All Time",
    totalExpensePaise: totalExpense,
    totalIncomePaise: totalIncome,
    totalRefundPaise: totalRefund,
    totalTransferPaise: totalTransfer,
    netSavingsPaise: totalIncome - totalExpense,
    transactionCount: scoped.length,
  };
}

export function computeMonthlyTrends(transactions: Transaction[], limitMonths = 6): MonthlySummary[] {
  const active = transactions.filter((t) => !t.isDuplicate);
  const months = Array.from(new Set(active.map((t) => getMonthKey(t.transactionDate)))).sort((a, b) =>
    a.localeCompare(b)
  );
  const recent = months.slice(-limitMonths);
  return recent.map((m) => computeMonthlySummary(active, m));
}

export function computeCategoryBreakdown(
  transactions: Transaction[],
  categories: Category[],
  monthKey?: string
): CategoryBreakdownItem[] {
  const scoped = transactions.filter((t) => {
    if (t.isDuplicate || t.isTransfer || t.type === "transfer") return false;
    if (monthKey && getMonthKey(t.transactionDate) !== monthKey) return false;
    return t.type === "debit" || t.type === "refund";
  });

  const totals = new Map<string, { paise: number; count: number }>();

  for (const tx of scoped) {
    const catId = tx.categoryId ?? "other";
    const entry = totals.get(catId) ?? { paise: 0, count: 0 };
    if (tx.type === "refund") {
      entry.paise -= tx.amount;
    } else {
      entry.paise += tx.amount;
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
      categoryName: catNameMap.get(categoryId) ?? "Other",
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
    if (t.isDuplicate || t.isTransfer || t.type === "transfer") return false;
    if (monthKey && getMonthKey(t.transactionDate) !== monthKey) return false;
    return t.type === "debit" || t.type === "refund";
  });

  const map = new Map<string, { paise: number; count: number; categoryId?: string }>();
  for (const tx of scoped) {
    const label = tx.merchantName?.trim() || tx.description.slice(0, 28).trim();
    const cur = map.get(label) ?? { paise: 0, count: 0, categoryId: tx.categoryId };
    if (tx.type === "refund") {
      cur.paise -= tx.amount;
    } else {
      cur.paise += tx.amount;
      cur.count += 1;
    }
    map.set(label, cur);
  }

  return Array.from(map.entries())
    .map(([merchantName, v]) => ({
      merchantName,
      totalPaise: Math.max(0, v.paise),
      count: v.count,
      categoryId: v.categoryId,
    }))
    .filter((m) => m.totalPaise > 0)
    .sort((a, b) => b.totalPaise - a.totalPaise)
    .slice(0, limit);
}
