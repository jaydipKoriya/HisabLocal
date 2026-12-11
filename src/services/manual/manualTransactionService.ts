import { isSameDay } from "date-fns";
import { db, ensureDatabaseSeeded, type ExpenseTrackerDB } from "../../database/db";
import {
  accountRepo,
  merchantRuleRepo,
  monthlyRollupRepo,
  settingsRepo,
} from "../../database/repositories";
import type {
  BankAccount,
  Category,
  PaymentMode,
  Transaction,
  TransactionType,
} from "../../types";
import { generateId } from "../../utils/crypto";
import { getMonthKey } from "../../utils/dates";
import { invalidateOverviewCache } from "../analytics/overviewAnalytics";
import { createManualRecurringHint } from "../analytics/recurringDetector";
import { getEffectiveYearMonth } from "../analytics/transactionRules";
import { learn } from "../categorization/engine/learn";
import { classifyBatchWithRouter } from "../categorization/engine/router";
import { embeddingText, groupingKey } from "../categorization/engine/text";

const ATM_WITHDRAWAL_RE = /\b(ATM\s*(?:WDL|CASH|WITHDRAWAL)|CASH\s*WDL|NFS\s*CASH|ATW)\b/i;

export interface ManualTransactionInput {
  amountPaise: number;
  entryType: "expense" | "income";
  categoryId: string;
  transactionDate: number;
  accountId: string; // pass "__cash__" to auto-create/use Cash account
  merchantOrNote: string;
  tags?: string[];
  alwaysCreateRule?: boolean;
  isRecurring?: boolean;
}

export interface DeletedTransactionSnapshot {
  deletedTx: Transaction;
  restoredManualIds: string[];
}

export interface CashWalletEstimate {
  hasCashActivity: boolean;
  atmWithdrawnPaise: number;
  cashSpentPaise: number;
  cashIncomePaise: number;
  estimatedBalancePaise: number;
}

export async function suggestCategoryForManualEntry(params: {
  merchantOrNote: string;
  amountPaise: number;
  direction: "debit" | "credit";
  database?: ExpenseTrackerDB;
}): Promise<{
  suggestedCategoryId?: string;
  confidence: number;
  alternatives: string[];
}> {
  const database = params.database ?? db;
  const text = params.merchantOrNote.trim();
  if (!text) {
    return { suggestedCategoryId: undefined, confidence: 0, alternatives: [] };
  }

  await ensureDatabaseSeeded(database);
  const decisions = await classifyBatchWithRouter(
    [
      {
        payeeName: text.toUpperCase(),
        note: text,
        description: text,
        amount: Math.max(100, params.amountPaise || 10000),
        direction: params.direction,
      },
    ],
    { database, useLLM: false }
  );

  const d = decisions[0];
  if (!d) return { suggestedCategoryId: undefined, confidence: 0, alternatives: [] };

  const primary = d.categoryId ?? d.suggestion;
  const validPrimary =
    primary && primary !== "uncategorized" && primary !== "personal_transfer" ? primary : undefined;
  return {
    suggestedCategoryId: validPrimary,
    confidence: d.confidence,
    alternatives: d.alternatives ?? [],
  };
}

export function getCategoriesOrderedByUsage(
  categories: Category[],
  transactions: Transaction[],
  type: "expense" | "income"
): Category[] {
  const eligible = categories.filter((c) => c.type === type && !c.isSystem);
  const stats = new Map<string, { count: number; latest: number }>();

  for (const tx of transactions) {
    if (tx.isDuplicate || tx.mergedIntoId || tx.isTransfer || !tx.categoryId) continue;
    const prev = stats.get(tx.categoryId) ?? { count: 0, latest: 0 };
    prev.count += 1;
    if (tx.transactionDate > prev.latest) prev.latest = tx.transactionDate;
    stats.set(tx.categoryId, prev);
  }

  return [...eligible].sort((a, b) => {
    const sa = stats.get(a.id);
    const sb = stats.get(b.id);
    if (sa && !sb) return -1;
    if (!sa && sb) return 1;
    if (sa && sb) {
      // Balance recency and frequency
      const scoreA = sa.count * 10 + sa.latest / 1e12;
      const scoreB = sb.count * 10 + sb.latest / 1e12;
      if (scoreB !== scoreA) return scoreB - scoreA;
    }
    return a.name.localeCompare(b.name);
  });
}

