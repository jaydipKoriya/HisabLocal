import { useMemo, useState } from "react";
import { CheckCircle2, Filter, Layers, List, Search, Sparkles, Tag, X } from "lucide-react";
import { EmptyState } from "../components/common/EmptyState";
import { GroupedReviewQueue } from "../components/transactions/GroupedReviewQueue";
import { TopPayeesOnboarding } from "../components/transactions/TopPayeesOnboarding";
import { learnFromUserCorrection } from "../services/categorization/categoryEngine";
import type { BankAccount, Category, Transaction } from "../types";
import { formatINR } from "../utils/currency";
import { formatDateShort } from "../utils/dates";

interface TransactionsProps {
  transactions: Transaction[];
  accounts: BankAccount[];
  categories: Category[];
}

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
  const [reviewOnly, setReviewOnly] = useState(false);

  const [editingTx, setEditingTx] = useState<Transaction | null>(null);
  const [editCategoryId, setEditCategoryId] = useState("other");
  const [editMerchantName, setEditMerchantName] = useState("");
  const [editPattern, setEditPattern] = useState("");
  const [reclassifyHistory, setReclassifyHistory] = useState(true);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  const accountMap = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (tx.isDuplicate) return false;
      if (accountFilter !== "all" && tx.accountId !== accountFilter) return false;
      if (categoryFilter !== "all" && tx.categoryId !== categoryFilter) return false;
      if (reviewOnly && !tx.needsReview) return false;
      if (q) {
        const matchDesc = tx.description.toLowerCase().includes(q);
        const matchMerchant = tx.merchantName?.toLowerCase().includes(q);
        const matchRef = tx.referenceNumber?.toLowerCase().includes(q);
        if (!matchDesc && !matchMerchant && !matchRef) return false;
      }
      return true;
    });
  }, [transactions, search, accountFilter, categoryFilter, reviewOnly]);

  function openEditor(tx: Transaction) {
    setEditingTx(tx);
    setEditCategoryId(tx.categoryId ?? "other");
    setEditMerchantName(tx.merchantName ?? "");
    setEditPattern((tx.merchantName ?? tx.description).toUpperCase().slice(0, 40));
    setReclassifyHistory(true);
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
    setEditingTx(null);
    setFeedbackBanner(
      `Saved rule for "${editPattern}". Reclassified ${res.reclassifiedCount} matching historical transaction(s).`
    );
    setTimeout(() => setFeedbackBanner(null), 5000);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-50">Transactions</h2>
          <p className="text-sm text-slate-400">
            Grouped review by payee and transaction ledger — every correction updates VPA rules & kNN examples.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setTab("review")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              tab === "review"
                ? "bg-emerald-500 text-slate-950"
                : "border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            Review Queue {reviewCount > 0 ? `(${reviewCount})` : ""}
          </button>
          <button
            onClick={() => setTab("all")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              tab === "all"
                ? "bg-emerald-500 text-slate-950"
                : "border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
            }`}
          >
            <List className="h-3.5 w-3.5" />
            All Transactions
          </button>
          {transactions.length > 0 && (
            <button
              onClick={() => setShowTop30(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-purple-500/40 bg-purple-500/15 px-3 py-2 text-xs font-semibold text-purple-200 hover:bg-purple-500/25"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Top 30 Payees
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

      {/* Filter Bar */}
      <div className="grid gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:grid-cols-4">
        <div className="relative sm:col-span-2">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search merchant, narration, UTR reference..."
            className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pl-9 pr-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <select
          value={accountFilter}
          onChange={(e) => setAccountFilter(e.target.value)}
          aria-label="Filter by account"
          className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
        >
          <option value="all">All Accounts</option>
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.bankName} · {a.accountName}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-2">
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by category"
            className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => setReviewOnly((v) => !v)}
            title="Show only transactions needing review"
            className={`shrink-0 rounded-xl border px-3 py-2 text-xs font-medium transition ${
              reviewOnly
                ? "border-amber-500/40 bg-amber-500/20 text-amber-300"
                : "border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200"
            }`}
          >
            <Filter className="inline h-3.5 w-3.5 mr-1" />
            Review
          </button>
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Tag className="h-6 w-6" />}
          title="No matching transactions"
          description="Try clearing your filters or import a bank statement to populate transactions."
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/60">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-800 bg-slate-900/90 text-xs uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Merchant / Narration</th>
                  <th className="px-4 py-3">Account</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3 text-right">Amount</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filtered.slice(0, 200).map((tx) => {
                  const acc = accountMap.get(tx.accountId);
                  const cat = tx.categoryId ? categoryMap.get(tx.categoryId) : undefined;
                  const amountColor =
                    tx.isTransfer || tx.type === "transfer"
                      ? "text-sky-400"
                      : tx.type === "credit" || tx.type === "refund"
                        ? "text-emerald-400"
                        : "text-slate-100";

                  return (
                    <tr key={tx.id} className="hover:bg-slate-800/40">
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-400">
                        {formatDateShort(tx.transactionDate)}
                      </td>
                      <td className="max-w-xs px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className="truncate font-medium text-slate-100">
                            {tx.merchantName || tx.description}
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
                        <span className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1 text-xs text-slate-200">
                          {tx.classificationSource === "llm" && (
                            <Sparkles className="h-3 w-3 text-purple-400" />
                          )}
                          {tx.isTransfer ? "Transfer" : cat?.name ?? "Other"}
                        </span>
                      </td>
                      <td className={`whitespace-nowrap px-4 py-3 text-right font-semibold ${amountColor}`}>
                        {tx.type === "credit" || tx.type === "refund" ? "+" : "-"}
                        {formatINR(tx.amount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <button
                          onClick={() => openEditor(tx)}
                          className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-300 hover:border-emerald-500/50 hover:text-emerald-300"
                        >
                          Edit
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
        </>
      )}

      {/* Top 30 Payees Onboarding Modal */}
      {showTop30 && (
        <TopPayeesOnboarding
          transactions={transactions}
          categories={categories}
          onClose={() => setShowTop30(false)}
        />
      )}

      {/* Correction & Rule Learning Modal */}
      {editingTx && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-50">Categorize & Teach Rule</h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  {formatINR(editingTx.amount)} · {editingTx.paymentMode ?? "TXN"} ·{" "}
                  {formatDateShort(editingTx.transactionDate)}
                </p>
              </div>
              <button
                onClick={() => setEditingTx(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 rounded-xl bg-slate-950 p-3 text-xs text-slate-300">
              {editingTx.description}
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-400">Merchant Display Name</label>
                <input
                  type="text"
                  value={editMerchantName}
                  onChange={(e) => setEditMerchantName(e.target.value)}
                  placeholder="e.g. Rajesh Medical Store"
                  className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400">Category</label>
                <select
                  value={editCategoryId}
                  onChange={(e) => setEditCategoryId(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.type})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-400">
                  Rule Match Pattern (saved for future imports)
                </label>
                <input
                  type="text"
                  value={editPattern}
                  onChange={(e) => setEditPattern(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm uppercase text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={reclassifyHistory}
                  onChange={(e) => setReclassifyHistory(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-950 text-emerald-500"
                />
                Reclassify matching historical transactions automatically
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setEditingTx(null)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveCorrection}
                className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
              >
                Save Correction & Rule
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
