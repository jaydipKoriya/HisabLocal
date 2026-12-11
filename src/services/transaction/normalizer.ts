import type { NormalizedTransaction, PaymentMode, RawTransaction, TransactionType } from "../../types";
import { rupeesToPaise } from "../../utils/currency";
import { generateId, sha256Hex } from "../../utils/crypto";
import { formatDateISO, parseStatementDate } from "../../utils/dates";
import { groupingKey } from "../categorization/engine/text";
import { buildTxInputFromNarration } from "../import/narrationParser";

const PAYMENT_PREFIXES = /^(?:UPI|IMPS|NEFT|RTGS|POS|ATM|ACH|NACH|ECS|MMT|BIL|INB|MBK|CARD|PURCHASE|WDL|DEP|BY|TO)\b[\s/\-:]*/i;

/**
 * Cleans bank narration into a normalized merchant/payee token.
 * Examples:
 * - "UPI/P2M/458712/SWIGGY/abc@okaxis" -> "SWIGGY"
 * - "POS 000123 NETFLIX.COM" -> "NETFLIX"
 */
export function normalizeDescription(description: string): string {
  let text = description.toUpperCase().trim();

  // Remove UPI handles like abc@okaxis, xyz@ybl
  text = text.replace(/\b[A-Z0-9._-]+@[A-Z0-9._-]+\b/g, " ");

  // Remove domain suffixes like .COM, .IN, .CO.IN
  text = text.replace(/\.(COM|IN|CO\.IN|NET|ORG)\b/g, " ");

  // Handle slash-separated UPI/IMPS/NEFT strings by extracting meaningful merchant segments
  if (text.includes("/")) {
    const segments = text
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((seg) => {
        if (/^(UPI|P2M|P2A|P2P|IMPS|NEFT|RTGS|DR|CR|INB|MOB|TXN|PAY|PAYMENT|MERCHANT)$/i.test(seg)) {
          return false;
        }
        // Skip pure long reference numbers (6+ digits) or alphanumeric UTRs
        if (/^\d{5,}$/.test(seg)) return false;
        if (/^[A-Z]{2,5}\d{6,}$/.test(seg)) return false;
        if (/^X+\d{4}$/i.test(seg)) return false;
        return true;
      });
    if (segments.length > 0) {
      text = segments.join(" ");
    }
  }

  // Strip leading payment prefixes repeatedly
  for (let i = 0; i < 3; i++) {
    text = text.replace(PAYMENT_PREFIXES, "");
  }

  // Strip standalone long reference numbers (5+ digits) while preserving short meaningful numbers (like 1MG, 7ELEVEN)
  text = text.replace(/\b\d{5,}\b/g, " ");
  // Strip leading zero-padded POS terminal codes like 000123
  text = text.replace(/\b0{2,}\d+\b/g, " ");

  // Remove extraneous punctuation while keeping spaces and alphanumeric chars
  text = text.replace(/[^A-Z0-9\s&']/g, " ").replace(/\s+/g, " ").trim();

  return text || description.toUpperCase().trim();
}

export function detectPaymentMode(description: string): PaymentMode {
  const upper = description.toUpperCase();
  if (/\bUPI\b|@OK|@YBL|@IBL|@AXL|@PAYTM/.test(upper)) return "UPI";
  if (/\bIMPS\b/.test(upper)) return "IMPS";
  if (/\bNEFT\b/.test(upper)) return "NEFT";
  if (/\bRTGS\b/.test(upper)) return "RTGS";
  if (/\bATM\b|CASH\s*WDL|ATM\s*CASH/.test(upper)) return "ATM";
  if (/\bPOS\b|\bCARD\b|\bVISA\b|\bMASTERCARD\b|\bRUPAY\b|\bECOM\b/.test(upper)) return "CARD";
  if (/\bCASH\b/.test(upper)) return "CASH";
  return "OTHER";
}

export function extractReferenceNumber(description: string, explicitRef?: string): string | undefined {
  if (explicitRef && explicitRef.trim() && explicitRef.trim() !== "-" && explicitRef.trim() !== "0") {
    return explicitRef.trim();
  }
  // Common Indian bank reference formats in UPI/IMPS/NEFT narrations (9-16 digit UTRs)
  const upiMatch = description.match(/(?:UPI|IMPS|NEFT|RTGS)[/\-\s]+(?:P2[AMP][/\-\s]+)?(\d{9,16})/i);
  if (upiMatch) return upiMatch[1];

  const utrMatch = description.match(/\b([A-Z]{4}\d{10,18}|\d{12,16})\b/);
  if (utrMatch) return utrMatch[1];

  return undefined;
}

export function buildTransactionFingerprint(params: {
  accountId: string;
  dateISO: string;
  normalizedDescription: string;
  debitPaise: number;
  creditPaise: number;
  referenceNumber?: string;
}): string {
  return [
    params.accountId,
    params.dateISO,
    params.normalizedDescription,
    params.debitPaise,
    params.creditPaise,
    params.referenceNumber ?? "",
  ].join("|");
}

export async function normalizeTransactionsWithDiagnostics(
  rawList: RawTransaction[],
  accountId: string
): Promise<{ transactions: NormalizedTransaction[]; invalidDateSamples: string[]; invalidDateCount: number }> {
  const results: NormalizedTransaction[] = [];
  const invalidDateSamples: string[] = [];
  let invalidDateCount = 0;

  for (const raw of rawList) {
    const parsedDate = parseStatementDate(raw.date);
    if (!parsedDate) {
      invalidDateCount++;
      if (invalidDateSamples.length < 5) {
        invalidDateSamples.push(String(raw.date));
      }
      continue;
    }

    const debitPaise = raw.debit ? rupeesToPaise(raw.debit) : 0;
    const creditPaise = raw.credit ? rupeesToPaise(raw.credit) : 0;

    if (debitPaise <= 0 && creditPaise <= 0) continue;

    const type: TransactionType = creditPaise > 0 && debitPaise === 0 ? "credit" : "debit";
    const amount = type === "credit" ? creditPaise : debitPaise;
    const normalizedDescription = normalizeDescription(raw.description);
    const parsedTx = buildTxInputFromNarration({
      description: raw.description,
      normalizedFallback: normalizedDescription,
      amount,
      direction: type === "credit" ? "credit" : "debit",
    });
    const paymentMode = detectPaymentMode(raw.description);
    const referenceNumber = parsedTx.referenceNumber ?? extractReferenceNumber(raw.description, raw.referenceNumber);
    const payeeKey = groupingKey(parsedTx);
    const balanceAfterTransaction =
      raw.balance !== undefined ? rupeesToPaise(raw.balance) : undefined;

    const dateISO = formatDateISO(parsedDate);
    const fingerprint = buildTransactionFingerprint({
      accountId,
      dateISO,
      normalizedDescription,
      debitPaise,
      creditPaise,
      referenceNumber,
    });
    const fingerprintHash = await sha256Hex(fingerprint);

    results.push({
      tempId: generateId(),
      accountId,
      transactionDate: parsedDate,
      rawDate: raw.date,
      rowIndex: raw.rowIndex,
      rawDirection: type === "credit" ? "credit" : "debit",
      description: raw.description.trim(),
      normalizedDescription,
      payeeName: parsedTx.payeeName,
      vpa: parsedTx.vpa,
      note: parsedTx.note,
      payeeKey,
      isP2P: parsedTx.isP2P,
      amount,
      type: parsedTx.isP2P ? "transfer" : type,
      paymentMode,
      referenceNumber,
      balanceAfterTransaction,
      mcc: raw.mcc,
      fingerprintHash,
      isTransfer: parsedTx.isP2P,
      isDuplicate: false,
    });
  }

  return { transactions: results, invalidDateSamples, invalidDateCount };
}

export async function normalizeTransactions(
  rawList: RawTransaction[],
  accountId: string
): Promise<NormalizedTransaction[]> {
  const { transactions } = await normalizeTransactionsWithDiagnostics(rawList, accountId);
  return transactions;
}
