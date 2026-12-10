import type { AmbiguityReason, Transaction } from "../../../types";
import { getSemanticVpaLocalPart } from "./text";
import type { TxInput } from "./types";

const BUSINESS_VPA_PREFIX_RE =
  /^(?:paytmqr|bharatpe|razorpay|pinelabs|ezetap|mswipe|pos|merchant|shop|store|biz|q\d{5,})/i;

const BUSINESS_WORDS_RE =
  /\b(?:STORE|STORES|MART|SUPERMARKET|HYPERMARKET|MEDICAL|MEDICALS|PHARMA|PHARMACY|CHEMIST|TRADERS|TRADING|ENTERPRISES?|PVT|LTD|LIMITED|LLP|CORP|CORPN|RESTAURANT|CAFE|COFFEE|HOTEL|RESORT|BAKERY|SWEETS|DAIRY|SERVICES?|ELECTRONICS|KIRANA|PROVISION|GENERAL|FUEL|PETROL|DIESEL|CLINIC|HOSPITAL|DIAGNOSTICS|AGENCY|AGENCIES|DISTRIBUTORS?|SOLUTIONS?|STUDIO|SALON|SPA|TECH|SYSTEMS|RETAIL|HARDWARE|OPTICALS|JEWELL?ERS?|GARMENTS|TEXTILES|FOODS|SNACKS|PAN|PAAN|COLLECTION|FINANCE|INSURANCE|TELECOM|BANK|CLUB|MALL|ONLINE|BHARAT|INDIA|INFRA|LOGISTICS|MOTORS|AUTO|GARAGE|BOOKS|STATIONERY)\b/i;

const GENERIC_GATEWAY_RE =
  /\b(?:PAYTM|RAZORPAY|BILLDESK|CCAVENUE|CASHFREE|JUSPAY|PAYU|PHONEPE\s*(?:WALLET|MERCHANT|PG)|MOBIKWIK|FREECHARGE|BHARATPE|PINELABS|PINE\s*LABS|AIRPAY|EASEBUZZ|STRIPE|INSTAMOJO)\b/i;

const MULTI_PURPOSE_RE =
  /\b(?:AMAZON|FLIPKART|RELIANCE\s*(?:RETAIL|DIGITAL|TRENDS|SMART)?|DMART|D-MART|WALMART|SPENCERS|TATA\s*NEU|BIG\s*BAZAAR|JIOMART|MEESHO)\b/i;

const OVERLAPPING_PAIR_SET = new Set([
  "food|groceries",
  "groceries|food",
  "shopping|groceries",
  "groceries|shopping",
  "transport|travel",
  "travel|transport",
]);

export interface PersonSignal {
  isPerson: boolean;
  reason?: "p2p_marker" | "numeric_vpa_person_name";
}

/**
 * Explicit pre-classification `isPerson` detector (Section 2.1):
 * - Respects explicit P2M/P2P markers and QR/business VPA prefixes
 * - Rejects business/merchant keywords (STORE, MEDICAL, TRADERS, PAN, etc.)
 * - Flags numeric / `xx`-style VPAs paired with a 2-4 word person-like name
 */
export function detectPersonSignal(tx: TxInput & { isP2P?: boolean }): PersonSignal {
  if (tx.isP2P) {
    return { isPerson: true, reason: "p2p_marker" };
  }

  const descUpper = tx.description.toUpperCase();
  if (/\bUPI\/P2M\b/i.test(descUpper)) {
    return { isPerson: false };
  }

  const vpaLocal = tx.vpa ? tx.vpa.split("@")[0]?.trim().toLowerCase() ?? "" : "";
  if (vpaLocal && BUSINESS_VPA_PREFIX_RE.test(vpaLocal)) {
    return { isPerson: false };
  }

  const payee = tx.payeeName.trim();
  if (!payee || BUSINESS_WORDS_RE.test(payee)) {
    return { isPerson: false };
  }

  const isNumericOrMaskedVpa = Boolean(
    vpaLocal && (/^\d+$/.test(vpaLocal) || /^x+\d+$/i.test(vpaLocal))
  );

  // Semantic VPA with no business words doesn't automatically mean person,
  // whereas a masked/numeric VPA + 2-4 plain alphabetic words strongly signals P2P.
  const words = payee.split(/\s+/).filter(Boolean);
  const looksLikePersonName =
    words.length >= 2 &&
    words.length <= 4 &&
    words.every((w) => /^[A-Z]{2,}$/i.test(w)) &&
    !GENERIC_GATEWAY_RE.test(payee) &&
    !MULTI_PURPOSE_RE.test(payee);

  if (isNumericOrMaskedVpa && looksLikePersonName && !getSemanticVpaLocalPart(tx.vpa)) {
    return { isPerson: true, reason: "numeric_vpa_person_name" };
  }

  return { isPerson: false };
}

/**
 * Taxonomic tie-breaker for frequently overlapping categories (Food vs Groceries, Shopping vs Groceries).
 */
