import * as XLSX from "xlsx";
import { readFileAsArrayBuffer } from "../../utils/fileReader";
import type { ParsedTableResult } from "./csvParser";

const HEADER_HINTS = [
  "date",
  "txn date",
  "transaction date",
  "narration",
  "description",
  "particulars",
  "debit",
  "credit",
  "withdrawal",
  "deposit",
  "amount",
  "balance",
];

function findHeaderRow(matrix: unknown[][]): number {
  let bestIdx = 0;
  let bestScore = -1;

  for (let i = 0; i < Math.min(matrix.length, 30); i++) {
    const row = (matrix[i] ?? []).map((c) => String(c ?? "").trim().toLowerCase());
    const nonEmpty = row.filter(Boolean);
    if (nonEmpty.length < 3) continue;

    let score = 0;
    for (const cell of nonEmpty) {
      if (HEADER_HINTS.some((h) => cell === h || cell.includes(h))) {
        score += 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestScore >= 2 ? bestIdx : 0;
}

export function parseExcelBuffer(buffer: ArrayBuffer): ParsedTableResult {
  const workbook = XLSX.read(buffer, { type: "array", cellDates: false });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    return { headers: [], rows: [] };
  }
  const sheet = workbook.Sheets[sheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" });
  const nonEmpty = matrix.filter((r) => Array.isArray(r) && r.some((c) => String(c ?? "").trim() !== ""));

  if (nonEmpty.length === 0) {
    return { headers: [], rows: [] };
  }

  const headerIdx = findHeaderRow(nonEmpty);
  const rawHeaders = nonEmpty[headerIdx].map((h, i) => {
    const t = String(h ?? "").trim();
    return t || `Column_${i + 1}`;
  });

  const seen = new Map<string, number>();
  const headers = rawHeaders.map((h) => {
    const count = seen.get(h) ?? 0;
    seen.set(h, count + 1);
    return count === 0 ? h : `${h}_${count + 1}`;
  });

  const rows: Record<string, unknown>[] = [];
  for (let i = headerIdx + 1; i < nonEmpty.length; i++) {
    const row = nonEmpty[i];
    if (!row || row.every((c) => String(c ?? "").trim() === "")) continue;
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = row[c] ?? "";
    }
    rows.push(obj);
  }

  return { headers, rows };
}

export async function parseExcel(file: File): Promise<ParsedTableResult> {
  const buffer = await readFileAsArrayBuffer(file);
  return parseExcelBuffer(buffer);
}
