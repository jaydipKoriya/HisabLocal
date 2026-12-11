import { startOfDay } from "date-fns";
import { db, type ExpenseTrackerDB } from "../../database/db";
import type {
  BankAccount,
  ClassifiedTransaction,
  ManualLinkCandidate,
  Transaction,
} from "../../types";
import { embedTexts } from "../ai/embeddingClient";
import { dotProduct } from "../categorization/engine/knn";

const DAY_MS = 86_400_000;
const MIN_COSINE_SIM = 0.6;
const MIN_TOKEN_OVERLAP = 0.5;

const BOILERPLATE_TOKENS = new Set([
  "upi",
  "p2m",
  "p2a",
  "p2p",
  "imps",
  "neft",
  "rtgs",
  "pos",
  "card",
  "atm",
  "txn",
  "pay",
  "payment",
  "transfer",
  "bank",
  "hdfc",
  "sbi",
  "icici",
  "axis",
  "yes",
  "manual",
]);

function normalizeTextForTokens(text: string): string {
  return text
    .toLowerCase()
    .replace(/\b[a-z0-9._-]+@[a-z0-9._-]+\b/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(text: string): Set<string> {
  const clean = normalizeTextForTokens(text);
  const tokens = clean
    .split(" ")
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t) && !BOILERPLATE_TOKENS.has(t));
  return new Set(tokens);
}

export function computeTokenSimilarity(manualText: string, importText: string): number {
  const cleanM = normalizeTextForTokens(manualText);
  const cleanI = normalizeTextForTokens(importText);
  if (!cleanM || !cleanI) return 0;

  if (cleanM.length >= 3 && (cleanI.includes(cleanM) || cleanM.includes(cleanI))) {
    return 0.95;
  }

  const tokensM = tokenize(manualText);
  const tokensI = tokenize(importText);
  if (tokensM.size === 0 || tokensI.size === 0) return 0;

  let intersection = 0;
  for (const t of tokensM) {
    if (tokensI.has(t)) intersection++;
  }
  if (intersection === 0) return 0;

  const overlapCoeff = intersection / Math.min(tokensM.size, tokensI.size);
  const unionSize = tokensM.size + tokensI.size - intersection;
  const jaccard = unionSize > 0 ? intersection / unionSize : 0;

  return Math.min(1, Math.max(overlapCoeff * 0.9, jaccard));
}

function isWithinOneDay(tsA: number, tsB: number): boolean {
  const dayA = startOfDay(new Date(tsA)).getTime();
  const dayB = startOfDay(new Date(tsB)).getTime();
  return Math.abs(dayA - dayB) <= DAY_MS;
}

function buildManualMatchText(tx: Transaction): string {
  return [tx.merchantName, tx.payeeName, tx.note, tx.notes, tx.description]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join(" ");
}

function buildImportMatchText(tx: ClassifiedTransaction): string {
  return [tx.merchantName, tx.payeeName, tx.note, tx.normalizedDescription, tx.description]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join(" ");
}

function isAccountEligible(
  manualAccId: string,
  importAccId: string,
  accountMap: Map<string, BankAccount>
): boolean {
  if (manualAccId === importAccId) return true;
  const manualType = accountMap.get(manualAccId)?.accountType;
  const importType = accountMap.get(importAccId)?.accountType;
  return manualType !== "cash" && importType !== "cash";
}

/**
 * Matches incoming imported preview rows against unlinked manual transactions (Section 5.5).
 * - Same direction, exact equal amount in paise, date within 1 day
 * - Manual account is same account OR Cash is not involved
 * - Embedding cosine >= 0.60 or token overlap >= 0.50
 * - 1 strong candidate -> auto-selected; >1 candidates -> user selects (default none)
 */
