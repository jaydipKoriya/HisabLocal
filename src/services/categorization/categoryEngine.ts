import { db, ensureDatabaseSeeded, type ExpenseTrackerDB } from "../../database/db";
import type { ClassifiedTransaction, NormalizedTransaction, Transaction } from "../../types";
import { applyGroupCorrectionAndLearn, seedExamples } from "./engine/learn";
import { classifyBatchWithRouter, type RoutableTx } from "./engine/router";
import { inferMerchantLabel } from "./merchantMatcher";

export interface CategorizeOptions {
  useLLM?: boolean;
  database?: ExpenseTrackerDB;
  onProgress?: (message: string) => void;
}

function defaultCategoryForType(tx: NormalizedTransaction): string {
  if (tx.type === "refund") return "refund";
  if (tx.type === "credit") return "other_income";
  return "other";
}

function formatDisplayPayee(rawPayee?: string, fallback?: string): string | undefined {
  const src = rawPayee?.trim() || fallback?.trim();
  if (!src) return undefined;
  return src
    .split(/\s+/)
    .slice(0, 4)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}

/**
 * 8-layer on-device categorization pipeline:
 * 1. Narration parser -> 2. Merchant rules (VPA/payee) -> 3. Bank-code rules ->
 * 4. MCC hook -> 5. Keyword dictionary -> 6. Embedding + kNN -> 7. LLM fallback -> 8. Review
 */
export async function categorizeTransactions(
  transactions: NormalizedTransaction[],
  options: CategorizeOptions = {}
): Promise<ClassifiedTransaction[]> {
  const database = options.database ?? db;
  await ensureDatabaseSeeded(database);
  await seedExamples(database);

  const routableInputs: RoutableTx[] = transactions.map((tx) => ({
    payeeName: tx.payeeName ?? tx.normalizedDescription,
    vpa: tx.vpa,
    note: tx.note,
    description: tx.description,
    amount: tx.amount,
    direction: tx.type === "credit" ? "credit" : "debit",
    key: tx.payeeKey,
    mcc: tx.mcc,
    isP2P: tx.isP2P,
    isTransfer: tx.isTransfer,
    isRefund: tx.type === "refund",
  }));

  const decisions = await classifyBatchWithRouter(routableInputs, {
    database,
    useLLM: options.useLLM,
    onProgress: options.onProgress,
  });

  const rules = await database.merchantRules.toArray();
  const ruleMap = new Map(rules.map((r) => [r.id, r]));

  return transactions.map((tx, idx) => {
    const decision = decisions[idx];
    const matchedRule = decision.ruleId ? ruleMap.get(decision.ruleId) : undefined;
    const isPersonalTransfer = Boolean(decision.isPersonalTransfer);
    const isTransfer = tx.isTransfer || isPersonalTransfer;
    const isP2P = Boolean(tx.isP2P || decision.ambiguityReason === "person_payment");

    const merchantName =
      matchedRule?.merchantName ??
      formatDisplayPayee(tx.payeeName, inferMerchantLabel(tx.normalizedDescription));

    const classificationSource =
      decision.source === "none"
        ? "unknown"
        : decision.source;

    const categoryId =
      decision.categoryId ??
      (isTransfer ? "other" : defaultCategoryForType(tx));

    return {
      ...tx,
      type: isTransfer ? "transfer" : tx.type,
      isTransfer,
      isP2P,
      merchantName,
      categoryId,
      classificationSource,
      confidence: decision.confidence,
      suggestion: decision.suggestion,
      alternatives: decision.alternatives,
      ambiguityReason: decision.ambiguityReason,
      needsReview: isTransfer ? false : decision.status === "review",
      ruleId: decision.ruleId,
    };
  });
}

/**
 * Learns from user category correction using the full learning loop:
 * updates transaction, upserts VPA/payee MerchantRule, embeds & upserts labeledExample,
 * logs ClassificationLog, and optionally reclassifies matching historical transactions.
 */
export async function learnFromUserCorrection(params: {
  transaction: Transaction;
  newCategoryId: string;
  merchantPattern?: string;
  merchantName?: string;
  reclassifyMatching?: boolean;
  database?: ExpenseTrackerDB;
}): Promise<{ ruleCreated: boolean; reclassifiedCount: number }> {
  const database = params.database ?? db;
  const { transaction, newCategoryId } = params;

  let reapplyToPastIds: string[] | undefined;
  if (params.reclassifyMatching) {
    const pattern =
      params.merchantPattern?.trim().toUpperCase() ||
      transaction.payeeName?.trim().toUpperCase() ||
      transaction.merchantName?.trim().toUpperCase() ||
      transaction.description.trim().toUpperCase();
    const vpaLower = transaction.vpa?.trim().toLowerCase();

    const allTxs = await database.transactions.toArray();
    reapplyToPastIds = allTxs
      .filter(
        (t) =>
          t.id !== transaction.id &&
          !t.isTransfer &&
          t.classificationSource !== "manual" &&
          ((vpaLower && t.vpa?.toLowerCase() === vpaLower) ||
            (pattern.length >= 2 &&
              (t.description.toUpperCase().includes(pattern) ||
                t.payeeName?.toUpperCase().includes(pattern) ||
                t.merchantName?.toUpperCase().includes(pattern))))
      )
      .map((t) => t.id);
  }

  const res = await applyGroupCorrectionAndLearn({
    transactions: [transaction],
    newCategoryId,
    merchantName: params.merchantName,
    payeePattern: params.merchantPattern,
    vpa: transaction.vpa,
    reapplyToPastIds,
    database,
  });

  return { ruleCreated: res.ruleCreated, reclassifiedCount: res.reappliedCount };
}
