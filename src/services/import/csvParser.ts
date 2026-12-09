import Papa from "papaparse";
import { readFileAsText } from "../../utils/fileReader";

export interface ParsedTableResult {
  headers: string[];
  rows: Record<string, unknown>[];
  logs?: string[];
}

const HEADER_HINTS = [
  "date",
  "txn date",
  "transaction date",
  "tran date",
  "value date",
  "narration",
  "description",
  "particulars",
  "remarks",
  "debit",
  "credit",
  "withdrawal",
  "deposit",
  "amount",
  "balance",
];

function detectDelimiter(csvText: string): string | undefined {
  const sampleLines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 40);

  const candidates = [",", "\t", ";", "|"];
  let bestDelim: string | undefined;
  let bestScore = 0;

  for (const delim of candidates) {
    const counts = sampleLines.map((line) => line.split(delim).length - 1).filter((c) => c >= 2);
    if (counts.length >= 2) {
      const total = counts.reduce((s, c) => s + c, 0);
      if (total > bestScore) {
        bestScore = total;
        bestDelim = delim;
      }
    }
  }
  return bestDelim;
}

function findHeaderRowIndex(matrix: string[][]): number {
  let bestIdx = 0;
  let bestScore = -1;

  const maxScan = Math.min(matrix.length, 40);
  for (let i = 0; i < maxScan; i++) {
    const row = matrix[i].map((c) => String(c ?? "").trim().toLowerCase());
    const nonEmpty = row.filter(Boolean);
    if (nonEmpty.length < 3) continue;

    let score = 0;
    for (const cell of nonEmpty) {
      if (HEADER_HINTS.some((hint) => cell === hint || cell.includes(hint))) {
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

function matrixToObjects(matrix: string[][], logs: string[]): ParsedTableResult {
  const cleaned = matrix.filter((r) => r.some((c) => String(c ?? "").trim() !== ""));
  if (cleaned.length === 0) {
    logs.push("CSV parser: file produced 0 non-empty rows.");
    return { headers: [], rows: [], logs };
  }

  const headerIdx = findHeaderRowIndex(cleaned);
  logs.push(`CSV parser: ${cleaned.length} non-empty rows, detected header at row #${headerIdx + 1}.`);

  const rawHeaders = cleaned[headerIdx].map((h, idx) => {
    const trimmed = String(h ?? "").trim();
    return trimmed || `Column_${idx + 1}`;
  });

  const seen = new Map<string, number>();
  const headers = rawHeaders.map((h) => {
    const count = seen.get(h) ?? 0;
    seen.set(h, count + 1);
    return count === 0 ? h : `${h}_${count + 1}`;
  });

  const rows: Record<string, unknown>[] = [];
  for (let i = headerIdx + 1; i < cleaned.length; i++) {
    const row = cleaned[i];
    if (!row || row.every((c) => String(c ?? "").trim() === "")) continue;
    const obj: Record<string, unknown> = {};
    for (let c = 0; c < headers.length; c++) {
      obj[headers[c]] = row[c] !== undefined ? String(row[c]).trim() : "";
    }
    rows.push(obj);
  }

  logs.push(`CSV parser: extracted ${rows.length} data rows with headers [${headers.join(", ")}].`);
  return { headers, rows, logs };
}

export function parseCSVText(csvText: string): Promise<ParsedTableResult> {
  const logs: string[] = [];
  const delimiter = detectDelimiter(csvText);
  logs.push(`CSV parser: auto-detected delimiter=${JSON.stringify(delimiter ?? "default")}.`);

  return new Promise((resolve, reject) => {
    Papa.parse<string[]>(csvText, {
      header: false,
      delimiter: delimiter ?? "",
      skipEmptyLines: true,
      complete: (result) => {
        if (result.errors.length > 0) {
          logs.push(
            `CSV parser warnings (${result.errors.length}): ${result.errors
              .slice(0, 3)
              .map((e) => e.message)
              .join("; ")}`
          );
        }
        if (result.errors.length > 0 && result.data.length === 0) {
          reject(new Error(result.errors[0]?.message ?? "Failed to parse CSV"));
          return;
        }
        resolve(matrixToObjects(result.data, logs));
      },
      error: (err: Error) => reject(err),
    });
  });
}

export async function parseCSV(file: File): Promise<ParsedTableResult> {
  const text = await readFileAsText(file);
  return parseCSVText(text);
}
