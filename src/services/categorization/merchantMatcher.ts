import type { MerchantRule } from "../../types";

export interface MerchantMatchResult {
  rule: MerchantRule;
  confidence: number;
}

export function matchMerchantRule(
  normalizedDescription: string,
  rawDescription: string,
  rules: MerchantRule[]
): MerchantMatchResult | null {
  const normUpper = normalizedDescription.toUpperCase();
  const rawUpper = rawDescription.toUpperCase();

  const sorted = [...rules].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    const typeRank = { exact: 3, regex: 2, contains: 1 };
    return typeRank[b.matchType] - typeRank[a.matchType];
  });

  for (const rule of sorted) {
    const pattern = rule.merchantPattern.toUpperCase().trim();
    if (!pattern) continue;

    if (rule.matchType === "exact") {
      if (normUpper === pattern || rawUpper === pattern) {
        return { rule, confidence: 0.99 };
      }
    } else if (rule.matchType === "regex") {
      try {
        const regex = new RegExp(rule.merchantPattern, "i");
        if (regex.test(normUpper) || regex.test(rawUpper)) {
          return { rule, confidence: 0.95 };
        }
      } catch {
        // Ignore invalid user regex safely
      }
    } else {
      if (normUpper.includes(pattern) || rawUpper.includes(pattern)) {
        return { rule, confidence: rule.source === "user_correction" ? 0.98 : 0.95 };
      }
    }
  }

  return null;
}

/**
 * Extracts a clean display merchant name from a normalized description when no rule matched.
 */
export function inferMerchantLabel(normalizedDescription: string): string | undefined {
  const tokens = normalizedDescription
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t))
    .slice(0, 3);
  if (tokens.length === 0) return undefined;
  return tokens
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(" ");
}
