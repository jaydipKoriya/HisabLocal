import { db, type ExpenseTrackerDB } from "../../database/db";
import type { NormalizedTransaction, Transaction } from "../../types";

const DAY_MS = 86_400_000;
const REFUND_KEYWORD_RE = /\b(REFUND|REVERSAL|REV\b|CASHBACK|CHARGEBACK|RETURN)\b/i;

function shareMerchantToken(a: string, b: string): boolean {
  const wordsA = a
    .toUpperCase()
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  const wordsB = new Set(
    b
      .toUpperCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3)
  );
  return wordsA.some((w) => wordsB.has(w));
}

/**
 * Identifies refunds (credit matching a prior debit from the same merchant/amount or explicit refund narration)
 * so they offset spending instead of inflating income.
 */
export async function detectRefunds(
  incoming: NormalizedTransaction[],
  accountId: string,
  database: ExpenseTrackerDB = db
): Promise<NormalizedTransaction[]> {
  const existingDebits = (await database.transactions.where("accountId").equals(accountId).toArray()).filter(
    (t: Transaction) => t.type === "debit" && !t.isDuplicate
  );

  // Also allow matching debits within the same incoming batch
  const batchDebits = incoming.filter((t) => t.type === "debit");

  return incoming.map((tx) => {
    if (tx.type !== "credit" || tx.isTransfer) return tx;

    const hasRefundKeyword = REFUND_KEYWORD_RE.test(tx.description);

    // Try matching prior debit in DB or earlier in batch
    const matchedDbDebit = existingDebits.find((d) => {
      const withinWindow = tx.transactionDate >= d.transactionDate && tx.transactionDate - d.transactionDate <= 45 * DAY_MS;
      if (!withinWindow) return false;
      if (d.amount !== tx.amount) return false;
      return shareMerchantToken(d.merchantName ?? d.description, tx.normalizedDescription);
    });

    if (matchedDbDebit) {
      return {
        ...tx,
        type: "refund",
        linkedTransactionId: matchedDbDebit.id,
      };
    }

    const matchedBatchDebit = batchDebits.find((d) => {
      const withinWindow = tx.transactionDate >= d.transactionDate && tx.transactionDate - d.transactionDate <= 45 * DAY_MS;
      if (!withinWindow) return false;
      if (d.amount !== tx.amount) return false;
      return shareMerchantToken(d.normalizedDescription, tx.normalizedDescription);
    });

    if (matchedBatchDebit || hasRefundKeyword) {
      return {
        ...tx,
        type: "refund",
        linkedTransactionId: matchedBatchDebit?.tempId,
      };
    }

    return tx;
  });
}