export async function findDuplicateManualEntry(params: {
  amountPaise: number;
  transactionDate: number;
  merchantOrNote: string;
  entryType: "expense" | "income";
  database?: ExpenseTrackerDB;
}): Promise<Transaction | undefined> {
  const database = params.database ?? db;
  const targetType: TransactionType = params.entryType === "income" ? "credit" : "debit";
  const targetText = params.merchantOrNote.trim().toLowerCase();
  const ym = getMonthKey(params.transactionDate);

  const monthRows = await database.transactions.where("yearMonth").equals(ym).toArray();
  return monthRows.find((t) => {
    if (t.source !== "manual" || t.mergedIntoId || t.isDuplicate) return false;
    if (t.amount !== params.amountPaise || t.type !== targetType) return false;
    if (!isSameDay(new Date(t.transactionDate), new Date(params.transactionDate))) return false;
    if (!targetText) return true;
    const rowText = (t.merchantName || t.note || t.description).trim().toLowerCase();
    return rowText === targetText;
  });
}

export async function saveManualTransaction(
  input: ManualTransactionInput,
  database: ExpenseTrackerDB = db
): Promise<Transaction> {
  if (!Number.isFinite(input.amountPaise) || input.amountPaise <= 0) {
    throw new Error("Amount must be greater than zero.");
  }

  await ensureDatabaseSeeded(database);

  let resolvedAccountId = input.accountId;
  let paymentMode: PaymentMode = "OTHER";
  if (!resolvedAccountId || resolvedAccountId === "__cash__") {
    const cashAcc = await accountRepo.ensureCashAccount(database);
    resolvedAccountId = cashAcc.id;
    paymentMode = "CASH";
  } else {
    const acc = await database.bankAccounts.get(resolvedAccountId);
    if (acc?.accountType === "cash") {
      paymentMode = "CASH";
    }
  }

  const merchantLabel = input.merchantOrNote.trim();
  const txType: TransactionType = input.entryType === "income" ? "credit" : "debit";
  const now = Date.now();
  const yearMonth = getMonthKey(input.transactionDate);
  const payeeUpper = merchantLabel ? merchantLabel.toUpperCase() : "MANUAL ENTRY";
  const payeeKey = groupingKey({
    payeeName: payeeUpper,
    note: merchantLabel || undefined,
    description: merchantLabel || "Manual entry",
    amount: Math.round(input.amountPaise),
    direction: txType === "credit" ? "credit" : "debit",
  });

  const tx: Transaction = {
    id: generateId(),
    accountId: resolvedAccountId,
    transactionDate: input.transactionDate,
    yearMonth,
    source: "manual",
    description: merchantLabel || (txType === "credit" ? "Manual Income" : "Manual Expense"),
    merchantName: merchantLabel || undefined,
    payeeName: merchantLabel ? payeeUpper : undefined,
    note: merchantLabel || undefined,
    notes: merchantLabel || undefined,
    payeeKey,
    amount: Math.round(input.amountPaise),
    type: txType,
    categoryId: input.categoryId,
    paymentMode,
    isTransfer: false,
    isDuplicate: false,
    classificationSource: "manual",
    confidence: 1,
    needsReview: false,
    tags: input.tags?.length ? input.tags : undefined,
    createdAt: now,
    updatedAt: now,
  };

  await database.transactions.add(tx);
  await settingsRepo.setValue("lastUsedAccountId", resolvedAccountId, database);

  // Categorization engine integration (Section 5.2)
  if (merchantLabel) {
    const txInput = {
      payeeName: payeeUpper,
      note: merchantLabel,
      description: merchantLabel,
      amount: tx.amount,
      direction: txType === "credit" ? ("credit" as const) : ("debit" as const),
    };
    await learn(txInput, input.categoryId, "user_correction", database).catch(() => false);

    if (input.alwaysCreateRule !== false) {
      const pattern = embeddingText(txInput).toUpperCase() || payeeUpper;
      if (pattern.length >= 2) {
        await merchantRuleRepo.addOrUpdateUserRule(
          pattern,
          merchantLabel,
          input.categoryId,
          "contains",
          database
        );
      }
    }
  }

  if (input.isRecurring && txType === "debit") {
    await createManualRecurringHint(tx, 30, database);
  }

  invalidateOverviewCache(yearMonth);
  await monthlyRollupRepo.recomputeMonth(yearMonth, database);

  return tx;
}

