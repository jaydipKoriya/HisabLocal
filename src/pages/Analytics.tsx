import { BarChart3, CalendarClock, Repeat } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { EmptyState } from "../components/common/EmptyState";
import { detectRecurringPayments } from "../services/analytics/recurringDetector";
import {
  computeCategoryBreakdown,
  computeMonthlyTrends,
  computeTopMerchants,
} from "../services/analytics/spendingAnalytics";
import { useAppStore } from "../stores/appStore";
import type { Category, Transaction } from "../types";
import { formatINR, paiseToRupees } from "../utils/currency";
import { formatDateShort } from "../utils/dates";

const CHART_COLORS = [
  "#10b981",
  "#38bdf8",
  "#f59e0b",
  "#f43f5e",
  "#a855f7",
  "#ec4899",
  "#14b8a6",
  "#64748b",
];

interface AnalyticsProps {
  transactions: Transaction[];
  categories: Category[];
}

export function Analytics({ transactions, categories }: AnalyticsProps) {
  const { selectedMonth } = useAppStore();
  const effectiveMonth = selectedMonth === "all" ? undefined : selectedMonth;

  const trends = computeMonthlyTrends(transactions, 12).map((t) => ({
    month: t.label,
    Expenses: Math.round(paiseToRupees(t.totalExpensePaise)),
    Income: Math.round(paiseToRupees(t.totalIncomePaise)),
    Savings: Math.round(paiseToRupees(t.netSavingsPaise)),
  }));

  const categoryBreakdown = computeCategoryBreakdown(transactions, categories, effectiveMonth);
  const topMerchants = computeTopMerchants(transactions, effectiveMonth, 10);
  const recurring = detectRecurringPayments(transactions, categories);

  if (transactions.length === 0) {
    return (
      <div className="space-y-6">
        <h2 className="text-2xl font-bold tracking-tight text-slate-50">Analytics</h2>
        <EmptyState
          icon={<BarChart3 className="h-6 w-6" />}
          title="No analytics data yet"
          description="Import statements to explore monthly comparisons, merchant-wise spending, category distributions, and recurring subscriptions."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-50">Financial Analytics</h2>
        <p className="text-sm text-slate-400">
          Monthly comparison, category & merchant insights, and recurring payment detection.
        </p>
      </div>

      {/* Monthly Comparison */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
        <h3 className="text-sm font-semibold text-slate-100">Monthly Comparison</h3>
        <div className="mt-4 h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={trends}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="month" stroke="#94a3b8" fontSize={12} />
              <YAxis stroke="#94a3b8" fontSize={12} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#0f172a",
                  borderColor: "#1e293b",
                  borderRadius: "12px",
                  color: "#f8fafc",
                }}
              />
              <Bar dataKey="Income" fill="#10b981" radius={[6, 6, 0, 0]} />
              <Bar dataKey="Expenses" fill="#f43f5e" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Category Pie + Merchant Leaderboard */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <h3 className="text-sm font-semibold text-slate-100">Category-wise Spending</h3>
          <div className="mt-4 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={categoryBreakdown.map((c) => ({
                    name: c.categoryName,
                    value: Math.round(paiseToRupees(c.netPaise)),
                  }))}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={55}
                  outerRadius={90}
                  paddingAngle={3}
                >
                  {categoryBreakdown.map((_, idx) => (
                    <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: "#0f172a",
                    borderColor: "#1e293b",
                    borderRadius: "12px",
                    color: "#f8fafc",
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
            {categoryBreakdown.slice(0, 8).map((c, idx) => (
              <div key={c.categoryId} className="flex items-center justify-between rounded-lg bg-slate-950/60 px-2.5 py-1.5">
                <span className="flex items-center gap-2 truncate text-slate-300">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                  />
                  {c.categoryName}
                </span>
                <span className="font-medium text-slate-100">{formatINR(c.netPaise, true)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
          <h3 className="text-sm font-semibold text-slate-100">Merchant-wise Spending</h3>
          <div className="mt-4 space-y-2.5">
            {topMerchants.map((m, idx) => (
              <div
                key={m.merchantName}
                className="flex items-center justify-between rounded-xl bg-slate-950/60 px-3.5 py-2.5 text-sm"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-slate-800 text-xs font-semibold text-slate-300">
                    {idx + 1}
                  </span>
                  <div>
                    <p className="font-medium text-slate-100">{m.merchantName}</p>
                    <p className="text-xs text-slate-400">{m.count} transactions</p>
                  </div>
                </div>
                <span className="font-semibold text-slate-100">{formatINR(m.totalPaise)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Recurring Payments */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
        <div className="flex items-center gap-2">
          <Repeat className="h-4 w-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-slate-100">Detected Recurring Payments & Subscriptions</h3>
        </div>
        {recurring.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">
            Import at least 2 billing cycles of statements to automatically detect recurring subscriptions and bills.
          </p>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {recurring.map((r) => (
              <div key={r.merchantName} className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-semibold text-slate-100">{r.merchantName}</p>
                    <p className="text-xs text-slate-400">{r.categoryName}</p>
                  </div>
                  <span className="text-sm font-bold text-emerald-400">
                    {formatINR(r.averageAmountPaise)}
                  </span>
                </div>
                <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                  <span className="flex items-center gap-1">
                    <CalendarClock className="h-3.5 w-3.5" />
                    Every ~{r.averageIntervalDays}d ({r.occurrences}x)
                  </span>
                  <span>Next: {formatDateShort(r.nextExpectedDate)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
