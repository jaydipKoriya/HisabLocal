import { readFileAsArrayBuffer } from "../../utils/fileReader";
import type { ParsedTableResult } from "./csvParser";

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

/**
 * Reconstructs lines from PDF.js text items grouped by Y coordinate so table rows remain intact.
 */
function groupTextItemsIntoLines(items: TextItemLike[]): string[] {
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
    return tokens.map((t) => t.str).join(" ").replace(/\s+/g, " ").trim();
  });
}

function isLikelyMoneyToken(token: string): boolean {
  const trimmed = token.trim();
  if (!trimmed || !/\d/.test(trimmed)) return false;
  // Ignore plain integers without decimals or commas unless tagged CR/DR or currency symbol
  if (/\d+\.\d{1,2}/.test(trimmed)) return true;
  if (/,\d{2,3}/.test(trimmed)) return true;
  if (/(?:CR|DR|₹|INR|Rs)/i.test(trimmed)) return true;
  return false;
}

/**
 * Extracts structured transaction rows from line-grouped PDF text.
 */
export function extractRowsFromPDFLines(lines: string[]): ParsedTableResult {
  const logs: string[] = [];
  logs.push(`PDF parser: received ${lines.length} extracted text lines.`);

  if (lines.length > 0) {
    logs.push(
      `PDF sample lines (first 5): ${lines
        .slice(0, 5)
        .map((l, i) => `[${i + 1}] "${l.slice(0, 120)}"`)
        .join(" | ")}`
    );
  }

  const mergedLines: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (DATE_LINE_START.test(trimmed)) {
      mergedLines.push(trimmed);
    } else if (
      mergedLines.length > 0 &&
      !/^(page\s+\d+|opening balance|closing balance|statement|total|balance brought|generated on)/i.test(trimmed)
    ) {
      if (mergedLines[mergedLines.length - 1].length < 240) {
        mergedLines[mergedLines.length - 1] += ` ${trimmed}`;
      }
    }
  }

  logs.push(`PDF parser: matched ${mergedLines.length} date-anchored candidate lines.`);

  const headers = ["Date", "Description", "Debit", "Credit", "Balance"];
  const rows: Record<string, unknown>[] = [];
  let noMoneySkipped = 0;

  for (const line of mergedLines) {
    const dateMatch = line.match(DATE_LINE_START);
    if (!dateMatch) continue;

    const dateStr = dateMatch[1];
    const remainder = line.slice(dateMatch[0].length).trim();

    // Strip any second Value Date right after Txn Date (very common in HDFC/SBI/ICICI PDFs)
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

    let debit = "";
    let credit = "";
    let balance = "";

    if (numericValues.length >= 3) {
      const v1 = numericValues[numericValues.length - 3];
      const v2 = numericValues[numericValues.length - 2];
      balance = numericValues[numericValues.length - 1];
      if (/\bCR\b/i.test(v1)) {
        credit = v1;
      } else if (/\bDR\b/i.test(v2)) {
        debit = v2;
      } else {
        debit = v1;
        credit = v2;
      }
    } else if (numericValues.length === 2) {
      const amountToken = numericValues[0];
      balance = numericValues[1];
      if (/\b(CR|CREDIT|SALARY|REFUND|INTEREST|DEPOSIT)\b/i.test(amountToken + " " + description)) {
        credit = amountToken;
      } else {
        debit = amountToken;
      }
    } else {
      const amountToken = numericValues[0];
      if (/\b(CR|CREDIT|SALARY|REFUND|INTEREST|DEPOSIT)\b/i.test(amountToken + " " + description)) {
        credit = amountToken;
      } else {
        debit = amountToken;
      }
    }

    rows.push({
      Date: dateStr,
      Description: description,
      Debit: debit,
      Credit: credit,
      Balance: balance,
    });
  }

  if (noMoneySkipped > 0) {
    logs.push(`PDF parser: skipped ${noMoneySkipped} date lines without recognizable monetary amounts.`);
  }
  logs.push(`PDF parser: reconstructed ${rows.length} structured rows.`);

  return { headers, rows, logs };
}

export async function parsePDF(file: File, options: PDFParseOptions = {}): Promise<ParsedTableResult> {
  const logs: string[] = [];
  const pdfjsLib = await import("pdfjs-dist");

  if (typeof window !== "undefined" && !pdfjsLib.GlobalWorkerOptions.workerSrc) {
    try {
      const workerModule = await import("pdfjs-dist/build/pdf.worker.min.mjs?url");
      pdfjsLib.GlobalWorkerOptions.workerSrc = workerModule.default;
      logs.push(`PDF.js worker configured via Vite URL.`);
    } catch {
      pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.min.mjs",
        import.meta.url
      ).toString();
      logs.push(`PDF.js worker configured via fallback import.meta.url.`);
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
      throw new Error("This PDF is password-protected. Please unlock/remove the password or export as CSV/XLSX first.");
    }
    throw err;
  }

  logs.push(`PDF loaded: ${pdf.numPages} page(s).`);

  const allLines: string[] = [];
  let totalChars = 0;

  for (let i = 1; i <= pdf.numPages; i++) {
    options.onProgress?.(`Extracting text from PDF page ${i}/${pdf.numPages}...`);
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const lines = groupTextItemsIntoLines(content.items as TextItemLike[]);
    for (const l of lines) {
      totalChars += l.length;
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

  const res = extractRowsFromPDFLines(allLines);
  return { ...res, logs: [...logs, ...(res.logs ?? [])] };
}
