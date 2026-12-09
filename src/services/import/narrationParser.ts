import type { TxInput } from "../categorization/engine/types";

export interface ParsedUPINarration {
  payeeName: string;
  vpa?: string;
  handle?: string;
  note?: string;
  rrn?: string;
  marker?: "P2M" | "P2A" | "P2P";
  isP2P: boolean;
}

const IGNORED_NOTES = new Set(["", "UPI", "PAYMENT FROM PHONE", "PAY", "NA", "NONE", "-"]);

/**
 * Cleans wrapped multi-line bank narration into a single normalized line.
 */
export function unwrapNarration(raw: string): string {
  return raw.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Parses ICICI-style (and similar Indian bank) UPI narrations:
 * Example: UPI/VIRAM PAN/XX5544@ybl/UPI/YES BANK L/668075749568/ICI3f04dabe...
 *
 * Returns null if narration does not start with `UPI/`.
 */
export function parseUPINarration(rawNarration: string): ParsedUPINarration | null {
  const cleaned = unwrapNarration(rawNarration);
  if (!/^UPI\//i.test(cleaned)) {
    return null;
  }

  const segments = cleaned.split("/").map((s) => s.trim());
  const vpaIndex = segments.findIndex((s, idx) => idx > 0 && s.includes("@"));

  // Extract first 12-digit RRN anywhere in segments
  const rrn = segments.find((s) => /^\d{12}$/.test(s));

  // Detect optional P2M / P2A / P2P marker near start
  let marker: ParsedUPINarration["marker"];
  let payeeStartIdx = 1;
  if (segments[1] && /^(P2M|P2A|P2P)$/i.test(segments[1])) {
    marker = segments[1].toUpperCase() as "P2M" | "P2A" | "P2P";
    payeeStartIdx = 2;
  }
  const isP2P = marker === "P2A" || marker === "P2P";

  if (vpaIndex > 0) {
    const vpa = segments[vpaIndex].toLowerCase();
    const atPos = vpa.indexOf("@");
    const handle = atPos >= 0 ? vpa.slice(atPos + 1) : undefined;

    const payeeSegments = segments
      .slice(payeeStartIdx, vpaIndex)
      .filter((s) => Boolean(s) && !/^\d{12}$/.test(s) && !/^(P2M|P2A|P2P)$/i.test(s));

    const payeeName = payeeSegments.join(" ").toUpperCase().trim() || "UNKNOWN";

    const rawNote = segments[vpaIndex + 1] ?? "";
    const noteUpper = rawNote.toUpperCase().trim();
    const note = !IGNORED_NOTES.has(noteUpper) && !/^\d{12}$/.test(noteUpper) ? rawNote.trim() : undefined;

    return {
      payeeName,
      vpa,
      handle,
      note,
      rrn,
      marker,
      isP2P,
    };
  }

  // Fallback for UPI/PAYEE/RRN without VPA '@'
  const nonMeta = segments
    .slice(payeeStartIdx)
    .filter((s) => Boolean(s) && !/^\d{12}$/.test(s) && !/^ICI[a-z0-9]{10,}$/i.test(s));

  const payeeName = (nonMeta[0] ?? "UNKNOWN").toUpperCase().trim();
  const rawNote = nonMeta[1] ?? "";
  const note = !IGNORED_NOTES.has(rawNote.toUpperCase()) ? rawNote : undefined;

  return {
    payeeName,
    note,
    rrn,
    marker,
    isP2P,
  };
}

/**
 * Builds structured TxInput from a raw narration, amount (paise), and direction.
 */
export function buildTxInputFromNarration(params: {
  description: string;
  normalizedFallback?: string;
  amount: number;
  direction: "debit" | "credit";
}): TxInput & { referenceNumber?: string; isP2P: boolean } {
  const cleaned = unwrapNarration(params.description);
  const upi = parseUPINarration(cleaned);

  if (upi) {
    return {
      payeeName: upi.payeeName,
      vpa: upi.vpa,
      note: upi.note,
      description: cleaned,
      amount: params.amount,
      direction: params.direction,
      referenceNumber: upi.rrn,
      isP2P: upi.isP2P,
    };
  }

  return {
    payeeName: (params.normalizedFallback || cleaned).toUpperCase().trim(),
    description: cleaned,
    amount: params.amount,
    direction: params.direction,
    isP2P: false,
  };
}
