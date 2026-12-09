import { db, ensureDatabaseSeeded, type ExpenseTrackerDB } from "../../../database/db";
import { settingsRepo } from "../../../database/repositories";
import type { Category, MerchantRule, RouterThresholds } from "../../../types";
import { embedTexts } from "../../ai/embeddingClient";
import { classifySingleWithLlmFallback, isLlmFallbackAvailable } from "../../ai/llmFallback";
import { matchBankCodeRule, matchKeywordDictionary, matchMccHook } from "./bankCodeRules";
import { loadIndex, predictKnnFromExamples } from "./knn";
import { embeddingText, groupingKey, isMeaningfulEmbeddingText } from "./text";
import type { Decision, TxInput } from "./types";

export interface RoutableTx extends TxInput {
  key?: string;
  mcc?: string;
  isP2P?: boolean;
  isTransfer?: boolean;
  isRefund?: boolean;
}

function matchMerchantRuleExactAndPayee(tx: TxInput, rules: MerchantRule[]): MerchantRule | null {
  const sorted = [...rules].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (a.source !== b.source) return a.source === "user_correction" ? -1 : 1;
    const typeRank = { exact: 3, regex: 2, contains: 1 };
    return typeRank[b.matchType] - typeRank[a.matchType];
  });

  // 1. Exact VPA match first across all rules (user rules have priority 300 > default 120)
  if (tx.vpa) {
    const vpaLower = tx.vpa.toLowerCase();
    for (const rule of sorted) {
      if (rule.vpa && rule.vpa.toLowerCase() === vpaLower) {
        return rule;
      }
    }
  }

  // 2. Normalized payee / description fallback
  const payeeUpper = tx.payeeName.toUpperCase();
  const descUpper = tx.description.toUpperCase();

  for (const rule of sorted) {
    const pattern = rule.merchantPattern.toUpperCase().trim();
    if (!pattern) continue;

    if (rule.matchType === "exact") {
      if (payeeUpper === pattern || descUpper === pattern) return rule;
    } else if (rule.matchType === "regex") {
      try {
        const re = new RegExp(rule.merchantPattern, "i");
        if (re.test(payeeUpper) || re.test(descUpper)) return rule;
      } catch {
        // Ignore invalid regex
      }
    } else {
      if (payeeUpper.includes(pattern) || descUpper.includes(pattern)) return rule;
    }
  }

  return null;
}

export interface RouterOptions {
  database?: ExpenseTrackerDB;
  useLLM?: boolean;
  thresholdsOverride?: RouterThresholds;
  onProgress?: (msg: string) => void;
}

/**
 * Classifies transactions using the 8-layer architecture, grouping by `vpa|note` (or `embeddingText`)
 * so each unique payee key is classified once and applied to every matching row.
 */
