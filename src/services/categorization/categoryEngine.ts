import { db, ensureDatabaseSeeded, type ExpenseTrackerDB } from "../../database/db";
import { classificationLogRepo, merchantRuleRepo } from "../../database/repositories";
import type { Category, ClassifiedTransaction, NormalizedTransaction, Transaction } from "../../types";
import { evaluateConfidence } from "./confidence";
import { matchMCC } from "./mccMatcher";
import { inferMerchantLabel, matchMerchantRule } from "./merchantMatcher";
import { classifyTransactionsWithLLM, isLLMReady } from "../ai/llmEngine";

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

function resolveCategoryId(categoryNameOrId: string, categories: Category[]): string | null {
  const lower = categoryNameOrId.trim().toLowerCase();
  const byId = categories.find((c) => c.id.toLowerCase() === lower);
  if (byId) return byId.id;
  const byName = categories.find((c) => c.name.toLowerCase() === lower);
  if (byName) return byName.id;
  // Partial friendly match e.g., "Utilities" -> "utilities", "Food" -> "food"
  const partial = categories.find(
    (c) => c.name.toLowerCase().includes(lower) || lower.includes(c.id.toLowerCase())
  );
  return partial ? partial.id : null;
}

/**
 * Four-stage transaction categorization engine:
 * Stage 1: Deterministic Merchant Rules
 * Stage 2: MCC & Transaction Metadata
 * Stage 3: Local WebLLM (only for uncertain transactions when enabled & ready)
 * Stage 4: Unknown / Other fallback
 */
export async function categorizeTransactions(
  transactions: NormalizedTransaction[],
  options: CategorizeOptions = {}
): Promise<ClassifiedTransaction[]> {
  const database = options.database ?? db;
  await ensureDatabaseSeeded(database);

  const [rules, categories] = await Promise.all([
    merchantRuleRepo.list(database),
    database.categories.toArray(),
  ]);

  const classified: ClassifiedTransaction[] = [];
  const uncertainIndices: number[] = [];

  for (let i = 0; i < transactions.length; i++) {
    const tx = transactions[i];

    // Transfers don't receive an expense/income category
    if (tx.isTransfer || tx.type === "transfer") {
      classified.push({
        ...tx,
        merchantName: inferMerchantLabel(tx.normalizedDescription),
        categoryId: "other",
        classificationSource: "rule",
        confidence: 0.99,
        needsReview: false,
      });
      continue;
    }

    // Stage 1: Merchant rules
    const ruleHit = matchMerchantRule(tx.normalizedDescription, tx.description, rules);
    if (ruleHit) {
      // If transaction is a refund, keep refund category/type unless it's linked to an expense category
      const categoryId = tx.type === "refund" ? ruleHit.rule.categoryId : ruleHit.rule.categoryId;
      classified.push({
        ...tx,
        merchantName: ruleHit.rule.merchantName,
        categoryId,
        classificationSource: "rule",
        confidence: ruleHit.confidence,
        needsReview: false,
        ruleId: ruleHit.rule.id,
      });
      continue;
    }

    // Stage 2: MCC & Metadata
    const mccHit = matchMCC(tx.mcc);
    if (mccHit) {
      const { needsReview } = evaluateConfidence(mccHit.confidence);
      classified.push({
        ...tx,
        merchantName: inferMerchantLabel(tx.normalizedDescription),
        categoryId: mccHit.categoryId,
        classificationSource: "mcc",
        confidence: mccHit.confidence,
        needsReview,
      });
      continue;
    }

    // Refund fallback if matched by refundDetector without merchant rule
    if (tx.type === "refund") {
      classified.push({
        ...tx,
        merchantName: inferMerchantLabel(tx.normalizedDescription),
        categoryId: "refund",
        classificationSource: "rule",
        confidence: 0.9,
        needsReview: false,
      });
      continue;
    }

    // Tentatively mark as unknown; queue for Stage 3 (Local LLM) if enabled
    uncertainIndices.push(i);
    classified.push({
      ...tx,
      merchantName: inferMerchantLabel(tx.normalizedDescription),
      categoryId: defaultCategoryForType(tx),
      classificationSource: "unknown",
      confidence: 0,
      needsReview: true,
    });
  }

  // Stage 3: Local WebLLM for uncertain transactions (batches of 1-5)
  if (options.useLLM && isLLMReady() && uncertainIndices.length > 0) {
    const batchSize = 5;
    for (let start = 0; start < uncertainIndices.length; start += batchSize) {
      const sliceIndices = uncertainIndices.slice(start, start + batchSize);
      const batchTxs = sliceIndices.map((idx) => classified[idx]);
      options.onProgress?.(
        `AI classifying uncertain transactions (${Math.min(start + batchSize, uncertainIndices.length)}/${uncertainIndices.length})...`
      );

      const llmResults = await classifyTransactionsWithLLM(batchTxs);
      sliceIndices.forEach((txIdx, offset) => {
        const res = llmResults[offset];
        if (!res) return;

        const mappedCategoryId = resolveCategoryId(res.category, categories);
        const { shouldAssignCategory, needsReview } = evaluateConfidence(res.confidence);
        const current = classified[txIdx];

        // Never let LLM override bank debit/credit direction!
        classified[txIdx] = {
          ...current,
          merchantName: res.merchant !== "Unknown" ? res.merchant : current.merchantName,
          categoryId:
            shouldAssignCategory && mappedCategoryId
              ? mappedCategoryId
              : defaultCategoryForType(current),
          classificationSource: shouldAssignCategory && mappedCategoryId ? "llm" : "unknown",
          confidence: res.confidence,
          needsReview,
          llmReason: res.reason,
        };
      });
    }
  }

  return classified;
}

