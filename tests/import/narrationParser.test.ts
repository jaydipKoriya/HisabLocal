import { describe, expect, it } from "vitest";
import { DEFAULT_CATEGORIES } from "../../src/database/defaultData";
import { matchBankCodeRule, matchKeywordDictionary, matchMccHook } from "../../src/services/categorization/engine/bankCodeRules";
import { embeddingText, groupingKey, isMeaningfulEmbeddingText } from "../../src/services/categorization/engine/text";
import { buildTxInputFromNarration, parseUPINarration } from "../../src/services/import/narrationParser";

describe("M1: UPI Narration Parser & Text Normalization", () => {
  it("parses the ICICI-style example UPI row and populates RRN", () => {
    const raw =
      "UPI/VIRAM PAN/XX5544@ybl/UPI/YES BANK L/668075749568/ICI3f04dabe3c5jfjkbb921c80d6e094ef30";
    const parsed = parseUPINarration(raw);

    expect(parsed).not.toBeNull();
    expect(parsed?.payeeName).toBe("VIRAM PAN");
    expect(parsed?.vpa).toBe("xx5544@ybl");
    expect(parsed?.handle).toBe("ybl");
    expect(parsed?.note).toBeUndefined(); // "UPI" default placeholder is ignored
    expect(parsed?.rrn).toBe("668075749568");
    expect(parsed?.isP2P).toBe(false);

    const tx = buildTxInputFromNarration({
      description: raw,
      amount: 5000,
      direction: "debit",
    });
    expect(tx.referenceNumber).toBe("668075749568");
    expect(tx.vpa).toBe("xx5544@ybl");
  });

  it("unwraps CR/LF wrapped lines before parsing", () => {
    const wrapped =
      "UPI/FRESH\r\nMART/freshmart@okaxis/Monthly\nGroceries/HDFC BANK/123456789012/ICI9988";
    const parsed = parseUPINarration(wrapped);
    expect(parsed?.payeeName).toBe("FRESH MART");
    expect(parsed?.vpa).toBe("freshmart@okaxis");
    expect(parsed?.note).toBe("Monthly Groceries");
    expect(parsed?.rrn).toBe("123456789012");
  });

  it("ignores default notes like PAYMENT FROM PHONE and PAY, and extracts meaningful notes", () => {
    const p1 = parseUPINarration("UPI/CAFE ABC/cafe@ybl/PAYMENT FROM PHONE/BANK/111122223333/ID1");
    expect(p1?.note).toBeUndefined();

    const p2 = parseUPINarration("UPI/RAHUL/rahul@okicici/Rent October/ICICI/222233334444/ID2");
    expect(p2?.note).toBe("Rent October");
  });

  it("excludes number-style VPAs from embeddingText while keeping semantic VPAs", () => {
    const numericVpaTx = buildTxInputFromNarration({
      description: "UPI/VIRAM PAN/XX5544@ybl/UPI/YES BANK L/668075749568/ICI1",
      amount: 4000,
      direction: "debit",
    });
    const text1 = embeddingText(numericVpaTx);
    expect(text1).toBe("viram pan");
    expect(text1).not.toContain("xx5544");

    const semanticVpaTx = buildTxInputFromNarration({
      description: "UPI/SHOP 12/apollo.pharma@okicici/Medicines/SBI/999988887777/ICI2",
      amount: 12000,
      direction: "debit",
    });
    const text2 = embeddingText(semanticVpaTx);
    expect(text2).toContain("apollo pharma");
    expect(text2).toContain("medicines");

    // Grouping key includes note so rent vs groceries from same VPA stay separate
    const txRent = { ...numericVpaTx, note: "rent" };
    const txGroceries = { ...numericVpaTx, note: "groceries" };
    expect(groupingKey(txRent)).toBe("xx5544@ybl|rent");
    expect(groupingKey(txGroceries)).toBe("xx5544@ybl|groceries");
    expect(isMeaningfulEmbeddingText("12345 6789")).toBe(false);
  });

  it("handles P2M vs P2A markers properly", () => {
    const p2a = parseUPINarration("UPI/P2A/FRIEND NAME/9876543210@ybl/UPI/BANK/123456789012/TX1");
    expect(p2a?.marker).toBe("P2A");
    expect(p2a?.isP2P).toBe(true);

    const p2m = parseUPINarration("UPI/P2M/SWIGGY/swiggy@icici/UPI/BANK/123456789013/TX2");
    expect(p2m?.marker).toBe("P2M");
    expect(p2m?.isP2P).toBe(false);
  });

  it("returns null for non-UPI rows and handles bank-code, MCC, and keyword rules", () => {
    expect(parseUPINarration("ACH/BAJAJ FINANCE EMI/998877")).toBeNull();
    expect(
      matchBankCodeRule(
        { payeeName: "BAJAJ FINANCE", description: "ACH/BAJAJ FINANCE EMI", amount: 500000, direction: "debit" },
        DEFAULT_CATEGORIES
      )?.categoryId
    ).toBe("utilities");

    expect(
      matchBankCodeRule(
        { payeeName: "INT.PD", description: "INT.PD:01-12-2026", amount: 45000, direction: "credit" },
        DEFAULT_CATEGORIES
      )?.categoryId
    ).toBe("interest");

    expect(
      matchBankCodeRule(
        { payeeName: "SIP GROWW", description: "SIP/GROWW MUTUAL FUND", amount: 500000, direction: "debit" },
        DEFAULT_CATEGORIES
      )?.categoryId
    ).toBe("investments");

    // MCC skips generic 6540, 7399, 5999
    expect(matchMccHook("6540")).toBeNull();
    expect(matchMccHook("7399")).toBeNull();
    expect(matchMccHook("5999")).toBeNull();
    expect(matchMccHook("5411")?.categoryId).toBe("groceries");

    // Strong vs weak keywords
    const strong = matchKeywordDictionary({
      payeeName: "CITY HOSPITAL",
      description: "UPI/CITY HOSPITAL",
      amount: 100000,
      direction: "debit",
    });
    expect(strong.autoDecision?.categoryId).toBe("healthcare");

    const weak = matchKeywordDictionary({
      payeeName: "VIRAM PAN",
      description: "UPI/VIRAM PAN",
      amount: 5000,
      direction: "debit",
    });
    expect(weak.autoDecision).toBeUndefined();
    expect(weak.weakSuggestion).toBe("food");
  });
});
