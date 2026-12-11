import { db, ensureDatabaseSeeded, type ExpenseTrackerDB } from "../../../database/db";
import {
  classificationLogRepo,
  merchantRuleRepo,
  monthlyRollupRepo,
  settingsRepo,
} from "../../../database/repositories";
import { SEED_MERCHANTS, type SeedMerchantEntry } from "../../../database/seedMerchantsData";
import type { LabeledExample, MerchantRule, Transaction } from "../../../types";
import { generateId } from "../../../utils/crypto";
import { embedSingle, embedTexts } from "../../ai/embeddingClient";
import { invalidateOverviewCache } from "../../analytics/overviewAnalytics";
import { getEffectiveYearMonth } from "../../analytics/transactionRules";
import { invalidateIndex } from "./knn";
import { embeddingText, isMeaningfulEmbeddingText } from "./text";
import type { TxInput } from "./types";

/**
 * Upserts a labeled embedding example into Dexie (idempotent on unique `&textKey`) and invalidates the kNN index.
 */
export async function learn(
  tx: TxInput,
  categoryId: string,
  source: LabeledExample["source"] = "user_correction",
  database: ExpenseTrackerDB = db,
  embeddingOverride?: Float32Array
): Promise<boolean> {
  const textKey = embeddingText(tx);
  if (!isMeaningfulEmbeddingText(textKey)) {
    return false;
  }

  const vector = embeddingOverride ?? (await embedSingle(textKey));
  if (!vector || vector.length === 0) {
    return false;
  }

  const existing = await database.labeledExamples.where("textKey").equals(textKey).first();
  const record: LabeledExample = {
    ...(existing?.id !== undefined ? { id: existing.id } : {}),
    textKey,
    vpa: tx.vpa?.toLowerCase() || existing?.vpa,
    categoryId,
    embedding: vector,
    source,
    updatedAt: Date.now(),
  };

  await database.labeledExamples.put(record);
  invalidateIndex(database);
  return true;
}

/**
 * Seeds default merchant rules from SEED_MERCHANTS (or fetched /seed-merchants.json) idempotently once.
 */
export async function seedExamples(database: ExpenseTrackerDB = db): Promise<{ rulesAdded: number }> {
  await ensureDatabaseSeeded(database);

  const alreadySeeded = await settingsRepo.getFlag("seedDone", database);
  if (alreadySeeded) {
    return { rulesAdded: 0 };
  }

  let entries: SeedMerchantEntry[] = SEED_MERCHANTS;
  if (typeof window !== "undefined" && typeof fetch === "function") {
    try {
      const resp = await fetch("/seed-merchants.json");
      if (resp.ok) {
        const json = (await resp.json()) as SeedMerchantEntry[];
        if (Array.isArray(json) && json.length > 0) {
          entries = json;
        }
      }
    } catch {
      // Offline or test environment: use bundled SEED_MERCHANTS
    }
  }

  const existingRules = await database.merchantRules.toArray();
  const existingPatterns = new Set(existingRules.map((r) => r.merchantPattern.toUpperCase()));
  const existingVpas = new Set(
    existingRules.map((r) => r.vpa?.toLowerCase()).filter((v): v is string => Boolean(v))
  );

  const now = Date.now();
  const toInsert: MerchantRule[] = [];

  for (const item of entries) {
    const pattern = item.pattern.trim().toUpperCase();
    const vpa = item.vpa?.trim().toLowerCase();
    if (existingPatterns.has(pattern) && (!vpa || existingVpas.has(vpa))) {
      continue;
    }
    toInsert.push({
      id: generateId(),
      vpa,
      merchantPattern: pattern,
      merchantName: item.merchantName,
      categoryId: item.categoryId,
      matchType: "contains",
      priority: vpa ? 120 : 100,
      source: "default",
      createdAt: now,
    });
    existingPatterns.add(pattern);
    if (vpa) existingVpas.add(vpa);
  }

  if (toInsert.length > 0) {
    await database.merchantRules.bulkPut(toInsert);
  }
  await settingsRepo.setFlag("seedDone", true, database);
  return { rulesAdded: toInsert.length };
}

/**
 * Embeds seeded merchant entries into `labeledExamples` if the embedding worker is available.
 */
export async function embedSeedMerchantsIfAvailable(database: ExpenseTrackerDB = db): Promise<number> {
  const existing = await database.labeledExamples.toArray();
  const existingKeys = new Set(existing.map((e) => e.textKey));

  const missing = SEED_MERCHANTS.filter((m) => !existingKeys.has(m.merchantName.toLowerCase()));
  if (missing.length === 0) return 0;

  const texts = missing.map((m) => m.merchantName.toLowerCase());
  const vectors = await embedTexts(texts);
  if (!vectors) return 0;

  const now = Date.now();
  const rows: LabeledExample[] = [];
  missing.forEach((m, idx) => {
    const vec = vectors[idx];
    if (!vec) return;
    rows.push({
      textKey: texts[idx],
      vpa: m.vpa?.toLowerCase(),
      categoryId: m.categoryId,
      embedding: vec,
      source: "seed",
      updatedAt: now,
    });
  });

  if (rows.length > 0) {
    await database.labeledExamples.bulkPut(rows);
    invalidateIndex(database);
  }
  return rows.length;
}

/**
 * Counts matching historical transactions for a VPA or normalized payee before re-applying.
 */
