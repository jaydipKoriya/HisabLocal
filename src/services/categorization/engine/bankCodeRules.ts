import type { Category } from "../../../types";
import type { Decision, TxInput } from "./types";

const SKIP_GENERIC_MCCS = new Set(["6540", "7399", "5999"]);

const MCC_MAPPING: Record<string, string> = {
  "5411": "groceries",
  "5422": "groceries",
  "5451": "groceries",
  "5499": "groceries",
  "5811": "food",
  "5812": "food",
  "5813": "food",
  "5814": "food",
  "5462": "food",
  "4111": "transport",
  "4121": "transport",
  "4131": "transport",
  "5541": "transport",
  "5542": "transport",
  "4784": "transport",
  "3000": "travel",
  "4511": "travel",
  "4112": "travel",
  "7011": "travel",
  "4722": "travel",
  "4812": "utilities",
  "4814": "utilities",
  "4899": "utilities",
  "4900": "utilities",
  "5912": "healthcare",
  "8011": "healthcare",
  "8062": "healthcare",
  "8071": "healthcare",
  "7832": "entertainment",
  "7922": "entertainment",
  "7996": "entertainment",
  "5311": "shopping",
  "5651": "shopping",
  "5691": "shopping",
  "5732": "shopping",
  "5942": "shopping",
  "8211": "education",
  "8220": "education",
  "8299": "education",
  "6012": "financial_charges",
  "6051": "financial_charges",
};

/**
 * Layer 3: Bank-code rules on raw narration (especially non-UPI rows).
 */
export function matchBankCodeRule(
  tx: TxInput,
  availableCategories: Category[]
): Decision | null {
  const raw = tx.description.toUpperCase();
  const hasCategory = (id: string) => availableCategories.some((c) => c.id === id);

  // ATM / Cash withdrawal -> cash transfer bucket
  if (/\b(ATM\s*(?:WDL|CASH|WITHDRAWAL)|CASH\s*WDL|NFS\s*CASH|ATW)\b/.test(raw)) {
    return {
      categoryId: "other",
      source: "rule",
      confidence: 0.99,
      status: "auto",
      isPersonalTransfer: true,
    };
  }

  // Interest income (credits)
  if (tx.direction === "credit" && /\b(INT\.?\s*PD|INTEREST\s*CREDIT|SBINT|CREDIT\s*INTEREST)\b/.test(raw)) {
    return {
      categoryId: "interest",
      source: "rule",
      confidence: 0.99,
      status: "auto",
    };
  }

  // Salary income (credits)
  if (tx.direction === "credit" && /\b(SALARY|SAL\s*CR|PAYROLL|STIPEND)\b/.test(raw)) {
    return {
      categoryId: "salary",
      source: "rule",
      confidence: 0.98,
      status: "auto",
    };
  }

  // Bank charges & GST
  if (
    tx.direction === "debit" &&
    /\b(CHRG|CHARGES?|GST|SMS\s*ALERT|ANNUAL\s*FEE|MIN\s*BAL|LATE\s*FEE|CONVENIENCE\s*FEE|IMPS\s*FEE)\b/.test(raw)
  ) {
    return {
      categoryId: "financial_charges",
      source: "rule",
      confidence: 0.97,
      status: "auto",
    };
  }

  // Investments (SIP / Mutual Fund)
  if (
    tx.direction === "debit" &&
    /\b(SIP|MUTUAL\s*FUND|MF\s*PURCHASE|GROWW|ZERODHA|KUVERA|COIN\s*BY\s*ZERODHA|PPF)\b/.test(raw) &&
    hasCategory("investments")
  ) {
    return {
      categoryId: "investments",
      source: "rule",
      confidence: 0.96,
      status: "auto",
    };
  }

  // ACH / NACH / ECS (Bills / EMI)
  if (tx.direction === "debit" && /\b(ACH|NACH|ECS)[/\-\s]/.test(raw)) {
    return {
      categoryId: "utilities",
      source: "rule",
      confidence: 0.95,
      status: "auto",
    };
  }

  return null;
}

/**
 * Layer 4: MCC hook. Skips generic MCCs (6540, 7399, 5999).
 */
export function matchMccHook(mcc?: string): Decision | null {
  if (!mcc) return null;
  const code = mcc.trim().padStart(4, "0");
  if (SKIP_GENERIC_MCCS.has(code)) return null;
  const cat = MCC_MAPPING[code];
  if (!cat) return null;
  return {
    categoryId: cat,
    source: "rule",
    confidence: 0.92,
    status: "auto",
  };
}

const STRONG_KEYWORDS: Array<{ re: RegExp; categoryId: string; direction?: "debit" | "credit" }> = [
  { re: /\b(PETROL|DIESEL|FUEL|HPCL|BPCL|IOCL|INDIAN\s*OIL|SHELL)\b/i, categoryId: "transport", direction: "debit" },
  { re: /\b(PHARMA|PHARMACY|MEDICALS?|HOSPITAL|CLINIC|DIAGNOSTICS?|PATHOLOGY|CHEMIST)\b/i, categoryId: "healthcare", direction: "debit" },
  { re: /\b(KIRANA|SUPERMARKET|GROCERY|GROCERIES|VEGETABLES?|DAIRY|PROVISION)\b/i, categoryId: "groceries", direction: "debit" },
  { re: /\b(RESTAURANT|HOTEL|CAFE|BAKERY|SWEETS?|BIRYANI|PIZZA|DHABA|TIFFIN|CANTEEN)\b/i, categoryId: "food", direction: "debit" },
  { re: /\b(ELECTRICITY|WATER\s*BILL|BROADBAND|FIBERNET|RECHARGE|GAS\s*BILL|DTH)\b/i, categoryId: "utilities", direction: "debit" },
  { re: /\b(AIRLINES?|FLIGHT|IRCTC|RAILWAY|METRO\s*RAIL)\b/i, categoryId: "travel", direction: "debit" },
];

const WEAK_KEYWORDS: Array<{ re: RegExp; categoryId: string }> = [
  { re: /\b(PAN|PAAN|TEA|CHAI|SNACKS?)\b/i, categoryId: "food" },
  { re: /\b(SALON|BARBER|SPA)\b/i, categoryId: "shopping" },
  { re: /\b(BOOK|STATIONERY|XEROX|PRINT)\b/i, categoryId: "education" },
  { re: /\b(AUTO|CAB|TAXI|PARKING|TOLL)\b/i, categoryId: "transport" },
];

/**
 * Layer 5: Keyword dictionary.
 * Strong unambiguous tokens -> Auto.
 * Weak tokens (e.g. PAN) -> Suggestion only (`status: "review"`).
 */
export function matchKeywordDictionary(tx: TxInput): {
  autoDecision?: Decision;
  weakSuggestion?: string;
} {
  const haystack = `${tx.payeeName} ${tx.note ?? ""} ${tx.description}`;

  for (const kw of STRONG_KEYWORDS) {
    if (kw.direction && kw.direction !== tx.direction) continue;
    if (kw.re.test(haystack)) {
      return {
        autoDecision: {
          categoryId: kw.categoryId,
          source: "rule",
          confidence: 0.94,
          status: "auto",
        },
      };
    }
  }

  for (const kw of WEAK_KEYWORDS) {
    if (kw.re.test(haystack)) {
      return { weakSuggestion: kw.categoryId };
    }
  }

  return {};
}
