import { useMemo, useState } from "react";
import {
  ArrowRightLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  EyeOff,
  LayoutGrid,
  ListChecks,
  Sparkles,
  Users,
} from "lucide-react";
import {
  AMBIGUITY_REASON_LABELS,
} from "../../services/categorization/engine/ambiguity";
import {
  applyGroupCorrectionAndLearn,
  countMatchingPastTransactions,
} from "../../services/categorization/engine/learn";
import type { AmbiguityReason, Category, Transaction } from "../../types";
import { getCategoryVisual } from "../../utils/categoryVisuals";
import { formatINR } from "../../utils/currency";
import { formatDateShort } from "../../utils/dates";
import { CategoryPickerGrid } from "../common/CategoryBadge";

interface PayeeGroup {
  key: string;
  payeeName: string;
  vpa?: string;
  sampleNarration: string;
  totalPaise: number;
  txs: Transaction[];
  suggestions: string[];
  ambiguityReason?: AmbiguityReason;
  isPeople: boolean;
  recurrenceHint?: string;
}

interface PendingPastReapply {
  groupKey: string;
  payeeName: string;
  newCategoryId: string;
  markAsPersonalTransfer?: boolean;
  pastTxIds: string[];
}

interface GroupedReviewQueueProps {
  transactions: Transaction[];
  categories: Category[];
}

const POPULAR_EXPENSE_IDS = ["food", "groceries", "transport", "shopping", "utilities", "healthcare"];

function computeGroupRecurrenceHint(txs: Transaction[]): string | undefined {
  if (txs.length < 2) return undefined;
  const sorted = [...txs].sort((a, b) => a.transactionDate - b.transactionDate);
  const amounts = sorted.map((t) => t.amount);
  const avg = amounts.reduce((s, a) => s + a, 0) / amounts.length;
  if (avg <= 0) return undefined;

  const stableAmount = amounts.every((a) => Math.abs(a - avg) / avg <= 0.05);
  if (!stableAmount) return undefined;

  const dayMs = 86_400_000;
  let monthlyGaps = 0;
  for (let i = 1; i < sorted.length; i++) {
    const gapDays = (sorted[i].transactionDate - sorted[i - 1].transactionDate) / dayMs;
    if (gapDays >= 25 && gapDays <= 35) monthlyGaps++;
  }
  if (monthlyGaps >= 1) {
    return `Repeats monthly · ~${formatINR(Math.round(avg), true)}`;
  }
  return undefined;
}

