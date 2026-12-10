import { useState } from "react";
import { CreditCard, Landmark, Plus, Trash2 } from "lucide-react";
import { EmptyState } from "../components/common/EmptyState";
import { accountRepo } from "../database/repositories";
import type { AccountType, BankAccount, Transaction } from "../types";
import { formatINR } from "../utils/currency";

interface AccountsProps {
  accounts: BankAccount[];
  transactions: Transaction[];
}

export function Accounts({ accounts, transactions }: AccountsProps) {
  const [bankName, setBankName] = useState("");
  const [accountName, setAccountName] = useState("");
  const [last4, setLast4] = useState("");
  const [accountType, setAccountType] = useState<AccountType>("savings");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  async function handleAddAccount() {
    if (!bankName.trim() || !accountName.trim()) return;
    await accountRepo.create({
      bankName,
      accountName,
      accountNumberLast4: last4 || undefined,
      accountType,
    });
    setBankName("");
    setAccountName("");
    setLast4("");
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-50">Accounts & Cards</h2>
        <p className="text-sm text-slate-400">
          Add your bank accounts or cards (last 4 digits optional — no passwords or full numbers needed).
        </p>
      </div>

      {/* Add Account Form */}
      <div className="grid gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:grid-cols-5">
        <input
          type="text"
          value={bankName}
          onChange={(e) => setBankName(e.target.value)}
          placeholder="Bank (e.g. HDFC, SBI, ICICI)"
          className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        />
        <input
          type="text"
          value={accountName}
          onChange={(e) => setAccountName(e.target.value)}
          placeholder="Label (e.g. Salary Savings)"
          className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        />
        <input
          type="text"
          maxLength={4}
          value={last4}
          onChange={(e) => setLast4(e.target.value.replace(/\D/g, ""))}
          placeholder="Last 4 digits (optional)"
          className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        />
        <select
          value={accountType}
          onChange={(e) => setAccountType(e.target.value as AccountType)}
          className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        >
          <option value="savings">Savings</option>
          <option value="current">Current</option>
          <option value="credit_card">Credit Card</option>
          <option value="cash">Cash</option>
          <option value="other">Other</option>
        </select>
        <button
          onClick={handleAddAccount}
          disabled={!bankName.trim() || !accountName.trim()}
          className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" />
          Add Account
        </button>
      </div>

      {/* Account Cards */}
      {accounts.length === 0 ? (
        <EmptyState
          icon={<Landmark className="h-6 w-6" />}
          title="No accounts added yet"
          description="Add a savings account or credit card above before importing statements."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {accounts.map((acc) => {
            const accTxs = transactions.filter((t) => t.accountId === acc.id && !t.isDuplicate);
            const totalDebit = accTxs
              .filter((t) => t.type === "debit")
              .reduce((s, t) => s + t.amount, 0);
            const confirming = confirmDeleteId === acc.id;

            return (
              <div key={acc.id} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                      {acc.accountType === "credit_card" ? (
                        <CreditCard className="h-5 w-5" />
                      ) : (
                        <Landmark className="h-5 w-5" />
                      )}
                    </div>
                    <div>
                      <h3 className="font-semibold text-slate-100">{acc.bankName}</h3>
                      <p className="text-xs text-slate-400">
                        {acc.accountName}{" "}
                        {acc.accountNumberLast4 ? `•••• ${acc.accountNumberLast4}` : ""}
                      </p>
                    </div>
                  </div>
                  {confirming ? (
                    <div className="flex items-center gap-1">
                      <button
                        onClick={async () => {
                          await accountRepo.remove(acc.id);
                          setConfirmDeleteId(null);
                        }}
                        className="rounded-lg bg-rose-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-400"
                      >
                        Remove
                      </button>
                      <button
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-lg bg-slate-800 px-2 py-1 text-[11px] text-slate-300"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setConfirmDeleteId(acc.id)}
                      title="Remove account"
                      className="rounded-lg p-2 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-slate-800 pt-3 text-xs">
                  <span className="capitalize text-slate-400">
                    {acc.accountType.replace("_", " ")}
                  </span>
                  <span className="text-slate-200 tabular-nums">
                    {accTxs.length} txns · {formatINR(totalDebit, true)} spent
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