export function applyTaxonomicTieBreak(
  tx: TxInput,
  primaryId?: string,
  secondaryId?: string
): string | undefined {
  if (!primaryId || !secondaryId) return primaryId;
  const pair = `${primaryId}|${secondaryId}`;
  if (!OVERLAPPING_PAIR_SET.has(pair)) return primaryId;

  const text = `${tx.payeeName} ${tx.note ?? ""} ${tx.description}`.toLowerCase();

  if (pair.includes("food") && pair.includes("groceries")) {
    if (/\b(kirana|supermarket|mart|milk|dairy|veggie|vegetable|fruit|fresh|basket|provision|ration|flour|rice)\b/.test(text)) {
      return "groceries";
    }
    if (/\b(cafe|coffee|tea|chai|kitchen|bistro|eats|restaurant|dhaba|pizza|burger|biryani|bakery|sweet|juice|snack|tiffin|canteen)\b/.test(text)) {
      return "food";
    }
  }

  if (pair.includes("shopping") && pair.includes("groceries")) {
    if (/\b(kirana|supermarket|mart|milk|dairy|vegetable|fruit|grocery|groceries|ration)\b/.test(text)) {
      return "groceries";
    }
    if (/\b(fashion|apparel|cloth|shoe|electro|mobile|laptop|furniture|decor|beauty|cosmetic)\b/.test(text)) {
      return "shopping";
    }
  }

  return primaryId;
}

/**
 * Multi-purpose merchant amount-band policy (Section 2.3):
 * When a multi-purpose store like DMart/Reliance/Amazon hits review without a rule,
 * provides sensible top-2 suggestions without silently guessing.
 */
export function getMultiPurposeSuggestions(tx: TxInput): string[] | undefined {
  const haystack = `${tx.payeeName} ${tx.description}`;
  if (!MULTI_PURPOSE_RE.test(haystack)) return undefined;

  if (/\b(DMART|D-MART|RELIANCE\s*SMART|JIOMART|SPENCERS)\b/i.test(haystack)) {
    return tx.amount >= 300_000 ? ["groceries", "shopping"] : ["groceries", "food"];
  }
  if (/\b(AMAZON|FLIPKART|MEESHO)\b/i.test(haystack)) {
    return tx.amount < 30_000 ? ["groceries", "shopping"] : ["shopping", "electronics"];
  }
  return ["shopping", "groceries"];
}

/**
 * Classifies *why* a payee remained ambiguous / in review for spend-weighted diagnostics.
 */
export function classifyAmbiguityReason(params: {
  tx: TxInput;
  isPerson?: boolean;
  embText: string;
  candidates?: string[];
  disagreed?: boolean;
}): AmbiguityReason {
  const { tx, isPerson, embText, candidates = [], disagreed } = params;
  const haystack = `${tx.payeeName} ${tx.note ?? ""} ${tx.description}`;

  if (isPerson) return "person_payment";
  if (GENERIC_GATEWAY_RE.test(haystack)) return "generic_gateway";
  if (MULTI_PURPOSE_RE.test(haystack)) return "multi_purpose_merchant";

  const letters = embText.match(/[a-z]/gi) ?? [];
  const tokenCount = embText.split(/\s+/).filter(Boolean).length;
  if (letters.length < 5 || (tokenCount === 1 && letters.length <= 4)) {
    return "truncated_name";
  }

  if (disagreed) return "layer_disagreement";

  if (candidates.length >= 2 && OVERLAPPING_PAIR_SET.has(`${candidates[0]}|${candidates[1]}`)) {
    return "overlapping_categories";
  }

  return "unseen_merchant";
}

export const AMBIGUITY_REASON_LABELS: Record<AmbiguityReason, string> = {
  person_payment: "Person-to-person (P2P)",
  generic_gateway: "Payment gateway / aggregator",
  multi_purpose_merchant: "Multi-purpose store",
  truncated_name: "Short or truncated name",
  layer_disagreement: "AI & history disagreed",
  overlapping_categories: "Overlapping categories",
  unseen_merchant: "New / unseen merchant",
};

export interface AmbiguitySpendStat {
  reason: AmbiguityReason;
  label: string;
  count: number;
  totalPaise: number;
  sharePercent: number;
}

/**
 * Counts ambiguous/unclear transactions by total SPEND (not row count) to prioritize fixes.
 */
export function summarizeAmbiguityBySpend(transactions: Transaction[]): AmbiguitySpendStat[] {
  const unclear = transactions.filter(
    (t) =>
      !t.isDuplicate &&
      (t.needsReview ||
        t.classificationSource === "unknown" ||
        (t.isP2P && t.classificationSource !== "manual"))
  );
  if (unclear.length === 0) return [];

  const totals = new Map<AmbiguityReason, { count: number; totalPaise: number }>();
  let grandTotal = 0;

  for (const tx of unclear) {
    const reason: AmbiguityReason =
      tx.ambiguityReason ??
      (tx.isP2P
        ? "person_payment"
        : classifyAmbiguityReason({
            tx: {
              payeeName: tx.payeeName || tx.merchantName || tx.description,
              vpa: tx.vpa,
              note: tx.note,
              description: tx.description,
              amount: tx.amount,
              direction: tx.type === "credit" ? "credit" : "debit",
            },
            isPerson: tx.isP2P,
            embText: (tx.payeeName || tx.merchantName || tx.description).toLowerCase(),
            candidates: tx.suggestion ? [tx.suggestion, ...(tx.alternatives ?? [])] : tx.alternatives,
          }));

    const entry = totals.get(reason) ?? { count: 0, totalPaise: 0 };
    entry.count += 1;
    entry.totalPaise += tx.amount;
    totals.set(reason, entry);
    grandTotal += tx.amount;
  }

  return Array.from(totals.entries())
    .map(([reason, data]) => ({
      reason,
      label: AMBIGUITY_REASON_LABELS[reason],
      count: data.count,
      totalPaise: data.totalPaise,
      sharePercent: grandTotal > 0 ? Math.round((data.totalPaise / grandTotal) * 100) : 0,
    }))
    .sort((a, b) => b.totalPaise - a.totalPaise);
}