export async function classifyBatchWithRouter(
  inputs: RoutableTx[],
  options: RouterOptions = {}
): Promise<Decision[]> {
  const database = options.database ?? db;
  await ensureDatabaseSeeded(database);

  const [rules, categories, thresholds, knnExamples] = await Promise.all([
    database.merchantRules.toArray(),
    database.categories.toArray(),
    options.thresholdsOverride ?? settingsRepo.getRouterThresholds(database),
    loadIndex(database),
  ]);

  // Group indices by unique payee groupingKey
  const keyToIndices = new Map<string, number[]>();
  const keyToRepresentative = new Map<string, RoutableTx>();

  inputs.forEach((tx, idx) => {
    const k = tx.key ?? groupingKey(tx);
    const list = keyToIndices.get(k) ?? [];
    list.push(idx);
    keyToIndices.set(k, list);
    if (!keyToRepresentative.has(k)) {
      keyToRepresentative.set(k, tx);
    }
  });

  const decisionsByKey = new Map<string, Decision>();
  const keysNeedingEmbedding: Array<{ key: string; tx: RoutableTx; text: string; weakSuggestion?: string }> = [];

  for (const [key, tx] of keyToRepresentative.entries()) {
    // Layer 0 / P2A personal transfer -> skip kNN and LLM
    if (tx.isTransfer) {
      decisionsByKey.set(key, {
        categoryId: "other",
        source: "rule",
        confidence: 1,
        status: "auto",
        isPersonalTransfer: true,
      });
      continue;
    }

    if (tx.isP2P) {
      decisionsByKey.set(key, {
        categoryId: "other",
        source: "rule",
        confidence: 1,
        status: "auto",
        isPersonalTransfer: true,
      });
      continue;
    }

    if (tx.isRefund) {
      const ruleHit = matchMerchantRuleExactAndPayee(tx, rules);
      decisionsByKey.set(key, {
        categoryId: ruleHit?.categoryId ?? "refund",
        source: "rule",
        confidence: 0.95,
        status: "auto",
        ruleId: ruleHit?.id,
      });
      continue;
    }

    // Layer 2: Merchant rules (exact VPA first, then normalized payee)
    const ruleHit = matchMerchantRuleExactAndPayee(tx, rules);
    if (ruleHit) {
      decisionsByKey.set(key, {
        categoryId: ruleHit.categoryId,
        source: "rule",
        confidence: 1,
        status: "auto",
        ruleId: ruleHit.id,
      });
      continue;
    }

    // Layer 3: Bank-code rules
    const bankCodeHit = matchBankCodeRule(tx, categories);
    if (bankCodeHit) {
      decisionsByKey.set(key, bankCodeHit);
      continue;
    }

    // Layer 4: MCC hook (skips generic 6540, 7399, 5999)
    const mccHit = matchMccHook(tx.mcc);
    if (mccHit) {
      decisionsByKey.set(key, mccHit);
      continue;
    }

    // Layer 5: Keyword dictionary
    const kwHit = matchKeywordDictionary(tx);
    if (kwHit.autoDecision) {
      decisionsByKey.set(key, kwHit.autoDecision);
      continue;
    }

    // Short / digit-only embedding text -> straight to review (Section 19)
    const embText = embeddingText(tx);
    if (!isMeaningfulEmbeddingText(embText)) {
      decisionsByKey.set(key, {
        source: "none",
        confidence: 0,
        status: "review",
        suggestion: kwHit.weakSuggestion,
      });
      continue;
    }

    keysNeedingEmbedding.push({
      key,
      tx,
      text: embText,
      weakSuggestion: kwHit.weakSuggestion,
    });
  }

  // Layer 6 & 7: Batch-embed all remaining unique payees in chunks of 32 (non-blocking)
  if (keysNeedingEmbedding.length > 0 && knnExamples.length > 0) {
    options.onProgress?.(`Embedding ${keysNeedingEmbedding.length} unique payees...`);
    const vectors = await embedTexts(keysNeedingEmbedding.map((item) => item.text));

    for (let i = 0; i < keysNeedingEmbedding.length; i++) {
      const item = keysNeedingEmbedding[i];
      const vec = vectors?.[i];

      if (!vec) {
        // Embedding unavailable or failed: skip layers 6 & 7 gracefully -> review
        decisionsByKey.set(item.key, {
          source: "none",
          confidence: 0,
          status: "review",
          suggestion: item.weakSuggestion,
        });
        continue;
      }

      const knn = predictKnnFromExamples(vec, knnExamples, 5);
      if (!knn) {
        decisionsByKey.set(item.key, {
          source: "none",
          confidence: 0,
          status: "review",
          suggestion: item.weakSuggestion,
        });
        continue;
      }

      // Layer 6: Auto-accept kNN if score and bestSim both clear thresholds
      if (knn.score >= thresholds.knnAutoScore && knn.bestSim >= thresholds.knnAutoSim) {
        decisionsByKey.set(item.key, {
          categoryId: knn.topCategoryId,
          source: "knn",
          confidence: knn.score,
          status: "auto",
        });
        continue;
      }

      // Layer 7: LLM fallback (1 tx per request with 5 retrieved neighbors)
      if (options.useLLM && isLlmFallbackAvailable()) {
        options.onProgress?.(`AI checking ambiguous payee (${i + 1}/${keysNeedingEmbedding.length})...`);
        const llmRes = await classifySingleWithLlmFallback({
          tx: item.tx,
          neighbors: knn.neighbors,
          categories,
        });

        if (
          llmRes &&
          llmRes.categoryId !== "other" &&
          llmRes.categoryId === knn.topCategoryId &&
          llmRes.prob >= thresholds.llmMinProb
        ) {
          decisionsByKey.set(item.key, {
            categoryId: llmRes.categoryId,
            source: "llm",
            confidence: llmRes.prob,
            status: "auto",
          });
          continue;
        }

        // Disagreed or weak -> review with LLM answer (or kNN suggestion) as suggestion
        const fallbackSuggestion =
          llmRes && llmRes.categoryId !== "other"
            ? llmRes.categoryId
            : knn.score >= thresholds.knnSuggest
              ? knn.topCategoryId
              : item.weakSuggestion;

        decisionsByKey.set(item.key, {
          source: "none",
          confidence: knn.score,
          status: "review",
          suggestion: fallbackSuggestion,
        });
        continue;
      }

      // Layer 8: Review (show kNN suggestion only if >= knnSuggest)
      decisionsByKey.set(item.key, {
        source: "none",
        confidence: knn.score,
        status: "review",
        suggestion: knn.score >= thresholds.knnSuggest ? knn.topCategoryId : item.weakSuggestion,
      });
    }
  } else {
    // No labeled examples in index yet -> send remaining unique payees straight to review
    for (const item of keysNeedingEmbedding) {
      decisionsByKey.set(item.key, {
        source: "none",
        confidence: 0,
        status: "review",
        suggestion: item.weakSuggestion,
      });
    }
  }

  // Fan out decision to every input transaction
  return inputs.map((tx) => {
    const k = tx.key ?? groupingKey(tx);
    return (
      decisionsByKey.get(k) ?? {
        source: "none",
        confidence: 0,
        status: "review",
      }
    );
  });
}

export function getCategoryNameById(categories: Category[], id?: string): string {
  if (!id) return "Other";
  return categories.find((c) => c.id === id)?.name ?? id;
}
