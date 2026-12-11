import { isValid, startOfDay, subDays } from "date-fns";

export interface ParsedQuickEntry {
  amountPaise: number | null;
  type: "expense" | "income";
  transactionDate: number;
  merchantOrNote: string;
  matchedDateToken?: string;
  matchedAmountToken?: string;
  hasIncomeMarker: boolean;
}

const MONTH_INDEX_MAP: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

const WEEKDAY_INDEX_MAP: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const INCOME_KEYWORDS_RE = /\b(salary|received|refund|interest)\b/i;

function resolveDayMonthYear(day: number, monthIdx: number, explicitYear: number | null, refNow: Date): Date | null {
  if (day < 1 || day > 31 || monthIdx < 0 || monthIdx > 11) return null;
  let year = explicitYear ?? refNow.getFullYear();
  if (explicitYear !== null && explicitYear < 100) {
    year += 2000;
  }

  let candidate = new Date(year, monthIdx, day);
  if (!isValid(candidate) || candidate.getMonth() !== monthIdx || candidate.getDate() !== day) {
    return null;
  }

  // If no explicit year was supplied and date is >7 days in the future, assume previous year
  if (explicitYear === null) {
    const sevenDaysAhead = refNow.getTime() + 7 * 86_400_000;
    if (candidate.getTime() > sevenDaysAhead) {
      candidate = new Date(year - 1, monthIdx, day);
    }
  }
  return startOfDay(candidate);
}

