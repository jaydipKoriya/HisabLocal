import { useEffect, useMemo, useState } from "react";
import { addDays, format, isValid, parse, startOfDay } from "date-fns";
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronDown,
  ChevronUp,
  Delete,
  Repeat,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import { settingsRepo } from "../../database/repositories";
import { parseQuickEntry } from "../../services/manual/quickTextParser";
import {
  findDuplicateManualEntry,
  getCategoriesOrderedByUsage,
  saveManualTransaction,
  suggestCategoryForManualEntry,
} from "../../services/manual/manualTransactionService";
import type { BankAccount, Category, Transaction } from "../../types";
import { getCategoryVisual } from "../../utils/categoryVisuals";
import { formatINR, rupeesToPaise } from "../../utils/currency";
import { formatDateShort } from "../../utils/dates";
import { CategoryPickerGrid } from "../common/CategoryBadge";

interface ManualEntryModalProps {
  open: boolean;
  onClose: () => void;
  accounts: BankAccount[];
  categories: Category[];
  transactions: Transaction[];
  onSaved?: (tx: Transaction) => void;
}

const NUMPAD_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "DEL"];

export function ManualEntryModal({
  open,
  onClose,
  accounts,
  categories,
  transactions,
  onSaved,
}: ManualEntryModalProps) {
  const [amountStr, setAmountStr] = useState("");
  const [entryType, setEntryType] = useState<"expense" | "income">("expense");
  const [selectedCategoryId, setSelectedCategoryId] = useState("");
  const [categoryTouchedByUser, setCategoryTouchedByUser] = useState(false);
  const [suggestedCategoryId, setSuggestedCategoryId] = useState<string | undefined>(undefined);
  const [dateStr, setDateStr] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [accountId, setAccountId] = useState("");
  const [merchantOrNote, setMerchantOrNote] = useState("");
  const [alwaysCreateRule, setAlwaysCreateRule] = useState(true);
  const [isRecurring, setIsRecurring] = useState(false);
  const [showMoreOptions, setShowMoreOptions] = useState(false);
  const [showAllCategories, setShowAllCategories] = useState(false);
  const [showNumpad, setShowNumpad] = useState(true);

  const [quickText, setQuickText] = useState("");
  const [quickPreviewNote, setQuickPreviewNote] = useState<string | null>(null);
  const [duplicateWarningTx, setDuplicateWarningTx] = useState<Transaction | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const orderedCategories = useMemo(
    () => getCategoriesOrderedByUsage(categories, transactions, entryType),
    [categories, transactions, entryType]
  );

  const merchantSuggestions = useMemo(() => {
    const counts = new Map<string, number>();
    for (const tx of transactions) {
      if (tx.isDuplicate || tx.mergedIntoId) continue;
      const label = (tx.merchantName || tx.payeeName || tx.note || "").trim();
      if (label.length < 2) continue;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 40)
      .map(([name]) => name);
  }, [transactions]);

  // Reset form when opened and restore last used account
  useEffect(() => {
    if (!open) return;
    setAmountStr("");
    setEntryType("expense");
    setCategoryTouchedByUser(false);
    setSuggestedCategoryId(undefined);
    setDateStr(format(new Date(), "yyyy-MM-dd"));
    setMerchantOrNote("");
    setAlwaysCreateRule(true);
    setIsRecurring(false);
    setShowMoreOptions(false);
    setShowAllCategories(false);
    setQuickText("");
    setQuickPreviewNote(null);
    setDuplicateWarningTx(null);
    setErrorMsg(null);

    settingsRepo.getValue<string>("lastUsedAccountId", "").then((lastId) => {
      if (lastId && accounts.some((a) => a.id === lastId)) {
        setAccountId(lastId);
      } else if (accounts.length > 0) {
        setAccountId(accounts[0].id);
      } else {
        setAccountId("__cash__");
      }
    });
  }, [open, accounts]);

  // Default selected category to engine suggestion or most recent/frequent category
  useEffect(() => {
    if (!open) return;
    if (!categoryTouchedByUser) {
      const fallback = orderedCategories[0]?.id ?? (entryType === "income" ? "other_income" : "food");
      setSelectedCategoryId(suggestedCategoryId ?? fallback);
    }
  }, [open, entryType, orderedCategories, suggestedCategoryId, categoryTouchedByUser]);

  // Run fast deterministic + kNN categorization as merchant/note changes
  useEffect(() => {
    if (!open) return;
    const trimmed = merchantOrNote.trim();
    if (!trimmed) {
      setSuggestedCategoryId(undefined);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      const currentPaise = rupeesToPaise(amountStr);
      const res = await suggestCategoryForManualEntry({
        merchantOrNote: trimmed,
        amountPaise: currentPaise,
        direction: entryType === "income" ? "credit" : "debit",
      });
      if (!cancelled) {
        setSuggestedCategoryId(res.suggestedCategoryId);
      }
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, merchantOrNote, amountStr, entryType]);

  if (!open) return null;

  const parsedDate = parse(dateStr, "yyyy-MM-dd", new Date());
  const dateMs = isValid(parsedDate) ? startOfDay(parsedDate).getTime() : startOfDay(new Date()).getTime();
  const futureLimitMs = startOfDay(addDays(new Date(), 1)).getTime();
  const isFutureWarning = dateMs > futureLimitMs;

  const amountPaise = rupeesToPaise(amountStr);
  const cashAccount = accounts.find((a) => a.accountType === "cash");

  function handleAmountInputChange(raw: string) {
    const cleaned = raw.replace(/[^0-9.]/g, "");
    const parts = cleaned.split(".");
    if (parts.length > 2) return;
    if (parts[1] && parts[1].length > 2) return;
    setAmountStr(cleaned);
    setDuplicateWarningTx(null);
    setErrorMsg(null);
  }

  function handleNumpadTap(key: string) {
    if (key === "DEL") {
      setAmountStr((prev) => prev.slice(0, -1));
      setDuplicateWarningTx(null);
      return;
    }
    if (key === ".") {
      if (amountStr.includes(".")) return;
      setAmountStr((prev) => (prev === "" ? "0." : `${prev}.`));
      return;
    }
    const parts = amountStr.split(".");
    if (parts[1] && parts[1].length >= 2) return;
    if (amountStr === "0") {
      setAmountStr(key);
    } else {
      setAmountStr((prev) => `${prev}${key}`);
    }
    setDuplicateWarningTx(null);
    setErrorMsg(null);
  }

  async function handleApplyQuickText() {
    if (!quickText.trim()) return;
    const parsed = parseQuickEntry(quickText);
    if (parsed.amountPaise && parsed.amountPaise > 0) {
      const rupees = parsed.amountPaise / 100;
      setAmountStr(Number.isInteger(rupees) ? String(rupees) : rupees.toFixed(2));
    }
    setEntryType(parsed.type);
    setDateStr(format(new Date(parsed.transactionDate), "yyyy-MM-dd"));
    setMerchantOrNote(parsed.merchantOrNote);
    setCategoryTouchedByUser(false);
    setDuplicateWarningTx(null);
    setErrorMsg(null);

    if (parsed.merchantOrNote) {
      const res = await suggestCategoryForManualEntry({
        merchantOrNote: parsed.merchantOrNote,
        amountPaise: parsed.amountPaise ?? 0,
        direction: parsed.type === "income" ? "credit" : "debit",
      });
      if (res.suggestedCategoryId) {
        setSuggestedCategoryId(res.suggestedCategoryId);
        setSelectedCategoryId(res.suggestedCategoryId);
      }
    }

    setQuickPreviewNote(
      `Preview applied: ${parsed.type === "income" ? "Income" : "Expense"} · ${
        parsed.amountPaise ? formatINR(parsed.amountPaise, true) : "Enter amount"
      } · ${formatDateShort(parsed.transactionDate)}${
        parsed.merchantOrNote ? ` · "${parsed.merchantOrNote}"` : ""
      }`
    );
  }

  async function handleSubmit(forceIgnoreDuplicate = false) {
    if (amountPaise <= 0) {
      setErrorMsg("Enter an amount greater than ₹0.");
      return;
    }

    if (!forceIgnoreDuplicate) {
      const dup = await findDuplicateManualEntry({
        amountPaise,
        transactionDate: dateMs,
        merchantOrNote,
        entryType,
      });
      if (dup) {
        setDuplicateWarningTx(dup);
        return;
      }
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const catId =
        selectedCategoryId || orderedCategories[0]?.id || (entryType === "income" ? "other_income" : "other");
      const saved = await saveManualTransaction({
        amountPaise,
        entryType,
        categoryId: catId,
        transactionDate: dateMs,
        accountId: accountId || "__cash__",
        merchantOrNote,
        alwaysCreateRule: Boolean(merchantOrNote.trim()) && alwaysCreateRule,
        isRecurring,
      });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save transaction.");
    } finally {
      setSaving(false);
    }
  }

  const quickChips = orderedCategories.slice(0, 6);
  const selectedCatObj = categories.find((c) => c.id === selectedCategoryId);
  const chipsToShow =
    selectedCatObj && !quickChips.some((c) => c.id === selectedCatObj.id)
      ? [selectedCatObj, ...quickChips.slice(0, 5)]
      : quickChips;

  const filteredSuggestions = merchantOrNote.trim()
    ? merchantSuggestions
        .filter((s) => s.toLowerCase().includes(merchantOrNote.trim().toLowerCase()))
        .slice(0, 4)
    : [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add Transaction"
        className="flex max-h-[94vh] w-full max-w-md flex-col rounded-t-3xl border border-slate-800 bg-slate-900 shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3.5">
          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-950 p-1">
            {(["expense", "income"] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => {
                  setEntryType(t);
                  setCategoryTouchedByUser(false);
                  setSuggestedCategoryId(undefined);
                }}
                className={`min-h-[34px] rounded-lg px-3.5 py-1 text-xs font-semibold capitalize transition ${
                  entryType === t
                    ? t === "expense"
                      ? "bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/40"
                      : "bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* Quick Text Entry */}
          <div className="space-y-1.5">
            <div className="flex gap-2">
              <input
                type="text"
                value={quickText}
                onChange={(e) => {
                  setQuickText(e.target.value);
                  setQuickPreviewNote(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleApplyQuickText();
                  }
                }}
                placeholder='Quick entry: "chai 20", "swiggy 450 yesterday"'
                aria-label="Quick text entry"
                className="min-h-[40px] flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleApplyQuickText}
                disabled={!quickText.trim()}
                className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40"
              >
                Parse
              </button>
            </div>
            {quickPreviewNote && (
              <p className="rounded-lg bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-300">
                {quickPreviewNote}
              </p>
            )}
          </div>

          {/* Large Amount Input */}
          <div className="rounded-2xl border border-slate-800 bg-slate-950/80 px-4 py-3 text-center">
            <div className="flex items-center justify-center gap-1">
              <span className="text-2xl font-bold text-slate-400">₹</span>
              <input
                type="text"
                inputMode="decimal"
                value={amountStr}
                onChange={(e) => handleAmountInputChange(e.target.value)}
                onFocus={() => setShowNumpad(true)}
                placeholder="0"
                aria-label="Amount"
                autoFocus
                className="w-44 bg-transparent text-center text-3xl font-bold tracking-tight text-slate-50 placeholder:text-slate-600 focus:outline-none tabular-nums"
              />
            </div>
            {amountPaise > 0 && (
              <p className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                {formatINR(amountPaise)}
              </p>
            )}
          </div>

          {/* Numpad for fast 3-tap mobile entry */}
          {showNumpad && (
            <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
              {NUMPAD_KEYS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => handleNumpadTap(k)}
                  aria-label={k === "DEL" ? "Backspace" : `Digit ${k}`}
                  className="flex h-11 items-center justify-center rounded-xl border border-slate-800/80 bg-slate-950/60 text-base font-semibold text-slate-100 transition active:scale-95 hover:bg-slate-800"
                >
                  {k === "DEL" ? <Delete className="h-4 w-4 text-slate-300" /> : k}
                </button>
              ))}
            </div>
          )}

          {/* Category Chips */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-400">
                Category
                {suggestedCategoryId && (
                  <span className="ml-1.5 inline-flex items-center gap-1 text-[11px] text-purple-300">
                    <Sparkles className="h-3 w-3" />
                    Suggested
                  </span>
                )}
              </span>
              <button
                type="button"
                onClick={() => setShowAllCategories((v) => !v)}
                className="text-[11px] font-medium text-emerald-400 hover:text-emerald-300"
              >
                {showAllCategories ? "Fewer" : "All categories"}
              </button>
            </div>

            {showAllCategories ? (
              <CategoryPickerGrid
                categories={categories}
                selectedId={selectedCategoryId}
                onSelect={(id) => {
                  setSelectedCategoryId(id);
                  setCategoryTouchedByUser(true);
                  setShowAllCategories(false);
                }}
                filterType={entryType}
              />
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {chipsToShow.map((cat) => {
                  const { Icon, badgeClass } = getCategoryVisual(cat.id);
                  const active = selectedCategoryId === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => {
                        setSelectedCategoryId(cat.id);
                        setCategoryTouchedByUser(true);
                      }}
                      className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                        active
                          ? "border-emerald-400 bg-emerald-500/20 text-emerald-100 ring-1 ring-emerald-400/40"
                          : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700"
                      }`}
                    >
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-md border ${badgeClass}`}
                      >
                        <Icon className="h-3 w-3" />
                      </span>
                      <span>{cat.name}</span>
                      {active && <Check className="h-3 w-3 text-emerald-400" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Collapsible Optional Details */}
          <div>
            <button
              type="button"
              onClick={() => setShowMoreOptions((v) => !v)}
              className="flex w-full items-center justify-between rounded-xl border border-slate-800/80 bg-slate-950/50 px-3 py-2.5 text-xs font-medium text-slate-300 hover:bg-slate-800/60"
            >
              <span className="flex items-center gap-2">
                <Calendar className="h-3.5 w-3.5 text-slate-400" />
                <span>
                  {formatDateShort(dateMs)} ·{" "}
                  {accountId === "__cash__"
                    ? "Cash Wallet"
                    : accounts.find((a) => a.id === accountId)?.accountName ?? "Cash Wallet"}
                  {merchantOrNote.trim() ? ` · ${merchantOrNote.trim()}` : ""}
                </span>
              </span>
              {showMoreOptions ? (
                <ChevronUp className="h-4 w-4 text-slate-400" />
              ) : (
                <ChevronDown className="h-4 w-4 text-slate-400" />
              )}
            </button>

            {showMoreOptions && (
              <div className="mt-2.5 space-y-3 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400">
                    Merchant or Note (optional)
                  </label>
                  <input
                    type="text"
                    value={merchantOrNote}
                    onChange={(e) => {
                      setMerchantOrNote(e.target.value);
                      setDuplicateWarningTx(null);
                    }}
                    placeholder="e.g. Swiggy, Chai, Metro"
                    aria-label="Merchant or note"
                    className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  />
                  {filteredSuggestions.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {filteredSuggestions.map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setMerchantOrNote(s)}
                          className="rounded-md border border-slate-800 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:border-emerald-500/40"
                        >
                          {s}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400">Date</label>
                    <input
                      type="date"
                      value={dateStr}
                      onChange={(e) => {
                        setDateStr(e.target.value);
                        setDuplicateWarningTx(null);
                      }}
                      aria-label="Transaction date"
                      className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-400">Account</label>
                    <select
                      value={accountId}
                      onChange={(e) => setAccountId(e.target.value)}
                      aria-label="Account"
                      className="mt-1 min-h-[38px] w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                    >
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.bankName} · {a.accountName}
                        </option>
                      ))}
                      {!cashAccount && (
                        <option value="__cash__">Cash · Cash Wallet</option>
                      )}
                    </select>
                  </div>
                </div>

                {merchantOrNote.trim() && (
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={alwaysCreateRule}
                      onChange={(e) => setAlwaysCreateRule(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-emerald-500"
                    />
                    <span>Always use this category for this merchant</span>
                  </label>
                )}

                {entryType === "expense" && (
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={isRecurring}
                      onChange={(e) => setIsRecurring(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-emerald-500"
                    />
                    <Repeat className="h-3.5 w-3.5 text-sky-400" />
                    <span>Mark as monthly recurring expense</span>
                  </label>
                )}
              </div>
            )}
          </div>

          {isFutureWarning && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
              <span>This date is more than 1 day in the future.</span>
            </div>
          )}

          {duplicateWarningTx && (
            <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div>
                  <p className="font-semibold">Possible duplicate manual entry</p>
                  <p className="text-amber-200/80">
                    You already entered {formatINR(duplicateWarningTx.amount)} on{" "}
                    {formatDateShort(duplicateWarningTx.transactionDate)}
                    {duplicateWarningTx.merchantName ? ` for ${duplicateWarningTx.merchantName}` : ""}.
                  </p>
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDuplicateWarningTx(null)}
                  className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => handleSubmit(true)}
                  className="rounded-lg bg-amber-400 px-3 py-1 text-xs font-semibold text-slate-950"
                >
                  Save Anyway
                </button>
              </div>
            </div>
          )}

          {errorMsg && (
            <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {errorMsg}
            </p>
          )}
        </div>

        {/* Footer Save */}
        <div className="border-t border-slate-800 p-4 pb-safe">
          <button
            type="button"
            disabled={saving || amountPaise <= 0}
            onClick={() => handleSubmit(false)}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-45"
          >
            <Wallet className="h-4 w-4" />
            <span>{saving ? "Saving..." : "Save"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