export async function updateManualOrImportedTransaction(
  txId: string,
  patch: {
    amountPaise?: number;
    entryType?: "expense" | "income";
    categoryId?: string;
    transactionDate?: number;
    accountId?: string;
    merchantOrNote?: string;
    tags?: string[];
  },
  database: ExpenseTrackerDB = db
): Promise<Transaction | undefined> {
  const existing = await database.transactions.get(txId);
  if (!existing) return undefined;

  const oldYm = getEffectiveYearMonth(existing);
  const isManual = existing.source === "manual";
  const now = Date.now();

  let nextPatch: Partial<Transaction>;

  if (isManual) {
    let accountId = patch.accountId ?? existing.accountId;
    if (accountId === "__cash__") {
      const cashAcc = await accountRepo.ensureCashAccount(database);
      accountId = cashAcc.id;
    }
    const nextDate = patch.transactionDate ?? existing.transactionDate;
    const nextYm = getMonthKey(nextDate);
    const nextType: TransactionType =
      patch.entryType !== undefined
        ? patch.entryType === "income"
          ? "credit"
          : "debit"
        : existing.type;
    const nextMerchant =
      patch.merchantOrNote !== undefined
        ? patch.merchantOrNote.trim()
        : existing.merchantName ?? existing.note ?? "";

    nextPatch = {
      amount: patch.amountPaise !== undefined ? Math.round(patch.amountPaise) : existing.amount,
      type: nextType,
      categoryId: patch.categoryId ?? existing.categoryId,
      transactionDate: nextDate,
      yearMonth: nextYm,
      accountId,
      merchantName: nextMerchant || undefined,
      payeeName: nextMerchant ? nextMerchant.toUpperCase() : undefined,
      note: nextMerchant || undefined,
      notes: nextMerchant || undefined,
      description: nextMerchant || existing.description,
      tags: patch.tags ?? existing.tags,
      classificationSource: "manual",
      needsReview: false,
      updatedAt: now,
    };
  } else {
    // Imported rows allow editing category, note, tags, and display name only
    const nextNote = patch.merchantOrNote !== undefined ? patch.merchantOrNote.trim() : existing.note;
    nextPatch = {
      categoryId: patch.categoryId ?? existing.categoryId,
      note: nextNote || undefined,
      notes: nextNote || undefined,
      merchantName: patch.merchantOrNote !== undefined && patch.merchantOrNote.trim()
        ? patch.merchantOrNote.trim()
        : existing.merchantName,
      tags: patch.tags ?? existing.tags,
      classificationSource: "manual",
      isTransfer: patch.categoryId === "personal_transfer" ? true : false,
      needsReview: false,
      updatedAt: now,
    };
  }

  await database.transactions.update(txId, nextPatch);
  const updated = await database.transactions.get(txId);
  const newYm = updated ? getEffectiveYearMonth(updated) : oldYm;

  invalidateOverviewCache(oldYm);
  if (newYm !== oldYm) invalidateOverviewCache(newYm);
  await monthlyRollupRepo.recomputeMonths([oldYm, newYm], database);

  return updated;
}

