import { rupeesToPaise } from "../../utils/currency";
import { readFileAsArrayBuffer } from "../../utils/fileReader";
import type { ParsedTableResult } from "./csvParser";
import {
  inferDirectionFromNarration,
  parseDirectionFromTypeOrToken,
  reconcileDirectionsWithBalance,
} from "./directionResolver";

export interface PDFParseOptions {
  enableOCRFallback?: boolean;
  onProgress?: (message: string) => void;
}

// Supports: 08-12-2026, 08/12/2026, 08.12.2026, 08-Dec-2026, 08 Dec 2026, 08-DEC-26, 2026-12-08, optional leading Sl.No.
const DATE_LINE_START =
  /^(?:\d{1,4}[.)]?\s+)?(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}[\s-/][A-Za-z]{3}[\s-,/]+\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2})\b/;

const MONEY_TOKEN_RE =
  /(?:(?:CR|DR)\s*)?(?:₹|INR|Rs\.?)?\s*-?\(?\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?\)?(?:\s*(?:CR|DR))?/gi;

interface TextItemLike {
  str: string;
  transform?: number[];
}

interface PositionedLine {
  text: string;
  tokens: Array<{ x: number; str: string }>;
}

/**
 * Reconstructs lines from PDF.js text items grouped by Y coordinate while keeping X coordinates.
 */
function groupTextItemsIntoPositionedLines(items: TextItemLike[]): PositionedLine[] {
  const buckets = new Map<number, Array<{ x: number; str: string }>>();

  for (const item of items) {
    const str = item.str?.trim();
    if (!str) continue;
    const x = item.transform ? item.transform[4] : 0;
    const y = item.transform ? Math.round(item.transform[5] / 3) * 3 : 0;
    const row = buckets.get(y) ?? [];
    row.push({ x, str });
    buckets.set(y, row);
  }

  const sortedYs = Array.from(buckets.keys()).sort((a, b) => b - a);
  return sortedYs.map((y) => {
    const tokens = buckets.get(y)!.sort((a, b) => a.x - b.x);
    return {
      text: tokens.map((t) => t.str).join(" ").replace(/\s+/g, " ").trim(),
      tokens,
    };
  });
}

function isLikelyMoneyToken(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed || !/\d/.test(trimmed)) return false;
  if (/\d+\.\d{1,2}/.test(trimmed)) return true;
  if (/,\d{2,3}/.test(trimmed)) return true;
  if (/(?:CR|DR|₹|INR|Rs)/i.test(trimmed)) return true;
  return false;
}

function detectColumnXs(lines: PositionedLine[]): {
  debitColX?: number;
  creditColX?: number;
  openingBalance?: number;
} {
  let debitColX: number | undefined;
  let creditColX: number | undefined;
  let openingBalance: number | undefined;

  for (const line of lines.slice(0, 80)) {
    const lower = line.text.toLowerCase();
    if (
      openingBalance === undefined &&
      /opening\s*balance|balance\s*brought\s*forward|b\/f/i.test(lower)
    ) {
      const m = Array.from(line.text.matchAll(MONEY_TOKEN_RE))
        .map((x) => x[0].trim())
        .filter(isLikelyMoneyToken);
      if (m.length > 0) {
        openingBalance = rupeesToPaise(m[m.length - 1]) / 100;
      }
    }

    if (debitColX === undefined || creditColX === undefined) {
      for (const tok of line.tokens) {
        const tl = tok.str.toLowerCase().trim();
        if (debitColX === undefined && /^(withdrawal|withdrawals|debit|dr|debit\s*amt.*)$/i.test(tl)) {
          debitColX = tok.x;
        } else if (
          creditColX === undefined &&
          /^(deposit|deposits|credit|cr|credit\s*amt.*)$/i.test(tl)
        ) {
          creditColX = tok.x;
        }
      }
    }
  }

  return { debitColX, creditColX, openingBalance };
}

function findTokenXForAmount(
  tokens: Array<{ x: number; str: string }> | undefined,
  amountStr: string
): number | undefined {
  if (!tokens || tokens.length === 0) return undefined;
  const cleanTarget = amountStr.replace(/[^\d.]/g, "");
  if (!cleanTarget) return undefined;
  const found = tokens.find((t) => t.str.replace(/[^\d.]/g, "") === cleanTarget);
  return found?.x;
}

