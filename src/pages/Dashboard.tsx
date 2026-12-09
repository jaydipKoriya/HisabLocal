import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  PiggyBank,
  Repeat,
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
import { EmptyState } from "../components/common/EmptyState";
import { StatCard } from "../components/common/StatCard";
import {
  computeCategoryBreakdown,
  computeMonthlySummary,
  computeMonthlyTrends,
  computeTopMerchants,
} from "../services/analytics/spendingAnalytics";
import { useAppStore } from "../stores/appStore";
import type { Category, ClassificationLog, Transaction } from "../types";
import { formatINR, paiseToRupees } from "../utils/currency";
import { formatMonthLabel, getMonthKey } from "../utils/dates";

interface DashboardProps {
  transactions: Transaction[];
  categories: Category[];
  classificationLogs?: ClassificationLog[];
}

export function Dashboard({ transactions, categories, classificationLogs = [] }: DashboardProps) {
  const { selectedMonth, setSelectedMonth, setActivePage } = useAppStore();

  const availableMonths = Array.from(
    new Set(transactions.filter((t) => !t.isDuplicate).map((t) => getMonthKey(t.transactionDate)))
  ).sort((a, b) => b.localeCompare(a));

  const effectiveMonth = selectedMonth === "all" ? undefined : selectedMonth;
  const summary = computeMonthlySummary(transactions, effectiveMonth);
  const categoryBreakdown = computeCategoryBreakdown(transactions, categories, effectiveMonth);
  const topMerchants = computeTopMerchants(transactions, effectiveMonth, 5);
  const trends = computeMonthlyTrends(transactions, 6).map((t) => ({
    month: t.label,
    Expenses: Math.round(paiseToRupees(t.totalExpensePaise)),
    Income: Math.round(paiseToRupees(t.totalIncomePaise)),
  }));

  const reviewCount = transactions.filter((t) => !t.isDuplicate && t.needsReview).length;

  const nonDup = transactions.filter((t) => !t.isDuplicate && !t.isTransfer);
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

  return (
    <div className="space-y-6">
      {/* Header & Month Selector */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-50">Dashboard</h2>
          <p className="text-sm text-slate-400">
            100% local financial overview · All calculations in integer paise
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            aria-label="Filter dashboard month"
            className="rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
          >
            <option value="all">All Time</option>
            {availableMonths.map((m) => (
              <option key={m} value={m}>
                {formatMonthLabel(m)}
              </option>
            ))}
          </select>
          <button
            onClick={() => setActivePage("import")}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            <Upload className="h-4 w-4" />
            Import Statement
          </button>
        </div>
      </div>

      {/* Review Alert Banner */}
      {reviewCount > 0 && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-3">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" />
            <p className="text-sm text-amber-100">
              <span className="font-semibold">{reviewCount} transactions</span> need quick category review.
              Your corrections automatically create deterministic merchant rules.
            </p>
          </div>
          <button
            onClick={() => setActivePage("transactions")}
            className="shrink-0 rounded-xl bg-amber-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-300"
          >
            Review Now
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
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Upload className="h-4 w-4" />
              Import Your First Statement
            </button>
          }
        />
      ) : (
        <>
          {/* Stat Cards */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Monthly Expenses"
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
              label="Income"
              value={formatINR(summary.totalIncomePaise, true)}
              sublabel={summary.label}
              icon={<ArrowDownRight className="h-5 w-5" />}
              accent="emerald"
            />
            <StatCard
              label="Net Savings"
              value={formatINR(summary.netSavingsPaise, true)}
              sublabel={
                summary.totalIncomePaise > 0
                  ? `${Math.round((summary.netSavingsPaise / summary.totalIncomePaise) * 100)}% savings rate`
                  : "Income minus expenses"
              }
              icon={<PiggyBank className="h-5 w-5" />}
              accent="sky"
            />
            <StatCard
              label="Self Transfers Excluded"
              value={formatINR(summary.totalTransferPaise, true)}
              sublabel="CC bills, ATM & own-account"
              icon={<Repeat className="h-5 w-5" />}
              accent="slate"
            />
          </div>

          {/* Charts Grid */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
              <h3 className="text-sm font-semibold text-slate-100">Income vs Expenses Trend</h3>
              <p className="text-xs text-slate-400">Monthly comparison in INR</p>
              <div className="mt-4 h-64">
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
                    <Area type="monotone" dataKey="Income" stroke="#10b981" fill="url(#incGrad)" strokeWidth={2} />
                    <Area type="monotone" dataKey="Expenses" stroke="#f43f5e" fill="url(#expGrad)" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
              <h3 className="text-sm font-semibold text-slate-100">Category Breakdown</h3>
              <p className="text-xs text-slate-400">Net spending by category</p>
              <div className="mt-4 h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={categoryBreakdown.slice(0, 6).map((c) => ({
                      name: c.categoryName.split(" ")[0],
                      Amount: Math.round(paiseToRupees(c.netPaise)),
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="name" stroke="#94a3b8" fontSize={12} />
                    <YAxis stroke="#94a3b8" fontSize={12} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#0f172a",
                        borderColor: "#1e293b",
                        borderRadius: "12px",
                        color: "#f8fafc",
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
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
              <h3 className="text-sm font-semibold text-slate-100">Top Merchants</h3>
              <div className="mt-4 space-y-3">
                {topMerchants.length === 0 ? (
                  <p className="text-sm text-slate-400">No merchant expenses recorded for this period.</p>
                ) : (
                  topMerchants.map((m) => (
                    <div key={m.merchantName} className="flex items-center justify-between rounded-xl bg-slate-950/60 px-3.5 py-2.5">
                      <div>
                        <p className="text-sm font-medium text-slate-100">{m.merchantName}</p>
                        <p className="text-xs text-slate-400">{m.count} transactions</p>
                      </div>
                      <span className="text-sm font-semibold text-slate-100">{formatINR(m.totalPaise)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
              <h3 className="text-sm font-semibold text-slate-100">Category Allocation</h3>
              <div className="mt-4 space-y-3">
                {categoryBreakdown.slice(0, 6).map((cat) => (
                  <div key={cat.categoryId} className="space-y-1.5">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-slate-200">{cat.categoryName}</span>
                      <span className="font-medium text-slate-100">
                        {formatINR(cat.netPaise)}{" "}
                        <span className="text-xs text-slate-400">({cat.sharePercent}%)</span>
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-emerald-500"
                        style={{ width: `${Math.min(100, cat.sharePercent)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Categorization Metrics */}
          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
              <div>
                <h3 className="text-sm font-semibold text-slate-100">On-Device Categorization Metrics</h3>
                <p className="text-xs text-slate-400">
                  Layered pipeline performance (Rules → Bank Codes → MCC → Keywords → kNN → LLM)
                </p>
              </div>
              {reviewCount > 0 && (
                <button
                  onClick={() => setActivePage("transactions")}
                  className="self-start rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
                >
                  Open Review Queue ({reviewCount})
                </button>
              )}
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-slate-950/60 p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-slate-400">Auto-Categorized (Count)</p>
                <p className="mt-1 text-xl font-bold text-emerald-400">{autoRateCount}%</p>
                <p className="text-xs text-slate-400">
                  {autoCount} of {nonDup.length} non-transfer rows
                </p>
              </div>
              <div className="rounded-xl bg-slate-950/60 p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-slate-400">Auto-Categorized (Spend)</p>
                <p className="mt-1 text-xl font-bold text-emerald-400">{autoRateSpend}%</p>
                <p className="text-xs text-slate-400">{formatINR(autoSpendPaise, true)} covered</p>
              </div>
              <div className="rounded-xl bg-slate-950/60 p-3.5">
                <p className="text-[11px] uppercase tracking-wider text-slate-400">Correction Rate by Source</p>
                <div className="mt-1.5 flex flex-wrap gap-2 text-xs">
                  {correctionBySource.map((s) => (
                    <span key={s.method} className="rounded-md bg-slate-900 px-2 py-1 text-slate-300">
                      <strong className="uppercase">{s.method}</strong>: {s.total > 0 ? `${s.rate}% (${s.corrected}/${s.total})` : "—"}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
