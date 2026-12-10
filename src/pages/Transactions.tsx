import { useMemo, useState } from "react";
import {
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Layers,
  List,
  Search,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import { CategoryBadge, CategoryIconBox, CategoryPickerGrid } from "../components/common/CategoryBadge";
import { EmptyState } from "../components/common/EmptyState";
import { GroupedReviewQueue } from "../components/transactions/GroupedReviewQueue";
import { TopPayeesOnboarding } from "../components/transactions/TopPayeesOnboarding";
import { learnFromUserCorrection } from "../services/categorization/categoryEngine";
import type { BankAccount, Category, Transaction } from "../types";
import { formatINR } from "../utils/currency";
import { formatDateShort, getDateRangeForPreset, type DateFilterPreset } from "../utils/dates";

interface TransactionsProps {
  transactions: Transaction[];
  accounts: BankAccount[];
  categories: Category[];
}

type QuickTypeFilter = "all" | "expense" | "income" | "transfer" | "review";

const DATE_PRESET_OPTIONS: Array<{ id: DateFilterPreset; label: string }> = [
  { id: "all", label: "All Time" },
  { id: "today", label: "Today" },
  { id: "last_7_days", label: "Last 7 Days" },
  { id: "last_30_days", label: "Last 30 Days" },
  { id: "this_month", label: "This Month" },
  { id: "last_month", label: "Last Month" },
  { id: "custom", label: "Custom" },
];

const PAGE_SIZE = 50;

export function Transactions({ transactions, accounts, categories }: TransactionsProps) {
  const reviewCount = useMemo(
    () =>
      transactions.filter(
        (t) => !t.isDuplicate && (t.needsReview || (t.isP2P && t.classificationSource !== "manual"))
      ).length,
    [transactions]
  );

  const [tab, setTab] = useState<"review" | "all">(reviewCount > 0 ? "review" : "all");
  const [showTop30, setShowTop30] = useState(false);
  const [search, setSearch] = useState("");
  const [accountFilter, setAccountFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [quickFilter, setQuickFilter] = useState<QuickTypeFilter>("all");
  const [datePreset, setDatePreset] = useState<DateFilterPreset>("all");
  const [customDateFrom, setCustomDateFrom] = useState("");
  const [customDateTo, setCustomDateTo] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);

  // Edit bottom-sheet state
  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [editCategoryId, setEditCategoryId] = useState("other");
  const [editCatTab, setEditCatTab] = useState<"expense" | "income">("expense");
  const [editMerchantName, setEditMerchantName] = useState("");
  const [editPattern, setEditPattern] = useState("");
  const [reclassifyHistory, setReclassifyHistory] = useState(true);
  const [showAdvancedRule, setShowAdvancedRule] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const nonDupCount = useMemo(
    () => transactions.filter((t) => !t.isDuplicate).length,
    [transactions]
  );

  const dateBounds = useMemo(
    () => getDateRangeForPreset(datePreset, new Date(), customDateFrom, customDateTo),
    [datePreset, customDateFrom, customDateTo]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (tx.isDuplicate) return false;
      if (dateBounds.fromMs !== undefined && tx.transactionDate < dateBounds.fromMs) return false;
      if (dateBounds.toMs !== undefined && tx.transactionDate > dateBounds.toMs) return false;
      if (accountFilter !== "all" && tx.accountId !== accountFilter) return false;
      if (categoryFilter !== "all" && tx.categoryId !== categoryFilter) return false;

      if (quickFilter === "review" && !tx.needsReview) return false;
      if (quickFilter === "transfer" && !tx.isTransfer && tx.type !== "transfer") return false;
      if (quickFilter === "expense" && (tx.isTransfer || tx.type !== "debit")) return false;
      if (quickFilter === "income" && (tx.isTransfer || (tx.type !== "credit" && tx.type !== "refund"))) {
        return false;
      }

      if (q) {
        const matchDesc = tx.description.toLowerCase().includes(q);
        const matchMerchant = tx.merchantName?.toLowerCase().includes(q);
        const matchVpa = tx.vpa?.toLowerCase().includes(q);
        const matchRef = tx.referenceNumber?.toLowerCase().includes(q);
        if (!matchDesc && !matchMerchant && !matchVpa && !matchRef) return false;
      }
      return true;
    });
  }, [transactions, search, accountFilter, categoryFilter, quickFilter, dateBounds]);

  const hasActiveFilters =
    search.trim() !== "" ||
    accountFilter !== "all" ||
    categoryFilter !== "all" ||
    quickFilter !== "all" ||
    datePreset !== "all";

  function clearAllFilters() {
    setSearch("");
    setAccountFilter("all");
    setCategoryFilter("all");
    setQuickFilter("all");
    setDatePreset("all");
    setCustomDateFrom("");
    setCustomDateTo("");
    setVisibleLimit(PAGE_SIZE);
  }

  function openEditor(tx: Transaction) {
    const catId = tx.categoryId ?? (tx.type === "credit" ? "other_income" : "other");
    const catObj = categoryMap.get(catId);
    setEditingTx(tx);
    setEditCategoryId(catId);
    setEditCatTab(catObj?.type ?? (tx.type === "credit" || tx.type === "refund" ? "income" : "expense"));
    setEditMerchantName(tx.merchantName || tx.payeeName || "");
    setEditPattern((tx.merchantName || tx.payeeName || tx.description).toUpperCase().slice(0, 40));
    setReclassifyHistory(true);
    setShowAdvancedRule(false);
  }

  async function handleSaveCorrection() {
    if (!editingTx) return;
    const res = await learnFromUserCorrection({
      transaction: editingTx,
      newCategoryId: editCategoryId,
      merchantName: editMerchantName,
      merchantPattern: editPattern,
      reclassifyMatching: reclassifyHistory,
    });
    const catLabel = categoryMap.get(editCategoryId)?.name ?? editCategoryId;
    setEditingTx(null);
    setFeedbackBanner(
      res.reclassifiedCount > 0
        ? `Saved "${catLabel}" and updated ${res.reclassifiedCount} matching past payment(s).`
        : `Saved "${catLabel}" for ${editMerchantName || "this merchant"}.`
    );
    setTimeout(() => setFeedbackBanner(null), 5000);
  }

  const shownRows = filtered.slice(0, visibleLimit);
  const remainingCount = Math.max(0, filtered.length - shownRows.length);

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-50">Transactions</h2>
          <p className="text-sm text-slate-400">
            Review unclear payees or tap any transaction to change its category.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900 p-1">
            <button
              onClick={() => setTab("review")}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === "review"
                  ? "bg-emerald-500 text-slate-950"
                  : "text-slate-300 hover:text-slate-100"
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              To Review
              {reviewCount > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                    tab === "review" ? "bg-slate-950/20 text-slate-950" : "bg-amber-500/20 text-amber-300"
                  }`}
                >
                  {reviewCount}
                </span>
              )}
            </button>
            <button
              onClick={() => setTab("all")}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === "all"
                  ? "bg-emerald-500 text-slate-950"
                  : "text-slate-300 hover:text-slate-100"
              }`}
            >
              <List className="h-3.5 w-3.5" />
              All ({nonDupCount})
            </button>
          </div>

          {transactions.length > 0 && (
            <button
              onClick={() => setShowTop30(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:border-emerald-500/40 hover:text-emerald-300"
            >
              <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
              Quick-Label Top Payees
            </button>
          )}
        </div>
      </div>

      {feedbackBanner && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{feedbackBanner}</span>
        </div>
      )}

      {tab === "review" ? (
        <GroupedReviewQueue transactions={transactions} categories={categories} />
      ) : (
        <>
          {/* Search & Quick Filters */}
          <div className="space-y-3 rounded-2xl border border-slate-800/80 bg-slate-900/70 p-3.5 sm:p-4">
            <div className="grid gap-2.5 sm:grid-cols-4">
              <div className="relative sm:col-span-2">
                <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setVisibleLimit(PAGE_SIZE);
                  }}
                  placeholder="Search merchant, UPI ID, note, or reference..."
                  className="min-h-[42px] w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pl-9 pr-9 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                {search && (
                  <button
                    onClick={() => setSearch("")}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-2.5 rounded-lg p-1 text-slate-400 hover:text-slate-200"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>

              <select
                value={accountFilter}
                onChange={(e) => {
                  setAccountFilter(e.target.value);
                  setVisibleLimit(PAGE_SIZE);
                }}
                aria-label="Filter by account"
                className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
              >
                <option value="all">All Accounts</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.bankName} · {a.accountName}
                  </option>
                ))}
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setVisibleLimit(PAGE_SIZE);
                }}
                aria-label="Filter by category"
                className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
              >
                <option value="all">All Categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Date Filter Chip Strip */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <span className="inline-flex shrink-0 items-center gap-1 pr-1 text-[11px] font-medium text-slate-400">
                <Calendar className="h-3.5 w-3.5 text-slate-400" />
                Date:
              </span>
              {DATE_PRESET_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setDatePreset(opt.id);
                    setVisibleLimit(PAGE_SIZE);
                  }}
                  className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition ${
                    datePreset === opt.id
                      ? "border-sky-500/50 bg-sky-500/20 text-sky-200"
                      : "border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {datePreset === "custom" && (
              <div className="grid gap-2 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400">From Date</label>
                  <input
                    type="date"
                    value={customDateFrom}
                    onChange={(e) => {
                      setCustomDateFrom(e.target.value);
                      setVisibleLimit(PAGE_SIZE);
                    }}
                    aria-label="From date"
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-400">To Date</label>
                  <input
                    type="date"
                    value={customDateTo}
                    onChange={(e) => {
                      setCustomDateTo(e.target.value);
                      setVisibleLimit(PAGE_SIZE);
                    }}
                    aria-label="To date"
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* Quick Chip Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {(
                  [
                    ["all", "All"],
                    ["expense", "Expenses"],
                    ["income", "Income"],
                    ["transfer", "Transfers"],
                    ["review", "Needs Review"],
                  ] as Array<[QuickTypeFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => {
                      setQuickFilter(key);
                      setVisibleLimit(PAGE_SIZE);
                    }}
                    className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium transition ${
                      quickFilter === key
                        ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-200"
                        : "border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3 text-xs text-slate-400 tabular-nums">
                <span>
                  {filtered.length} matching
                  {filtered.length > 0 &&
                    ` · ${formatINR(
                      filtered
                        .filter((t) => !t.isTransfer && t.type === "debit")
                        .reduce((s, t) => s + t.amount, 0),
                      true
                    )} spent`}
                </span>
                {hasActiveFilters && (
                  <button
                    onClick={clearAllFilters}
                    className="font-medium text-emerald-400 hover:text-emerald-300"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            </div>
          </div>

          {filtered.length === 0 ? (
            <EmptyState
              icon={<Tag className="h-6 w-6" />}
              title="No matching transactions"
              description="Try clearing your search or filters, or import a bank statement."
              action={
                hasActiveFilters ? (
                  <button
                    onClick={clearAllFilters}
                    className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
                  >
                    Clear All Filters
                  </button>
                ) : undefined
              }
            />
          ) : (
            <>
              {/* Mobile Card List */}
              <div className="space-y-2.5 md:hidden">
                {shownRows.map((tx) => {
                  const acc = accountMap.get(tx.accountId);
                  const cat = tx.categoryId ? categoryMap.get(tx.categoryId) : undefined;
                  const amountColor =
                    tx.isTransfer || tx.type === "transfer"
                      ? "text-sky-400"
                      : tx.type === "credit" || tx.type === "refund"
                        ? "text-emerald-400"
                        : "text-slate-50";

                  return (
                    <button
                      key={tx.id}
                      type="button"
                      onClick={() => openEditor(tx)}
                      className="flex w-full items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/70 p-3.5 text-left transition active:scale-[0.99] hover:border-slate-700"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <CategoryIconBox categoryId={tx.isTransfer ? undefined : tx.categoryId} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-sm font-semibold text-slate-100">
                              {tx.merchantName || tx.payeeName || tx.description}
                            </p>
                            {tx.needsReview && (
                              <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                Check
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-xs text-slate-400">
                            {formatDateShort(tx.transactionDate)} ·{" "}
                            {acc ? acc.bankName : "Account"}
                            {tx.vpa ? ` · ${tx.vpa}` : ""}
                          </p>
                        </div>
                      </div>

                      <div className="shrink-0 text-right">
                        <p className={`text-sm font-bold tabular-nums ${amountColor}`}>
                          {tx.type === "credit" || tx.type === "refund" ? "+" : "-"}
                          {formatINR(tx.amount)}
                        </p>
                        <p className="mt-0.5 text-[11px] text-slate-400">
                          {tx.isTransfer ? "Transfer" : cat?.name ?? "Other"}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/60 md:block">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-800 bg-slate-900/90 text-xs uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="px-4 py-3">Date</th>
                        <th className="px-4 py-3">Payee / Details</th>
                        <th className="px-4 py-3">Account</th>
                        <th className="px-4 py-3">Category</th>
                        <th className="px-4 py-3 text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {shownRows.map((tx) => {
                        const acc = accountMap.get(tx.accountId);
                        const cat = tx.categoryId ? categoryMap.get(tx.categoryId) : undefined;
                        const amountColor =
                          tx.isTransfer || tx.type === "transfer"
                            ? "text-sky-400"
                            : tx.type === "credit" || tx.type === "refund"
                              ? "text-emerald-400"
                              : "text-slate-100";

                        return (
                          <tr
                            key={tx.id}
                            onClick={() => openEditor(tx)}
                            className="cursor-pointer transition hover:bg-slate-800/45"
                          >
                            <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-400">
                              {formatDateShort(tx.transactionDate)}
                            </td>
                            <td className="max-w-xs px-4 py-3">
                              <div className="flex items-center gap-2">
                                <span className="truncate font-medium text-slate-100">
                                  {tx.merchantName || tx.payeeName || tx.description}
                                </span>
                                {tx.needsReview && (
                                  <span className="rounded-md bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                    Review
                                  </span>
                                )}
                                {tx.isTransfer && (
                                  <span className="rounded-md bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                                    Transfer
                                  </span>
                                )}
                                {tx.type === "refund" && (
                                  <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                                    Refund
                                  </span>
                                )}
                              </div>
                              <p className="truncate text-xs text-slate-500">{tx.description}</p>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-400">
                              {acc ? `${acc.bankName} · ${acc.accountName}` : "Unknown"}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3">
                              {tx.isTransfer ? (
                                <span className="rounded-lg border border-sky-500/25 bg-sky-500/15 px-2.5 py-1 text-xs font-medium text-sky-300">
                                  Transfer
                                </span>
                              ) : (
                                <CategoryBadge
                                  categoryId={tx.categoryId}
                                  label={cat?.name ?? "Other"}
                                  size="md"
                                />
                              )}
                            </td>
                            <td
                              className={`whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums ${amountColor}`}
                            >
                              {tx.type === "credit" || tx.type === "refund" ? "+" : "-"}
                              {formatINR(tx.amount)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {remainingCount > 0 && (
                <div className="flex justify-center pt-1">
                  <button
                    onClick={() => setVisibleLimit((v) => v + PAGE_SIZE)}
                    className="rounded-xl border border-slate-800 bg-slate-900 px-5 py-2.5 text-xs font-semibold text-slate-200 hover:bg-slate-800"
                  >
                    Show {Math.min(PAGE_SIZE, remainingCount)} more ({remainingCount} remaining)
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {/* Optional Top Payees Quick-Label Modal */}
      {showTop30 && (
        <TopPayeesOnboarding
          transactions={transactions}
          categories={categories}
          onClose={() => setShowTop30(false)}
        />
      )}

      {/* Mobile Bottom Sheet / Desktop Modal for Editing Transaction */}
      {editingTx && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setEditingTx(null)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-t-3xl border border-slate-800 bg-slate-900 shadow-2xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between border-b border-slate-800 p-4 sm:p-5">
              <div>
                <h3 className="text-base font-bold text-slate-50">Edit Transaction</h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  {formatINR(editingTx.amount)} · {editingTx.paymentMode ?? "Payment"} ·{" "}
                  {formatDateShort(editingTx.transactionDate)}
                </p>
              </div>
              <button
                onClick={() => setEditingTx(null)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
              <div className="rounded-xl border border-slate-800/80 bg-slate-950/80 p-3 text-xs text-slate-400 break-all">
                {editingTx.description}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300">Merchant / Payee Name</label>
                <input
                  type="text"
                  value={editMerchantName}
                  onChange={(e) => setEditMerchantName(e.target.value)}
                  placeholder="e.g. Rajesh Medical Store"
                  className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-300">Category</label>
                  <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setEditCatTab("expense")}
                      className={`rounded-md px-2.5 py-1 font-medium ${
                        editCatTab === "expense" ? "bg-slate-800 text-slate-100" : "text-slate-400"
                      }`}
                    >
                      Expenses
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditCatTab("income")}
                      className={`rounded-md px-2.5 py-1 font-medium ${
                        editCatTab === "income" ? "bg-slate-800 text-slate-100" : "text-slate-400"
                      }`}
                    >
                      Income
                    </button>
                  </div>
                </div>

                <CategoryPickerGrid
                  categories={categories}
                  selectedId={editCategoryId}
                  onSelect={setEditCategoryId}
                  filterType={editCatTab}
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-800 bg-slate-950/50 p-3 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={reclassifyHistory}
                  onChange={(e) => setReclassifyHistory(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-950 text-emerald-500"
                />
                <span>Remember for future payments & update matching past transactions</span>
              </label>

              <div>
                <button
                  type="button"
                  onClick={() => setShowAdvancedRule((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
                >
                  {showAdvancedRule ? "Hide" : "Show"} advanced matching pattern
                  {showAdvancedRule ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
                {showAdvancedRule && (
                  <div className="mt-2">
                    <input
                      type="text"
                      value={editPattern}
                      onChange={(e) => setEditPattern(e.target.value)}
                      className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs uppercase text-slate-200 focus:border-emerald-500 focus:outline-none"
                    />
                    <p className="mt-1 text-[11px] text-slate-500">
                      {editingTx.vpa
                        ? `Also matches UPI ID: ${editingTx.vpa}`
                        : "Matches transactions containing this text."}
                    </p>
                  </div>
                )}
              </div>
            </div>

            <div className="flex gap-2 border-t border-slate-800 p-4 pb-safe">
              <button
                onClick={() => setEditingTx(null)}
                className="min-h-[44px] flex-1 rounded-xl border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveCorrection}
                className="min-h-[44px] flex-[2] rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
