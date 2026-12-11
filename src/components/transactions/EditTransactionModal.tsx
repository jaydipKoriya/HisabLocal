import { useEffect, useState } from "react";
import { format, isValid, parse, startOfDay } from "date-fns";
import { ChevronDown, ChevronUp, Lock, Trash2, X } from "lucide-react";
import { learnFromUserCorrection } from "../../services/categorization/categoryEngine";
import {
  deleteTransactionWithSnapshot,
  updateManualOrImportedTransaction,
} from "../../services/manual/manualTransactionService";
import { useAppStore } from "../../stores/appStore";
import type { BankAccount, Category, Transaction } from "../../types";
import { formatINR, rupeesToPaise } from "../../utils/currency";
import { formatDateShort } from "../../utils/dates";
import { CategoryPickerGrid } from "../common/CategoryBadge";

interface EditTransactionModalProps {
  transaction: Transaction | null;
  accounts: BankAccount[];
  categories: Category[];
  onClose: () => void;
  onSaved?: (message: string) => void;
}

export function EditTransactionModal({
  transaction,
  accounts,
  categories,
  onClose,
  onSaved,
}: EditTransactionModalProps) {
  const { showUndoToast } = useAppStore();

  const isManual = transaction?.source === "manual";
  const [entryType, setEntryType] = useState<"expense" | "income">("expense");
  const [amountStr, setAmountStr] = useState("");
  const [dateStr, setDateStr] = useState("");
  const [accountId, setAccountId] = useState("");
  const [editCategoryId, setEditCategoryId] = useState("other");
  const [editCatTab, setEditCatTab] = useState<"expense" | "income">("expense");
  const [editMerchantName, setEditMerchantName] = useState("");
  const [editPattern, setEditPattern] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [reclassifyHistory, setReclassifyHistory] = useState(true);
  const [showAdvancedRule, setShowAdvancedRule] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!transaction) return;
    const catId = transaction.categoryId ?? (transaction.type === "credit" ? "other_income" : "other");
    const catObj = categories.find((c) => c.id === catId);
    setEntryType(transaction.type === "credit" || transaction.type === "refund" ? "income" : "expense");
    const rupees = transaction.amount / 100;
    setAmountStr(Number.isInteger(rupees) ? String(rupees) : rupees.toFixed(2));
    setDateStr(format(new Date(transaction.transactionDate), "yyyy-MM-dd"));
    setAccountId(transaction.accountId);
    setEditCategoryId(catId);
    setEditCatTab(
      catObj?.type ?? (transaction.type === "credit" || transaction.type === "refund" ? "income" : "expense")
    );
    setEditMerchantName(transaction.merchantName || transaction.payeeName || transaction.note || "");
    setEditPattern(
      (transaction.merchantName || transaction.payeeName || transaction.description)
        .toUpperCase()
        .slice(0, 40)
    );
    setTagsInput((transaction.tags ?? []).join(", "));
    setReclassifyHistory(true);
    setShowAdvancedRule(false);
    setConfirmDelete(false);
  }, [transaction, categories]);

  if (!transaction) return null;

  const parsedTags = tagsInput
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);

  async function handleSave() {
    if (!transaction) return;
    const catLabel = categories.find((c) => c.id === editCategoryId)?.name ?? editCategoryId;

    if (isManual) {
      const amountPaise = rupeesToPaise(amountStr);
      if (amountPaise <= 0) return;
      const parsedDate = parse(dateStr, "yyyy-MM-dd", new Date());
      const dateMs = isValid(parsedDate)
        ? startOfDay(parsedDate).getTime()
        : transaction.transactionDate;

      await updateManualOrImportedTransaction(transaction.id, {
        amountPaise,
        entryType,
        categoryId: editCategoryId,
        transactionDate: dateMs,
        accountId,
        merchantOrNote: editMerchantName,
        tags: parsedTags,
      });
      onClose();
      onSaved?.(`Updated manual entry (${catLabel}).`);
      return;
    }

    // Imported transaction: category, note, tags, and learning rule
    await updateManualOrImportedTransaction(transaction.id, {
      categoryId: editCategoryId,
      merchantOrNote: editMerchantName,
      tags: parsedTags,
    });

    const res = await learnFromUserCorrection({
      transaction,
      newCategoryId: editCategoryId,
      merchantName: editMerchantName,
      merchantPattern: editPattern,
      reclassifyMatching: reclassifyHistory,
    });

    onClose();
    onSaved?.(
      res.reclassifiedCount > 0
        ? `Saved "${catLabel}" and updated ${res.reclassifiedCount} matching past payment(s).`
        : `Saved "${catLabel}" for ${editMerchantName || "this merchant"}.`
    );
  }

  async function handleDelete() {
    if (!transaction) return;
    const snapshot = await deleteTransactionWithSnapshot(transaction.id);
    onClose();
    if (snapshot) {
      const restoredCount = snapshot.restoredManualIds.length;
      const msg =
        restoredCount > 0
          ? `Deleted transaction and restored ${restoredCount} linked manual entry.`
          : `Deleted "${transaction.merchantName || transaction.description.slice(0, 24)}".`;
      showUndoToast(msg, snapshot);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-t-3xl border border-slate-800 bg-slate-900 shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-slate-800 p-4 sm:p-5">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold text-slate-50">Edit Transaction</h3>
              <span
                className={`rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase ${
                  isManual
                    ? "bg-emerald-500/15 text-emerald-300"
                    : "bg-slate-800 text-slate-300"
                }`}
              >
                {isManual ? "Manual" : "Imported"}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              {formatINR(transaction.amount)} · {transaction.paymentMode ?? "Payment"} ·{" "}
              {formatDateShort(transaction.transactionDate)}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {!isManual && (
            <div className="flex items-start gap-2 rounded-xl border border-slate-800/80 bg-slate-950/80 p-3 text-xs text-slate-400">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" />
              <div className="min-w-0">
                <p className="break-all text-slate-300">{transaction.description}</p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Imported date, amount, and reference are locked. Edit category, note, or tags below.
                </p>
              </div>
            </div>
          )}

          {isManual && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-400">Amount (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-sm text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-400">Type</label>
                <select
                  value={entryType}
                  onChange={(e) => {
                    const next = e.target.value as "expense" | "income";
                    setEntryType(next);
                    setEditCatTab(next);
                  }}
                  className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-sm text-slate-100"
                >
                  <option value="expense">Expense</option>
                  <option value="income">Income</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-400">Date</label>
                <input
                  type="date"
                  value={dateStr}
                  onChange={(e) => setDateStr(e.target.value)}
                  className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-400">Account</label>
                <select
                  value={accountId}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.bankName} · {a.accountName}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300">
              {isManual ? "Merchant / Note" : "Merchant / Payee Name"}
            </label>
            <input
              type="text"
              value={editMerchantName}
              onChange={(e) => setEditMerchantName(e.target.value)}
              placeholder="e.g. Rajesh Medical Store"
              className="mt-1.5 min-h-[42px] w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300">Tags (comma-separated)</label>
            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="e.g. reimbursed, work, trip"
              className="mt-1.5 min-h-[40px] w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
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

          {!isManual && (
            <>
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
                      {transaction.vpa
                        ? `Also matches UPI ID: ${transaction.vpa}`
                        : "Matches transactions containing this text."}
                    </p>
                  </div>
                )}
              </div>
            </>
          )}

          {/* Delete Section */}
          <div className="border-t border-slate-800 pt-3">
            {confirmDelete ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2">
                <span className="text-xs text-rose-200">Delete this transaction?</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-200"
                  >
                    Keep
                  </button>
                  <button
                    type="button"
                    onClick={handleDelete}
                    className="rounded-lg bg-rose-500 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-400"
                  >
                    Yes, Delete
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete transaction
              </button>
            )}
          </div>
        </div>

        <div className="flex gap-2 border-t border-slate-800 p-4 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] flex-1 rounded-xl border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="min-h-[44px] flex-[2] rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
          >
            Save Changes
          </button>
        </div>
      </div>
    </div>
  );
}
