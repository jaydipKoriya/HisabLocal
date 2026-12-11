import type {
  NormalizedTransaction,
  ReconciliationOffendingRow,
  StatementReconciliationResult,
} from "../../types";

function getCreditDebitPaise(tx: NormalizedTransaction): { credit: number; debit: number } {
  const dir =
    tx.rawDirection ?? (tx.type === "credit" || tx.type === "refund" ? "credit" : "debit");
  return dir === "credit"
    ? { credit: tx.amount, debit: 0 }
    : { credit: 0, debit: tx.amount };
}

function detectRowOrder(rows: NormalizedTransaction[]): "ascending" | "descending" {
  let ascDateCount = 0;
  let descDateCount = 0;

  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1].transactionDate;
    const curr = rows[i].transactionDate;
    if (curr > prev) ascDateCount++;
    else if (curr < prev) descDateCount++;
  }

  if (ascDateCount > descDateCount) return "ascending";
  if (descDateCount > ascDateCount) return "descending";

  // Same-day statement or tied dates: check which order produces more exact balance transitions
  let ascMatches = 0;
  for (let i = 1; i < rows.length; i++) {
    const prevBal = rows[i - 1].balanceAfterTransaction;
    const currBal = rows[i].balanceAfterTransaction;
    if (prevBal === undefined || currBal === undefined) continue;
    const { credit, debit } = getCreditDebitPaise(rows[i]);
    if (prevBal + credit - debit === currBal) ascMatches++;
  }

  const rev = [...rows].reverse();
  let descMatches = 0;
  for (let i = 1; i < rev.length; i++) {
    const prevBal = rev[i - 1].balanceAfterTransaction;
    const currBal = rev[i].balanceAfterTransaction;
    if (prevBal === undefined || currBal === undefined) continue;
    const { credit, debit } = getCreditDebitPaise(rev[i]);
    if (prevBal + credit - debit === currBal) descMatches++;
  }

  return descMatches > ascMatches ? "descending" : "ascending";
}

/**
 * Deterministic integer-paise statement balance reconciliation (Section 10):
 * - Detects ascending vs descending row order
 * - Checks prevBalance + credit - debit === rowBalance for every row
 * - Checks openingBalance + totalCredits - totalDebits === closingBalance
 */
export function reconcileStatementBalances(
  transactions: NormalizedTransaction[]
): StatementReconciliationResult {
  const withBalance = transactions.filter((t) => t.balanceAfterTransaction !== undefined);

  let totalCreditsPaise = 0;
  let totalDebitsPaise = 0;
  for (const tx of transactions) {
    const { credit, debit } = getCreditDebitPaise(tx);
    totalCreditsPaise += credit;
    totalDebitsPaise += debit;
  }

  if (withBalance.length < 2) {
    return {
      status: "unavailable",
      order: "unknown",
      checkedRows: 0,
      mismatchCount: 0,
      offendingRows: [],
      totalCreditsPaise,
      totalDebitsPaise,
      summaryMatches: true,
    };
  }

  const order = detectRowOrder(withBalance);
  const chronological = order === "descending" ? [...withBalance].reverse() : [...withBalance];

  const offendingRows: ReconciliationOffendingRow[] = [];
  let checkedRows = 0;

  for (let i = 1; i < chronological.length; i++) {
    const prev = chronological[i - 1];
    const curr = chronological[i];
    const prevBal = prev.balanceAfterTransaction!;
    const currBal = curr.balanceAfterTransaction!;
    const { credit, debit } = getCreditDebitPaise(curr);
    const expected = prevBal + credit - debit;
    checkedRows++;

    if (expected !== currBal) {
      offendingRows.push({
        rowIndex: (curr.rowIndex ?? i) + 1,
        rawDate: curr.rawDate,
        description: curr.description,
        expectedBalancePaise: expected,
        actualBalancePaise: currBal,
        diffPaise: currBal - expected,
      });
    }
  }

  // Opening balance + total credits - total debits === closing balance (across rows with balance)
  const first = chronological[0];
  const last = chronological[chronological.length - 1];
  const firstCD = getCreditDebitPaise(first);
  const openingBalancePaise = first.balanceAfterTransaction! - firstCD.credit + firstCD.debit;
  const closingBalancePaise = last.balanceAfterTransaction!;

  let chronoCredits = 0;
  let chronoDebits = 0;
  for (const tx of chronological) {
    const { credit, debit } = getCreditDebitPaise(tx);
    chronoCredits += credit;
    chronoDebits += debit;
  }

  const summaryMatches =
    openingBalancePaise + chronoCredits - chronoDebits === closingBalancePaise;

  const mismatchCount = offendingRows.length + (offendingRows.length === 0 && !summaryMatches ? 1 : 0);

  return {
    status: mismatchCount > 0 ? "mismatch" : "ok",
    order,
    checkedRows,
    mismatchCount,
    offendingRows,
    openingBalancePaise,
    closingBalancePaise,
    totalCreditsPaise,
    totalDebitsPaise,
    summaryMatches,
  };
}
