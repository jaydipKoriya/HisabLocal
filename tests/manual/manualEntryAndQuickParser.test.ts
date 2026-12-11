import { beforeEach, describe, expect, it } from "vitest";
import { ensureDatabaseSeeded, ExpenseTrackerDB } from "../../src/database/db";
import { accountRepo } from "../../src/database/repositories";
import { LocalExpenseEngine } from "../../src/services/expenseEngine";
import {
  computeCashWalletEstimate,
  deleteTransactionWithSnapshot,
  findDuplicateManualEntry,
  saveManualTransaction,
  undoDeleteTransaction,
  updateManualOrImportedTransaction,
} from "../../src/services/manual/manualTransactionService";
import { parseQuickEntry } from "../../src/services/manual/quickTextParser";

describe("F3: Quick text parser, manual entry, Cash wallet & undo", () => {
  let testDb: ExpenseTrackerDB;

  beforeEach(async () => {
    testDb = new ExpenseTrackerDB(`ManualTest-${Math.random().toString(36).slice(2)}`);
    await ensureDatabaseSeeded(testDb);
  });

  it("parses quick text entry tokens (amounts, shorthand, dates, income markers)", () => {
    const refNow = new Date(2026, 11, 11, 15, 0, 0); // Fri Dec 11, 2026

    const chai = parseQuickEntry("chai 20", refNow);
    expect(chai.amountPaise).toBe(2000);
    expect(chai.type).toBe("expense");
    expect(chai.merchantOrNote).toBe("chai");
    expect(new Date(chai.transactionDate).getDate()).toBe(11);

    const swiggy = parseQuickEntry("swiggy 450 yesterday", refNow);
    expect(swiggy.amountPaise).toBe(45000);
    expect(swiggy.type).toBe("expense");
    expect(swiggy.merchantOrNote).toBe("swiggy");
    expect(new Date(swiggy.transactionDate).getDate()).toBe(10);

    const salary = parseQuickEntry("salary 60000 +", refNow);
    expect(salary.amountPaise).toBe(6000000);
    expect(salary.type).toBe("income");
    expect(salary.merchantOrNote).toBe("salary");

    const shorthandK = parseQuickEntry("Rs 1.2k shoes 05/12", refNow);
    expect(shorthandK.amountPaise).toBe(120000);
    expect(shorthandK.type).toBe("expense");
    expect(shorthandK.merchantOrNote).toBe("shoes");
    expect(new Date(shorthandK.transactionDate).getMonth()).toBe(11);
    expect(new Date(shorthandK.transactionDate).getDate()).toBe(5);

    const shorthandL = parseQuickEntry("₹1.5l bike 2 dec", refNow);
    expect(shorthandL.amountPaise).toBe(15000000);
    expect(shorthandL.merchantOrNote).toBe("bike");
    expect(new Date(shorthandL.transactionDate).getDate()).toBe(2);

    const weekday = parseQuickEntry("metro 45.50 monday", refNow);
    expect(weekday.amountPaise).toBe(4550);
    expect(weekday.merchantOrNote).toBe("metro");
    // Most recent past Monday before Fri Dec 11 is Mon Dec 7
    expect(new Date(weekday.transactionDate).getDate()).toBe(7);

    const received = parseQuickEntry("received 5000 freelance", refNow);
    expect(received.amountPaise).toBe(500000);
    expect(received.type).toBe("income");
  });

  it("saves manual entries, creates Cash account, teaches future imports, warns on duplicate, and supports edit/delete/undo", async () => {
    const decDate = new Date(2026, 11, 5, 10, 0).getTime();

    // Auto-creates Cash account when "__cash__" is used
    const manual1 = await saveManualTransaction(
      {
        amountPaise: 35000,
        entryType: "expense",
        categoryId: "healthcare",
        transactionDate: decDate,
        accountId: "__cash__",
        merchantOrNote: "Apollo Neighborhood Clinic",
        alwaysCreateRule: true,
      },
      testDb
    );

    expect(manual1.source).toBe("manual");
    expect(manual1.yearMonth).toBe("2026-12");
    expect(manual1.classificationSource).toBe("manual");

    const accounts = await testDb.bankAccounts.toArray();
    const cashAcc = accounts.find((a) => a.accountType === "cash");
    expect(cashAcc).toBeTruthy();

    // Duplicate manual entry check on same day + amount + merchant
    const dup = await findDuplicateManualEntry({
      amountPaise: 35000,
      transactionDate: decDate,
      merchantOrNote: "Apollo Neighborhood Clinic",
      entryType: "expense",
      database: testDb,
    });
    expect(dup?.id).toBe(manual1.id);

    // Saved manual rule improves a later statement import
    const bankAcc = await accountRepo.create(
      { bankName: "HDFC Bank", accountName: "Savings", accountType: "savings" },
      testDb
    );
    const engine = new LocalExpenseEngine(testDb);
    const csv = [
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "08-12-2026,UPI/P2M/991122/APOLLO NEIGHBORHOOD CLINIC,500.00,,20000.00",
    ].join("\n");
    const preview = await engine.importStatement(
      new File([csv], "clinic.csv", { type: "text/csv" }),
      bankAcc.id
    );
    expect(preview.transactions[0].categoryId).toBe("healthcare");
    expect(preview.transactions[0].classificationSource).toBe("rule");

    // Edit date moves transaction to new month
    const novDate = new Date(2026, 10, 20, 10, 0).getTime();
    const moved = await updateManualOrImportedTransaction(
      manual1.id,
      { transactionDate: novDate },
      testDb
    );
    expect(moved?.yearMonth).toBe("2026-11");

    // Delete with snapshot and undo restore
    const snap = await deleteTransactionWithSnapshot(manual1.id, testDb);
    expect(snap).toBeTruthy();
    expect(await testDb.transactions.get(manual1.id)).toBeUndefined();

    await undoDeleteTransaction(snap!, testDb);
    expect(await testDb.transactions.get(manual1.id)).toBeTruthy();

    // Cash wallet estimate: ATM withdrawal - manual cash spend
    await engine.commitImport(
      await engine.importStatement(
        new File(
          [
            [
              "Date,Narration,Withdrawal,Deposit,Closing Balance",
              "01-12-2026,ATM WDL CASH 001,2000.00,,18000.00",
            ].join("\n"),
          ],
          "atm.csv",
          { type: "text/csv" }
        ),
        bankAcc.id
      )
    );
    const allTxs = await testDb.transactions.toArray();
    const allAccs = await testDb.bankAccounts.toArray();
    const cashEst = computeCashWalletEstimate(allTxs, allAccs);
    expect(cashEst.atmWithdrawnPaise).toBe(200000);
    expect(cashEst.cashSpentPaise).toBe(35000);
    expect(cashEst.estimatedBalancePaise).toBe(165000);
  });
});
