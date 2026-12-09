import { useState } from "react";
import { CreditCard, Landmark, Plus, Trash2 } from "lucide-react";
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
        <h2 className="text-2xl font-bold tracking-tight text-slate-50">Bank Accounts & Cards</h2>
        <p className="text-sm text-slate-400">
          Store masked last-4 digits only. Never store banking passwords, PINs, or full account numbers.
        </p>
      </div>

      {/* Add Account Form */}
      <div className="grid gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:grid-cols-5">
        <input
          type="text"
          value={bankName}
          onChange={(e) => setBankName(e.target.value)}
          placeholder="Bank (e.g. HDFC, SBI, ICICI)"
          className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        />
        <input
          type="text"
          value={accountName}
          onChange={(e) => setAccountName(e.target.value)}
          placeholder="Label (e.g. Salary Savings)"
          className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        />
        <input
          type="text"
          maxLength={4}
          value={last4}
          onChange={(e) => setLast4(e.target.value.replace(/\D/g, ""))}
          placeholder="Last 4 digits (opt)"
          className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        />
        <select
          value={accountType}
          onChange={(e) => setAccountType(e.target.value as AccountType)}
          className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
        >
          <option value="savings">Savings</option>
          <option value="current">Current</option>
          <option value="credit_card">Credit Card</option>
          <option value="cash">Cash</option>
          <option value="other">Other</option>
        </select>
        <button
          onClick={handleAddAccount}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
        >
          <Plus className="h-4 w-4" />
          Add Account
        </button>
      </div>

      {/* Account Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {accounts.map((acc) => {
          const accTxs = transactions.filter((t) => t.accountId === acc.id && !t.isDuplicate);
          const totalDebit = accTxs
            .filter((t) => t.type === "debit")
            .reduce((s, t) => s + t.amount, 0);

          return (
            <div key={acc.id} className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
              <div className="flex items-start justify-between">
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
                      {acc.accountName} {acc.accountNumberLast4 ? `•••• ${acc.accountNumberLast4}` : ""}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => accountRepo.remove(acc.id)}
                  title="Remove account"
                  className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-slate-800 pt-3 text-xs">
                <span className="capitalize text-slate-400">{acc.accountType.replace("_", " ")}</span>
                <span className="text-slate-200">
                  {accTxs.length} txns · {formatINR(totalDebit, true)} debited
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
