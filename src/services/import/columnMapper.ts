import type { ColumnMapping, RawTransaction } from "../../types";
import { rupeesToPaise } from "../../utils/currency";
import {
  inferDirectionFromNarration,
  parseDirectionFromTypeOrToken,
  reconcileDirectionsWithBalance,
} from "./directionResolver";

interface BankPreset {
  bankName: string;
  matchHeaders: string[];
  mapping: Partial<ColumnMapping>;
}

const BANK_PRESETS: BankPreset[] = [
  {
    bankName: "HDFC Bank",
    matchHeaders: ["narration", "withdrawal", "deposit", "closing balance"],
    mapping: {
      date: "Date",
      description: "Narration",
      debit: "Withdrawal",
      credit: "Deposit",
      balance: "Closing Balance",
      referenceNumber: "Chq./Ref.No.",
    },
  },
  {
    bankName: "SBI",
    matchHeaders: ["txn date", "description", "debit", "credit", "balance"],
    mapping: {
      date: "Txn Date",
      description: "Description",
      debit: "Debit",
      credit: "Credit",
      balance: "Balance",
      referenceNumber: "Ref No./Cheque No.",
    },
  },
  {
    bankName: "ICICI Bank",
    matchHeaders: ["transaction date", "transaction remarks", "withdrawal amount", "deposit amount"],
    mapping: {
      date: "Transaction Date",
      description: "Transaction Remarks",
      debit: "Withdrawal Amount",
      credit: "Deposit Amount",
      balance: "Balance",
      referenceNumber: "Cheque Number",
    },
  },
  {
    bankName: "Axis Bank",
    matchHeaders: ["tran date", "particulars", "dr", "cr", "bal"],
    mapping: {
      date: "Tran Date",
      description: "Particulars",
      debit: "DR",
      credit: "CR",
      balance: "BAL",
      referenceNumber: "CHQNO",
    },
  },
];

function findHeaderMatch(headers: string[], candidates: string[]): string | undefined {
  const lowerHeaders = headers.map((h) => ({ orig: h, lower: h.toLowerCase().trim() }));

  // 1. Exact match first
  for (const cand of candidates) {
    const found = lowerHeaders.find((h) => h.lower === cand);
    if (found) return found.orig;
  }

  // 2. Word-boundary or substring match (short <=3 char codes like "dr", "cr", "bal" require word boundary!)
  for (const cand of candidates) {
    if (cand.length <= 3) {
      const wordRe = new RegExp(`(^|[^a-z0-9])${cand}([^a-z0-9]|$)`, "i");
      const found = lowerHeaders.find((h) => wordRe.test(h.lower));
      if (found) return found.orig;
    } else {
      const found = lowerHeaders.find((h) => h.lower.includes(cand));
      if (found) return found.orig;
    }
  }

  return undefined;
}

export function buildHeadersSignature(headers: string[]): string {
  return headers
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
    .join("|");
}