export function GroupedReviewQueue({ transactions, categories }: GroupedReviewQueueProps) {
  const [selectedCategoryByKey, setSelectedCategoryByKey] = useState<Record<string, string>>({});
  const [dismissedKeys, setDismissedKeys] = useState<Record<string, boolean>>({});
  const [expandedAllCats, setExpandedAllCats] = useState<Record<string, boolean>>({});
  const [expandedDetails, setExpandedDetails] = useState<Record<string, boolean>>({});
  const [viewMode, setViewMode] = useState<"focus" | "list">("focus");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pendingReapply, setPendingReapply] = useState<PendingPastReapply | null>(null);

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const { merchantGroups, peopleGroups, skippedCount } = useMemo(() => {
    const map = new Map<string, PayeeGroup>();

    for (const tx of transactions) {
      if (tx.isDuplicate) continue;
      const isUntaggedPerson = Boolean(tx.isP2P && tx.classificationSource !== "manual");
      if (!tx.needsReview && !isUntaggedPerson) continue;

      const key =
        tx.payeeKey ||
        (tx.vpa ? `${tx.vpa}|${tx.note ?? ""}` : tx.payeeName ?? tx.merchantName ?? tx.description).toLowerCase();

      const existing = map.get(key) ?? {
        key,
        payeeName: tx.merchantName || tx.payeeName || tx.description.slice(0, 34),
        vpa: tx.vpa,
        sampleNarration: tx.description,
        totalPaise: 0,
        txs: [],
        suggestions: [],
        ambiguityReason: tx.ambiguityReason,
        isPeople: isUntaggedPerson,
      };

      existing.totalPaise += tx.amount;
      existing.txs.push(tx);
      if (tx.ambiguityReason && !existing.ambiguityReason) {
        existing.ambiguityReason = tx.ambiguityReason;
      }
      if (tx.suggestion && !existing.suggestions.includes(tx.suggestion)) {
        existing.suggestions.push(tx.suggestion);
      }
      for (const alt of tx.alternatives ?? []) {
        if (alt && !existing.suggestions.includes(alt)) {
          existing.suggestions.push(alt);
        }
      }
      if (
        tx.categoryId &&
        tx.categoryId !== "other" &&
        tx.categoryId !== "other_income" &&
        !existing.suggestions.includes(tx.categoryId)
      ) {
        existing.suggestions.push(tx.categoryId);
      }
      map.set(key, existing);
    }

    const allGroups = Array.from(map.values())
      .map((g) => ({
        ...g,
        recurrenceHint: computeGroupRecurrenceHint(g.txs),
      }))
      .sort((a, b) => b.totalPaise - a.totalPaise);

    const visibleGroups = allGroups.filter((g) => !dismissedKeys[g.key]);
    return {
      merchantGroups: visibleGroups.filter((g) => !g.isPeople),
      peopleGroups: visibleGroups.filter((g) => g.isPeople),
      skippedCount: allGroups.length - visibleGroups.length,
    };
  }, [transactions, dismissedKeys]);

  async function handleApplyGroup(
    group: PayeeGroup,
    categoryId: string,
    markAsPersonalTransfer = false
  ) {
    setBusyKey(group.key);
    setPendingReapply(null);
    try {
      const res = await applyGroupCorrectionAndLearn({
        transactions: group.txs,
        newCategoryId: categoryId,
        markAsPersonalTransfer,
        merchantName: group.payeeName,
        vpa: group.vpa,
      });

      const pastMatches = await countMatchingPastTransactions({
        excludeIds: group.txs.map((t) => t.id),
        vpa: group.vpa,
        payeePattern: group.payeeName,
      });

      const label = markAsPersonalTransfer
        ? "Personal Transfer"
        : catMap.get(categoryId)?.name ?? categoryId;

      setStatusMessage(
        `Saved "${label}" for ${group.payeeName} (${res.updatedCount} ${res.updatedCount === 1 ? "payment" : "payments"}).`
      );

      if (pastMatches.length > 0) {
        setPendingReapply({
          groupKey: group.key,
          payeeName: group.payeeName,
          newCategoryId: categoryId,
          markAsPersonalTransfer,
          pastTxIds: pastMatches.map((m) => m.id),
        });
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function handleConfirmReapplyPast() {
    if (!pendingReapply) return;
    const target = pendingReapply;
    setBusyKey(target.groupKey);
    try {
      const { db } = await import("../../database/db");
      const now = Date.now();
      for (const id of target.pastTxIds) {
        if (target.markAsPersonalTransfer) {
          await db.transactions.update(id, {
            type: "transfer",
            isTransfer: true,
            categoryId: "other",
            classificationSource: "manual",
            confidence: 1,
            needsReview: false,
            updatedAt: now,
          });
        } else {
          await db.transactions.update(id, {
            categoryId: target.newCategoryId,
            classificationSource: "rule",
            confidence: 1,
            needsReview: false,
            updatedAt: now,
          });
        }
      }
      setStatusMessage(
        `Updated ${target.pastTxIds.length} past payment(s) for ${target.payeeName}.`
      );
      setPendingReapply(null);
    } finally {
      setBusyKey(null);
    }
  }

  function renderCard(group: PayeeGroup, isFocused = false) {
    const isCredit = group.txs[0]?.type === "credit";
    const defaultCategory =
      group.suggestions[0] ?? (isCredit ? "other_income" : "food");
    const pickedCategory = selectedCategoryByKey[group.key] ?? defaultCategory;
    const isBusy = busyKey === group.key;
    const suggestions = group.suggestions.slice(0, 2);

    const quickIds = Array.from(
      new Set([
        ...suggestions,
        ...(isCredit ? ["salary", "freelance", "refund", "other_income"] : POPULAR_EXPENSE_IDS),
      ])
    ).slice(0, 6);

    const showAllCats = Boolean(expandedAllCats[group.key]);
    const showDetails = Boolean(expandedDetails[group.key]);
    const pickedCatName = catMap.get(pickedCategory)?.name ?? pickedCategory;

    return (
      <div
        key={group.key}
        className={`rounded-2xl border bg-slate-900/80 p-4 sm:p-5 space-y-4 transition ${
          isFocused ? "border-emerald-500/30 shadow-xl shadow-slate-950/50" : "border-slate-800"
        }`}
      >
        {/* Header: Payee + Total Spend */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="truncate text-base font-bold text-slate-50">{group.payeeName}</h4>
              {group.isPeople && (
                <span className="rounded-md bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                  Person
                </span>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-slate-400">
              {group.vpa ? `${group.vpa} · ` : ""}
              {group.txs.length} {group.txs.length === 1 ? "payment" : "payments"}
            </p>
          </div>
          <div className="text-right shrink-0">
            <span className="block text-lg font-bold text-slate-50 tabular-nums">
              {formatINR(group.totalPaise)}
            </span>
            {group.txs.length > 1 && (
              <span className="text-[11px] text-slate-400 tabular-nums">
                avg {formatINR(Math.round(group.totalPaise / group.txs.length))}
              </span>
            )}
          </div>
        </div>

        {/* Recurrence or Suggestion Hint */}
        <div className="flex flex-wrap items-center gap-2">
          {suggestions[0] && (
            <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/15 px-2.5 py-1 text-[11px] font-medium text-purple-200">
              <Sparkles className="h-3 w-3 text-purple-300" />
              Best match: {catMap.get(suggestions[0])?.name ?? suggestions[0]}
            </span>
          )}
          {group.recurrenceHint && (
            <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200">
              <CalendarClock className="h-3 w-3" />
              {group.recurrenceHint}
            </span>
          )}
          {group.ambiguityReason && (
            <span className="inline-flex items-center rounded-full border border-slate-700/80 bg-slate-950/80 px-2.5 py-1 text-[11px] text-slate-300">
              Why asked: {AMBIGUITY_REASON_LABELS[group.ambiguityReason]}
            </span>
          )}
        </div>

        {/* Quick Category Chips */}
        <div className="space-y-2">
          <p className="text-xs font-medium text-slate-400">Choose category</p>
          <div className="flex flex-wrap gap-2">
            {quickIds.map((catId) => {
              const cat = catMap.get(catId);
              if (!cat) return null;
              const { Icon, badgeClass } = getCategoryVisual(catId);
              const selected = pickedCategory === catId;
              const isSuggested = suggestions.includes(catId);
              return (
                <button
                  key={catId}
                  type="button"
                  disabled={isBusy}
                  onClick={() =>
                    setSelectedCategoryByKey((prev) => ({ ...prev, [group.key]: catId }))
                  }
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                    selected
                      ? "border-emerald-400 bg-emerald-500/20 text-emerald-100 ring-1 ring-emerald-400/40"
                      : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700 hover:bg-slate-900"
                  }`}
                >
                  <span className={`flex h-5 w-5 items-center justify-center rounded-md border ${badgeClass}`}>
                    <Icon className="h-3 w-3" />
                  </span>
                  <span>{cat.name}</span>
                  {isSuggested && !selected && (
                    <Sparkles className="h-3 w-3 text-purple-300" />
                  )}
                  {selected && <Check className="h-3.5 w-3.5 text-emerald-400" />}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() =>
                setExpandedAllCats((prev) => ({ ...prev, [group.key]: !showAllCats }))
              }
              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              {showAllCats ? "Fewer" : "More categories"}
              {showAllCats ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>

          {showAllCats && (
            <div className="pt-2">
              <CategoryPickerGrid
                categories={categories}
                selectedId={pickedCategory}
                onSelect={(catId) => {
                  setSelectedCategoryByKey((prev) => ({ ...prev, [group.key]: catId }));
                  setExpandedAllCats((prev) => ({ ...prev, [group.key]: false }));
                }}
                filterType={isCredit ? "income" : "expense"}
              />
            </div>
          )}
        </div>

        {/* Collapsible Bank Text & Individual Transactions */}
        <div>
          <button
            type="button"
            onClick={() =>
              setExpandedDetails((prev) => ({ ...prev, [group.key]: !showDetails }))
            }
            className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
          >
            {showDetails ? "Hide payment details" : `View bank text & ${group.txs.length} payment(s)`}
            {showDetails ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {showDetails && (
            <div className="mt-2 space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs">
              <p className="break-all font-mono text-[11px] text-slate-400">
                {group.sampleNarration}
              </p>
              <div className="max-h-36 space-y-1.5 overflow-y-auto border-t border-slate-800/80 pt-2">
                {group.txs.map((t) => (
                  <div key={t.id} className="flex items-center justify-between text-slate-300">
                    <span>{formatDateShort(t.transactionDate)}</span>
                    <span className="font-medium tabular-nums">{formatINR(t.amount)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Action Bar */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => handleApplyGroup(group, pickedCategory)}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
          >
            <Check className="h-4 w-4" />
            <span>
              Confirm {pickedCatName}
              {group.txs.length > 1 ? ` (${group.txs.length})` : ""}
            </span>
          </button>

          {group.isPeople && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleApplyGroup(group, "other", true)}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3.5 py-2.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
            >
              <ArrowRightLeft className="h-3.5 w-3.5" />
              Personal Transfer
            </button>
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={() => setDismissedKeys((prev) => ({ ...prev, [group.key]: true }))}
            title="Skip for now"
            className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs font-medium text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <EyeOff className="h-3.5 w-3.5" />
            <span>Skip</span>
          </button>
        </div>
      </div>
    );
  }

  const allPending = [...merchantGroups, ...peopleGroups];
  const totalPendingCount = allPending.length;

  return (
    <div className="space-y-5 pb-16">
      {statusMessage && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{statusMessage}</span>
        </div>
      )}

      {totalPendingCount === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center">
          <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-400" />
          <h3 className="mt-3 text-base font-semibold text-slate-100">
            {skippedCount > 0 ? "All remaining payees skipped" : "All caught up!"}
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            {skippedCount > 0
              ? `You skipped ${skippedCount} payee(s) for now. Skipped items stay visible in All Activity.`
              : "Every payee has been categorized. Unclear payees from future imports will appear here."}
          </p>
          {skippedCount > 0 && (
            <button
              onClick={() => setDismissedKeys({})}
              className="mt-4 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              Show {skippedCount} skipped payee(s)
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Controls Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/60 px-4 py-3">
            <div>
              <p className="text-xs font-semibold text-slate-100">
                {totalPendingCount} {totalPendingCount === 1 ? "payee" : "payees"} left to check
              </p>
              <p className="text-[11px] text-slate-400">
                Sorted by highest total spend · Confirming teaches future imports
              </p>
            </div>
            <div className="flex items-center gap-2">
              {skippedCount > 0 && (
                <button
                  onClick={() => setDismissedKeys({})}
                  className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                >
                  Restore skipped ({skippedCount})
                </button>
              )}
              <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-1">
                <button
                  type="button"
                  onClick={() => setViewMode("focus")}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    viewMode === "focus"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <ListChecks className="h-3.5 w-3.5" />
                  One by One
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("list")}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    viewMode === "list"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  All ({totalPendingCount})
                </button>
              </div>
            </div>
          </div>

          {viewMode === "focus" ? (
            <div className="mx-auto max-w-xl space-y-3">
              {renderCard(allPending[0], true)}
              {totalPendingCount > 1 && (
                <p className="text-center text-xs text-slate-500">
                  Next up: {allPending[1].payeeName} ({formatINR(allPending[1].totalPaise)}) ·{" "}
                  {totalPendingCount - 1} more after this
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-6">
              {merchantGroups.length > 0 && (
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-slate-200">
                    Merchants & Payees ({merchantGroups.length})
                  </h3>
                  <div className="grid gap-4 md:grid-cols-2">
                    {merchantGroups.map((g) => renderCard(g))}
                  </div>
                </div>
              )}

              {peopleGroups.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-sky-400" />
                    <h3 className="text-sm font-semibold text-slate-200">
                      People & Personal Transfers ({peopleGroups.length})
                    </h3>
                  </div>
                  <div className="grid gap-4 md:grid-cols-2">
                    {peopleGroups.map((g) => renderCard(g))}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Sticky Confirm Bar for Re-applying to Past Transactions */}
      {pendingReapply && (
        <div className="sticky bottom-24 z-30 flex flex-col justify-between gap-3 rounded-2xl border border-emerald-500/40 bg-slate-900/95 p-4 shadow-2xl backdrop-blur-md sm:flex-row sm:items-center lg:bottom-4">
          <p className="text-xs text-slate-200">
            Found <strong>{pendingReapply.pastTxIds.length}</strong> earlier payment(s) to{" "}
            <strong>{pendingReapply.payeeName}</strong>. Apply this same category to them too?
          </p>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPendingReapply(null)}
              className="min-h-[38px] rounded-xl border border-slate-700 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
            >
              No thanks
            </button>
            <button
              onClick={handleConfirmReapplyPast}
              className="min-h-[38px] rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Update {pendingReapply.pastTxIds.length} Past Rows
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
