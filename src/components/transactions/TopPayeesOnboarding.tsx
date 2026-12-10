import { useMemo, useState } from "react";
import { Check, Sparkles, X } from "lucide-react";
import { applyGroupCorrectionAndLearn } from "../../services/categorization/engine/learn";
import type { Category, Transaction } from "../../types";
import { getCategoryVisual } from "../../utils/categoryVisuals";
import { formatINR } from "../../utils/currency";

interface TopPayeesOnboardingProps {
  transactions: Transaction[];
  categories: Category[];
  onClose: () => void;
}

const QUICK_CATEGORY_IDS = ["food", "groceries", "transport", "shopping", "utilities", "healthcare"];

export function TopPayeesOnboarding({ transactions, categories, onClose }: TopPayeesOnboardingProps) {
  const [labeledKeys, setLabeledKeys] = useState<Record<string, string>>({});
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const topPayees = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        payeeName: string;
        vpa?: string;
        totalPaise: number;
        txs: Transaction[];
      }
    >();

    for (const tx of transactions) {
      if (tx.isDuplicate || tx.type !== "debit") continue;
      const key = tx.payeeKey || (tx.payeeName ?? tx.merchantName ?? tx.description).toLowerCase();
      const existing = groups.get(key) ?? {
        key,
        payeeName: tx.merchantName || tx.payeeName || tx.description.slice(0, 32),
        vpa: tx.vpa,
        totalPaise: 0,
        txs: [],
      };
      existing.totalPaise += tx.amount;
      existing.txs.push(tx);
      groups.set(key, existing);
    }

    return Array.from(groups.values())
      .sort((a, b) => b.totalPaise - a.totalPaise)
      .slice(0, 30);
  }, [transactions]);

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const quickCategories = categories.filter((c) => QUICK_CATEGORY_IDS.includes(c.id));
  const expenseCategories = categories.filter((c) => c.type === "expense");
  const labeledCount = Object.keys(labeledKeys).length;

  async function handleQuickTag(
    group: (typeof topPayees)[number],
    categoryId: string,
    markAsPersonalTransfer = false
  ) {
    setSavingKey(group.key);
    try {
      await applyGroupCorrectionAndLearn({
        transactions: group.txs,
        newCategoryId: categoryId,
        markAsPersonalTransfer,
        merchantName: group.payeeName,
        vpa: group.vpa,
      });
      setLabeledKeys((prev) => ({
        ...prev,
        [group.key]: markAsPersonalTransfer
          ? "Personal Transfer"
          : catMap.get(categoryId) ?? categoryId,
      }));
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/85 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-t-3xl border border-slate-800 bg-slate-900 shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-slate-800 p-4 sm:p-5">
          <div>
            <h3 className="flex items-center gap-2 text-base font-bold text-slate-50">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              Quick-Label Top {topPayees.length} Payees
            </h3>
            <p className="mt-0.5 text-xs text-slate-400">
              Optional shortcut · {labeledCount} of {topPayees.length} labeled in this session
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
          {topPayees.map((group) => {
            const doneLabel = labeledKeys[group.key];
            const isBusy = savingKey === group.key;

            return (
              <div
                key={group.key}
                className={`rounded-2xl border p-3.5 transition ${
                  doneLabel
                    ? "border-emerald-500/30 bg-emerald-500/5"
                    : "border-slate-800 bg-slate-950/70"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-100">{group.payeeName}</p>
                    <p className="truncate text-xs text-slate-400">
                      {group.vpa ? `${group.vpa} · ` : ""}
                      {group.txs.length} {group.txs.length === 1 ? "payment" : "payments"}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-bold text-slate-100 tabular-nums">
                    {formatINR(group.totalPaise)}
                  </span>
                </div>

                {doneLabel ? (
                  <div className="mt-2.5 flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                    <Check className="h-3.5 w-3.5" />
                    Saved as {doneLabel}
                  </div>
                ) : (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    {quickCategories.map((cat) => {
                      const { Icon } = getCategoryVisual(cat.id);
                      return (
                        <button
                          key={cat.id}
                          disabled={isBusy}
                          onClick={() => handleQuickTag(group, cat.id)}
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300 disabled:opacity-50"
                        >
                          <Icon className="h-3.5 w-3.5 text-slate-400" />
                          {cat.name.split(" ")[0]}
                        </button>
                      );
                    })}
                    <button
                      disabled={isBusy}
                      onClick={() => handleQuickTag(group, "other", true)}
                      className="min-h-[38px] rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
                    >
                      Transfer
                    </button>
                    <select
                      disabled={isBusy}
                      defaultValue=""
                      onChange={(e) => {
                        if (e.target.value) handleQuickTag(group, e.target.value);
                      }}
                      className="min-h-[38px] rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300"
                    >
                      <option value="" disabled>
                        More...
                      </option>
                      {expenseCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="flex justify-end border-t border-slate-800 p-4 pb-safe">
          <button
            onClick={onClose}
            className="min-h-[44px] rounded-xl bg-emerald-500 px-6 py-2.5 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