export async function deleteTransactionWithSnapshot(
  txId: string,
  database: ExpenseTrackerDB = db
): Promise<DeletedTransactionSnapshot | null> {
  const tx = await database.transactions.get(txId);
  if (!tx) return null;

  const mergedManualRows = await database.transactions
    .where("mergedIntoId")
    .equals(txId)
    .toArray();
  const restoredManualIds = mergedManualRows.map((m) => m.id);
  const affectedMonths = new Set<string>([getEffectiveYearMonth(tx)]);

  await database.transaction("rw", database.transactions, async () => {
    for (const m of mergedManualRows) {
      affectedMonths.add(getEffectiveYearMonth(m));
      await database.transactions.update(m.id, {
        mergedIntoId: undefined,
        updatedAt: Date.now(),
      });
    }
    await database.transactions.delete(txId);
  });

  for (const ym of affectedMonths) {
    invalidateOverviewCache(ym);
  }
  await monthlyRollupRepo.recomputeMonths(Array.from(affectedMonths), database);

  return {
    deletedTx: tx,
    restoredManualIds,
  };
}

export async function undoDeleteTransaction(
  snapshot: DeletedTransactionSnapshot,
  database: ExpenseTrackerDB = db
): Promise<void> {
  const affectedMonths = new Set<string>([getEffectiveYearMonth(snapshot.deletedTx)]);

  await database.transaction("rw", database.transactions, async () => {
    await database.transactions.put(snapshot.deletedTx);
    for (const manualId of snapshot.restoredManualIds) {
      const m = await database.transactions.get(manualId);
      if (m) {
        affectedMonths.add(getEffectiveYearMonth(m));
        await database.transactions.update(manualId, {
          mergedIntoId: snapshot.deletedTx.id,
          updatedAt: Date.now(),
        });
      }
    }
  });

  for (const ym of affectedMonths) {
    invalidateOverviewCache(ym);
  }
  await monthlyRollupRepo.recomputeMonths(Array.from(affectedMonths), database);
}

export async function unlinkMergedManualTransaction(
  manualTxId: string,
  database: ExpenseTrackerDB = db
): Promise<void> {
  const manualTx = await database.transactions.get(manualTxId);
  if (!manualTx) return;
  await database.transactions.update(manualTxId, {
    mergedIntoId: undefined,
    updatedAt: Date.now(),
  });
  const ym = getEffectiveYearMonth(manualTx);
  invalidateOverviewCache(ym);
  await monthlyRollupRepo.recomputeMonth(ym, database);
}

export function computeCashWalletEstimate(
  transactions: Transaction[],
  accounts: BankAccount[]
): CashWalletEstimate {
  const cashAccountIds = new Set(
    accounts.filter((a) => a.accountType === "cash").map((a) => a.id)
  );

  let atmWithdrawnPaise = 0;
  let cashSpentPaise = 0;
  let cashIncomePaise = 0;
  let hasCashActivity = cashAccountIds.size > 0;

  for (const tx of transactions) {
    if (tx.isDuplicate || tx.mergedIntoId) continue;

    if (
      (tx.paymentMode === "ATM" || ATM_WITHDRAWAL_RE.test(tx.description)) &&
      (tx.type === "transfer" || tx.type === "debit") &&
      !cashAccountIds.has(tx.accountId)
    ) {
      atmWithdrawnPaise += tx.amount;
      hasCashActivity = true;
      continue;
    }

    if (cashAccountIds.has(tx.accountId)) {
      hasCashActivity = true;
      if (tx.type === "debit") {
        cashSpentPaise += tx.amount;
      } else if (tx.type === "refund") {
        cashSpentPaise -= tx.amount;
      } else if (tx.type === "credit") {
        cashIncomePaise += tx.amount;
      }
    }
  }

  return {
    hasCashActivity,
    atmWithdrawnPaise,
    cashSpentPaise: Math.max(0, cashSpentPaise),
    cashIncomePaise,
    estimatedBalancePaise: atmWithdrawnPaise + cashIncomePaise - cashSpentPaise,
  };
}
