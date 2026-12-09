import type { TxInput } from "./types";

/**
 * Checks whether a VPA local-part carries semantic text (at least 3 real letters and not a masked number like xx5544 or xxx1234).
 */
export function getSemanticVpaLocalPart(vpa?: string): string | null {
  if (!vpa) return null;
  const atIdx = vpa.indexOf("@");
  const local = (atIdx >= 0 ? vpa.slice(0, atIdx) : vpa).trim().toLowerCase();
  if (!local) return null;

  // Reject number-style VPAs: digits only, or masked x's followed by digits (e.g. xx5544, xxx9812)
  if (/^\d+$/.test(local) || /^x+\d+$/i.test(local)) {
    return null;
  }

  // Strip x-mask prefixes and digits before counting meaningful letters
  const meaningful = local.replace(/\d+/g, " ").replace(/\bx+\b/gi, " ");
  const letterMatches = meaningful.match(/[a-z]/gi) ?? [];
  if (letterMatches.length < 3) {
    return null;
  }

  return local;
}

/**
 * Produces normalized embedding input text:
 * payee name + note + semantic VPA local part (if >=3 letters).
 * Lowercased, digit runs >=4 removed, spaces collapsed.
 */
export function embeddingText(tx: TxInput): string {
  const parts: string[] = [];

  if (tx.payeeName) {
    parts.push(tx.payeeName);
  } else if (tx.description) {
    parts.push(tx.description);
  }

  if (tx.note) {
    parts.push(tx.note);
  }

  const vpaLocal = getSemanticVpaLocalPart(tx.vpa);
  if (vpaLocal && !tx.payeeName.toLowerCase().includes(vpaLocal)) {
    parts.push(vpaLocal);
  }

  return parts
    .join(" ")
    .toLowerCase()
    .replace(/\d{4,}/g, " ")
    .replace(/[^a-z0-9\s&]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Returns true if the embedding text contains enough alphabetic signal for kNN/LLM.
 */
export function isMeaningfulEmbeddingText(text: string): boolean {
  const letters = text.match(/[a-z]/gi) ?? [];
  return letters.length >= 3;
}

/**
 * Grouping key: `vpa|note` (or `embeddingText` when there is no VPA), lowercase.
 * Ensures the router classifies once per unique key and applies to every matching row.
 */
export function groupingKey(tx: TxInput): string {
  if (tx.vpa) {
    const note = (tx.note ?? "").trim().toLowerCase();
    return `${tx.vpa.toLowerCase()}|${note}`;
  }
  return embeddingText(tx) || tx.description.toLowerCase().trim();
}
