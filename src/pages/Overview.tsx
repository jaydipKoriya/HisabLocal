import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  Calendar,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Lightbulb,
  PiggyBank,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Upload,
  X,
} from "lucide-react";
import {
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
import { EditTransactionModal } from "../components/transactions/EditTransactionModal";
import { getEffectiveBudgetsForMonth, settingsRepo } from "../database/repositories";
import { generateMonthlyInsights } from "../services/analytics/insightsEngine";
import {
  computeCategoryComparison,
  computeSingleMonthOverview,
  computeYearlyOverview,
  formatPeriodLabel,
  getAvailablePeriodYears,
  getNextYearMonth,
  getPeriodYearForMonth,
  getPreviousYearMonth,
  groupTransactionsByMonth,
  type OverviewPeriodMode,
} from "../services/analytics/overviewAnalytics";
import {
  detectRecurringSeries,
  formatRecurrenceCadenceLabel,
  getUpcomingRecurring,
} from "../services/analytics/recurringDetector";
import {
  countsAsIncome,
  countsAsSpend,
  getEffectiveYearMonth,
  resolveEffectiveCategoryId,
} from "../services/analytics/transactionRules";
import { useAppStore } from "../stores/appStore";
import type {
  BankAccount,
  Budget,
  Category,
  RecurringSeries,
  SettingRecord,
  Transaction,
} from "../types";
import { formatINR, paiseToRupees } from "../utils/currency";
import { formatDateShort, formatMonthLabel } from "../utils/dates";

interface OverviewProps {
  seeded: boolean;
  transactions: Transaction[];
  accounts: BankAccount[];
  categories: Category[];
  budgets: Budget[];
  recurringSeries: RecurringSeries[];
  settings: SettingRecord[];
}

const SLICE_COLORS: Record<string, string> = {
  food: "#f59e0b",
  groceries: "#10b981",
  shopping: "#a855f7",
  transport: "#38bdf8",
  utilities: "#eab308",
  entertainment: "#ec4899",
  healthcare: "#f43f5e",
  education: "#6366f1",
  travel: "#06b6d4",
  rent: "#f97316",
  investments: "#14b8a6",
  financial_charges: "#64748b",
  other: "#475569",
  other_slice: "#475569",
  uncategorized: "#fbbf24",
};

function formatAxisRupees(value: number): string {
  if (value >= 100000) return `₹${(value / 100000).toFixed(1)}L`;
  if (value >= 1000) return `₹${Math.round(value / 1000)}k`;
  return `₹${value}`;
}

function formatTooltipRupees(value: unknown): string {
  const num = typeof value === "number" ? value : Number(value) || 0;
  return formatINR(Math.round(num * 100), true);
}

function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(...values, 1);
  const w = 96;
  const h = 24;
  const points = values
    .map((v, i) => {
      const x = values.length > 1 ? (i / (values.length - 1)) * w : w / 2;
      const y = h - 3 - (v / max) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="shrink-0 overflow-visible">
      <polyline
        fill="none"
        stroke="#10b981"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

export function Overview({
  seeded,
  transactions,
  accounts,
  categories,
  budgets,
  recurringSeries,
  settings,
}: OverviewProps) {
  const { selectedOverviewMonth, openOverview, setActivePage } = useAppStore();

  const persistedMode = useMemo<OverviewPeriodMode>(() => {
    const rec = settings.find((s) => s.key === "overviewPeriodMode");
    return rec?.value === "fy" ? "fy" : "calendar";
  }, [settings]);

  const [periodMode, setPeriodMode] = useState<OverviewPeriodMode>(persistedMode);
  const [viewTab, setViewTab] = useState<"monthly" | "yearly">("monthly");
  const [selectedYear, setSelectedYear] = useState<number>(() =>
    getPeriodYearForMonth(getEffectiveYearMonth({ transactionDate: Date.now() }), persistedMode)
  );

  // Sync persisted mode once settings load
  useEffect(() => {
    setPeriodMode(persistedMode);
  }, [persistedMode]);

  const availableYears = useMemo(
    () => getAvailablePeriodYears(transactions, periodMode),
    [transactions, periodMode]
  );

  // Keep selectedYear valid when transactions or periodMode change
  useEffect(() => {
    if (!availableYears.includes(selectedYear)) {
      setSelectedYear(availableYears[0]);
    }
  }, [availableYears, selectedYear]);

  function handlePeriodModeChange(next: OverviewPeriodMode) {
    setPeriodMode(next);
    const currentMonth = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
    setSelectedYear(getPeriodYearForMonth(currentMonth, next));
    settingsRepo.setValue("overviewPeriodMode", next);
  }

  const effectiveSeries = useMemo(
    () =>
      recurringSeries.length > 0
        ? recurringSeries
        : detectRecurringSeries(transactions),
    [recurringSeries, transactions]
  );

  const upcomingRecurring = useMemo(
    () => getUpcomingRecurring(effectiveSeries, 7),
    [effectiveSeries]
  );

  const yearlyData = useMemo(
    () =>
      computeYearlyOverview({
        year: selectedYear,
        periodMode,
        transactions,
        categories,
        budgets,
      }),
    [selectedYear, periodMode, transactions, categories, budgets]
  );

  if (!seeded) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading overview">
        <div className="h-10 w-64 animate-pulse rounded-xl bg-slate-900" />
        <div className="grid grid-cols-3 gap-3">
          <div className="h-24 animate-pulse rounded-2xl bg-slate-900" />
          <div className="h-24 animate-pulse rounded-2xl bg-slate-900" />
          <div className="h-24 animate-pulse rounded-2xl bg-slate-900" />
        </div>
        <div className="h-64 animate-pulse rounded-2xl bg-slate-900" />
      </div>
    );
  }

  if (selectedOverviewMonth) {
    return (
      <MonthDetailView
        yearMonth={selectedOverviewMonth}
        transactions={transactions}
        accounts={accounts}
        categories={categories}
        budgets={budgets}
        recurringSeries={effectiveSeries}
        onBack={() => openOverview(null)}
        onSelectMonth={(ym) => openOverview(ym)}
      />
    );
  }

  const currentYm = getEffectiveYearMonth({ transactionDate: Date.now() });
  const monthlyRowsNewestFirst = [...yearlyData.months]
    .filter((m) => m.transactionCount > 0 || m.yearMonth <= currentYm)
    .reverse();

  const barChartData = yearlyData.months.map((m) => ({
    yearMonth: m.yearMonth,
    label: m.label.split(" ")[0],
    fullLabel: m.label,
    Spent: Math.round(paiseToRupees(Math.max(0, m.spentPaise))),
    Income: Math.round(paiseToRupees(m.incomePaise)),
  }));

  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-50">
            Monthly & Yearly Overview
          </h2>
          <p className="text-sm text-slate-400">
            {yearlyData.label} · Deterministic integer-paise totals
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Year / FY picker */}
          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number.parseInt(e.target.value, 10))}
            aria-label="Select year"
            className="min-h-[40px] rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-100 focus:border-emerald-500 focus:outline-none"
          >
            {availableYears.map((y) => (
              <option key={y} value={y}>
                {formatPeriodLabel(y, periodMode)}
              </option>
            ))}
          </select>

          {/* Monthly | Yearly */}
          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900 p-1">
            {(["monthly", "yearly"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setViewTab(tab)}
                className={`min-h-[32px] rounded-lg px-3 py-1 text-xs font-semibold capitalize transition ${
                  viewTab === tab
                    ? "bg-emerald-500 text-slate-950"
                    : "text-slate-300 hover:text-slate-100"
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          {/* Calendar | FY Apr-Mar */}
          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900 p-1">
            <button
              type="button"
              onClick={() => handlePeriodModeChange("calendar")}
              className={`min-h-[32px] rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                periodMode === "calendar"
                  ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-500/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Calendar
            </button>
            <button
              type="button"
              onClick={() => handlePeriodModeChange("fy")}
              className={`min-h-[32px] rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                periodMode === "fy"
                  ? "bg-sky-500/20 text-sky-200 ring-1 ring-sky-500/40"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              FY Apr-Mar
            </button>
          </div>
        </div>
      </div>

      {/* Period Summary KPIs */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard
          label={`Spent (${yearlyData.label})`}
          value={formatINR(yearlyData.totalSpentPaise, true)}
          sublabel={`${yearlyData.activeMonthCount} active ${yearlyData.activeMonthCount === 1 ? "month" : "months"}`}
          icon={<ArrowUpRight className="h-5 w-5" />}
          accent="rose"
        />
        <StatCard
          label={`Income (${yearlyData.label})`}
          value={formatINR(yearlyData.totalIncomePaise, true)}
          sublabel="Salary, interest & other income"
          icon={<ArrowDownRight className="h-5 w-5" />}
          accent="emerald"
        />
        <StatCard
          label="Saved"
          value={formatINR(yearlyData.totalSavedPaise, true)}
          sublabel={
            yearlyData.savingRatePercent !== null
              ? `${yearlyData.savingRatePercent}% savings rate`
              : "No income recorded"
          }
          icon={<PiggyBank className="h-5 w-5" />}
          accent={yearlyData.totalSavedPaise < 0 ? "rose" : "sky"}
        />
      </div>

      {/* Upcoming in next 7 days */}
      {upcomingRecurring.length > 0 && (
        <div className="rounded-2xl border border-sky-500/25 bg-sky-500/10 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-sky-200">
            <CalendarClock className="h-4 w-4 text-sky-400" />
            <span>Upcoming in the next 7 days</span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {upcomingRecurring.map((s) => (
              <div
                key={s.id}
                className="flex items-center gap-2 rounded-xl border border-sky-500/25 bg-slate-950/70 px-3 py-1.5 text-xs"
              >
                <span className="font-medium text-slate-100">
                  {s.merchantName || s.payeeKey}
                </span>
                <span className="font-semibold text-sky-300 tabular-nums">
                  {formatINR(s.typicalAmount, true)}
                </span>
                <span className="text-[11px] text-slate-400">
                  {formatDateShort(s.nextExpected)} · {formatRecurrenceCadenceLabel(s.cadenceDays)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 12-Bar Chart */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Monthly Spending vs Income ({yearlyData.label})
            </h3>
            <p className="text-xs text-slate-400">Tap any bar to open that month</p>
          </div>
        </div>
        <div className="mt-4 h-56 sm:h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={barChartData}
              onClick={(state) => {
                const payload = (state as { activePayload?: Array<{ payload?: { yearMonth?: string } }> })
                  ?.activePayload?.[0]?.payload;
                if (payload?.yearMonth) {
                  openOverview(payload.yearMonth);
                }
              }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} />
              <YAxis stroke="#94a3b8" fontSize={11} tickFormatter={formatAxisRupees} width={54} />
              <Tooltip
                formatter={(val) => formatTooltipRupees(val)}
                labelFormatter={(_, payload) =>
                  (payload?.[0]?.payload as { fullLabel?: string } | undefined)?.fullLabel ?? ""
                }
                contentStyle={{
                  backgroundColor: "#0f172a",
                  borderColor: "#1e293b",
                  borderRadius: "12px",
                  color: "#f8fafc",
                  fontSize: "12px",
                }}
              />
              <Bar
                dataKey="Spent"
                fill="#f43f5e"
                radius={[6, 6, 0, 0]}
                className="cursor-pointer"
              />
              <Bar
                dataKey="Income"
                fill="#10b981"
                radius={[6, 6, 0, 0]}
                className="cursor-pointer"
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {yearlyData.activeMonthCount === 0 ? (
        <EmptyState
          icon={<Calendar className="h-6 w-6" />}
          title={`No transactions in ${yearlyData.label}`}
          description="Add a manual transaction using + or import a bank statement to see monthly and yearly breakdowns."
          action={
            <button
              type="button"
              onClick={() => setActivePage("import")}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Upload className="h-4 w-4" />
              Import Statement
            </button>
          }
        />
      ) : viewTab === "monthly" ? (
        /* Monthly List (newest first) */
        <div className="space-y-3">
          {monthlyRowsNewestFirst.map((m) => (
            <button
              key={m.yearMonth}
              type="button"
              onClick={() => openOverview(m.yearMonth)}
              className="block w-full rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 text-left transition hover:border-emerald-500/40 hover:bg-slate-900"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-bold text-slate-50">{m.label}</span>
                  <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 tabular-nums">
                    {m.transactionCount} {m.transactionCount === 1 ? "tx" : "txns"}
                  </span>
                  {m.uncategorizedPaise > 0 && (
                    <span className="rounded-md border border-amber-500/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-300 tabular-nums">
                      Uncategorized {formatINR(m.uncategorizedPaise, true)}
                    </span>
                  )}
                  {m.budgetSummary.overLimitCount > 0 && (
                    <span className="rounded-md bg-rose-500/20 px-2 py-0.5 text-[11px] font-semibold text-rose-300">
                      {m.budgetSummary.overLimitCount} budget over
                    </span>
                  )}
                  {m.budgetSummary.overLimitCount === 0 && m.budgetSummary.nearLimitCount > 0 && (
                    <span className="rounded-md bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                      {m.budgetSummary.nearLimitCount} near limit
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 text-xs">
                  {m.spentChangePercent !== null && (
                    <span
                      className={`inline-flex items-center gap-0.5 font-semibold tabular-nums ${
                        m.spentChangePercent > 0 ? "text-rose-400" : "text-emerald-400"
                      }`}
                    >
                      {m.spentChangePercent > 0 ? (
                        <TrendingUp className="h-3.5 w-3.5" />
                      ) : (
                        <TrendingDown className="h-3.5 w-3.5" />
                      )}
                      {m.spentChangePercent > 0 ? "up" : "down"}{" "}
                      {Math.abs(Math.round(m.spentChangePercent))}% vs {formatMonthLabel(getPreviousYearMonth(m.yearMonth)).split(" ")[0]}
                    </span>
                  )}
                  <ChevronRight className="h-4 w-4 text-slate-500" />
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-xs tabular-nums">
                <span>
                  <span className="text-slate-400">Spent </span>
                  <strong className="text-rose-300">{formatINR(m.spentPaise, true)}</strong>
                </span>
                <span>
                  <span className="text-slate-400">Income </span>
                  <strong className="text-emerald-300">{formatINR(m.incomePaise, true)}</strong>
                </span>
                <span>
                  <span className="text-slate-400">Saved </span>
                  <strong className={m.savedPaise < 0 ? "text-rose-400" : "text-sky-300"}>
                    {formatINR(m.savedPaise, true)}
                  </strong>
                  {m.savingRatePercent !== null && (
                    <span className="text-slate-400"> ({Math.round(m.savingRatePercent)}%)</span>
                  )}
                </span>
              </div>

              {/* Stacked category bar */}
              {m.stackedBarSlices.length > 0 && (
                <div className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                  {m.stackedBarSlices.map((slice) => (
                    <div
                      key={slice.categoryId}
                      title={`${slice.categoryName}: ${formatINR(slice.netPaise, true)} (${slice.sharePercent}%)`}
                      style={{
                        width: `${Math.max(2, slice.sharePercent)}%`,
                        backgroundColor: SLICE_COLORS[slice.categoryId] ?? "#64748b",
                      }}
                    />
                  ))}
                </div>
              )}

              {/* Top 3 categories */}
              {m.top3Categories.length > 0 && (
                <p className="mt-2.5 truncate text-xs text-slate-400 tabular-nums">
                  {m.top3Categories
                    .map((c) => `${c.categoryName} ${formatINR(c.netPaise, true)}`)
                    .join("  |  ")}
                </p>
              )}
            </button>
          ))}
        </div>
      ) : (
        /* Yearly View */
        <div className="space-y-6">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4">
              <p className="text-xs text-slate-400">Average Monthly Spend</p>
              <p className="mt-1 text-xl font-bold text-slate-50 tabular-nums">
                {formatINR(yearlyData.averageMonthlySpendPaise, true)}
              </p>
              <p className="text-[11px] text-slate-500">
                Across {yearlyData.activeMonthCount} active months
              </p>
            </div>
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4">
              <p className="text-xs text-slate-400">Highest Month</p>
              <p className="mt-1 text-xl font-bold text-rose-300 tabular-nums">
                {yearlyData.highestMonth ? formatINR(yearlyData.highestMonth.spentPaise, true) : "—"}
              </p>
              <p className="text-[11px] text-slate-400">
                {yearlyData.highestMonth?.label ?? "No data"}
              </p>
            </div>
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4">
              <p className="text-xs text-slate-400">Lowest Month</p>
              <p className="mt-1 text-xl font-bold text-emerald-300 tabular-nums">
                {yearlyData.lowestMonth ? formatINR(yearlyData.lowestMonth.spentPaise, true) : "—"}
              </p>
              <p className="text-[11px] text-slate-400">
                {yearlyData.lowestMonth?.label ?? "No data"}
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Yearly category totals + 12-month sparkline */}
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
              <h3 className="text-sm font-semibold text-slate-100">
                Category Totals ({yearlyData.label})
              </h3>
              <div className="mt-4 space-y-3">
                {yearlyData.yearlyCategories.map((cat) => (
                  <div
                    key={cat.categoryId}
                    className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/60 px-3 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <CategoryIconBox categoryId={cat.categoryId} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-100">
                          {cat.categoryName}
                        </p>
                        <p className="text-[11px] text-slate-400 tabular-nums">
                          {cat.sharePercent}% of spend
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <Sparkline values={cat.monthlyPaise} />
                      <span className="shrink-0 text-sm font-semibold text-slate-100 tabular-nums">
                        {formatINR(cat.totalPaise, true)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Top merchants of the year */}
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
              <h3 className="text-sm font-semibold text-slate-100">
                Top Merchants ({yearlyData.label})
              </h3>
              <div className="mt-4 space-y-2.5">
                {yearlyData.topMerchants.map((m, idx) => (
                  <div
                    key={`${m.merchantName}-${idx}`}
                    className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/60 px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-xs font-semibold text-slate-300">
                        {idx + 1}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-100">
                          {m.merchantName}
                        </p>
                        <p className="text-xs text-slate-400">
                          {m.count} {m.count === 1 ? "payment" : "payments"} ·{" "}
                          {m.categoryId ? catMap.get(m.categoryId) ?? m.categoryId : "Other"}
                        </p>
                      </div>
                    </div>
                    <span className="shrink-0 text-sm font-semibold text-slate-100 tabular-nums">
                      {formatINR(m.totalPaise, true)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface MonthDetailViewProps {
  yearMonth: string;
  transactions: Transaction[];
  accounts: BankAccount[];
  categories: Category[];
  budgets: Budget[];
  recurringSeries: RecurringSeries[];
  onBack: () => void;
  onSelectMonth: (ym: string) => void;
}

const VIRTUAL_ROW_HEIGHT = 68;

function MonthDetailView({
  yearMonth,
  transactions,
  accounts,
  categories,
  budgets,
  recurringSeries,
  onBack,
  onSelectMonth,
}: MonthDetailViewProps) {
  const { setActivePage } = useAppStore();
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>("all");
  const [accountFilter, setAccountFilter] = useState<string>("all");
  const [sourceFilter, setSourceFilter] = useState<"all" | "import" | "manual">("all");
  const [search, setSearch] = useState("");
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const listContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSelectedCategoryFilter("all");
    setScrollTop(0);
  }, [yearMonth]);

  const byMonth = useMemo(() => groupTransactionsByMonth(transactions), [transactions]);
  const monthTxs = byMonth.get(yearMonth) ?? [];
  const prevYm = getPreviousYearMonth(yearMonth);
  const prevTxs = byMonth.get(prevYm) ?? [];
  const prevPrevTxs = byMonth.get(getPreviousYearMonth(prevYm)) ?? [];

  const prevPrevSpent = useMemo(
    () =>
      prevPrevTxs.reduce(
        (s, t) => (countsAsSpend(t) ? s + (t.type === "refund" ? -t.amount : t.amount) : s),
        0
      ),
    [prevPrevTxs]
  );

  const prevOverview = useMemo(
    () =>
      computeSingleMonthOverview({
        yearMonth: prevYm,
        monthTxs: prevTxs,
        prevMonthSpentPaise: prevPrevSpent,
        categories,
        budgets,
      }),
    [prevYm, prevTxs, prevPrevSpent, categories, budgets]
  );

  const overview = useMemo(
    () =>
      computeSingleMonthOverview({
        yearMonth,
        monthTxs,
        prevMonthSpentPaise: prevOverview.spentPaise,
        categories,
        budgets,
      }),
    [yearMonth, monthTxs, prevOverview.spentPaise, categories, budgets]
  );

  const categoryComparison = useMemo(
    () => computeCategoryComparison(overview, prevOverview, categories),
    [overview, prevOverview, categories]
  );

  const insights = useMemo(
    () =>
      generateMonthlyInsights({
        yearMonth,
        transactions,
        categories,
        budgets,
        recurringSeries,
      }),
    [yearMonth, transactions, categories, budgets, recurringSeries]
  );

  const effectiveBudgets = useMemo(
    () => getEffectiveBudgetsForMonth(budgets, yearMonth),
    [budgets, yearMonth]
  );

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const filteredTransactions = useMemo(() => {
    const q = search.trim().toLowerCase();
    return monthTxs.filter((tx) => {
      if (accountFilter !== "all" && tx.accountId !== accountFilter) return false;
      const src = tx.source ?? "import";
      if (sourceFilter !== "all" && src !== sourceFilter) return false;
      if (selectedCategoryFilter !== "all") {
        if (resolveEffectiveCategoryId(tx) !== selectedCategoryFilter) return false;
      }
      if (q) {
        const hit =
          tx.description.toLowerCase().includes(q) ||
          tx.merchantName?.toLowerCase().includes(q) ||
          tx.payeeName?.toLowerCase().includes(q) ||
          tx.note?.toLowerCase().includes(q) ||
          tx.vpa?.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [monthTxs, accountFilter, sourceFilter, selectedCategoryFilter, search]);

  // Virtualized window over filteredTransactions
  const viewportHeight = 420;
  const overscan = 6;
  const startIndex = Math.max(0, Math.floor(scrollTop / VIRTUAL_ROW_HEIGHT) - overscan);
  const visibleCount = Math.ceil(viewportHeight / VIRTUAL_ROW_HEIGHT) + overscan * 2;
  const endIndex = Math.min(filteredTransactions.length, startIndex + visibleCount);
  const windowedRows = filteredTransactions.slice(startIndex, endIndex);
  const topPad = startIndex * VIRTUAL_ROW_HEIGHT;
  const bottomPad = Math.max(0, (filteredTransactions.length - endIndex) * VIRTUAL_ROW_HEIGHT);

  const dailyChartData = overview.dailySpend.map((d) => ({
    day: d.label,
    Spent: Math.round(paiseToRupees(d.spentPaise)),
  }));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 text-slate-200 hover:bg-slate-800"
            aria-label="Back to overview"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-50">{overview.label}</h2>
            <p className="text-xs text-slate-400">
              {overview.transactionCount} counted transactions
              {overview.spentChangePercent !== null &&
                ` · ${overview.spentChangePercent > 0 ? "up" : "down"} ${Math.abs(Math.round(overview.spentChangePercent))}% vs ${formatMonthLabel(prevYm)}`}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onSelectMonth(prevYm)}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <ChevronLeft className="h-4 w-4" />
            {formatMonthLabel(prevYm)}
          </button>
          <button
            type="button"
            onClick={() => onSelectMonth(getNextYearMonth(yearMonth))}
            className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            {formatMonthLabel(getNextYearMonth(yearMonth))}
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          {feedback}
        </div>
      )}

      {monthTxs.length === 0 ? (
        <EmptyState
          icon={<Calendar className="h-6 w-6" />}
          title={`No transactions in ${overview.label}`}
          description="Nothing was imported or added manually for this month yet."
        />
      ) : (
        <>
          {/* Uncategorized > 10% Hint */}
          {overview.uncategorizedSharePercent > 10 && (
            <div className="flex flex-col justify-between gap-2 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 sm:flex-row sm:items-center">
              <div className="flex items-center gap-2.5 text-xs text-amber-100">
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  <strong>{Math.round(overview.uncategorizedSharePercent)}%</strong> (
                  {formatINR(overview.uncategorizedPaise, true)}) of {overview.label} spend is Uncategorized.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActivePage("transactions")}
                className="self-start rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-300 sm:self-auto"
              >
                Categorize Payees
              </button>
            </div>
          )}

          {/* Month KPIs */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <StatCard
              label="Spent"
              value={formatINR(overview.spentPaise, true)}
              sublabel={
                overview.refundPaise > 0
                  ? `Net of ${formatINR(overview.refundPaise, true)} refunds`
                  : overview.spentChangePercent !== null
                    ? `${overview.spentChangePercent > 0 ? "+" : ""}${overview.spentChangePercent}% vs ${formatMonthLabel(prevYm)}`
                    : "Counted expenses"
              }
              icon={<ArrowUpRight className="h-5 w-5" />}
              accent="rose"
            />
            <StatCard
              label="Income"
              value={formatINR(overview.incomePaise, true)}
              sublabel={overview.label}
              icon={<ArrowDownRight className="h-5 w-5" />}
              accent="emerald"
            />
            <StatCard
              label="Saved"
              value={formatINR(overview.savedPaise, true)}
              sublabel={
                overview.savingRatePercent !== null
                  ? `${overview.savingRatePercent}% of income`
                  : "Income minus spent"
              }
              icon={<PiggyBank className="h-5 w-5" />}
              accent={overview.savedPaise < 0 ? "rose" : "sky"}
            />
          </div>

          {/* Deterministic Insights */}
          {insights.length > 0 && (
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
              <div className="flex items-center gap-2">
                <Lightbulb className="h-4 w-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-slate-100">Monthly Insights</h3>
              </div>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-3">
                {insights.map((ins) => (
                  <div
                    key={ins.id}
                    className={`rounded-xl border p-3 text-xs ${
                      ins.severity === "alert"
                        ? "border-rose-500/35 bg-rose-500/10"
                        : ins.severity === "warning"
                          ? "border-amber-500/35 bg-amber-500/10"
                          : "border-slate-800 bg-slate-950/70"
                    }`}
                  >
                    <p className="font-semibold text-slate-100">{ins.title}</p>
                    <p className="mt-1 text-slate-400">{ins.description}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Budget Progress Bars */}
          {effectiveBudgets.length > 0 && (
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-100">Budgets</h3>
                <button
                  type="button"
                  onClick={() => setActivePage("budgets")}
                  className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
                >
                  Manage budgets →
                </button>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {effectiveBudgets.map((b) => {
                  const limit = b.monthlyLimit ?? b.amount;
                  const spent =
                    b.categoryId === "__overall__"
                      ? Math.max(0, overview.spentPaise)
                      : overview.categories.find((c) => c.categoryId === b.categoryId)?.netPaise ?? 0;
                  const ratio = limit > 0 ? spent / limit : 0;
                  const pct = Math.min(100, Math.round(ratio * 100));
                  const alertAt = b.alertAt ?? 0.8;
                  const barColor =
                    ratio >= 1
                      ? "bg-rose-500"
                      : ratio >= alertAt
                        ? "bg-amber-400"
                        : "bg-emerald-500";
                  const name =
                    b.categoryId === "__overall__"
                      ? "Overall Monthly Limit"
                      : catMap.get(b.categoryId)?.name ?? b.categoryId;
                  return (
                    <div key={b.id} className="rounded-xl bg-slate-950/60 p-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-200">{name}</span>
                        <span className="text-slate-300 tabular-nums">
                          {formatINR(spent, true)} / {formatINR(limit, true)} ({Math.round(ratio * 100)}%)
                        </span>
                      </div>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-800">
                        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Category Breakdown + Top 5 Merchants */}
          <div className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">Category Breakdown</h3>
                  <p className="text-xs text-slate-400">Tap a category to filter transactions below</p>
                </div>
                {selectedCategoryFilter !== "all" && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategoryFilter("all")}
                    className="text-xs font-medium text-emerald-400 hover:text-emerald-300"
                  >
                    Clear filter
                  </button>
                )}
              </div>

              <div className="mt-4 space-y-2.5">
                {overview.categories.map((cat) => {
                  const active = selectedCategoryFilter === cat.categoryId;
                  return (
                    <button
                      key={cat.categoryId}
                      type="button"
                      onClick={() =>
                        setSelectedCategoryFilter((prev) =>
                          prev === cat.categoryId ? "all" : cat.categoryId
                        )
                      }
                      className={`block w-full rounded-xl border p-2.5 text-left transition ${
                        active
                          ? "border-emerald-400 bg-emerald-500/10"
                          : "border-transparent bg-slate-950/50 hover:border-slate-800"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="flex items-center gap-2 font-medium text-slate-100">
                          <CategoryIconBox categoryId={cat.categoryId} size="sm" />
                          <span>{cat.categoryName}</span>
                          {cat.categoryId === "uncategorized" && (
                            <Sparkles className="h-3 w-3 text-amber-400" />
                          )}
                        </span>
                        <span className="font-semibold text-slate-100 tabular-nums">
                          {formatINR(cat.netPaise, true)}{" "}
                          <span className="font-normal text-slate-400">({cat.sharePercent}%)</span>
                        </span>
                      </div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, cat.sharePercent)}%`,
                            backgroundColor: SLICE_COLORS[cat.categoryId] ?? "#10b981",
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-6">
              {/* Top 5 Merchants */}
              <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
                <h3 className="text-sm font-semibold text-slate-100">Top 5 Merchants</h3>
                <div className="mt-3 space-y-2">
                  {overview.topMerchants.length === 0 ? (
                    <p className="text-xs text-slate-400">No merchant spending in this month.</p>
                  ) : (
                    overview.topMerchants.map((m, idx) => (
                      <div
                        key={`${m.merchantName}-${idx}`}
                        className="flex items-center justify-between rounded-xl bg-slate-950/60 px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-slate-800 font-semibold text-slate-300">
                            {idx + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-medium text-slate-100">{m.merchantName}</p>
                            <p className="text-[11px] text-slate-400">
                              {m.count} {m.count === 1 ? "payment" : "payments"}
                            </p>
                          </div>
                        </div>
                        <span className="font-semibold text-slate-100 tabular-nums">
                          {formatINR(m.totalPaise, true)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Daily Spending Chart */}
              <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
                <h3 className="text-sm font-semibold text-slate-100">Daily Spending</h3>
                <div className="mt-3 h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={dailyChartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                      <XAxis dataKey="day" stroke="#94a3b8" fontSize={10} />
                      <YAxis stroke="#94a3b8" fontSize={10} tickFormatter={formatAxisRupees} width={48} />
                      <Tooltip
                        formatter={(val) => [formatTooltipRupees(val), "Spent"]}
                        labelFormatter={(d) => `${overview.label} · Day ${d}`}
                        contentStyle={{
                          backgroundColor: "#0f172a",
                          borderColor: "#1e293b",
                          borderRadius: "12px",
                          color: "#f8fafc",
                          fontSize: "12px",
                        }}
                      />
                      <Bar dataKey="Spent" fill="#10b981" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          </div>

          {/* Comparison with Previous Month per Category */}
          {categoryComparison.length > 0 && (
            <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
              <h3 className="text-sm font-semibold text-slate-100">
                Comparison vs {formatMonthLabel(prevYm)}
              </h3>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2 pr-3">Category</th>
                      <th className="px-3 py-2 text-right">{overview.label}</th>
                      <th className="px-3 py-2 text-right">{formatMonthLabel(prevYm)}</th>
                      <th className="pl-3 py-2 text-right">Change</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {categoryComparison.map((row) => (
                      <tr key={row.categoryId}>
                        <td className="py-2 pr-3 font-medium text-slate-200">{row.categoryName}</td>
                        <td className="px-3 py-2 text-right text-slate-100 tabular-nums">
                          {formatINR(row.currentPaise, true)}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-400 tabular-nums">
                          {formatINR(row.previousPaise, true)}
                        </td>
                        <td
                          className={`pl-3 py-2 text-right font-semibold tabular-nums ${
                            row.diffPaise > 0
                              ? "text-rose-400"
                              : row.diffPaise < 0
                                ? "text-emerald-400"
                                : "text-slate-400"
                          }`}
                        >
                          {row.diffPaise > 0 ? "+" : ""}
                          {formatINR(row.diffPaise, true)}
                          {row.changePercent !== null && (
                            <span className="ml-1 text-[11px]">
                              ({row.changePercent > 0 ? "+" : ""}
                              {row.changePercent}%)
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Virtualized Filtered Transaction List */}
          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-100">
                Transactions ({filteredTransactions.length})
              </h3>
            </div>

            <div className="grid gap-2 sm:grid-cols-4">
              <div className="relative sm:col-span-2">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setScrollTop(0);
                  }}
                  placeholder="Search merchant or note..."
                  className="min-h-[38px] w-full rounded-xl border border-slate-800 bg-slate-950 py-1.5 pl-9 pr-8 text-xs text-slate-100 placeholder:text-slate-500"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch("")}
                    aria-label="Clear search"
                    className="absolute right-2 top-2 text-slate-400 hover:text-slate-200"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              <select
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                aria-label="Filter month transactions by account"
                className="min-h-[38px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
              >
                <option value="all">All Accounts</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.bankName} · {a.accountName}
                  </option>
                ))}
              </select>

              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value as "all" | "import" | "manual")}
                aria-label="Filter month transactions by source"
                className="min-h-[38px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
              >
                <option value="all">All Sources</option>
                <option value="import">Imported</option>
                <option value="manual">Manual</option>
              </select>
            </div>

            {filteredTransactions.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">
                No transactions match the selected filters.
              </p>
            ) : (
              <div
                ref={listContainerRef}
                onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
                className="max-h-[420px] overflow-y-auto rounded-xl border border-slate-800/70 bg-slate-950/50"
              >
                <div style={{ paddingTop: topPad, paddingBottom: bottomPad }}>
                  {windowedRows.map((tx) => {
                    const effCat = resolveEffectiveCategoryId(tx);
                    const cat = catMap.get(effCat);
                    const acc = accountMap.get(tx.accountId);
                    const isCreditOrRefund = tx.type === "credit" || tx.type === "refund";
                    const isExcluded = !countsAsSpend(tx) && !countsAsIncome(tx, categories);
                    return (
                      <button
                        key={tx.id}
                        type="button"
                        onClick={() => setEditingTx(tx)}
                        style={{ height: VIRTUAL_ROW_HEIGHT }}
                        className="flex w-full items-center justify-between gap-3 border-b border-slate-800/60 px-3.5 text-left transition hover:bg-slate-800/40"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <CategoryIconBox categoryId={effCat} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="truncate text-xs font-semibold text-slate-100">
                                {tx.merchantName || tx.payeeName || tx.description}
                              </p>
                              {tx.source === "manual" && (
                                <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                                  Manual
                                </span>
                              )}
                            </div>
                            <p className="truncate text-[11px] text-slate-400">
                              {formatDateShort(tx.transactionDate)} · {cat?.name ?? "Uncategorized"} ·{" "}
                              {acc ? acc.bankName : "Account"}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`shrink-0 text-xs font-bold tabular-nums ${
                            isExcluded
                              ? "text-sky-400"
                              : isCreditOrRefund
                                ? "text-emerald-400"
                                : "text-slate-100"
                          }`}
                        >
                          {isCreditOrRefund ? "+" : "-"}
                          {formatINR(tx.amount)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </>
      )}

      <EditTransactionModal
        transaction={editingTx}
        accounts={accounts}
        categories={categories}
        onClose={() => setEditingTx(null)}
        onSaved={(msg) => {
          setFeedback(msg);
          setTimeout(() => setFeedback(null), 4000);
        }}
      />
    </div>
  );
}