export async function countMatchingPastTransactions(params: {
  excludeIds: string[];
  vpa?: string;
  payeePattern?: string;
  database?: ExpenseTrackerDB;
}): Promise<Transaction[]> {
  const database = params.database ?? db;
  const exclude = new Set(params.excludeIds);
  const vpaLower = params.vpa?.trim().toLowerCase();
  const patternUpper = params.payeePattern?.trim().toUpperCase();

  const all = await database.transactions.toArray();
  return all.filter((t) => {
    if (exclude.has(t.id) || t.isDuplicate || t.isTransfer) return false;
    if (vpaLower && t.vpa?.toLowerCase() === vpaLower) return true;
    if (patternUpper && patternUpper.length >= 2) {
      if (t.payeeName?.toUpperCase() === patternUpper) return true;
      if (t.merchantName?.toUpperCase().includes(patternUpper)) return true;
      if (t.description.toUpperCase().includes(patternUpper)) return true;
    }
    return false;
  });
}

/**
 * Full Section 12 learning loop for a single transaction or grouped payee batch:
 * 1. Updates transactions with classificationSource = "manual" (or marks personal transfer)
 * 2. Upserts MerchantRule on VPA (fallback: normalized payee) with source = "user_correction"
 * 3. Embeds & upserts labeledExample via learn()
 * 4. Writes ClassificationLog entry with wasCorrected
 * 5. Optionally re-applies to confirmed matching historical transactions
 */
export async function applyGroupCorrectionAndLearn(params: {
  transactions: Transaction[];
  newCategoryId: string;
  markAsPersonalTransfer?: boolean;
  merchantName?: string;
  payeePattern?: string;
  vpa?: string;
  reapplyToPastIds?: string[];
  database?: ExpenseTrackerDB;
}): Promise<{ ruleCreated: boolean; exampleLearned: boolean; updatedCount: number; reappliedCount: number }> {
  const database = params.database ?? db;
  const { transactions, newCategoryId } = params;
  if (transactions.length === 0) {
    return { ruleCreated: false, exampleLearned: false, updatedCount: 0, reappliedCount: 0 };
  }

  const first = transactions[0];
  const vpa = (params.vpa ?? first.vpa)?.trim().toLowerCase() || undefined;
  const derivedName =
    params.merchantName?.trim() || first.payeeName || first.merchantName || first.description.slice(0, 32);
  const derivedPattern =
    params.payeePattern?.trim().toUpperCase() ||
    first.payeeName?.trim().toUpperCase() ||
    derivedName.toUpperCase();

  const now = Date.now();
  let updatedCount = 0;

  for (const tx of transactions) {
    const prevCat = tx.categoryId;
    const prevSource = tx.classificationSource;
    const method: "rule" | "knn" | "llm" | "mcc" | "manual" =
      prevSource === "knn" || prevSource === "llm" || prevSource === "mcc" || prevSource === "rule"
        ? prevSource
        : "manual";

    if (params.markAsPersonalTransfer) {
      await database.transactions.update(tx.id, {
        type: "transfer",
        isTransfer: true,
        categoryId: "personal_transfer",
        merchantName: derivedName,
        classificationSource: "manual",
        confidence: 1,
        needsReview: false,
        ambiguityReason: undefined,
        updatedAt: now,
      });
    } else {
      await database.transactions.update(tx.id, {
        type: tx.isP2P ? (tx.amount > 0 && tx.type === "credit" ? "credit" : "debit") : tx.type,
        isTransfer: false,
        categoryId: newCategoryId,
        merchantName: derivedName,
        classificationSource: "manual",
        confidence: 1,
        needsReview: false,
        ambiguityReason: undefined,
        updatedAt: now,
      });
    }

    await classificationLogRepo.add(
      {
        transactionId: tx.id,
        method,
        predictedCategoryId: prevCat,
        finalCategoryId: params.markAsPersonalTransfer ? "personal_transfer" : newCategoryId,
        confidence: tx.confidence,
        wasCorrected: prevCat !== newCategoryId,
      },
      database
    );
    updatedCount++;
  }

  let ruleCreated = false;
  let exampleLearned = false;

  if (!params.markAsPersonalTransfer && (vpa || derivedPattern.length >= 2)) {
    await merchantRuleRepo.addOrUpdateUserRule(
      derivedPattern,
      derivedName,
      newCategoryId,
      "contains",
      database,
      vpa
    );
    ruleCreated = true;

    exampleLearned = await learn(
      {
        payeeName: derivedName.toUpperCase(),
        vpa,
        note: first.note,
        description: first.description,
        amount: first.amount,
        direction: first.type === "credit" ? "credit" : "debit",
      },
      newCategoryId,
      "user_correction",
      database
    );
  }

  let reappliedCount = 0;
  if (params.reapplyToPastIds && params.reapplyToPastIds.length > 0) {
    for (const pastId of params.reapplyToPastIds) {
      if (params.markAsPersonalTransfer) {
        await database.transactions.update(pastId, {
          type: "transfer",
          isTransfer: true,
          categoryId: "personal_transfer",
          merchantName: derivedName,
          classificationSource: "manual",
          confidence: 1,
          needsReview: false,
          updatedAt: now,
        });
      } else {
        await database.transactions.update(pastId, {
          categoryId: newCategoryId,
          merchantName: derivedName,
          classificationSource: "rule",
          confidence: 1,
          needsReview: false,
          updatedAt: now,
        });
      }
      reappliedCount++;
    }
  }

  const affectedMonths = new Set<string>(transactions.map((t) => getEffectiveYearMonth(t)));
  if (params.reapplyToPastIds?.length) {
    const pastRows = await database.transactions.bulkGet(params.reapplyToPastIds);
    for (const r of pastRows) {
      if (r) affectedMonths.add(getEffectiveYearMonth(r));
    }
  }
  for (const ym of affectedMonths) invalidateOverviewCache(ym);
  await monthlyRollupRepo.recomputeMonths(Array.from(affectedMonths), database);

  return { ruleCreated, exampleLearned, updatedCount, reappliedCount };
}