export function detectBankAndMapping(headers: string[]): {
  detectedBank?: string;
  mapping: ColumnMapping;
} {
  const lowerSet = new Set(headers.map((h) => h.trim().toLowerCase()));

  let detectedBank: string | undefined;
  for (const preset of BANK_PRESETS) {
    const matches = preset.matchHeaders.filter((m) =>
      Array.from(lowerSet).some((h) => h === m || h.includes(m))
    );
    if (matches.length >= 3) {
      detectedBank = preset.bankName;
      break;
    }
  }

  const dateCol =
    findHeaderMatch(headers, ["txn date", "transaction date", "tran date", "value date", "date"]) ??
    headers[0] ??
    "";

  const descCol =
    findHeaderMatch(headers, [
      "narration",
      "transaction remarks",
      "transaction particulars",
      "description",
      "particulars",
      "remarks",
      "details",
      "merchant",
    ]) ??
    headers[1] ??
    "";

  const debitCol = findHeaderMatch(headers, [
    "withdrawal amt.",
    "withdrawal amt",
    "withdrawal amount",
    "withdrawal (dr)",
    "withdrawals",
    "withdrawal",
    "debit amt",
    "debit amount",
    "debit(inr)",
    "debit (dr)",
    "debits",
    "debit",
    "dr amt",
    "dr amount",
    "paid out",
    "outflow",
    "spent",
    "dr",
  ]);

  const creditCol = findHeaderMatch(headers, [
    "deposit amt.",
    "deposit amt",
    "deposit amount",
    "deposit (cr)",
    "deposits",
    "deposit",
    "credit amt",
    "credit amount",
    "credit(inr)",
    "credit (cr)",
    "credits",
    "credit",
    "cr amt",
    "cr amount",
    "paid in",
    "inflow",
    "received",
    "cr",
  ]);

  const hasCombinedDrCrCol = Boolean(debitCol && creditCol && debitCol === creditCol);

  const effectiveDebit = hasCombinedDrCrCol ? undefined : debitCol;
  const effectiveCredit = hasCombinedDrCrCol ? undefined : creditCol;

  const amountCol =
    !effectiveDebit && !effectiveCredit
      ? findHeaderMatch(headers, [
          "amount(inr)",
          "amount (inr)",
          "transaction amount",
          "txn amount",
          "txn amt",
          "amount",
          "amt",
          "value",
        ])
      : undefined;

  const typeCol =
    amountCol || hasCombinedDrCrCol
      ? findHeaderMatch(headers, [
          "dr / cr",
          "dr/cr",
          "cr/dr",
          "cr / dr",
          "debit/credit",
          "debit / credit",
          "txn type",
          "transaction type",
          "type",
          "indicator",
          "d/c",
          "dc",
        ])
      : undefined;

  const balanceCol = findHeaderMatch(headers, [
    "closing balance",
    "available balance",
    "running balance",
    "balance",
    "bal",
  ]);
  const refCol = findHeaderMatch(headers, [
    "chq./ref.no.",
    "chq/ref no",
    "ref no./cheque no.",
    "reference number",
    "reference",
    "ref no",
    "utr",
    "cheque number",
    "chqno",
  ]);
  const mccCol = findHeaderMatch(headers, ["mcc", "merchant category code"]);

  return {
    detectedBank,
    mapping: {
      date: dateCol,
      description: descCol,
      debit: effectiveDebit,
      credit: effectiveCredit,
      amount: amountCol,
      typeColumn: typeCol,
      balance: balanceCol,
      referenceNumber: refCol,
      mcc: mccCol,
    },
  };
}

function parseNumericField(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === "") return undefined;
  const str = String(raw).trim();
  if (!str || str === "-" || str === "--") return undefined;
  const paise = rupeesToPaise(str);
  if (paise === 0 && !/\d/.test(str)) return undefined;
  return paise / 100;
}

export interface MappingOutcome {
  rawTransactions: RawTransaction[];
  failedRows: number;
  dropReasons: {
    missingDate: number;
    missingDescription: number;
    missingAmount: number;
    sampleDropped: Array<{ rowIndex: number; reason: string; dateVal: unknown; descVal: unknown }>;
  };
}

