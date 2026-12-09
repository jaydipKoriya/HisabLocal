import { format, subMonths } from "date-fns";
import type { Category, Transaction } from "../../types";
import { formatINR } from "../../utils/currency";
import { formatMonthLabel, getMonthKey } from "../../utils/dates";
import {
  computeCategoryBreakdown,
  computeMonthlySummary,
  computeTopMerchants,
} from "../analytics/spendingAnalytics";
import { detectRecurringPayments } from "../analytics/recurringDetector";
import { generateAssistantNarrative, isLLMReady } from "./llmEngine";

export interface AssistantAnswer {
  text: string;
  structuredData: Record<string, unknown>;
  usedLLM: boolean;
}

const MONTH_NAMES = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

function extractMonthKeysFromQuery(query: string, availableMonths: string[]): string[] {
  const lower = query.toLowerCase();
  const matched: string[] = [];

  if (lower.includes("this month")) {
    matched.push(format(new Date(), "yyyy-MM"));
  }
  if (lower.includes("last month")) {
    matched.push(format(subMonths(new Date(), 1), "yyyy-MM"));
  }

  MONTH_NAMES.forEach((mName, idx) => {
    const shortName = mName.slice(0, 3);
    const re = new RegExp(`\\b(${mName}|${shortName})\\b(?:\\s+(\\d{4}))?`, "i");
    const hit = lower.match(re);
    if (hit) {
      const monthNum = String(idx + 1).padStart(2, "0");
      if (hit[2]) {
        matched.push(`${hit[2]}-${monthNum}`);
      } else {
        // Pick latest available month matching that calendar month, or current year
        const fromData = availableMonths.find((k) => k.endsWith(`-${monthNum}`));
        matched.push(fromData ?? `${new Date().getFullYear()}-${monthNum}`);
      }
    }
  });

  return Array.from(new Set(matched));
}

/**
 * Deterministic financial query engine:
 * 1. Parses user intent
 * 2. Executes exact TypeScript integer-paise aggregations over transactions
 * 3. Optionally passes verified aggregated JSON to local WebLLM for natural phrasing
 */