function extractDateToken(text: string, refNow: Date): {
  dateMs: number;
  remaining: string;
  matchedToken?: string;
} {
  const todayStart = startOfDay(refNow);

  // 1. today / yesterday
  const relMatch = text.match(/(?:^|\s)(today|yesterday)(?=\s|$)/i);
  if (relMatch) {
    const word = relMatch[1].toLowerCase();
    const date = word === "yesterday" ? subDays(todayStart, 1) : todayStart;
    return {
      dateMs: date.getTime(),
      remaining: text.replace(relMatch[0], " "),
      matchedToken: relMatch[1],
    };
  }

  // 2. dd/mm or dd-mm (optionally /yy or /yyyy)
  const slashMatch = text.match(/(?:^|\s)(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?(?=\s|$)/);
  if (slashMatch) {
    const day = Number.parseInt(slashMatch[1], 10);
    const month = Number.parseInt(slashMatch[2], 10) - 1;
    const year = slashMatch[3] ? Number.parseInt(slashMatch[3], 10) : null;
    const resolved = resolveDayMonthYear(day, month, year, refNow);
    if (resolved) {
      return {
        dateMs: resolved.getTime(),
        remaining: text.replace(slashMatch[0], " "),
        matchedToken: slashMatch[0].trim(),
      };
    }
  }

  // 3. dd mmm (e.g. "05 dec", "5 december", "12 jan 2026")
  const monthNamesPattern = Object.keys(MONTH_INDEX_MAP).join("|");
  const ddMmmRe = new RegExp(`(?:^|\\s)(\\d{1,2})\\s+(${monthNamesPattern})(?:\\s+(\\d{4}))?(?=\\s|$)`, "i");
  const ddMmmMatch = text.match(ddMmmRe);
  if (ddMmmMatch) {
    const day = Number.parseInt(ddMmmMatch[1], 10);
    const monthIdx = MONTH_INDEX_MAP[ddMmmMatch[2].toLowerCase()];
    const year = ddMmmMatch[3] ? Number.parseInt(ddMmmMatch[3], 10) : null;
    const resolved = resolveDayMonthYear(day, monthIdx, year, refNow);
    if (resolved) {
      return {
        dateMs: resolved.getTime(),
        remaining: text.replace(ddMmmMatch[0], " "),
        matchedToken: ddMmmMatch[0].trim(),
      };
    }
  }

  // 4. Weekday names (most recent past day)
  const weekdayPattern = Object.keys(WEEKDAY_INDEX_MAP).join("|");
  const weekdayRe = new RegExp(`(?:^|\\s)(${weekdayPattern})(?=\\s|$)`, "i");
  const weekdayMatch = text.match(weekdayRe);
  if (weekdayMatch) {
    const targetDow = WEEKDAY_INDEX_MAP[weekdayMatch[1].toLowerCase()];
    const currentDow = todayStart.getDay();
    let daysAgo = (currentDow - targetDow + 7) % 7;
    if (daysAgo === 0) daysAgo = 7;
    const resolved = subDays(todayStart, daysAgo);
    return {
      dateMs: resolved.getTime(),
      remaining: text.replace(weekdayMatch[0], " "),
      matchedToken: weekdayMatch[1],
    };
  }

  return { dateMs: todayStart.getTime(), remaining: text };
}

function extractFirstAmount(text: string): {
  amountPaise: number | null;
  remaining: string;
  matchedToken?: string;
} {
  // Match optional Rs/₹ prefix + digits/decimals + optional k / l / lac / lakh shorthand
  const amountRe = /(?:^|\s)((?:₹|rs\.?|inr)\s*)?(\d{1,3}(?:,\d{2,3})+|\d+)(?:\.(\d{1,2}))?\s*(k|l|lac|lakh|cr)?(?=\s|$|\+)/i;
  const match = text.match(amountRe);
  if (!match) {
    return { amountPaise: null, remaining: text };
  }

  const wholeDigits = match[2].replace(/,/g, "");
  const fracDigits = match[3] ?? "";
  const suffix = (match[4] ?? "").toLowerCase();

  let multiplier = 1;
  if (suffix === "k") multiplier = 1_000;
  else if (suffix === "l" || suffix === "lac" || suffix === "lakh") multiplier = 100_000;
  else if (suffix === "cr") multiplier = 10_000_000;

  const numericVal = Number.parseFloat(fracDigits ? `${wholeDigits}.${fracDigits}` : wholeDigits);
  if (!Number.isFinite(numericVal) || numericVal <= 0) {
    return { amountPaise: null, remaining: text };
  }

  const amountPaise = Math.round(numericVal * multiplier * 100);
  const fullMatched = match[0];
  const remaining = text.replace(fullMatched, " ");

  return {
    amountPaise,
    remaining,
    matchedToken: fullMatched.trim(),
  };
}

/**
 * Deterministic rule-based quick text entry parser (no LLM).
 * Examples:
 * - "chai 20" -> ₹20, expense, today, "chai"
 * - "swiggy 450 yesterday" -> ₹450, expense, yesterday, "swiggy"
 * - "salary 60000 +" -> ₹60,000, income, today, "salary"
 * - "Rs 1.5l bike 05/12" -> ₹1,50,000, expense, Dec 5, "bike"
 */
export function parseQuickEntry(rawInput: string, now: Date = new Date()): ParsedQuickEntry {
  let working = rawInput.trim();
  if (!working) {
    return {
      amountPaise: null,
      type: "expense",
      transactionDate: startOfDay(now).getTime(),
      merchantOrNote: "",
      hasIncomeMarker: false,
    };
  }

  // Detect trailing '+' (attached or standalone)
  let hasPlus = false;
  if (/(?:^|\s|\d)\+\s*$/.test(working)) {
    hasPlus = true;
    working = working.replace(/\+\s*$/, " ").trim();
  }

  const hasIncomeKeyword = INCOME_KEYWORDS_RE.test(working);
  const hasIncomeMarker = hasPlus || hasIncomeKeyword;

  // Extract date first (so dd/mm is not confused with numbers)
  const dateRes = extractDateToken(working, now);
  working = dateRes.remaining;

  // Extract first amount token
  const amtRes = extractFirstAmount(working);
  working = amtRes.remaining;

  // Clean remaining merchant/note text
  const merchantOrNote = working
    .replace(/\s+/g, " ")
    .replace(/^[-,:\s]+|[-,:\s]+$/g, "")
    .trim();

  return {
    amountPaise: amtRes.amountPaise,
    type: hasIncomeMarker ? "income" : "expense",
    transactionDate: dateRes.dateMs,
    merchantOrNote,
    matchedDateToken: dateRes.matchedToken,
    matchedAmountToken: amtRes.matchedToken,
    hasIncomeMarker,
  };
}
