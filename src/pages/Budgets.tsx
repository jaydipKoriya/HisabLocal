import { useState } from "react";
import { format } from "date-fns";
import { PiggyBank, Trash2 } from "lucide-react";
import { CategoryIconBox } from "../components/common/CategoryBadge";
import { budgetRepo, getEffectiveBudgetsForMonth } from "../database/repositories";
import {
  computeCategoryBreakdown,
  computeMonthlySummary,
} from "../services/analytics/spendingAnalytics";
import type { Budget, Category, Transaction } from "../types";
import { formatINR, rupeesToPaise } from "../utils/currency";
import { formatMonthLabel } from "../utils/dates";

interface BudgetsProps {
  budgets: Budget[];
  categories: Category[];
  transactions: Transaction[];
}

const PRESET_AMOUNTS = ["2000", "5000", "10000", "20000"];

export function Budgets({ budgets, categories, transactions }: BudgetsProps) {
  const [month, setMonth] = useState(format(new Date(), "yyyy-MM"));
  const [categoryId, setCategoryId] = useState("food");
  const [amountInput, setAmountInput] = useState("6000");
  const [alertAt, setAlertAt] = useState(0.8);

  const expenseCategories = categories.filter((c) => c.type === "expense" && !c.isSystem);
  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  const monthBudgets = getEffectiveBudgetsForMonth(budgets, month);
  const breakdown = computeCategoryBreakdown(transactions, categories, month);
  const monthSummary = computeMonthlySummary(transactions, month, categories);
  const spentMap = new Map(breakdown.map((b) => [b.categoryId, b.netPaise]));

  const categoryBudgets = monthBudgets.filter((b) => b.categoryId !== "__overall__");
  const overallBudget = monthBudgets.find((b) => b.categoryId === "__overall__");

  const totalBudgetedPaise = overallBudget
    ? overallBudget.monthlyLimit ?? overallBudget.amount
    : categoryBudgets.reduce((s, b) => s + (b.monthlyLimit ?? b.amount), 0);

  const totalBudgetedSpentPaise = overallBudget
    ? Math.max(0, monthSummary.totalExpensePaise)
    : categoryBudgets.reduce((s, b) => s + (spentMap.get(b.categoryId) ?? 0), 0);

  const totalPct =
    totalBudgetedPaise > 0
      ? Math.min(100, Math.round((totalBudgetedSpentPaise / totalBudgetedPaise) * 100))
      : 0;

  async function handleSaveBudget() {
    const paise = rupeesToPaise(amountInput);
    if (paise <= 0) return;
    await budgetRepo.upsert(categoryId, month, paise, undefined, {
      alertAt,
      startMonth: month,
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-50">Monthly Budgets</h2>
          <p className="text-sm text-slate-400">
            Track spending limits for {formatMonthLabel(month)} (same rules as Overview).
          </p>
        </div>
        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-100"
        />
      </div>

      {/* Overall Monthly Summary */}
      {monthBudgets.length > 0 && (
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-slate-400">
                {overallBudget ? "Overall Monthly Limit" : "Total Budgeted Categories"}
              </p>
              <p className="mt-0.5 text-lg font-bold text-slate-50 tabular-nums">
                {formatINR(totalBudgetedSpentPaise)} spent of {formatINR(totalBudgetedPaise)}
              </p>
            </div>
            <span
              className={`rounded-full px-3 py-1 text-xs font-semibold tabular-nums ${
                totalBudgetedSpentPaise >= totalBudgetedPaise
                  ? "bg-rose-500/20 text-rose-300"
                  : totalBudgetedSpentPaise >= totalBudgetedPaise * (overallBudget?.alertAt ?? 0.8)
                    ? "bg-amber-500/20 text-amber-300"
                    : "bg-emerald-500/20 text-emerald-300"
              }`}
            >
              {totalBudgetedPaise > 0
                ? `${Math.round((totalBudgetedSpentPaise / totalBudgetedPaise) * 100)}% used`
                : "0% used"}
            </span>
          </div>
          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full rounded-full transition-all ${
                totalBudgetedSpentPaise >= totalBudgetedPaise
                  ? "bg-rose-500"
                  : totalBudgetedSpentPaise >= totalBudgetedPaise * (overallBudget?.alertAt ?? 0.8)
                    ? "bg-amber-400"
                    : "bg-emerald-500"
              }`}
              style={{ width: `${totalPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Add/Update Budget */}
      <div className="space-y-3 rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <select
            value={categoryId}
            onChange={(e) => setCategoryId(e.target.value)}
            aria-label="Budget category"
            className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          >
            <option value="__overall__">Overall Monthly Limit</option>
            {expenseCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            type="number"
            min="0"
            step="100"
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            placeholder="Monthly limit in ₹"
            aria-label="Monthly limit in rupees"
            className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          />
          <select
            value={String(alertAt)}
            onChange={(e) => setAlertAt(Number.parseFloat(e.target.value))}
            aria-label="Alert threshold"
            className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          >
            <option value="0.7">Warn at 70%</option>
            <option value="0.8">Warn at 80%</option>
            <option value="0.9">Warn at 90%</option>
          </select>
          <button
            onClick={handleSaveBudget}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
          >
            <PiggyBank className="h-4 w-4" />
            Save Budget
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="mr-1 text-slate-400">Quick limits:</span>
          {PRESET_AMOUNTS.map((val) => (
            <button
              key={val}
              type="button"
              onClick={() => setAmountInput(val)}
              className={`rounded-lg border px-2.5 py-1 transition ${
                amountInput === val
                  ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                  : "border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200"
              }`}
            >
              ₹{Number(val).toLocaleString("en-IN")}
            </button>
          ))}
        </div>
      </div>

      {/* Budget Progress List */}
      <div className="grid gap-4 sm:grid-cols-2">
        {monthBudgets.length === 0 ? (
          <div className="sm:col-span-2 rounded-2xl border border-dashed border-slate-800 p-8 text-center text-sm text-slate-400">
            No budgets set for {formatMonthLabel(month)} yet. Pick a category and limit above to start tracking.
          </div>
        ) : (
          monthBudgets.map((b) => {
            const limit = b.monthlyLimit ?? b.amount;
            const spent =
              b.categoryId === "__overall__"
                ? Math.max(0, monthSummary.totalExpensePaise)
                : spentMap.get(b.categoryId) ?? 0;
            const ratio = limit > 0 ? spent / limit : 0;
            const pct = Math.min(100, Math.round(ratio * 100));
            const threshold = b.alertAt ?? 0.8;
            const over = spent >= limit;
            const near = !over && ratio >= threshold;
            const title =
              b.categoryId === "__overall__"
                ? "Overall Monthly Limit"
                : catMap.get(b.categoryId) ?? b.categoryId;

            return (
              <div key={b.id} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <CategoryIconBox categoryId={b.categoryId === "__overall__" ? "other_income" : b.categoryId} />
                    <div>
                      <h3 className="font-semibold text-slate-100">{title}</h3>
                      <p className="text-xs text-slate-400 tabular-nums">
                        {formatINR(spent)} spent of {formatINR(limit)} · Alert at {Math.round(threshold * 100)}%
                      </p>
                    </div>
                  </div>
                  <button
                    onClick={() => budgetRepo.remove(b.id)}
                    title="Delete budget"
                    className="rounded-lg p-2 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-3.5 h-2.5 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full rounded-full transition-all ${
                      over ? "bg-rose-500" : near ? "bg-amber-400" : "bg-emerald-500"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p
                  className={`mt-2 text-xs font-medium tabular-nums ${
                    over ? "text-rose-400" : near ? "text-amber-300" : "text-slate-400"
                  }`}
                >
                  {spent > limit
                    ? `Over budget by ${formatINR(spent - limit)}`
                    : `${formatINR(limit - spent)} left (${Math.round(ratio * 100)}%)`}
                </p>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