export async function answerFinancialQuestion(
  question: string,
  transactions: Transaction[],
  categories: Category[]
): Promise<AssistantAnswer> {
  const lower = question.toLowerCase().trim();
  const activeTxs = transactions.filter((t) => !t.isDuplicate);

  if (activeTxs.length === 0) {
    return {
      text: "No transactions are stored yet. Import a bank statement (CSV, XLSX, or PDF) first so I can analyze your spending.",
      structuredData: { transactionCount: 0 },
      usedLLM: false,
    };
  }

  const availableMonths = Array.from(new Set(activeTxs.map((t) => getMonthKey(t.transactionDate)))).sort(
    (a, b) => b.localeCompare(a)
  );
  const mentionedMonths = extractMonthKeysFromQuery(question, availableMonths);

  // 1. Recurring / subscriptions intent
  if (/recurring|subscription|subscriptions|monthly bill/i.test(lower)) {
    const recurring = detectRecurringPayments(activeTxs, categories);
    if (recurring.length === 0) {
      return {
        text: "No recurring subscriptions or monthly bills were detected yet. Import at least 2 months of statements to spot repeating payments.",
        structuredData: { recurringCount: 0 },
        usedLLM: false,
      };
    }

    const lines = recurring.slice(0, 8).map(
      (r) => `• ${r.merchantName} (${r.categoryName}): ~${formatINR(r.averageAmountPaise)} every ${r.averageIntervalDays} days (${r.occurrences}x)`
    );
    const totalMonthlyPaise = recurring.reduce((s, r) => s + r.averageAmountPaise, 0);
    const deterministic = `Detected ${recurring.length} recurring payments totaling ~${formatINR(totalMonthlyPaise)}/cycle:\n${lines.join("\n")}`;
    const data = {
      intent: "recurring_payments",
      totalMonthlyEstimatePaise: totalMonthlyPaise,
      items: recurring.slice(0, 8).map((r) => ({
        merchant: r.merchantName,
        averageINR: (r.averageAmountPaise / 100).toFixed(2),
        occurrences: r.occurrences,
      })),
    };

    const llmText = isLLMReady() ? await generateAssistantNarrative(question, data) : null;
    return { text: llmText ?? deterministic, structuredData: data, usedLLM: Boolean(llmText) };
  }

  // 2. Compare two months or highest category increase
  if (/compare|increase|increased|vs\b|versus|difference/i.test(lower)) {
    const m1 = mentionedMonths[0] ?? availableMonths[1] ?? availableMonths[0];
    const m2 = mentionedMonths[1] ?? availableMonths[0];
    const [older, newer] = m1 <= m2 ? [m1, m2] : [m2, m1];

    const sumOlder = computeMonthlySummary(activeTxs, older);
    const sumNewer = computeMonthlySummary(activeTxs, newer);
    const catOlder = computeCategoryBreakdown(activeTxs, categories, older);
    const catNewer = computeCategoryBreakdown(activeTxs, categories, newer);

    const catDiffs = catNewer.map((c) => {
      const prev = catOlder.find((p) => p.categoryId === c.categoryId)?.netPaise ?? 0;
      return { categoryName: c.categoryName, diffPaise: c.netPaise - prev, currentPaise: c.netPaise, prevPaise: prev };
    });
    catDiffs.sort((a, b) => b.diffPaise - a.diffPaise);
    const topIncrease = catDiffs[0];

    const diffTotal = sumNewer.totalExpensePaise - sumOlder.totalExpensePaise;
    const directionWord = diffTotal >= 0 ? "more" : "less";
    const deterministic =
      `${formatMonthLabel(newer)} expenses: ${formatINR(sumNewer.totalExpensePaise)} vs ${formatMonthLabel(older)}: ${formatINR(sumOlder.totalExpensePaise)} ` +
      `(${formatINR(Math.abs(diffTotal))} ${directionWord}).` +
      (topIncrease && topIncrease.diffPaise > 0
        ? ` Largest increase: ${topIncrease.categoryName} (+${formatINR(topIncrease.diffPaise)}).`
        : "");

    const data = {
      intent: "month_comparison",
      olderMonth: formatMonthLabel(older),
      olderExpenseINR: (sumOlder.totalExpensePaise / 100).toFixed(2),
      newerMonth: formatMonthLabel(newer),
      newerExpenseINR: (sumNewer.totalExpensePaise / 100).toFixed(2),
      topIncreaseCategory: topIncrease?.categoryName,
      topIncreaseINR: topIncrease ? (topIncrease.diffPaise / 100).toFixed(2) : "0.00",
    };

    const llmText = isLLMReady() ? await generateAssistantNarrative(question, data) : null;
    return { text: llmText ?? deterministic, structuredData: data, usedLLM: Boolean(llmText) };
  }

  // 3. Top merchant intent
  if (/which merchant|top merchant|most money|spent the most|biggest merchant/i.test(lower)) {
    const targetMonth = mentionedMonths[0];
    const merchants = computeTopMerchants(activeTxs, targetMonth, 5);
    if (merchants.length === 0) {
      return {
        text: "No merchant expenses found for the selected period.",
        structuredData: { merchants: [] },
        usedLLM: false,
      };
    }
    const top = merchants[0];
    const scope = targetMonth ? ` in ${formatMonthLabel(targetMonth)}` : "";
    const listStr = merchants
      .map((m, i) => `${i + 1}. ${m.merchantName}: ${formatINR(m.totalPaise)} (${m.count} txns)`)
      .join("\n");
    const deterministic = `Top merchant${scope} is ${top.merchantName} at ${formatINR(top.totalPaise)} across ${top.count} transactions:\n${listStr}`;
    const data = {
      intent: "top_merchants",
      period: targetMonth ? formatMonthLabel(targetMonth) : "All time",
      topMerchants: merchants.map((m) => ({
        merchant: m.merchantName,
        totalINR: (m.totalPaise / 100).toFixed(2),
        count: m.count,
      })),
    };
    const llmText = isLLMReady() ? await generateAssistantNarrative(question, data) : null;
    return { text: llmText ?? deterministic, structuredData: data, usedLLM: Boolean(llmText) };
  }

  // 4. Specific category query (e.g., "How much did I spend on food in November?")
  const matchedCategory = categories.find((c) => {
    const cName = c.name.toLowerCase();
    const firstWord = cName.split(/[\s&]+/)[0];
    return lower.includes(cName) || (firstWord.length >= 4 && lower.includes(firstWord));
  });

  if (matchedCategory) {
    const targetMonth = mentionedMonths[0] ?? availableMonths[0];
    const breakdown = computeCategoryBreakdown(activeTxs, categories, targetMonth);
    const catHit = breakdown.find((b) => b.categoryId === matchedCategory.id);
    const totalPaise = catHit?.netPaise ?? 0;
    const count = catHit?.count ?? 0;
    const monthLabel = targetMonth ? formatMonthLabel(targetMonth) : "All time";

    const deterministic = `You spent ${formatINR(totalPaise)} on ${matchedCategory.name} in ${monthLabel} (${count} transactions, net of any refunds).`;
    const data = {
      intent: "category_spending",
      month: monthLabel,
      category: matchedCategory.name,
      totalPaise,
      totalINR: (totalPaise / 100).toFixed(2),
      transactionCount: count,
    };
    const llmText = isLLMReady() ? await generateAssistantNarrative(question, data) : null;
    return { text: llmText ?? deterministic, structuredData: data, usedLLM: Boolean(llmText) };
  }

  // 5. Specific merchant query (e.g., "How much did I spend on Swiggy in the last 3 months?")
  const lastThreeMatch = lower.match(/last\s+(\d+)\s+months?/);
  const cutoffTs = lastThreeMatch
    ? subMonths(new Date(), Number.parseInt(lastThreeMatch[1], 10)).getTime()
    : null;

  const merchantTokens = Array.from(
    new Set(
      activeTxs
        .map((t) => t.merchantName?.trim())
        .filter((m): m is string => Boolean(m && m.length >= 3))
    )
  );
  const matchedMerchant = merchantTokens.find((m) => lower.includes(m.toLowerCase()));

  if (matchedMerchant) {
    const matchingTxs = activeTxs.filter((t) => {
      if (t.isTransfer) return false;
      if (cutoffTs && t.transactionDate < cutoffTs) return false;
      if (mentionedMonths.length > 0 && !mentionedMonths.includes(getMonthKey(t.transactionDate))) {
        return false;
      }
      return (
        t.merchantName?.toLowerCase() === matchedMerchant.toLowerCase() ||
        t.description.toLowerCase().includes(matchedMerchant.toLowerCase())
      );
    });

    const netPaise = matchingTxs.reduce((sum, t) => {
      if (t.type === "debit") return sum + t.amount;
      if (t.type === "refund") return sum - t.amount;
      return sum;
    }, 0);

    const periodText = lastThreeMatch
      ? `in the last ${lastThreeMatch[1]} months`
      : mentionedMonths[0]
        ? `in ${formatMonthLabel(mentionedMonths[0])}`
        : "across your recorded history";

    const deterministic = `You spent ${formatINR(Math.max(0, netPaise))} at ${matchedMerchant} ${periodText} (${matchingTxs.length} transactions).`;
    const data = {
      intent: "merchant_spending",
      merchant: matchedMerchant,
      period: periodText,
      totalINR: (Math.max(0, netPaise) / 100).toFixed(2),
      transactionCount: matchingTxs.length,
    };
    const llmText = isLLMReady() ? await generateAssistantNarrative(question, data) : null;
    return { text: llmText ?? deterministic, structuredData: data, usedLLM: Boolean(llmText) };
  }

  // 6. General monthly summary fallback
  const targetMonth = mentionedMonths[0] ?? availableMonths[0];
  const summary = computeMonthlySummary(activeTxs, targetMonth);
  const topCats = computeCategoryBreakdown(activeTxs, categories, targetMonth).slice(0, 3);
  const topCatText = topCats.map((c) => `${c.categoryName}: ${formatINR(c.netPaise)}`).join(", ");

  const deterministic =
    `Summary for ${formatMonthLabel(targetMonth)}: Expenses ${formatINR(summary.totalExpensePaise)}, ` +
    `Income ${formatINR(summary.totalIncomePaise)}, Net Savings ${formatINR(summary.netSavingsPaise)}.` +
    (topCatText ? ` Top categories: ${topCatText}.` : "");

  const data = {
    intent: "monthly_summary",
    month: formatMonthLabel(targetMonth),
    expensesINR: (summary.totalExpensePaise / 100).toFixed(2),
    incomeINR: (summary.totalIncomePaise / 100).toFixed(2),
    savingsINR: (summary.netSavingsPaise / 100).toFixed(2),
    topCategories: topCats.map((c) => ({ name: c.categoryName, totalINR: (c.netPaise / 100).toFixed(2) })),
  };
  const llmText = isLLMReady() ? await generateAssistantNarrative(question, data) : null;
  return { text: llmText ?? deterministic, structuredData: data, usedLLM: Boolean(llmText) };
}
