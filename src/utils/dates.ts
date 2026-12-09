import { format, isValid, parse } from "date-fns";

const DATE_FORMATS = [
  "dd-MM-yyyy",
  "dd/MM/yyyy",
  "dd.MM.yyyy",
  "dd-MM-yy",
  "dd/MM/yy",
  "dd.MM.yy",
  "yyyy-MM-dd",
  "yyyy/MM/dd",
  "yyyy.MM.dd",
  "dd MMM yyyy",
  "dd-MMM-yyyy",
  "dd/MMM/yyyy",
  "dd MMM yy",
  "dd-MMM-yy",
  "dd/MMM/yy",
  "d MMM yyyy",
  "d-MMM-yyyy",
  "d-MMM-yy",
  "MMM dd yyyy",
  "d-M-yyyy",
  "d/M/yyyy",
  "d.M.yyyy",
  "d-M-yy",
  "d/M/yy",
  "MM/dd/yyyy",
  "MM-dd-yyyy",
];

/**
 * Parse bank statement date strings (including Excel serial numbers) into local midnight timestamp.
 */
export function parseStatementDate(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;

  if (raw instanceof Date) {
    if (!isValid(raw)) return null;
    return new Date(raw.getFullYear(), raw.getMonth(), raw.getDate()).getTime();
  }

  if (typeof raw === "number") {
    // Excel serial date (days since 1899-12-30)
    if (raw > 20000 && raw < 80000) {
      const excelEpoch = new Date(Date.UTC(1899, 11, 30));
      const ms = excelEpoch.getTime() + Math.round(raw) * 86400000;
      const d = new Date(ms);
      return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
    }
    if (raw > 1_000_000_000_000) {
      const d = new Date(raw);
      return isValid(d) ? new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() : null;
    }
  }

  const str = String(raw).trim();
  if (!str) return null;

  // Handle Excel serial dates serialized as 5-digit strings (e.g. "46364")
  if (/^\d{5}(?:\.\d+)?$/.test(str)) {
    const serial = Number.parseFloat(str);
    if (serial > 20000 && serial < 80000) {
      const excelEpoch = new Date(Date.UTC(1899, 11, 30));
      const ms = excelEpoch.getTime() + Math.round(serial) * 86400000;
      const d = new Date(ms);
      return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
    }
  }

  // Strip trailing time (e.g. "08-12-2026 14:32:10" or "08/12/2026 10:15 AM") and normalize commas
  const datePart = str
    .split(/[T\s]+(?=\d{1,2}:\d{2})/)[0]
    .replace(/,/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  for (const fmt of DATE_FORMATS) {
    const parsed = parse(datePart, fmt, new Date(2000, 0, 1));
    if (isValid(parsed) && parsed.getFullYear() >= 1990 && parsed.getFullYear() <= 2100) {
      return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate()).getTime();
    }
  }

  const native = new Date(str);
  if (isValid(native) && native.getFullYear() >= 1990 && native.getFullYear() <= 2100) {
    return new Date(native.getFullYear(), native.getMonth(), native.getDate()).getTime();
  }

  return null;
}

export function formatDateShort(ts: number): string {
  return format(new Date(ts), "dd MMM yyyy");
}

export function formatDateISO(ts: number): string {
  return format(new Date(ts), "yyyy-MM-dd");
}

export function getMonthKey(ts: number): string {
  return format(new Date(ts), "yyyy-MM");
}

export function formatMonthLabel(monthKey: string): string {
  const parsed = parse(`${monthKey}-01`, "yyyy-MM-dd", new Date());
  return isValid(parsed) ? format(parsed, "MMM yyyy") : monthKey;
}
