import Dexie from "dexie";
import { describe, expect, it } from "vitest";
import { ensureDatabaseSeeded, ExpenseTrackerDB } from "../../src/database/db";
import { DEFAULT_CATEGORIES } from "../../src/database/defaultData";
import {
  computeSingleMonthOverview,
  computeYearlyOverview,
  formatPeriodLabel,
  getMonthKeysForPeriod,
} from "../../src/services/analytics/overviewAnalytics";
import {
  countsAsIncome,
  countsAsSpend,
  getSpendDeltaPaise,
  resolveEffectiveCategoryId,
} from "../../src/services/analytics/transactionRules";
import type { Transaction } from "../../src/types";

function makeTx(overrides: Partial<Transaction>): Transaction {
  return {
    id: `tx-${Math.random().toString(36).slice(2)}`,
    accountId: "acc-1",
    transactionDate: new Date(2026, 0, 15).getTime(),
    description: "TEST TX",
    amount: 10000,
    type: "debit",
    categoryId: "food",
    isTransfer: false,
    isDuplicate: false,
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    ...overrides,
  };
}

describe("F1: Data model migration & shared countsAsSpend / countsAsIncome", () => {
  it("upgrades v2 Dexie database non-destructively to v3 and backfills source, yearMonth, and budget fields", async () => {
    const dbName = `UpgradeV3Test-${Math.random().toString(36).slice(2)}`;
    const v2 = new Dexie(dbName);
    v2.version(1).stores({
      bankAccounts: "id, bankName, accountType, isActive, createdAt",
      importBatches: "id, accountId, fileHash, status, createdAt",
      transactions:
        "id, accountId, importBatchId, transactionDate, categoryId, type, isTransfer, isDuplicate, fingerprintHash, referenceNumber, merchantName, [accountId+fingerprintHash]",
      categories: "id, name, type, isDefault",
      merchantRules: "id, merchantPattern, categoryId, matchType, priority, source",
      budgets: "id, categoryId, month, [categoryId+month]",
      classificationLogs: "id, transactionId, method, wasCorrected, createdAt",
      importProfiles: "id, bankName, headersSignature, createdAt",
    });
    v2.version(2).stores({
      bankAccounts: "id, bankName, accountType, isActive, createdAt",
      importBatches: "id, accountId, fileHash, status, createdAt",
      transactions:
        "id, accountId, importBatchId, transactionDate, categoryId, type, isTransfer, isDuplicate, fingerprintHash, referenceNumber, merchantName, vpa, payeeKey, [accountId+fingerprintHash]",
      categories: "id, name, type, isDefault",
      merchantRules: "id, vpa, merchantPattern, categoryId, matchType, priority, source",
      budgets: "id, categoryId, month, [categoryId+month]",
      classificationLogs: "id, transactionId, method, wasCorrected, createdAt",
      importProfiles: "id, bankName, headersSignature, createdAt",
      labeledExamples: "++id, &textKey, vpa, categoryId",
      settings: "&key",
    });

    await v2.open();
    const jan15 = new Date(2026, 0, 15, 12, 0).getTime();
    await v2.table("transactions").add({
      id: "legacy-v2-1",
      accountId: "acc-1",
      transactionDate: jan15,
      description: "SWIGGY ORDER",
      amount: 45000,
      type: "debit",
      categoryId: "food",
      isTransfer: false,
      isDuplicate: false,
      createdAt: jan15,
      updatedAt: jan15,
    });
    await v2.table("budgets").add({
      id: "budget-v2-1",
      categoryId: "food",
      month: "2026-01",
      amount: 500000,
      createdAt: jan15,
      updatedAt: jan15,
    });
    v2.close();

    const v3 = new ExpenseTrackerDB(dbName);
    await ensureDatabaseSeeded(v3);

    const tx = await v3.transactions.get("legacy-v2-1");
    expect(tx?.amount).toBe(45000);
    expect(tx?.source).toBe("import");
    expect(tx?.yearMonth).toBe("2026-01");

    const budget = await v3.budgets.get("budget-v2-1");
    expect(budget?.monthlyLimit).toBe(500000);
    expect(budget?.alertAt).toBe(0.8);
    expect(budget?.startMonth).toBe("2026-01");

    // New tables & system categories exist
    expect(await v3.recurringSeries.count()).toBe(0);
    expect(await v3.monthlyRollups.count()).toBe(0);
    expect(await v3.categories.get("uncategorized")).toBeTruthy();
    expect(await v3.categories.get("personal_transfer")).toBeTruthy();

    // Indexed yearMonth query works
    const janRows = await v3.transactions.where("yearMonth").equals("2026-01").toArray();
    expect(janRows).toHaveLength(1);
    v3.close();
  });

  it("enforces every exclusion in countsAsSpend and countsAsIncome", () => {
    const validDebit = makeTx({ type: "debit", amount: 50000, categoryId: "food" });
    expect(countsAsSpend(validDebit)).toBe(true);
    expect(getSpendDeltaPaise(validDebit)).toBe(50000);
    expect(countsAsIncome(validDebit, DEFAULT_CATEGORIES)).toBe(false);

    // Refund counts as negative spend and NOT income
    const refund = makeTx({ type: "refund", amount: 20000, categoryId: "shopping" });
    expect(countsAsSpend(refund)).toBe(true);
    expect(getSpendDeltaPaise(refund)).toBe(-20000);
    expect(countsAsIncome(refund, DEFAULT_CATEGORIES)).toBe(false);

    // Exclusions:
    const ownTransfer = makeTx({ type: "transfer", isTransfer: true, amount: 100000 });
    expect(countsAsSpend(ownTransfer)).toBe(false);
    expect(countsAsIncome(ownTransfer, DEFAULT_CATEGORIES)).toBe(false);

    const ccBill = makeTx({ type: "transfer", isTransfer: true, description: "CRED CARD PAYMENT" });
    expect(countsAsSpend(ccBill)).toBe(false);

    const atmMove = makeTx({ type: "transfer", isTransfer: true, paymentMode: "ATM" });
    expect(countsAsSpend(atmMove)).toBe(false);

    const personalTransferCat = makeTx({ type: "debit", categoryId: "personal_transfer" });
    expect(countsAsSpend(personalTransferCat)).toBe(false);

    const untaggedP2P = makeTx({ type: "debit", isP2P: true, classificationSource: "rule" });
    expect(countsAsSpend(untaggedP2P)).toBe(false);

    const taggedP2P = makeTx({
      type: "debit",
      isP2P: true,
      classificationSource: "manual",
      categoryId: "groceries",
    });
    expect(countsAsSpend(taggedP2P)).toBe(true);

    const mergedManual = makeTx({
      type: "debit",
      source: "manual",
      mergedIntoId: "imp-123",
    });
    expect(countsAsSpend(mergedManual)).toBe(false);
    expect(countsAsIncome(mergedManual, DEFAULT_CATEGORIES)).toBe(false);

    const dup = makeTx({ type: "debit", isDuplicate: true });
    expect(countsAsSpend(dup)).toBe(false);

    const splitParent = makeTx({ type: "debit", isSplitParent: true });
    expect(countsAsSpend(splitParent)).toBe(false);

    // Income categories count toward income
    const salary = makeTx({ type: "credit", categoryId: "salary", amount: 6000000 });
    expect(countsAsIncome(salary, DEFAULT_CATEGORIES)).toBe(true);
    expect(countsAsSpend(salary)).toBe(false);

    const interest = makeTx({ type: "credit", categoryId: "interest", amount: 25000 });
    expect(countsAsIncome(interest, DEFAULT_CATEGORIES)).toBe(true);
  });

  it("computes Calendar & FY Apr-Mar overviews, % changes, zero-income/negative savings, and keeps Uncategorized separate", () => {
    expect(formatPeriodLabel(2025, "fy")).toBe("FY 2025-26");
    const fyMonths = getMonthKeysForPeriod(2025, "fy");
    expect(fyMonths[0]).toBe("2025-04");
    expect(fyMonths[11]).toBe("2026-03");

    const txs: Transaction[] = [
      // Dec 2025: Rs 10,000 spend, Rs 0 income (negative savings, zero-income rate = null)
      makeTx({
        id: "d1",
        transactionDate: new Date(2025, 11, 5).getTime(),
        yearMonth: "2025-12",
        amount: 1000000,
        categoryId: "rent",
      }),
      // Jan 2026: Rs 12,000 food + Rs 2,000 uncategorized - Rs 1,000 refund = Rs 13,000 spend; Rs 50,000 salary
      makeTx({
        id: "j1",
        transactionDate: new Date(2026, 0, 10).getTime(),
        yearMonth: "2026-01",
        amount: 1200000,
        categoryId: "food",
      }),
      makeTx({
        id: "j2",
        transactionDate: new Date(2026, 0, 12).getTime(),
        yearMonth: "2026-01",
        amount: 200000,
        categoryId: "other",
        classificationSource: "unknown",
        needsReview: true,
      }),
      makeTx({
        id: "j3",
        transactionDate: new Date(2026, 0, 14).getTime(),
        yearMonth: "2026-01",
        amount: 100000,
        type: "refund",
        categoryId: "food",
      }),
      makeTx({
        id: "j4",
        transactionDate: new Date(2026, 0, 1).getTime(),
        yearMonth: "2026-01",
        amount: 5000000,
        type: "credit",
        categoryId: "salary",
      }),
    ];

    expect(resolveEffectiveCategoryId(txs[2])).toBe("uncategorized");

    const decOverview = computeSingleMonthOverview({
      yearMonth: "2025-12",
      monthTxs: [txs[0]],
      prevMonthSpentPaise: 0,
      categories: DEFAULT_CATEGORIES,
    });
    expect(decOverview.spentPaise).toBe(1000000);
    expect(decOverview.incomePaise).toBe(0);
    expect(decOverview.savedPaise).toBe(-1000000);
    expect(decOverview.savingRatePercent).toBeNull();
    expect(decOverview.spentChangePercent).toBeNull();

    const fy = computeYearlyOverview({
      year: 2025,
      periodMode: "fy",
      transactions: txs,
      categories: DEFAULT_CATEGORIES,
    });
    expect(fy.label).toBe("FY 2025-26");
    expect(fy.totalSpentPaise).toBe(2300000); // Rs 10k + Rs 13k
    expect(fy.totalIncomePaise).toBe(5000000);
    expect(fy.totalSavedPaise).toBe(2700000);

    const jan = fy.months.find((m) => m.yearMonth === "2026-01")!;
    expect(jan.spentPaise).toBe(1300000);
    expect(jan.spentChangePercent).toBe(30); // +30% vs Dec Rs 10,000
    expect(jan.uncategorizedPaise).toBe(200000);
    // Uncategorized is its own category and its own stacked bar slice, never hidden in Other
    expect(jan.categories.find((c) => c.categoryId === "uncategorized")?.netPaise).toBe(200000);
    expect(jan.stackedBarSlices.find((s) => s.categoryId === "uncategorized")?.netPaise).toBe(200000);
  });
});