function extractRowsInternal(positionedLines: PositionedLine[]): ParsedTableResult {
  const logs: string[] = [];
  logs.push(`PDF parser: received ${positionedLines.length} extracted text lines.`);

  if (positionedLines.length > 0) {
    logs.push(
      `PDF sample lines (first 5): ${positionedLines
        .slice(0, 5)
        .map((l, i) => `[${i + 1}] "${l.text.slice(0, 120)}"`)
        .join(" | ")}`
    );
  }

  const { debitColX, creditColX, openingBalance } = detectColumnXs(positionedLines);
  if (debitColX !== undefined || creditColX !== undefined) {
    logs.push(
      `PDF column X-positions: debitX=${debitColX !== undefined ? Math.round(debitColX) : "-"}, creditX=${creditColX !== undefined ? Math.round(creditColX) : "-"}.`
    );
  }
  if (openingBalance !== undefined) {
    logs.push(`PDF opening balance detected: ${openingBalance.toFixed(2)}.`);
  }

  const mergedLines: Array<{ text: string; tokens: Array<{ x: number; str: string }> }> = [];
  for (const line of positionedLines) {
    const trimmed = line.text.trim();
    if (!trimmed) continue;
    if (DATE_LINE_START.test(trimmed)) {
      mergedLines.push({ text: trimmed, tokens: [...line.tokens] });
    } else if (
      mergedLines.length > 0 &&
      !/^(page\s+\d+|opening balance|closing balance|statement|total|balance brought|generated on)/i.test(
        trimmed
      )
    ) {
      if (mergedLines[mergedLines.length - 1].text.length < 240) {
        mergedLines[mergedLines.length - 1].text += ` ${trimmed}`;
        mergedLines[mergedLines.length - 1].tokens.push(...line.tokens);
      }
    }
  }

  logs.push(`PDF parser: matched ${mergedLines.length} date-anchored candidate lines.`);

  const headers = ["Date", "Description", "Debit", "Credit", "Balance"];
  interface DraftRow {
    dateStr: string;
    description: string;
    amountToken: string;
    amountNum: number;
    balanceToken: string;
    balanceNum?: number;
    explicitPair?: { debit: string; credit: string };
    direction?: "debit" | "credit";
  }

  const drafts: DraftRow[] = [];
  let noMoneySkipped = 0;

  for (const line of mergedLines) {
    const dateMatch = line.text.match(DATE_LINE_START);
    if (!dateMatch) continue;

    const dateStr = dateMatch[1];
    const remainder = line.text.slice(dateMatch[0].length).trim();

    const remainderWithoutValueDate = remainder.replace(
      /^(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}[\s-/][A-Za-z]{3}[\s-,/]+\d{2,4})\s+/,
      ""
    );

    const matches = Array.from(remainderWithoutValueDate.matchAll(MONEY_TOKEN_RE))
      .map((m) => ({ value: m[0].trim(), index: m.index ?? 0 }))
      .filter((m) => isLikelyMoneyToken(m.value));

    if (matches.length === 0) {
      noMoneySkipped++;
      continue;
    }

    const firstMoneyIdx = matches[0].index;
    const description = remainderWithoutValueDate.slice(0, firstMoneyIdx).trim() || remainderWithoutValueDate;
    const numericValues = matches.map((m) => m.value);

    if (numericValues.length >= 3) {
      // Three trailing numbers: e.g. Withdrawal, Deposit, Balance
      const v1 = numericValues[numericValues.length - 3];
      const v2 = numericValues[numericValues.length - 2];
      const bal = numericValues[numericValues.length - 1];
      const n1 = Math.abs(rupeesToPaise(v1) / 100);
      const n2 = Math.abs(rupeesToPaise(v2) / 100);
      const balNum = rupeesToPaise(bal) / 100;

      if (n1 > 0 && n2 === 0) {
        drafts.push({
          dateStr,
          description,
          amountToken: v1,
          amountNum: n1,
          balanceToken: bal,
          balanceNum: balNum,
          direction: parseDirectionFromTypeOrToken(v1) ?? "debit",
        });
      } else if (n2 > 0 && n1 === 0) {
        drafts.push({
          dateStr,
          description,
          amountToken: v2,
          amountNum: n2,
          balanceToken: bal,
          balanceNum: balNum,
          direction: parseDirectionFromTypeOrToken(v2) ?? "credit",
        });
      } else {
        drafts.push({
          dateStr,
          description,
          amountToken: n1 > 0 ? v1 : v2,
          amountNum: n1 > 0 ? n1 : n2,
          balanceToken: bal,
          balanceNum: balNum,
          explicitPair: { debit: v1, credit: v2 },
        });
      }
      continue;
    }

    const amountToken = numericValues[0];
    const balanceToken = numericValues.length >= 2 ? numericValues[1] : "";
    const amountNum = Math.abs(rupeesToPaise(amountToken) / 100);
    const balanceNum = balanceToken ? rupeesToPaise(balanceToken) / 100 : undefined;

    // 1. Explicit Cr/Dr token hint
    let tentativeDir = parseDirectionFromTypeOrToken(amountToken);

    // 2. Column X alignment hint if header positions were detected
    if (!tentativeDir && debitColX !== undefined && creditColX !== undefined) {
      const amtX = findTokenXForAmount(line.tokens, amountToken);
      if (amtX !== undefined) {
        tentativeDir =
          Math.abs(amtX - creditColX) < Math.abs(amtX - debitColX) ? "credit" : "debit";
      }
    }

    // 3. Narration keyword cue
    if (!tentativeDir) {
      tentativeDir = inferDirectionFromNarration(description);
    }

    drafts.push({
      dateStr,
      description,
      amountToken,
      amountNum,
      balanceToken,
      balanceNum,
      direction: tentativeDir ?? undefined,
    });
  }

  // Reconcile directions mathematically using running balance changes!
  const reconciled = reconcileDirectionsWithBalance(
    drafts.map((d) => ({
      amount: d.amountNum,
      balance: d.balanceNum,
      direction: d.direction,
    })),
    openingBalance
  );

  if (reconciled.matchedCount > 0) {
    logs.push(
      `PDF balance reconciliation: verified ${reconciled.matchedCount}/${drafts.length} row direction(s) (${reconciled.order} order).`
    );
  }

  const rows: Record<string, unknown>[] = drafts.map((d, idx) => {
    if (d.explicitPair) {
      return {
        Date: d.dateStr,
        Description: d.description,
        Debit: d.explicitPair.debit,
        Credit: d.explicitPair.credit,
        Balance: d.balanceToken,
      };
    }

    const finalDir = reconciled.resolvedDirections[idx] ?? d.direction ?? "debit";
    return {
      Date: d.dateStr,
      Description: d.description,
      Debit: finalDir === "debit" ? d.amountToken : "",
      Credit: finalDir === "credit" ? d.amountToken : "",
      Balance: d.balanceToken,
    };
  });

  if (noMoneySkipped > 0) {
    logs.push(`PDF parser: skipped ${noMoneySkipped} date lines without recognizable monetary amounts.`);
  }
  logs.push(`PDF parser: reconstructed ${rows.length} structured rows.`);

  return { headers, rows, logs };
}

