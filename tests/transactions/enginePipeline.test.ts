import { beforeEach, describe, expect, it } from "vitest";
import { ExpenseTrackerDB, ensureDatabaseSeeded } from "../../src/database/db";
import { accountRepo } from "../../src/database/repositories";
import { computeCategoryBreakdown, computeMonthlySummary } from "../../src/services/analytics/spendingAnalytics";
import { learnFromUserCorrection } from "../../src/services/categorization/categoryEngine";
import { LocalExpenseEngine } from "../../src/services/expenseEngine";

function makeCsvFile(csv: string, name: string): File {
  return new File([csv], name, { type: "text/csv" });
}

describe("LocalExpenseEngine End-to-End Scenarios", () => {
  let testDb: ExpenseTrackerDB;
  let engine: LocalExpenseEngine;

  beforeEach(async () => {
    testDb = new ExpenseTrackerDB(`TestDB-${Math.random().toString(36).slice(2)}`);
    await ensureDatabaseSeeded(testDb);
    engine = new LocalExpenseEngine(testDb);
  });

  it("prevents duplicates when importing the same statement twice and handles overlapping statements", async () => {
    const hdfc = await accountRepo.create(
      { bankName: "HDFC Bank", accountName: "Savings", accountType: "savings" },
      testDb
    );

    const csv1 = [
      "Date,Narration,Chq./Ref.No.,Withdrawal,Deposit,Closing Balance",
      "03-11-2026,UPI/P2M/458712/SWIGGY/swiggy@okaxis,REF1001,450.00,,10000.00",
      "05-11-2026,UPI/P2M/458713/BIGBASKET/bb@ybl,REF1002,1200.00,,8800.00",
    ].join("\n");

    const preview1 = await engine.importStatement(makeCsvFile(csv1, "nov1.csv"), hdfc.id);
    expect(preview1.duplicateCount).toBe(0);
    const res1 = await engine.commitImport(preview1);
    expect(res1.importedCount).toBe(2);

    // Import exact same statement again -> 2 duplicates skipped, 0 imported
    const preview2 = await engine.importStatement(makeCsvFile(csv1, "nov1_copy.csv"), hdfc.id);
    expect(preview2.duplicateCount).toBe(2);
    const res2 = await engine.commitImport(preview2);
    expect(res2.importedCount).toBe(0);

    // Import overlapping statement with 1 new row
    const csvOverlap = [
      "Date,Narration,Chq./Ref.No.,Withdrawal,Deposit,Closing Balance",
      "05-11-2026,UPI/P2M/458713/BIGBASKET/bb@ybl,REF1002,1200.00,,8800.00",
      "07-11-2026,POS 000123 NETFLIX.COM,REF1003,649.00,,8151.00",
    ].join("\n");

    const preview3 = await engine.importStatement(makeCsvFile(csvOverlap, "nov_overlap.csv"), hdfc.id);
    expect(preview3.duplicateCount).toBe(1);
    const res3 = await engine.commitImport(preview3);
    expect(res3.importedCount).toBe(1);

    const stored = await testDb.transactions.toArray();
    expect(stored).toHaveLength(3);
  });

  it("never deduplicates across different bank accounts", async () => {
    const hdfc = await accountRepo.create(
      { bankName: "HDFC Bank", accountName: "Savings", accountType: "savings" },
      testDb
    );
    const sbi = await accountRepo.create(
      { bankName: "SBI", accountName: "Savings", accountType: "savings" },
      testDb
    );

    const hdfcCsv = "Date,Narration,Withdrawal,Deposit,Closing Balance\n08-12-2026,UPI/SWIGGY,450,,25000";
    const sbiCsv = "Txn Date,Description,Debit,Credit,Balance\n08/12/2026,UPI/SWIGGY,450,,12000";

    const p1 = await engine.importStatement(makeCsvFile(hdfcCsv, "hdfc.csv"), hdfc.id);
    await engine.commitImport(p1);

    const p2 = await engine.importStatement(makeCsvFile(sbiCsv, "sbi.csv"), sbi.id);
    expect(p2.duplicateCount).toBe(0);
    const r2 = await engine.commitImport(p2);
    expect(r2.importedCount).toBe(1);
  });

  it("detects own-account transfers, credit card bill payments, and refunds without double-counting", async () => {
    const hdfc = await accountRepo.create(
      { bankName: "HDFC Bank", accountName: "Savings", accountType: "savings" },
      testDb
    );
    const sbi = await accountRepo.create(
      { bankName: "SBI", accountName: "Savings", accountType: "savings" },
      testDb
    );
    const iciciCC = await accountRepo.create(
      { bankName: "ICICI Bank", accountName: "Credit Card", accountType: "credit_card" },
      testDb
    );

    const hdfcCsv = [
      "Date,Narration,Chq./Ref.No.,Withdrawal,Deposit,Closing Balance",
      "10-11-2026,UPI/AMAZON SHOPPING,AMZ1,1200.00,,50000.00",
      "12-11-2026,UPI/AMAZON REFUND,AMZ2,,1200.00,51200.00",
      "15-11-2026,IMPS/OWN ACCOUNT TRANSFER TO SBI,TRF1,10000.00,,41200.00",
      "20-11-2026,CRED CLUB CREDIT CARD BILL PAYMENT,CCPAY1,2000.00,,39200.00",
    ].join("\n");

    const sbiCsv = [
      "Txn Date,Description,Ref No./Cheque No.,Debit,Credit,Balance",
      "15/11/2026,IMPS/RECEIVED FROM HDFC,TRF1,,10000.00,25000.00",
    ].join("\n");

    const ccCsv = [
      "Transaction Date,Transaction Remarks,Cheque Number,Withdrawal Amount,Deposit Amount,Balance",
      "14-11-2026,BOOKMYSHOW TICKETS,BMS1,2000.00,,2000.00",
      "20-11-2026,PAYMENT RECEIVED VIA CRED,CCPAY1,,2000.00,0.00",
    ].join("\n");

    await engine.commitImport(await engine.importStatement(makeCsvFile(hdfcCsv, "hdfc.csv"), hdfc.id));
    await engine.commitImport(await engine.importStatement(makeCsvFile(sbiCsv, "sbi.csv"), sbi.id));
    await engine.commitImport(await engine.importStatement(makeCsvFile(ccCsv, "cc.csv"), iciciCC.id));

    const allTxs = await testDb.transactions.toArray();
    const cats = await testDb.categories.toArray();
    const summary = computeMonthlySummary(allTxs, "2026-11");

    // 1200 Amazon debit - 1200 Amazon refund + 2000 BookMyShow on CC = 2000.00 INR (200000 paise)
    // Own-account 10k transfers and 2k CC bill payment must NOT count as expenses or income!
    expect(summary.totalExpensePaise).toBe(200000);
    expect(summary.totalIncomePaise).toBe(0);
    expect(summary.totalRefundPaise).toBe(120000);

    const catBreakdown = computeCategoryBreakdown(allTxs, cats, "2026-11");
    expect(catBreakdown.find((c) => c.categoryId === "shopping")).toBeUndefined();
    expect(catBreakdown.find((c) => c.categoryId === "entertainment")?.netPaise).toBe(200000);
  });

  it("marks unknown merchants for review and learns deterministic rules from user corrections", async () => {
    const hdfc = await accountRepo.create(
      { bankName: "HDFC Bank", accountName: "Savings", accountType: "savings" },
      testDb
    );

    const csv = [
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "10-11-2026,UPI/P2M/458714/SHARMA GENERAL TRADERS,850.00,,25000.00",
    ].join("\n");

    const preview1 = await engine.importStatement(makeCsvFile(csv, "med1.csv"), hdfc.id);
    expect(preview1.transactions[0].classificationSource).toBe("unknown");
    expect(preview1.transactions[0].needsReview).toBe(true);
    await engine.commitImport(preview1);

    const [savedTx] = await testDb.transactions.toArray();
    await learnFromUserCorrection({
      transaction: savedTx,
      newCategoryId: "groceries",
      merchantName: "Sharma General Traders",
      merchantPattern: "SHARMA GENERAL TRADERS",
      reclassifyMatching: true,
      database: testDb,
    });

    // Future import of the same merchant now matches deterministically without LLM!
    const csvFuture = [
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "18-11-2026,UPI/P2M/998877/SHARMA GENERAL TRADERS,420.00,,24580.00",
    ].join("\n");
    const preview2 = await engine.importStatement(makeCsvFile(csvFuture, "med2.csv"), hdfc.id);
    expect(preview2.transactions[0].classificationSource).toBe("rule");
    expect(preview2.transactions[0].categoryId).toBe("groceries");
    expect(preview2.transactions[0].needsReview).toBe(false);
  });
});