export function mapRowsToRawTransactions(
  rows: Record<string, unknown>[],
  mapping: ColumnMapping
): MappingOutcome {
  interface StagedRow {
    dateStr: string;
    description: string;
    amount: number;
    direction?: "debit" | "credit";
    isExplicitColumn: boolean;
    balance?: number;
    referenceNumber?: string;
    mcc?: string;
    rowIndex: number;
  }

  const staged: StagedRow[] = [];
  let failedRows = 0;
  const dropReasons: MappingOutcome["dropReasons"] = {
    missingDate: 0,
    missingDescription: 0,
    missingAmount: 0,
    sampleDropped: [],
  };

  const recordDrop = (idx: number, reason: string, dateVal: unknown, descVal: unknown) => {
    failedRows++;
    if (dropReasons.sampleDropped.length < 4) {
      dropReasons.sampleDropped.push({ rowIndex: idx + 1, reason, dateVal, descVal });
    }
  };

  rows.forEach((row, idx) => {
    const dateVal = row[mapping.date];
    const descVal = row[mapping.description];

    const dateStr = dateVal !== undefined && dateVal !== null ? String(dateVal).trim() : "";
    const description = descVal !== undefined && descVal !== null ? String(descVal).trim() : "";

    if (!dateStr) {
      dropReasons.missingDate++;
      recordDrop(idx, `Missing date in col "${mapping.date}"`, dateVal, descVal);
      return;
    }
    if (!description) {
      dropReasons.missingDescription++;
      recordDrop(idx, `Missing description in col "${mapping.description}"`, dateVal, descVal);
      return;
    }

    const rawDebitVal = mapping.debit ? row[mapping.debit] : undefined;
    const rawCreditVal = mapping.credit ? row[mapping.credit] : undefined;
    const debitParsed = parseNumericField(rawDebitVal);
    const creditParsed = parseNumericField(rawCreditVal);

    const debitAbs = debitParsed !== undefined && debitParsed !== 0 ? Math.abs(debitParsed) : 0;
    const creditAbs = creditParsed !== undefined && creditParsed !== 0 ? Math.abs(creditParsed) : 0;

    let amount = 0;
    let direction: "debit" | "credit" | undefined;
    let isExplicitColumn = false;

    if (creditAbs > 0 && debitAbs === 0) {
      amount = creditAbs;
      direction = "credit";
      isExplicitColumn = true;
    } else if (debitAbs > 0 && creditAbs === 0) {
      amount = debitAbs;
      direction = "debit";
      isExplicitColumn = true;
    } else if (debitAbs > 0 && creditAbs > 0) {
      // Edge case: both mapped columns had non-zero numbers; check Cr/Dr token hints
      const rawDStr = String(rawDebitVal ?? "");
      const rawCStr = String(rawCreditVal ?? "");
      if (parseDirectionFromTypeOrToken(rawCStr) === "credit" && parseDirectionFromTypeOrToken(rawDStr) !== "debit") {
        amount = creditAbs;
        direction = "credit";
      } else {
        amount = debitAbs;
        direction = "debit";
      }
      isExplicitColumn = true;
    } else if (mapping.amount) {
      const rawAmtStr = String(row[mapping.amount] ?? "").trim();
      const parsedAmt = parseNumericField(rawAmtStr);
      if (parsedAmt !== undefined && parsedAmt !== 0) {
        amount = Math.abs(parsedAmt);
        const typeText = mapping.typeColumn ? String(row[mapping.typeColumn] ?? "") : "";
        direction =
          parseDirectionFromTypeOrToken(rawAmtStr, typeText) ??
          inferDirectionFromNarration(description) ??
          undefined;
      }
    }

    if (amount <= 0) {
      dropReasons.missingAmount++;
      recordDrop(
        idx,
        `Zero or unparseable amount (debit="${mapping.debit ?? "none"}", credit="${mapping.credit ?? "none"}", amount="${mapping.amount ?? "none"}")`,
        dateStr,
        description.slice(0, 40)
      );
      return;
    }

    const balance = mapping.balance ? parseNumericField(row[mapping.balance]) : undefined;
    const referenceNumber = mapping.referenceNumber
      ? String(row[mapping.referenceNumber] ?? "").trim() || undefined
      : undefined;
    const mcc = mapping.mcc ? String(row[mapping.mcc] ?? "").trim() || undefined : undefined;

    staged.push({
      dateStr,
      description,
      amount,
      direction,
      isExplicitColumn,
      balance,
      referenceNumber,
      mcc,
      rowIndex: idx,
    });
  });

  // For single-amount rows (not explicit separate Debit/Credit columns),
  // use running balance deltas to resolve exact Debit vs Credit direction!
  const needsBalanceReconciliation = staged.some((s) => !s.isExplicitColumn);
  const reconciled = needsBalanceReconciliation
    ? reconcileDirectionsWithBalance(
        staged.map((s) => ({
          amount: s.amount,
          balance: s.balance,
          direction: s.direction,
        }))
      )
    : null;

  const rawTransactions: RawTransaction[] = staged.map((s, idx) => {
    const finalDirection = s.isExplicitColumn
      ? s.direction ?? "debit"
      : reconciled?.resolvedDirections[idx] ?? s.direction ?? "debit";

    return {
      date: s.dateStr,
      description: s.description,
      debit: finalDirection === "debit" ? s.amount : undefined,
      credit: finalDirection === "credit" ? s.amount : undefined,
      balance: s.balance,
      referenceNumber: s.referenceNumber,
      mcc: s.mcc,
      rowIndex: s.rowIndex,
    };
  });

  return { rawTransactions, failedRows, dropReasons };
}
