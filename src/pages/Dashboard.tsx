import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  PiggyBank,
  Repeat,
  ShieldCheck,
  Upload,
  Wallet,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CategoryIconBox } from "../components/common/CategoryBadge";
import { EmptyState } from "../components/common/EmptyState";
import { StatCard } from "../components/common/StatCard";
import {
  computeCategoryBreakdown,
  computeMonthlySummary,
  computeMonthlyTrends,
  computeTopMerchants,
} from "../services/analytics/spendingAnalytics";
import { summarizeAmbiguityBySpend } from "../services/categorization/engine/ambiguity";
import { useAppStore } from "../stores/appStore";
import type { Category, ClassificationLog, Transaction } from "../types";
import { formatINR, paiseToRupees } from "../utils/currency";
import { formatMonthLabel, getMonthKey } from "../utils/dates";

interface DashboardProps {
  transactions: Transaction[];
  categories: Category[];
  classificationLogs?: ClassificationLog[];
}

function formatAxisRupees(value: number): string {
  if (value >= 100000) return `₹${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `₹${Math.round(value / 1000)}k`;
  return `₹${value}`;
}

function formatTooltipRupees(value: unknown): string {
  const num = typeof value === "number" ? value : Number(value) || 0;
  return formatINR(Math.round(num * 100), true);
}

export function Dashboard({ transactions, categories, classificationLogs = [] }: DashboardProps) {
  const { selectedMonth, setSelectedMonth, setActivePage, openOverview } = useAppStore();
  const [showPipelineDetails, setShowPipelineDetails] = useState(false);

  const availableMonths = useMemo(
    () =>
      Array.from(
        new Set(
          transactions
            .filter((t) => !t.isDuplicate && !t.mergedIntoId)
            .map((t) => getMonthKey(t.transactionDate))
        )
      ).sort((a, b) => b.localeCompare(a)),
    [transactions]
  );

  const effectiveMonth = selectedMonth === "all" ? undefined : selectedMonth;
  const summary = computeMonthlySummary(transactions, effectiveMonth, categories);
  const categoryBreakdown = computeCategoryBreakdown(transactions, categories, effectiveMonth);
  const topMerchants = computeTopMerchants(transactions, effectiveMonth, 5);
  const trends = computeMonthlyTrends(transactions, 6, categories).map((t) => ({
    month: t.label,
    Expenses: Math.round(paiseToRupees(t.totalExpensePaise)),
    Income: Math.round(paiseToRupees(t.totalIncomePaise)),
  }));

  const { reviewCount, reviewPayeeCount } = useMemo(() => {
    const pending = transactions.filter(
      (t) =>
        !t.isDuplicate &&
        !t.mergedIntoId &&
        (t.needsReview || (t.isP2P && t.classificationSource !== "manual"))
    );
    const keys = new Set(
      pending.map((t) => t.payeeKey || t.vpa || t.merchantName || t.description)
    );
    return { reviewCount: pending.length, reviewPayeeCount: keys.size };
  }, [transactions]);

  const nonDup = transactions.filter((t) => !t.isDuplicate && !t.mergedIntoId && !t.isTransfer);
  const autoCount = nonDup.filter((t) => !t.needsReview && t.classificationSource !== "unknown").length;
  const autoSpendPaise = nonDup
    .filter((t) => !t.needsReview && t.classificationSource !== "unknown")
    .reduce((s, t) => s + t.amount, 0);
  const totalNonTransferSpend = nonDup.reduce((s, t) => s + t.amount, 0);

  const autoRateCount = nonDup.length > 0 ? Math.round((autoCount / nonDup.length) * 100) : 0;
  const autoRateSpend =
    totalNonTransferSpend > 0 ? Math.round((autoSpendPaise / totalNonTransferSpend) * 100) : 0;

  const correctionBySource = (["rule", "knn", "llm", "mcc"] as const).map((method) => {
    const logs = classificationLogs.filter((l) => l.method === method);
    const corrected = logs.filter((l) => l.wasCorrected).length;
    return {
      method,
      total: logs.length,
      corrected,
      rate: logs.length > 0 ? Math.round((corrected / logs.length) * 100) : 0,
    };
  });

  const ambiguityBySpend = useMemo(
    () => summarizeAmbiguityBySpend(transactions),
    [transactions]
  );

  return (
    <div className="space-y-6">
      {/* Header & Month Selector */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-50">Overview</h2>
          <p className="text-sm text-slate-400">
            {effectiveMonth ? formatMonthLabel(effectiveMonth) : "All time"} · Stored privately on your device
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            aria-label="Filter dashboard month"
            className="min-h-[42px] flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none sm:flex-initial"
          >
            <option value="all">All Time</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {formatMonthLabel(m)}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => openOverview(effectiveMonth ?? null)}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-emerald-500/40 hover:text-emerald-300"
          >
            <span>Yearly / Monthly</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setActivePage("import")}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            <Upload className="h-4 w-4" />
            <span>Import</span>
          </button>
        </div>
      </div>

      {/* Review Alert Banner */}
      {reviewCount > 0 && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3 sm:items-center">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-300">
              <AlertTriangle className="h-4.5 w-4.5" />
            </div>
            <div>
              <p className="text-sm font-semibold text-amber-100">
                {reviewPayeeCount} {reviewPayeeCount === 1 ? "payee needs" : "payees need"} a quick category check
              </p>
              <p className="text-xs text-amber-200/80">
                Covering {reviewCount} {reviewCount === 1 ? "payment" : "payments"}. Label once and future payments are sorted automatically.
              </p>
            </div>
          </div>
          <button
            onClick={() => setActivePage("transactions")}
            className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-300"
          >
            Review Now
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {transactions.length === 0 ? (
        <EmptyState
          icon={<Wallet className="h-6 w-6" />}
          title="Welcome to LedgerLocal"
          description="Import an HDFC, SBI, ICICI, or any bank CSV, Excel, or PDF statement to start tracking expenses completely offline."
          action={
            <button
              onClick={() => setActivePage("import")}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Upload className="h-4 w-4" />
              Import Your First Statement
            </button>
          }
        />
      ) : (
        <>
          {/* Stat Cards */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
            <StatCard
              label="Total Spent"
              value={formatINR(summary.totalExpensePaise, true)}
              sublabel={
                summary.totalRefundPaise > 0
                  ? `Net of ${formatINR(summary.totalRefundPaise, true)} refunds`
                  : `${summary.transactionCount} transactions`
              }
              icon={<ArrowUpRight className="h-5 w-5" />}
              accent="rose"
            />
            <StatCard
              label="Total Income"
              value={formatINR(summary.totalIncomePaise, true)}
              sublabel={summary.label}
              icon={<ArrowDownRight className="h-5 w-5" />}
              accent="emerald"
            />
            <StatCard
              label="Net Saved"
              value={formatINR(summary.netSavingsPaise, true)}
              sublabel={
                summary.totalIncomePaise > 0
                  ? `${Math.round((summary.netSavingsPaise / summary.totalIncomePaise) * 100)}% of income`
                  : "Income minus expenses"
              }
              icon={<PiggyBank className="h-5 w-5" />}
              accent="sky"
            />
            <StatCard
              label="Transfers Excluded"
              value={formatINR(summary.totalTransferPaise, true)}
              sublabel="Self & credit card bills"
              icon={<Repeat className="h-5 w-5" />}
              accent="slate"
            />
          </div>

          {/* Charts Grid */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">Income vs Spending</h3>
                  <p className="text-xs text-slate-400">Last 6 months</p>
                </div>
              </div>
              <div className="mt-4 h-60 sm:h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trends}>
                    <defs>
                      <linearGradient id="expGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#f43f5e" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="incGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                      </linearGradient>
                    </defs>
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
                    <Area type="monotone" dataKey="Income" stroke="#10b981" fill="url(#incGrad)" strokeWidth={2} />
                    <Area type="monotone" dataKey="Expenses" stroke="#f43f5e" fill="url(#expGrad)" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">Top Spending Categories</h3>
                  <p className="text-xs text-slate-400">Net of refunds</p>
                </div>
                <button
                  onClick={() => setActivePage("analytics")}
                  className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
                >
                  Full insights →
                </button>
              </div>
              <div className="mt-4 h-60 sm:h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={categoryBreakdown.slice(0, 6).map((c) => ({
                      name: c.categoryName.split(" ")[0],
                      fullName: c.categoryName,
                      Amount: Math.round(paiseToRupees(c.netPaise)),
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="name" stroke="#94a3b8" fontSize={11} />
                    <YAxis stroke="#94a3b8" fontSize={11} tickFormatter={formatAxisRupees} width={54} />
                    <Tooltip
                      formatter={(val) => [formatTooltipRupees(val), "Spent"]}
                      labelFormatter={(_, payload) =>
                        (payload?.[0]?.payload as { fullName?: string } | undefined)?.fullName ?? ""
                      }
                      contentStyle={{
                        backgroundColor: "#0f172a",
                        borderColor: "#1e293b",
                        borderRadius: "12px",
                        color: "#f8fafc",
                        fontSize: "12px",
                      }}
                    />
                    <Bar dataKey="Amount" fill="#10b981" radius={[8, 8, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Top Merchants & Category List */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-100">Where Money Went</h3>
                <button
                  onClick={() => setActivePage("transactions")}
                  className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
                >
                  All activity →
                </button>
              </div>
              <div className="mt-4 space-y-2.5">
                {topMerchants.length === 0 ? (
                  <p className="text-sm text-slate-400">No merchant expenses recorded for this period.</p>
                ) : (
                  topMerchants.map((m, idx) => (
                    <div
                      key={m.merchantName}
                      className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/60 px-3.5 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-xs font-semibold text-slate-300">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-slate-100">{m.merchantName}</p>
                          <p className="text-xs text-slate-400">
                            {m.count} {m.count === 1 ? "payment" : "payments"}
                          </p>
                        </div>
                      </div>
                      <span className="shrink-0 text-sm font-semibold text-slate-100 tabular-nums">
                        {formatINR(m.totalPaise)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
              <h3 className="text-sm font-semibold text-slate-100">Category Breakdown</h3>
              <div className="mt-4 space-y-3.5">
                {categoryBreakdown.length === 0 ? (
                  <p className="text-sm text-slate-400">No categorized expenses yet.</p>
                ) : (
                  categoryBreakdown.slice(0, 6).map((cat) => (
                    <div key={cat.categoryId} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <span className="flex min-w-0 items-center gap-2.5 text-slate-200">
                          <CategoryIconBox categoryId={cat.categoryId} size="sm" />
                          <span className="truncate font-medium">{cat.categoryName}</span>
                        </span>
                        <span className="shrink-0 font-semibold text-slate-100 tabular-nums">
                          {formatINR(cat.netPaise)}{" "}
                          <span className="text-xs font-normal text-slate-400">({cat.sharePercent}%)</span>
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full bg-emerald-500 transition-all"
                          style={{ width: `${Math.min(100, cat.sharePercent)}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Smart Categorization Summary */}
          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                  <ShieldCheck className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">
                    Automatic Sorting Coverage
                  </h3>
                  <p className="text-xs text-slate-400">
                    {autoRateSpend}% of your total spend ({autoRateCount}% of transactions) sorted automatically without manual tagging.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowPipelineDetails((v) => !v)}
                className="inline-flex items-center gap-1 self-start rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800 sm:self-center"
              >
                {showPipelineDetails ? "Hide details" : "View breakdown"}
                {showPipelineDetails ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-emerald-500 transition-all"
                style={{ width: `${Math.min(100, autoRateSpend)}%` }}
              />
            </div>

            {showPipelineDetails && (
              <div className="mt-4 space-y-4 border-t border-slate-800 pt-4">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-xl bg-slate-950/60 p-3.5">
                    <p className="text-[11px] uppercase tracking-wider text-slate-400">
                      Auto-Sorted (Count)
                    </p>
                    <p className="mt-1 text-xl font-bold text-emerald-400 tabular-nums">{autoRateCount}%</p>
                    <p className="text-xs text-slate-400">
                      {autoCount} of {nonDup.length} non-transfer rows
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-950/60 p-3.5">
                    <p className="text-[11px] uppercase tracking-wider text-slate-400">
                      Auto-Sorted (Spend)
                    </p>
                    <p className="mt-1 text-xl font-bold text-emerald-400 tabular-nums">{autoRateSpend}%</p>
                    <p className="text-xs text-slate-400">{formatINR(autoSpendPaise, true)} covered</p>
                  </div>
                  <div className="rounded-xl bg-slate-950/60 p-3.5">
                    <p className="text-[11px] uppercase tracking-wider text-slate-400">
                      Correction Rate by Source
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                      {correctionBySource.map((s) => (
                        <span key={s.method} className="rounded-md bg-slate-900 px-2 py-1 text-slate-300">
                          <strong className="uppercase">{s.method}</strong>:{" "}
                          {s.total > 0 ? `${s.rate}% (${s.corrected}/${s.total})` : "—"}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {ambiguityBySpend.length > 0 && (
                  <div className="rounded-xl bg-slate-950/60 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[11px] uppercase tracking-wider text-slate-400">
                        Unclear Spend by Cause (Ranked by Spend)
                      </p>
                      <span className="text-[11px] text-slate-500">Focus on the largest slice first</span>
                    </div>
                    <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
                      {ambiguityBySpend.map((item) => (
                        <div
                          key={item.reason}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-900/70 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium text-slate-200">{item.label}</p>
                            <p className="text-[11px] text-slate-400">
                              {item.count} {item.count === 1 ? "row" : "rows"}
                            </p>
                          </div>
                          <span className="shrink-0 font-semibold text-amber-300 tabular-nums">
                            {formatINR(item.totalPaise, true)} ({item.sharePercent}%)
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
