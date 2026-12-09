import { useState } from "react";
import { format } from "date-fns";
import { PiggyBank, Trash2 } from "lucide-react";
import { budgetRepo } from "../database/repositories";
import { computeCategoryBreakdown } from "../services/analytics/spendingAnalytics";
import type { Budget, Category, Transaction } from "../types";
import { formatINR, rupeesToPaise } from "../utils/currency";
import { formatMonthLabel } from "../utils/dates";

interface BudgetsProps {
  budgets: Budget[];
  categories: Category[];
  transactions: Transaction[];
}

export function Budgets({ budgets, categories, transactions }: BudgetsProps) {
  const [month, setMonth] = useState(format(new Date(), "yyyy-MM"));
  const [categoryId, setCategoryId] = useState("food");
  const [amountInput, setAmountInput] = useState("6000");

  const expenseCategories = categories.filter((c) => c.type === "expense");
  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  const monthBudgets = budgets.filter((b) => b.month === month);
  const breakdown = computeCategoryBreakdown(transactions, categories, month);
  const spentMap = new Map(breakdown.map((b) => [b.categoryId, b.netPaise]));

  async function handleSaveBudget() {
    const paise = rupeesToPaise(amountInput);
    if (paise <= 0) return;
    await budgetRepo.upsert(categoryId, month, paise);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-50">Monthly Budgets</h2>
          <p className="text-sm text-slate-400">
            Set category limits for {formatMonthLabel(month)} (automatically excludes transfers & nets refunds).
          </p>
        </div>
        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-100"
        />
      </div>

      {/* Add/Update Budget */}
      <div className="grid gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:grid-cols-3">
        <select
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        >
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
          className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        />
        <button
          onClick={handleSaveBudget}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
        >
          <PiggyBank className="h-4 w-4" />
          Set Category Budget
        </button>
      </div>

      {/* Budget Progress List */}
      <div className="grid gap-4 sm:grid-cols-2">
        {monthBudgets.length === 0 ? (
          <div className="sm:col-span-2 rounded-2xl border border-dashed border-slate-800 p-8 text-center text-sm text-slate-400">
            No budgets set for {formatMonthLabel(month)} yet. Add one above to track monthly limits.
          </div>
        ) : (
          monthBudgets.map((b) => {
            const spent = spentMap.get(b.categoryId) ?? 0;
            const pct = b.amount > 0 ? Math.min(100, Math.round((spent / b.amount) * 100)) : 0;
            const over = spent > b.amount;

            return (
              <div key={b.id} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="font-semibold text-slate-100">{catMap.get(b.categoryId) ?? b.categoryId}</h3>
                    <p className="text-xs text-slate-400">
                      {formatINR(spent)} spent of {formatINR(b.amount)}
                    </p>
                  </div>
                  <button
                    onClick={() => budgetRepo.remove(b.id)}
                    title="Delete budget"
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full rounded-full transition-all ${
                      over ? "bg-rose-500" : pct >= 80 ? "bg-amber-400" : "bg-emerald-500"
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <p className={`mt-1.5 text-xs ${over ? "text-rose-400" : "text-slate-400"}`}>
                  {over
                    ? `Over budget by ${formatINR(spent - b.amount)}`
                    : `${formatINR(b.amount - spent)} remaining (${pct}%)`}
                </p>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
