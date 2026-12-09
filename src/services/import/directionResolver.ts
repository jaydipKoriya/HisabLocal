const CREDIT_TYPE_RE = /^(C|CR|CREDIT|CRED|DEPOSIT|DEP|IN|INCOME|RECEIVED|\+)$/i;
const DEBIT_TYPE_RE = /^(D|DR|DEBIT|DEB|WITHDRAWAL|WDL|OUT|EXPENSE|PAID|-)$/i;

const CREDIT_NARRATION_RE =
  /\b(CR|CREDIT|CREDITED|DEPOSIT|SALARY|SAL|REFUND|REVERSAL|INTEREST|INT\.?\s*PD|DIVIDEND|CASHBACK|RECD|RECEIVED|BY\s+TRANSFER|BY\s+CASH|BY\s+CLG|BY\s+CLEARING|INWARD|UPI[-\s/]*CR|IMPS[-\s/]*CR|NEFT[-\s/]*CR|ACH[-\s/]*CR)\b/i;

const DEBIT_NARRATION_RE =
  /\b(DR|DEBIT|DEBITED|WITHDRAWAL|WDL|ATM|POS|PURCHASE|PAID\s+TO|TO\s+TRANSFER|OUTWARD|UPI[-\s/]*DR|IMPS[-\s/]*DR|NEFT[-\s/]*DR|CHARGES|FEE)\b/i;

export function parseDirectionFromTypeOrToken(
  rawAmountStr: string,
  typeColVal?: string
): "debit" | "credit" | null {
  const typeTrim = (typeColVal ?? "").trim();
  if (typeTrim) {
    if (CREDIT_TYPE_RE.test(typeTrim) || /\b(CREDIT|DEPOSIT|CR)\b/i.test(typeTrim)) {
      return "credit";
    }
    if (DEBIT_TYPE_RE.test(typeTrim) || /\b(DEBIT|WITHDRAWAL|DR)\b/i.test(typeTrim)) {
      return "debit";
    }
  }

  const amt = rawAmountStr.trim();
  if (!amt) return null;

  // Handle "1200.00Cr", "1200.00 CR", "Cr 1200", "(Cr)", "+1200"
  if (/(?:^|[\d)\s.])CR(?:\b|$)/i.test(amt) || /^CR\b/i.test(amt) || /^\s*\+/.test(amt)) {
    return "credit";
  }
  // Handle "450.00Dr", "450.00 DR", "Dr 450", "(Dr)", "-450", "(450.00)"
  if (
    /(?:^|[\d)\s.])DR(?:\b|$)/i.test(amt) ||
    /^DR\b/i.test(amt) ||
    /^\s*-/.test(amt) ||
    /^\s*\([^)]*\d[^)]*\)\s*$/.test(amt)
  ) {
    return "debit";
  }

  return null;
}

export function inferDirectionFromNarration(description: string): "debit" | "credit" | null {
  const hasCredit = CREDIT_NARRATION_RE.test(description);
  const hasDebit = DEBIT_NARRATION_RE.test(description);
  if (hasCredit && !hasDebit) return "credit";
  if (hasDebit && !hasCredit) return "debit";
  return null;
}

export interface BalanceReconcilableItem {
  amount: number;
  balance?: number;
  direction?: "debit" | "credit";
}

/**
 * Infers exact debit/credit direction using running balance changes across rows.
 * Automatically detects whether the statement is chronological (oldest-first)
 * or reverse-chronological (newest-first).
 */
export function reconcileDirectionsWithBalance<T extends BalanceReconcilableItem>(
  items: T[],
  openingBalance?: number
): {
  resolvedDirections: Array<"debit" | "credit" | undefined>;
  order: "ascending" | "descending" | "unknown";
  matchedCount: number;
} {
  if (items.length === 0) {
    return { resolvedDirections: [], order: "unknown", matchedCount: 0 };
  }

  const tolerance = 1.01; // Allow <= ₹1.01 rounding tolerance

  // Test ascending (oldest-first: items[i] happens AFTER items[i-1])
  const ascDirs: Array<"debit" | "credit" | undefined> = new Array(items.length).fill(undefined);
  let ascMatches = 0;
  for (let i = 0; i < items.length; i++) {
    const currBal = items[i].balance;
    const prevBal = i === 0 ? openingBalance : items[i - 1].balance;
    if (currBal === undefined || prevBal === undefined) continue;
    const delta = currBal - prevBal;
    if (Math.abs(delta - items[i].amount) <= tolerance) {
      ascDirs[i] = "credit";
      ascMatches++;
    } else if (Math.abs(delta + items[i].amount) <= tolerance) {
      ascDirs[i] = "debit";
      ascMatches++;
    }
  }

  // Test descending (newest-first: items[i] happens AFTER items[i+1])
  const descDirs: Array<"debit" | "credit" | undefined> = new Array(items.length).fill(undefined);
  let descMatches = 0;
  for (let i = 0; i < items.length; i++) {
    const balAfter = items[i].balance;
    const balBefore = i + 1 < items.length ? items[i + 1].balance : openingBalance;
    if (balAfter === undefined || balBefore === undefined) continue;
    const delta = balAfter - balBefore;
    if (Math.abs(delta - items[i].amount) <= tolerance) {
      descDirs[i] = "credit";
      descMatches++;
    } else if (Math.abs(delta + items[i].amount) <= tolerance) {
      descDirs[i] = "debit";
      descMatches++;
    }
  }

  if (ascMatches === 0 && descMatches === 0) {
    return {
      resolvedDirections: items.map((it) => it.direction),
      order: "unknown",
      matchedCount: 0,
    };
  }

  const isDesc = descMatches > ascMatches;
  const bestDirs = isDesc ? descDirs : ascDirs;

  return {
    resolvedDirections: items.map((it, idx) => bestDirs[idx] ?? it.direction),
    order: isDesc ? "descending" : "ascending",
    matchedCount: isDesc ? descMatches : ascMatches,
  };
}
