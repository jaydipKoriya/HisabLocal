import { db, type ExpenseTrackerDB } from "../../database/db";
import type { BankAccount, NormalizedTransaction, Transaction } from "../../types";

const DAY_MS = 86_400_000;

const CREDIT_CARD_PAYMENT_RE = /\b(CREDIT\s*CARD|CC\s*BILL|CARD\s*PAYMENT|CRED\s*CLUB|CRED\s*PAY|BILLDESK.*CARD|AMEX\s*PAY|ICICI\s*CARD|HDFC\s*CARD|SBI\s*CARD|AXIS\s*CARD)\b/i;
const OWN_TRANSFER_HINTS_RE = /\b(SELF\s*TRANSFER|OWN\s*ACCOUNT|INTERNAL\s*TRANSFER|TRF\s*TO\s*SELF|IMPS.*SELF|NEFT.*SELF)\b/i;
const ATM_WITHDRAWAL_RE = /\b(ATM\s*(?:WDL|CASH|WITHDRAWAL)|CASH\s*WDL|NFS\s*CASH|ATW)\b/i;

function isWithinDays(d1: number, d2: number, maxDays: number): boolean {
  return Math.abs(d1 - d2) <= maxDays * DAY_MS;
}

function mentionsAnotherOwnAccount(description: string, accounts: BankAccount[], currentAccountId: string): boolean {
  const upper = description.toUpperCase();
  for (const acc of accounts) {
    if (acc.id === currentAccountId) continue;
    const bankMatch = acc.bankName && upper.includes(acc.bankName.toUpperCase());
    const last4Match = acc.accountNumberLast4 && upper.includes(acc.accountNumberLast4);
    if (last4Match || (bankMatch && /\b(NEFT|IMPS|RTGS|UPI|TRF|TRANSFER|CARD|BILL)\b/.test(upper))) {
      return true;
    }
  }
  return false;
}

/**
 * Detects own-account transfers, credit card bill settlements, and ATM cash withdrawals
 * so they are not double-counted as spending.
 */
export async function detectTransfers(
  incoming: NormalizedTransaction[],
  accountId: string,
  database: ExpenseTrackerDB = db
): Promise<NormalizedTransaction[]> {
  const [accounts, existingTxs] = await Promise.all([
    database.bankAccounts.toArray(),
    database.transactions.toArray(),
  ]);

  const currentAccount = accounts.find((a) => a.id === accountId);
  const otherAccountTxs = existingTxs.filter((t) => t.accountId !== accountId && !t.isDuplicate);
  const matchedExistingIds = new Set<string>();

  return incoming.map((tx) => {
    // 1. ATM withdrawal from bank account -> transfer to cash holdings
    if (tx.type === "debit" && (tx.paymentMode === "ATM" || ATM_WITHDRAWAL_RE.test(tx.description))) {
      return {
        ...tx,
        type: "transfer",
        isTransfer: true,
      };
    }

    // 2. Credit card bill payment from savings/current OR payment received on credit card account
    if (
      (tx.type === "debit" && CREDIT_CARD_PAYMENT_RE.test(tx.description)) ||
      (currentAccount?.accountType === "credit_card" &&
        tx.type === "credit" &&
        /\b(PAYMENT\s*RECEIVED|BILL\s*PAYMENT|AUTOPAY|NEFT|IMPS|UPI|CRED)\b/i.test(tx.description))
    ) {
      return {
        ...tx,
        type: "transfer",
        isTransfer: true,
      };
    }

    // 3. Explicit own-account transfer keywords
    if (OWN_TRANSFER_HINTS_RE.test(tx.description)) {
      return {
        ...tx,
        type: "transfer",
        isTransfer: true,
      };
    }

    // 4. Cross-account matching against existing transactions in OTHER accounts
    const oppositeType = tx.type === "debit" ? "credit" : tx.type === "credit" ? "debit" : null;
    if (oppositeType) {
      const candidate = otherAccountTxs.find((other: Transaction) => {
        if (matchedExistingIds.has(other.id)) return false;
        if (other.amount !== tx.amount) return false;
        if (other.type !== oppositeType && other.type !== "transfer") return false;
        if (!isWithinDays(other.transactionDate, tx.transactionDate, 2)) return false;

        // Require transfer evidence: same ref number, transfer payment mode, or mentions own bank/last4
        const sameRef =
          Boolean(tx.referenceNumber && other.referenceNumber) &&
          tx.referenceNumber === other.referenceNumber;
        const transferMode = ["IMPS", "NEFT", "RTGS", "UPI"].includes(tx.paymentMode);
        const ownAccCue =
          mentionsAnotherOwnAccount(tx.description, accounts, accountId) ||
          mentionsAnotherOwnAccount(other.description, accounts, other.accountId);

        return sameRef || ownAccCue || (transferMode && isWithinDays(other.transactionDate, tx.transactionDate, 1));
      });

      if (candidate) {
        matchedExistingIds.add(candidate.id);
        return {
          ...tx,
          type: "transfer",
          isTransfer: true,
          linkedTransactionId: candidate.id,
        };
      }
    }

    return tx;
  });
}