export async function findManualLinkCandidates(
  importedTxs: ClassifiedTransaction[],
  database: ExpenseTrackerDB = db
): Promise<ClassifiedTransaction[]> {
  const [allTxs, accounts] = await Promise.all([
    database.transactions.toArray(),
    database.bankAccounts.toArray(),
  ]);

  const unlinkedManual = allTxs.filter(
    (t) => t.source === "manual" && !t.mergedIntoId && !t.isDuplicate
  );
  if (unlinkedManual.length === 0) {
    return importedTxs;
  }

  const accountMap = new Map(accounts.map((a) => [a.id, a]));

  // First pass: narrow structural candidates (direction, exact amount, <= 1 day, account rule)
  const structuralPairs = new Map<number, Transaction[]>();
  const textsToEmbed = new Set<string>();

  importedTxs.forEach((imp, idx) => {
    if (imp.isDuplicate || imp.isTransfer || imp.type === "transfer") return;
    const impDir = imp.type === "credit" || imp.type === "refund" ? "credit" : "debit";

    const matches = unlinkedManual.filter((m) => {
      if (m.amount !== imp.amount) return false;
      const mDir = m.type === "credit" || m.type === "refund" ? "credit" : "debit";
      if (mDir !== impDir) return false;
      if (!isWithinOneDay(m.transactionDate, imp.transactionDate)) return false;
      return isAccountEligible(m.accountId, imp.accountId, accountMap);
    });

    if (matches.length > 0) {
      structuralPairs.set(idx, matches);
      const impText = normalizeTextForTokens(buildImportMatchText(imp));
      if (impText) textsToEmbed.add(impText);
      for (const m of matches) {
        const mText = normalizeTextForTokens(buildManualMatchText(m));
        if (mText) textsToEmbed.add(mText);
      }
    }
  });

  if (structuralPairs.size === 0) {
    return importedTxs;
  }

  // Best-effort embedding similarity when embedder is available
  const embeddingMap = new Map<string, Float32Array>();
  const textList = Array.from(textsToEmbed);
  if (textList.length > 0) {
    try {
      const vectors = await embedTexts(textList);
      if (vectors) {
        textList.forEach((txt, i) => {
          const vec = vectors[i];
          if (vec) embeddingMap.set(txt, vec);
        });
      }
    } catch {
      // Fall back to token similarity when embeddings aren't available
    }
  }

  const autoClaimedManualIds = new Set<string>();

  return importedTxs.map((imp, idx) => {
    const matches = structuralPairs.get(idx);
    if (!matches || matches.length === 0) return imp;

    const impRawText = buildImportMatchText(imp);
    const impNorm = normalizeTextForTokens(impRawText);
    const impVec = embeddingMap.get(impNorm);

    const candidates: ManualLinkCandidate[] = [];

    for (const m of matches) {
      const mRawText = buildManualMatchText(m);
      const mNorm = normalizeTextForTokens(mRawText);
      const mVec = embeddingMap.get(mNorm);

      const tokenScore = computeTokenSimilarity(mRawText, impRawText);
      const cosineScore = impVec && mVec ? dotProduct(impVec, mVec) : 0;

      const passesEmbedding = cosineScore >= MIN_COSINE_SIM;
      const passesToken = tokenScore >= MIN_TOKEN_OVERLAP;
      if (!passesEmbedding && !passesToken) continue;

      const sameAccountBoost = m.accountId === imp.accountId ? 0.05 : 0;
      const bestScore = Math.min(1, Math.max(cosineScore, tokenScore) + sameAccountBoost);
      const acc = accountMap.get(m.accountId);

      candidates.push({
        manualTxId: m.id,
        transactionDate: m.transactionDate,
        amount: m.amount,
        accountId: m.accountId,
        accountLabel: acc ? `${acc.bankName} · ${acc.accountName}` : undefined,
        merchantOrNote: m.merchantName || m.note || m.description,
        categoryId: m.categoryId,
        notes: m.notes ?? m.note,
        tags: m.tags,
        score: Math.round(bestScore * 100) / 100,
        matchMethod: passesEmbedding ? "embedding" : "token",
      });
    }

    if (candidates.length === 0) return imp;

    candidates.sort((a, b) => b.score - a.score);

    let selectedManualLinkId: string | undefined;
    if (candidates.length === 1 && !autoClaimedManualIds.has(candidates[0].manualTxId)) {
      selectedManualLinkId = candidates[0].manualTxId;
      autoClaimedManualIds.add(selectedManualLinkId);
    }

    return {
      ...imp,
      linkCandidates: candidates,
      selectedManualLinkId,
    };
  });
}