/**
 * Learns from user category correction:
 * 1. Updates the transaction category & source = "manual"
 * 2. Creates or updates a MerchantRule so future imports classify deterministically
 * 3. Logs the correction in ClassificationLog
 * 4. Optionally reclassifies matching historical transactions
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

  const previousCategoryId = transaction.categoryId;
  const previousMethod =
    transaction.classificationSource === "llm" ||
    transaction.classificationSource === "mcc" ||
    transaction.classificationSource === "rule"
      ? transaction.classificationSource
      : "manual";

  const derivedPattern =
    params.merchantPattern?.trim().toUpperCase() ||
    transaction.merchantName?.trim().toUpperCase() ||
    transaction.description.trim().toUpperCase();

  const derivedName =
    params.merchantName?.trim() ||
    transaction.merchantName ||
    derivedPattern;

  await database.transactions.update(transaction.id, {
    categoryId: newCategoryId,
    merchantName: derivedName,
    classificationSource: "manual",
    confidence: 1,
    needsReview: false,
    updatedAt: Date.now(),
  });

  await classificationLogRepo.add(
    {
      transactionId: transaction.id,
      method: previousMethod,
      predictedCategoryId: previousCategoryId,
      finalCategoryId: newCategoryId,
      confidence: transaction.confidence,
      wasCorrected: previousCategoryId !== newCategoryId,
    },
    database
  );

  let ruleCreated = false;
  let reclassifiedCount = 0;

  if (derivedPattern && derivedPattern.length >= 2) {
    await merchantRuleRepo.addOrUpdateUserRule(derivedPattern, derivedName, newCategoryId, "contains", database);
    ruleCreated = true;

    if (params.reclassifyMatching) {
      const allTxs = await database.transactions.toArray();
      const matching = allTxs.filter(
        (t) =>
          t.id !== transaction.id &&
          !t.isTransfer &&
          t.classificationSource !== "manual" &&
          (t.description.toUpperCase().includes(derivedPattern) ||
            (t.merchantName && t.merchantName.toUpperCase().includes(derivedPattern)))
      );

      for (const m of matching) {
        await database.transactions.update(m.id, {
          categoryId: newCategoryId,
          merchantName: derivedName,
          classificationSource: "rule",
          confidence: 0.98,
          needsReview: false,
          updatedAt: Date.now(),
        });
        reclassifiedCount++;
      }
    }
  }

  return { ruleCreated, reclassifiedCount };
}
