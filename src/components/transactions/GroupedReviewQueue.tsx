import { useMemo, useState } from "react";
import { ArrowRightLeft, CheckCircle2, Sparkles, Users } from "lucide-react";
import {
  applyGroupCorrectionAndLearn,
  countMatchingPastTransactions,
} from "../../services/categorization/engine/learn";
import type { Category, Transaction } from "../../types";
import { formatINR } from "../../utils/currency";

interface PayeeGroup {
  key: string;
  payeeName: string;
  vpa?: string;
  sampleNarration: string;
  totalPaise: number;
  txs: Transaction[];
  suggestions: string[];
  isPeople: boolean;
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

export function GroupedReviewQueue({ transactions, categories }: GroupedReviewQueueProps) {
  const [selectedCategoryByKey, setSelectedCategoryByKey] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pendingReapply, setPendingReapply] = useState<PendingPastReapply | null>(null);

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const { merchantGroups, peopleGroups } = useMemo(() => {
    const map = new Map<string, PayeeGroup>();

    for (const tx of transactions) {
      if (tx.isDuplicate) continue;
      // Include items needing review OR untagged P2P items (where user hasn't manually confirmed)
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
        isPeople: isUntaggedPerson,
      };

      existing.totalPaise += tx.amount;
      existing.txs.push(tx);
      if (tx.suggestion && !existing.suggestions.includes(tx.suggestion)) {
        existing.suggestions.push(tx.suggestion);
      }
      if (tx.categoryId && tx.categoryId !== "other" && tx.categoryId !== "other_income" && !existing.suggestions.includes(tx.categoryId)) {
        existing.suggestions.push(tx.categoryId);
      }
      map.set(key, existing);
    }

    const allGroups = Array.from(map.values()).sort((a, b) => b.totalPaise - a.totalPaise);
    return {
      merchantGroups: allGroups.filter((g) => !g.isPeople),
      peopleGroups: allGroups.filter((g) => g.isPeople),
    };
  }, [transactions]);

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
        ? "Personal transfer"
        : catMap.get(categoryId)?.name ?? categoryId;

      setStatusMessage(
        `Applied "${label}" to ${res.updatedCount} row(s) for ${group.payeeName} and saved rule.`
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
        `Re-applied to ${target.pastTxIds.length} matching past transaction(s) for ${target.payeeName}.`
      );
      setPendingReapply(null);
    } finally {
      setBusyKey(null);
    }
  }

  const totalPendingCount = merchantGroups.length + peopleGroups.length;

  function renderCard(group: PayeeGroup) {
    const pickedCategory =
      selectedCategoryByKey[group.key] ??
      group.suggestions[0] ??
      (group.txs[0]?.type === "credit" ? "other_income" : "other");
    const isBusy = busyKey === group.key;
    const chips = group.suggestions.slice(0, 2);

    return (
      <div
        key={group.key}
        className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-3"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h4 className="truncate text-sm font-semibold text-slate-50">{group.payeeName}</h4>
            <p className="truncate text-xs text-slate-400">
              {group.vpa ? `${group.vpa} · ` : ""}
              {group.txs.length} {group.txs.length === 1 ? "row" : "rows"}
            </p>
          </div>
          <span className="shrink-0 text-base font-bold text-slate-100">
            {formatINR(group.totalPaise)}
          </span>
        </div>

        <p className="truncate rounded-xl bg-slate-950/70 px-3 py-2 text-[11px] text-slate-400">
          {group.sampleNarration}
        </p>

        {/* Suggestion chips */}
        {chips.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1 text-[11px] text-slate-400">
              <Sparkles className="h-3 w-3 text-purple-400" />
              Suggested:
            </span>
            {chips.map((catId) => (
              <button
                key={catId}
                disabled={isBusy}
                onClick={() => handleApplyGroup(group, catId)}
                className="min-h-[38px] rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
              >
                {catMap.get(catId)?.name ?? catId} ({group.txs.length})
              </button>
            ))}
          </div>
        )}

        {/* Category Picker + Apply to All */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <select
            value={pickedCategory}
            onChange={(e) =>
              setSelectedCategoryByKey((prev) => ({ ...prev, [group.key]: e.target.value }))
            }
            aria-label={`Select category for ${group.payeeName}`}
            className="min-h-[40px] flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100"
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.type})
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2">
            <button
              disabled={isBusy}
              onClick={() => handleApplyGroup(group, pickedCategory)}
              className="min-h-[40px] flex-1 rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50 sm:flex-initial"
            >
              Apply to all {group.txs.length}
            </button>
            {group.isPeople && (
              <button
                disabled={isBusy}
                onClick={() => handleApplyGroup(group, "other", true)}
                className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-sky-500/40 bg-sky-500/15 px-3 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
              >
                <ArrowRightLeft className="h-3.5 w-3.5" />
                Personal Transfer
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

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
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-400" />
          <h3 className="mt-2 text-base font-semibold text-slate-100">Review queue is clear</h3>
          <p className="mt-1 text-xs text-slate-400">
            All payees are categorized. New uncertain payees from future imports will appear here grouped by payee.
          </p>
        </div>
      ) : (
        <>
          {merchantGroups.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-200">
                  Merchants & Payees Needing Review ({merchantGroups.length})
                </h3>
                <span className="text-xs text-slate-400">Sorted by highest spend</span>
              </div>
              <div className="grid gap-3 md:grid-cols-2">{merchantGroups.map(renderCard)}</div>
            </div>
          )}

          {peopleGroups.length > 0 && (
            <div className="space-y-3">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-sky-400" />
                <h3 className="text-sm font-semibold text-slate-200">
                  People (P2P Transfers — Tag Once) ({peopleGroups.length})
                </h3>
              </div>
              <div className="grid gap-3 md:grid-cols-2">{peopleGroups.map(renderCard)}</div>
            </div>
          )}
        </>
      )}

      {/* Sticky Confirm Bar for Re-applying to Past Transactions */}
      {pendingReapply && (
        <div className="sticky bottom-20 z-30 flex flex-col justify-between gap-3 rounded-2xl border border-emerald-500/40 bg-slate-900/95 p-4 shadow-2xl backdrop-blur-md sm:flex-row sm:items-center lg:bottom-4">
          <p className="text-xs text-slate-200">
            Found <strong>{pendingReapply.pastTxIds.length}</strong> matching past transaction(s) for{" "}
            <strong>{pendingReapply.payeeName}</strong>. Re-apply this category to past history?
          </p>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPendingReapply(null)}
              className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
            >
              Skip
            </button>
            <button
              onClick={handleConfirmReapplyPast}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Re-apply to {pendingReapply.pastTxIds.length} Past Rows
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
