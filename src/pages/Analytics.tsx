import { useMemo } from "react";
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
import { CategoryIconBox } from "../components/common/CategoryBadge";
import { EmptyState } from "../components/common/EmptyState";
import {
  detectRecurringSeries,
  formatRecurrenceCadenceLabel,
  getUpcomingRecurring,
} from "../services/analytics/recurringDetector";
import {
  computeCategoryBreakdown,
  computeMonthlyTrends,
  computeTopMerchants,
} from "../services/analytics/spendingAnalytics";
import { useAppStore } from "../stores/appStore";
import type { Category, Transaction } from "../types";
import { formatINR, paiseToRupees } from "../utils/currency";
import { formatDateShort, formatMonthLabel, getMonthKey } from "../utils/dates";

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

function formatAxisRupees(value: number): string {
  if (value >= 100000) return `₹${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `₹${Math.round(value / 1000)}k`;
  return `₹${value}`;
}

function formatTooltipRupees(value: unknown): string {
  const num = typeof value === "number" ? value : Number(value) || 0;
  return formatINR(Math.round(num * 100), true);
}

interface AnalyticsProps {
  transactions: Transaction[];
  categories: Category[];
}

export function Analytics({ transactions, categories }: AnalyticsProps) {
  const { selectedMonth, setSelectedMonth } = useAppStore();
  const effectiveMonth = selectedMonth === "all" ? undefined : selectedMonth;

  const availableMonths = useMemo(
    () =>
      Array.from(
        new Set(transactions.filter((t) => !t.isDuplicate).map((t) => getMonthKey(t.transactionDate)))
      ).sort((a, b) => b.localeCompare(a)),
    [transactions]
  );

  const trends = computeMonthlyTrends(transactions, 12).map((t) => ({
    month: t.label,
    Expenses: Math.round(paiseToRupees(t.totalExpensePaise)),
    Income: Math.round(paiseToRupees(t.totalIncomePaise)),
    Savings: Math.round(paiseToRupees(t.netSavingsPaise)),
  }));

  const categoryBreakdown = computeCategoryBreakdown(transactions, categories, effectiveMonth);
  const topMerchants = computeTopMerchants(transactions, effectiveMonth, 10);
  const recurring = detectRecurringSeries(transactions);
  const upcoming7Days = getUpcomingRecurring(recurring, 7);
  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  if (transactions.length === 0) {
    return (
      <div className="space-y-6">
        <h2 className="text-2xl font-bold tracking-tight text-slate-50">Insights</h2>
        <EmptyState
          icon={<BarChart3 className="h-6 w-6" />}
          title="No insights yet"
          description="Import statements to explore monthly comparisons, merchant spending, category breakdowns, and recurring bills."
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-50">Insights</h2>
          <p className="text-sm text-slate-400">
            {effectiveMonth ? formatMonthLabel(effectiveMonth) : "All time"} · Spending trends & recurring bills
          </p>
        </div>

        <select
          value={selectedMonth}
          onChange={(e) => setSelectedMonth(e.target.value)}
          aria-label="Filter insights month"
          className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none sm:w-48"
        >
          <option value="all">All Time</option>
          {availableMonths.map((m) => (
            <option key={m} value={m}>
              {formatMonthLabel(m)}
            </option>
          ))}
        </select>
      </div>

      {/* Monthly Comparison */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-slate-100">Monthly Income vs Spending</h3>
        <div className="mt-4 h-64 sm:h-72">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={trends}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="month" stroke="#94a3b8" fontSize={11} />
              <YAxis stroke="#94a3b8" fontSize={11} tickFormatter={formatAxisRupees} width={54} />
              <Tooltip
                formatter={(val) => formatTooltipRupees(val)}
                contentStyle={{
                  backgroundColor: "#0f172a",
                  borderColor: "#1e293b",
                  borderRadius: "12px",
                  color: "#f8fafc",
                  fontSize: "12px",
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
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-slate-100">Category-wise Spending</h3>
          <div className="mt-4 h-56 sm:h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={categoryBreakdown.map((c) => ({
                    name: c.categoryName,
                    value: Math.round(paiseToRupees(c.netPaise)),
                  }))}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={52}
                  outerRadius={86}
                  paddingAngle={3}
                >
                  {categoryBreakdown.map((_, idx) => (
                    <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  formatter={(val) => formatTooltipRupees(val)}
                  contentStyle={{
                    backgroundColor: "#0f172a",
                    borderColor: "#1e293b",
                    borderRadius: "12px",
                    color: "#f8fafc",
                    fontSize: "12px",
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 space-y-2 text-xs">
            {categoryBreakdown.slice(0, 8).map((c, idx) => (
              <div
                key={c.categoryId}
                className="flex items-center justify-between gap-2 rounded-xl bg-slate-950/60 px-3 py-2"
              >
                <span className="flex min-w-0 items-center gap-2.5 text-slate-200">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                  />
                  <CategoryIconBox categoryId={c.categoryId} size="sm" />
                  <span className="truncate font-medium">{c.categoryName}</span>
                </span>
                <span className="shrink-0 font-semibold text-slate-100 tabular-nums">
                  {formatINR(c.netPaise, true)}{" "}
                  <span className="font-normal text-slate-400">({c.sharePercent}%)</span>
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-slate-100">Top Merchants</h3>
          <div className="mt-4 space-y-2.5">
            {topMerchants.length === 0 ? (
              <p className="text-sm text-slate-400">No merchant spending in this period.</p>
            ) : (
              topMerchants.map((m, idx) => (
                <div
                  key={m.merchantName}
                  className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/60 px-3.5 py-2.5 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-xs font-semibold text-slate-300">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-medium text-slate-100">{m.merchantName}</p>
                      <p className="text-xs text-slate-400">
                        {m.count} {m.count === 1 ? "payment" : "payments"}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 font-semibold text-slate-100 tabular-nums">
                    {formatINR(m.totalPaise)}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Recurring Payments */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Repeat className="h-4 w-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-slate-100">Recurring Bills & Subscriptions</h3>
          </div>
          {upcoming7Days.length > 0 && (
            <span className="rounded-full bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
              {upcoming7Days.length} due in next 7 days
            </span>
          )}
        </div>
        {recurring.length === 0 ? (
          <p className="text-sm text-slate-400">
            Import at least 3 cycles of a recurring bill or subscription (consistent amounts within 5%) to detect it automatically.
          </p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {recurring.map((r) => (
              <div
                key={r.id}
                className={`rounded-xl border p-4 ${
                  r.status === "lapsed"
                    ? "border-slate-800/60 bg-slate-950/40 opacity-70"
                    : "border-slate-800 bg-slate-950/70"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate font-semibold text-slate-100">
                        {r.merchantName || r.payeeKey}
                      </p>
                      {r.status === "lapsed" && (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                          Lapsed
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400">
                      {catMap.get(r.categoryId) ?? r.categoryId} · {formatRecurrenceCadenceLabel(r.cadenceDays)}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-bold text-emerald-400 tabular-nums">
                    {formatINR(r.typicalAmount)}
                  </span>
                </div>
                <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                  <span className="flex items-center gap-1">
                    <CalendarClock className="h-3.5 w-3.5" />
                    Every ~{r.cadenceDays}d ({r.occurrences ?? 3}×)
                  </span>
                  <span>
                    {r.status === "lapsed"
                      ? `Last: ${formatDateShort(r.lastSeen)}`
                      : `Next: ${formatDateShort(r.nextExpected)}`}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