/**
 * Extracts structured transaction rows from plain PDF text lines (also used in tests).
 */
export function extractRowsFromPDFLines(lines: string[]): ParsedTableResult {
  const positioned: PositionedLine[] = lines.map((text) => ({ text, tokens: [] }));
  return extractRowsInternal(positioned);
}

export async function parsePDF(file: File, options: PDFParseOptions = {}): Promise<ParsedTableResult> {
  const logs: string[] = [];
  const pdfjsLib = await import("pdfjs-dist");

  if (typeof window !== "undefined" && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
    try {
      const workerModule = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
      logs.push("PDF.js worker configured via Vite URL.");
    } catch {
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url
      ).toString();
      logs.push("PDF.js worker configured via fallback import.meta.url.");
    }
  }

  const buffer = await readFileAsArrayBuffer(file);
  let pdf;
  try {
    pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logs.push(`PDF.js getDocument error: ${msg}`);
    if (/password/i.test(msg)) {
      throw new Error(
        "This PDF is password-protected. Please unlock/remove the password or export as CSV/XLSX first."
      );
    }
    throw err;
  }

  logs.push(`PDF loaded: ${pdf.numPages} page(s).`);

  const allLines: PositionedLine[] = [];
  let totalChars = 0;

  for (let i = 1; i <= pdf.numPages; i++) {
    options.onProgress?.(`Extracting text from PDF page ${i}/${pdf.numPages}...`);
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const lines = groupTextItemsIntoPositionedLines(content.items as TextItemLike[]);
    for (const l of lines) {
      totalChars += l.text.length;
      allLines.push(l);
    }
  }

  logs.push(`PDF text extraction complete: ${totalChars} characters across ${allLines.length} lines.`);

  if (totalChars < 60) {
    if (options.enableOCRFallback) {
      options.onProgress?.("Scanned PDF detected. Running local Tesseract OCR...");
      logs.push("Low text detected (<60 chars). Running Tesseract OCR fallback...");
      const { ocrPDFPages } = await import("./ocrParser");
      const ocrLines = await ocrPDFPages(pdf, options.onProgress);
      const res = extractRowsFromPDFLines(ocrLines);
      return { ...res, logs: [...logs, ...(res.logs ?? [])] };
    }
    logs.push(
      "WARNING: Very little text extracted (<60 chars). This looks like a scanned/image PDF—enable 'OCR fallback for scanned PDFs' or export CSV/Excel from netbanking."
    );
  }

  const res = extractRowsInternal(allLines);
  return { ...res, logs: [...logs, ...(res.logs ?? [])] };
}
