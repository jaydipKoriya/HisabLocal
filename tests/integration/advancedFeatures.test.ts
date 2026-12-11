import { beforeEach, describe, expect, it } from "vitest";
import { ensureDatabaseSeeded, ExpenseTrackerDB } from "../../src/database/db";
import { DEFAULT_CATEGORIES } from "../../src/database/defaultData";
import { accountRepo, budgetRepo } from "../../src/database/repositories";
import { generateMonthlyInsights } from "../../src/services/analytics/insightsEngine";
import { computeSingleMonthOverview, computeYearlyOverview } from "../../src/services/analytics/overviewAnalytics";
import { detectRecurringSeries, getUpcomingRecurring } from "../../src/services/analytics/recurringDetector";
import { LocalExpenseEngine } from "../../src/services/expenseEngine";
import {
  deleteTransactionWithSnapshot,
  saveManualTransaction,
  unlinkMergedManualTransaction,
} from "../../src/services/manual/manualTransactionService";
import type { Transaction } from "../../src/types";

describe("F4-F7 Integration: Link-to-Import, Reconciliation, Budgets, Insights, Recurring & Scale", () => {
  let testDb: ExpenseTrackerDB;
  let engine: LocalExpenseEngine;

  beforeEach(async () => {
    testDb = new ExpenseTrackerDB(`AdvTest-${Math.random().toString(36).slice(2)}`);
    await ensureDatabaseSeeded(testDb);
    engine = new LocalExpenseEngine(testDb);
  });

  it("F4: links a manual entry to a later import without double-counting, supports undo link and delete-restore", async () => {
    const hdfc = await accountRepo.create(
      { bankName: "HDFC Bank", accountName: "Savings", accountType: "savings" },
      testDb
    );

    const manual = await saveManualTransaction(
      {
        amountPaise: 45000,
        entryType: "expense",
        categoryId: "entertainment", // user custom intent
        transactionDate: new Date(2026, 11, 5).getTime(),
        accountId: hdfc.id,
        merchantOrNote: "Swiggy movie snacks",
        tags: ["weekend"],
        alwaysCreateRule: false,
      },
      testDb
    );

    const csv = [
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "06-12-2026,UPI/P2M/123456/SWIGGY/swiggy@okaxis,450.00,,19550.00",
    ].join("\n");

    const preview = await engine.importStatement(
      new File([csv], "hdfc_dec.csv", { type: "text/csv" }),
      hdfc.id
    );
    expect(preview.transactions[0].linkCandidates).toHaveLength(1);
    expect(preview.transactions[0].selectedManualLinkId).toBe(manual.id);

    const result = await engine.commitImport(preview);
    expect(result.linkedManualCount).toBe(1);

    const allTxs = await testDb.transactions.toArray();
    expect(allTxs).toHaveLength(2); // manual row is preserved, never deleted!

    const overview = computeSingleMonthOverview({
      yearMonth: "2026-12",
      monthTxs: allTxs,
      prevMonthSpentPaise: 0,
      categories: DEFAULT_CATEGORIES,
    });
    // Only 1 counted row (Rs 450), using manual's custom category "entertainment"
    expect(overview.spentPaise).toBe(45000);
    expect(overview.transactionCount).toBe(1);
    expect(overview.categories[0].categoryId).toBe("entertainment");

    // Undo link restores manual row
    await unlinkMergedManualTransaction(manual.id, testDb);
    const afterUnlink = await testDb.transactions.toArray();
    expect(afterUnlink.find((t) => t.id === manual.id)?.mergedIntoId).toBeUndefined();

    // Re-link by deleting imported & re-committing, then deleting imported row restores manual row
    const importedRow = afterUnlink.find((t) => t.source === "import")!;
    await deleteTransactionWithSnapshot(importedRow.id, testDb);
    const preview2 = await engine.importStatement(
      new File([csv], "hdfc_dec_2.csv", { type: "text/csv" }),
      hdfc.id
    );
    await engine.commitImport(preview2);
    const mergedAll = await testDb.transactions.toArray();
    const newImported = mergedAll.find((t) => t.source === "import")!;
    expect(mergedAll.find((t) => t.id === manual.id)?.mergedIntoId).toBe(newImported.id);

    await deleteTransactionWithSnapshot(newImported.id, testDb);
    const afterDelImported = await testDb.transactions.toArray();
    expect(afterDelImported.find((t) => t.id === manual.id)?.mergedIntoId).toBeUndefined();
  });

  it("F4: does not auto-select when multiple manual candidates match and excludes Cash manual rows from bank imports", async () => {
    const hdfc = await accountRepo.create(
      { bankName: "HDFC Bank", accountName: "Savings", accountType: "savings" },
      testDb
    );
    const cash = await accountRepo.ensureCashAccount(testDb);

    await saveManualTransaction(
      {
        amountPaise: 25000,
        entryType: "expense",
        categoryId: "food",
        transactionDate: new Date(2026, 11, 5).getTime(),
        accountId: hdfc.id,
        merchantOrNote: "Swiggy lunch",
        alwaysCreateRule: false,
      },
      testDb
    );
    await saveManualTransaction(
      {
        amountPaise: 25000,
        entryType: "expense",
        categoryId: "food",
        transactionDate: new Date(2026, 11, 6).getTime(),
        accountId: hdfc.id,
        merchantOrNote: "Swiggy dinner",
        alwaysCreateRule: false,
      },
      testDb
    );
    await saveManualTransaction(
      {
        amountPaise: 25000,
        entryType: "expense",
        categoryId: "food",
        transactionDate: new Date(2026, 11, 6).getTime(),
        accountId: cash.id,
        merchantOrNote: "Swiggy cash",
        alwaysCreateRule: false,
      },
      testDb
    );

    const csv = [
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "06-12-2026,UPI/P2M/777/SWIGGY,250.00,,10000.00",
    ].join("\n");
    const preview = await engine.importStatement(
      new File([csv], "multi.csv", { type: "text/csv" }),
      hdfc.id
    );
    // Cash entry is excluded, leaving the 2 HDFC entries -> default none selected
    expect(preview.transactions[0].linkCandidates).toHaveLength(2);
    expect(preview.transactions[0].selectedManualLinkId).toBeUndefined();
  });

  it("F6: statement reconciliation detects ok vs mismatch on corrupted file (ascending & descending)", async () => {
    const acc = await accountRepo.create(
      { bankName: "HDFC Bank", accountName: "Savings", accountType: "savings" },
      testDb
    );

    const cleanDescCsv = [
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "03-12-2026,UPI/ZOMATO,300.00,,14700.00",
      "02-12-2026,SALARY CREDIT,,5000.00,15000.00",
      "01-12-2026,UPI/SWIGGY,500.00,,10000.00",
    ].join("\n");
    const cleanPreview = await engine.importStatement(
      new File([cleanDescCsv], "clean.csv", { type: "text/csv" }),
      acc.id
    );
    expect(cleanPreview.reconciliation?.status).toBe("ok");
    expect(cleanPreview.reconciliation?.order).toBe("descending");

    const corruptedCsv = [
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "01-12-2026,UPI/SWIGGY,500.00,,10000.00",
      "02-12-2026,UPI/ZOMATO,300.00,,9999.00", // wrong balance! expected 9700
      "03-12-2026,UPI/BLINKIT,200.00,,9799.00",
    ].join("\n");
    const badPreview = await engine.importStatement(
      new File([corruptedCsv], "corrupted.csv", { type: "text/csv" }),
      acc.id
    );
    expect(badPreview.reconciliation?.status).toBe("mismatch");
    expect(badPreview.reconciliation?.offendingRows).toHaveLength(1);
    expect(badPreview.reconciliation?.offendingRows[0].rowIndex).toBe(2);
    expect(badPreview.reconciliation?.offendingRows[0].expectedBalancePaise).toBe(970000);
    expect(badPreview.reconciliation?.offendingRows[0].actualBalancePaise).toBe(999900);

    // Commit stores reconciliationStatus without blocking
    const res = await engine.commitImport(badPreview);
    expect(res.batch.reconciliationStatus).toBe("mismatch");
  });

  it("F5 & F7: generates <=3 deterministic insights ordered by amount and detects >=3-occurrence recurring series", async () => {
    const acc = await accountRepo.create(
      { bankName: "HDFC Bank", accountName: "Savings", accountType: "savings" },
      testDb
    );
    await budgetRepo.upsert("food", "2026-12", 200000, testDb, { alertAt: 0.8, startMonth: "2026-12" });

    const txs: Transaction[] = [
      // 3-occurrence monthly series (Netflix) ending Dec 2026
      {
        id: "n1",
        accountId: acc.id,
        transactionDate: new Date(2026, 9, 10).getTime(),
        yearMonth: "2026-10",
        description: "NETFLIX",
        merchantName: "Netflix",
        payeeKey: "netflix",
        amount: 64900,
        type: "debit",
        categoryId: "entertainment",
        isTransfer: false,
        isDuplicate: false,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "n2",
        accountId: acc.id,
        transactionDate: new Date(2026, 10, 10).getTime(),
        yearMonth: "2026-11",
        description: "NETFLIX",
        merchantName: "Netflix",
        payeeKey: "netflix",
        amount: 64900,
        type: "debit",
        categoryId: "entertainment",
        isTransfer: false,
        isDuplicate: false,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "n3",
        accountId: acc.id,
        transactionDate: new Date(2026, 11, 10).getTime(),
        yearMonth: "2026-12",
        description: "NETFLIX",
        merchantName: "Netflix",
        payeeKey: "netflix",
        amount: 64900,
        type: "debit",
        categoryId: "entertainment",
        isTransfer: false,
        isDuplicate: false,
        createdAt: 1,
        updatedAt: 1,
      },
      // Irregular amount series (>5% diff) -> should NOT be detected
      {
        id: "irr1",
        accountId: acc.id,
        transactionDate: new Date(2026, 9, 5).getTime(),
        yearMonth: "2026-10",
        description: "IRREGULAR SHOP",
        payeeKey: "irregular",
        amount: 10000,
        type: "debit",
        categoryId: "shopping",
        isTransfer: false,
        isDuplicate: false,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "irr2",
        accountId: acc.id,
        transactionDate: new Date(2026, 10, 5).getTime(),
        yearMonth: "2026-11",
        description: "IRREGULAR SHOP",
        payeeKey: "irregular",
        amount: 50000,
        type: "debit",
        categoryId: "shopping",
        isTransfer: false,
        isDuplicate: false,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "irr3",
        accountId: acc.id,
        transactionDate: new Date(2026, 11, 5).getTime(),
        yearMonth: "2026-12",
        description: "IRREGULAR SHOP",
        payeeKey: "irregular",
        amount: 10000,
        type: "debit",
        categoryId: "shopping",
        isTransfer: false,
        isDuplicate: false,
        createdAt: 1,
        updatedAt: 1,
      },
      // Only 2 occurrences -> should NOT be detected
      {
        id: "two1",
        accountId: acc.id,
        transactionDate: new Date(2026, 10, 2).getTime(),
        yearMonth: "2026-11",
        description: "TWO ONLY",
        payeeKey: "twoonly",
        amount: 30000,
        type: "debit",
        categoryId: "utilities",
        isTransfer: false,
        isDuplicate: false,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "two2",
        accountId: acc.id,
        transactionDate: new Date(2026, 11, 2).getTime(),
        yearMonth: "2026-12",
        description: "TWO ONLY",
        payeeKey: "twoonly",
        amount: 30000,
        type: "debit",
        categoryId: "utilities",
        isTransfer: false,
        isDuplicate: false,
        createdAt: 1,
        updatedAt: 1,
      },
      // Food spend jumping in Dec before 20th -> budget_at_risk + category_change + biggest_expense
      {
        id: "f-nov",
        accountId: acc.id,
        transactionDate: new Date(2026, 10, 15).getTime(),
        yearMonth: "2026-11",
        description: "FOOD NOV",
        payeeKey: "foodnov",
        amount: 50000,
        type: "debit",
        categoryId: "food",
        isTransfer: false,
        isDuplicate: false,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "f-dec",
        accountId: acc.id,
        transactionDate: new Date(2026, 11, 8).getTime(),
        yearMonth: "2026-12",
        description: "BIG DINNER",
        merchantName: "Big Dinner",
        payeeKey: "bigdinner",
        amount: 180000,
        type: "debit",
        categoryId: "food",
        isTransfer: false,
        isDuplicate: false,
        createdAt: 1,
        updatedAt: 1,
      },
      // Uncategorized > 10%
      {
        id: "unc-dec",
        accountId: acc.id,
        transactionDate: new Date(2026, 11, 9).getTime(),
        yearMonth: "2026-12",
        description: "MYSTERY PAYEE",
        payeeKey: "mystery",
        amount: 100000,
        type: "debit",
        categoryId: "uncategorized",
        isTransfer: false,
        isDuplicate: false,
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const series = detectRecurringSeries(txs, new Date(2027, 0, 5).getTime());
    expect(series).toHaveLength(1);
    expect(series[0].payeeKey).toBe("netflix");
    expect(series[0].status).toBe("active");

    // Upcoming in next 7 days from Jan 5, 2027 (nextExpected ~ Jan 9, 2027)
    const upcoming = getUpcomingRecurring(series, 7, new Date(2027, 0, 5).getTime());
    expect(upcoming).toHaveLength(1);

    // Lapsed after 2 missed cycles (~60+ days after Dec 10)
    const lapsedSeries = detectRecurringSeries(txs, new Date(2027, 2, 1).getTime());
    expect(lapsedSeries[0].status).toBe("lapsed");

    const budgets = await testDb.budgets.toArray();
    const insights = generateMonthlyInsights({
      yearMonth: "2026-12",
      transactions: txs,
      categories: DEFAULT_CATEGORIES,
      budgets,
      recurringSeries: series,
    });
    expect(insights.length).toBeLessThanOrEqual(3);
    expect(insights[0].amountPaise).toBeGreaterThanOrEqual(insights[1].amountPaise);
    expect(insights.some((i) => i.kind === "budget_at_risk" || i.kind === "biggest_expense")).toBe(
      true
    );
  });

  it("aggregates 20,000 synthetic transactions in the overview within performance target", () => {
    const rows: Transaction[] = new Array(20_000);
    const cats = ["food", "groceries", "shopping", "transport", "utilities", "rent"];
    for (let i = 0; i < 20_000; i++) {
      const m = i % 12;
      const day = (i % 28) + 1;
      rows[i] = {
        id: `s-${i}`,
        accountId: "acc-1",
        transactionDate: new Date(2026, m, day).getTime(),
        yearMonth: `2026-${String(m + 1).padStart(2, "0")}`,
        source: i % 10 === 0 ? "manual" : "import",
        description: `MERCHANT_${i % 50}`,
        merchantName: `Merchant ${i % 50}`,
        payeeKey: `merchant_${i % 50}`,
        amount: ((i % 50) + 1) * 1000,
        type: i % 25 === 0 ? "credit" : "debit",
        categoryId: i % 25 === 0 ? "salary" : cats[i % cats.length],
        isTransfer: false,
        isDuplicate: false,
        createdAt: 1,
        updatedAt: 1,
      };
    }

    const start = performance.now();
    const yearly = computeYearlyOverview({
      year: 2026,
      periodMode: "calendar",
      transactions: rows,
      categories: DEFAULT_CATEGORIES,
    });
    const elapsedMs = performance.now() - start;

    expect(yearly.activeMonthCount).toBe(12);
    expect(yearly.totalSpentPaise).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(250);
  });
});
