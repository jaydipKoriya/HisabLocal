import type { ColumnMapping, RawTransaction } from "../../types";
import { rupeesToPaise } from "../../utils/currency";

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
    "withdrawal amount",
    "withdrawal (dr)",
    "withdrawal",
    "debit amount",
    "debit(inr)",
    "debit",
    "spent",
    "dr",
  ]);

  const creditCol = findHeaderMatch(headers, [
    "deposit amt.",
    "deposit amount",
    "deposit (cr)",
    "deposit",
    "credit amount",
    "credit(inr)",
    "credit",
    "received",
    "cr",
  ]);

  // Note: If a statement has a Dr/Cr combined column (e.g. "Dr/Cr") AND an "Amount" column,
  // don't let debitCol/creditCol swallow "Dr/Cr" as both debit & credit!
  const hasCombinedDrCrCol = Boolean(debitCol && creditCol && debitCol === creditCol);

  const effectiveDebit = hasCombinedDrCrCol ? undefined : debitCol;
  const effectiveCredit = hasCombinedDrCrCol ? undefined : creditCol;

  const amountCol =
    !effectiveDebit && !effectiveCredit
      ? findHeaderMatch(headers, ["amount(inr)", "transaction amount", "txn amount", "amount", "value"])
      : undefined;

  const typeCol =
    amountCol || hasCombinedDrCrCol
      ? findHeaderMatch(headers, ["dr / cr", "dr/cr", "cr/dr", "debit/credit", "txn type", "type", "indicator"])
      : undefined;

  const balanceCol = findHeaderMatch(headers, ["closing balance", "available balance", "balance", "bal"]);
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
  const rawTransactions: RawTransaction[] = [];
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

    let debit = mapping.debit ? parseNumericField(row[mapping.debit]) : undefined;
    let credit = mapping.credit ? parseNumericField(row[mapping.credit]) : undefined;

    if (mapping.amount && (debit === undefined || debit === 0) && (credit === undefined || credit === 0)) {
      const rawAmtStr = String(row[mapping.amount] ?? "").trim();
      const parsedAmt = parseNumericField(rawAmtStr);
      if (parsedAmt !== undefined && parsedAmt !== 0) {
        const typeText = mapping.typeColumn ? String(row[mapping.typeColumn] ?? "").toUpperCase() : "";
        const isCreditHint =
          typeText.includes("CR") ||
          typeText.includes("CREDIT") ||
          /\bCR\b/i.test(rawAmtStr);
        const isDebitHint =
          typeText.includes("DR") ||
          typeText.includes("DEBIT") ||
          /\bDR\b/i.test(rawAmtStr) ||
          parsedAmt < 0;

        if (isCreditHint && !isDebitHint) {
          credit = Math.abs(parsedAmt);
        } else {
          debit = Math.abs(parsedAmt);
        }
      }
    }

    if ((debit === undefined || debit === 0) && (credit === undefined || credit === 0)) {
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

    rawTransactions.push({
      date: dateStr,
      description,
      debit: debit && debit > 0 ? Math.abs(debit) : undefined,
      credit: credit && credit > 0 ? Math.abs(credit) : undefined,
      balance,
      referenceNumber,
      mcc,
      rowIndex: idx,
    });
  });

  return { rawTransactions, failedRows, dropReasons };
}
