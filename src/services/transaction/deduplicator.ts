import { db, type ExpenseTrackerDB } from "../../database/db";
import type { DuplicateResult, NormalizedTransaction } from "../../types";

/**
 * Detects duplicate transactions within the same bank account.
 * Never deduplicates across different bank accounts.
 * Prefers bank referenceNumber when available, falling back to fingerprintHash and (date + normalizedDescription + amount + type).
 */
export async function detectDuplicates(
  transactions: NormalizedTransaction[],
  accountId: string,
  database: ExpenseTrackerDB = db
): Promise<DuplicateResult> {
  const existing = await database.transactions.where("accountId").equals(accountId).toArray();

  const existingHashes = new Set<string>();
  const existingRefs = new Set<string>();
  const existingFallbackKeys = new Set<string>();

  for (const tx of existing) {
    if (tx.fingerprintHash) existingHashes.add(tx.fingerprintHash);
    if (tx.referenceNumber) existingRefs.add(`${tx.referenceNumber}|${tx.amount}|${tx.type}`);
    existingFallbackKeys.add(`${tx.transactionDate}|${tx.description.toUpperCase().trim()}|${tx.amount}|${tx.type}`);
  }

  const seenInBatchHashes = new Set<string>();
  const seenInBatchRefs = new Set<string>();

  let duplicateCount = 0;

  const annotated = transactions.map((tx) => {
    const refKey = tx.referenceNumber ? `${tx.referenceNumber}|${tx.amount}|${tx.type}` : null;
    const fallbackKey = `${tx.transactionDate}|${tx.description.toUpperCase().trim()}|${tx.amount}|${tx.type}`;

    let isDuplicate = false;
    let duplicateReason: string | undefined;

    if (refKey && existingRefs.has(refKey)) {
      isDuplicate = true;
      duplicateReason = `Matches existing transaction reference ${tx.referenceNumber}`;
    } else if (existingHashes.has(tx.fingerprintHash)) {
      isDuplicate = true;
      duplicateReason = "Matches previously imported transaction fingerprint";
    } else if (!tx.referenceNumber && existingFallbackKeys.has(fallbackKey)) {
      isDuplicate = true;
      duplicateReason = "Matches existing transaction on same date, amount, and description";
    } else if (refKey && seenInBatchRefs.has(refKey)) {
      isDuplicate = true;
      duplicateReason = `Duplicate reference ${tx.referenceNumber} within this file`;
    } else if (seenInBatchHashes.has(tx.fingerprintHash)) {
      // Same file exact duplicate without distinct reference; mark as potential duplicate (user can forceKeep)
      isDuplicate = true;
      duplicateReason = "Identical transaction appears multiple times in this statement";
    }

    seenInBatchHashes.add(tx.fingerprintHash);
    if (refKey) seenInBatchRefs.add(refKey);

    if (isDuplicate) duplicateCount++;

    return {
      ...tx,
      isDuplicate,
      duplicateReason,
    };
  });

  return {
    transactions: annotated,
    duplicateCount,
    uniqueCount: annotated.length - duplicateCount,
  };
}
