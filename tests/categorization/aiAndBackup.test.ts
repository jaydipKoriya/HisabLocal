import { beforeEach, describe, expect, it } from "vitest";
import { ExpenseTrackerDB, ensureDatabaseSeeded } from "../../src/database/db";
import { accountRepo } from "../../src/database/repositories";
import { answerFinancialQuestion } from "../../src/services/ai/assistantQueryEngine";
import { parseAndValidateLLMResponse } from "../../src/services/ai/outputValidator";
import { detectRecurringPayments } from "../../src/services/analytics/recurringDetector";
import { createEncryptedBackup, restoreFromBackupContent } from "../../src/services/backup/backupService";
import { LocalExpenseEngine } from "../../src/services/expenseEngine";

describe("AI Validation, Assistant Queries, Recurring Detection, and Encrypted Backup", () => {
  let testDb: ExpenseTrackerDB;
  let engine: LocalExpenseEngine;

  beforeEach(async () => {
    testDb = new ExpenseTrackerDB(`TestAIBackup-${Math.random().toString(36).slice(2)}`);
    await ensureDatabaseSeeded(testDb);
    engine = new LocalExpenseEngine(testDb);
  });

  it("rejects malformed or out-of-range LLM JSON output via Zod validation", () => {
    expect(parseAndValidateLLMResponse("not json at all", 1)).toEqual([null]);
    expect(
      parseAndValidateLLMResponse(
        '{"items":[{"index":0,"merchant":"Swiggy","category":"Food & Dining","confidence":1.9}]}',
        1
      )
    ).toEqual([null]);

    const valid = parseAndValidateLLMResponse(
      '```json\n{"items":[{"index":0,"merchant":"Rajesh Medical Store","category":"Healthcare","confidence":0.96,"reason":"Medical store"}]}\n```',
      1
    );
    expect(valid[0]?.category).toBe("Healthcare");
    expect(valid[0]?.confidence).toBe(0.96);
  });

  it("answers financial questions deterministically and detects recurring subscriptions", async () => {
    const acc = await accountRepo.create(
      { bankName: "HDFC Bank", accountName: "Savings", accountType: "savings" },
      testDb
    );

    const csv = [
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "03-11-2026,UPI/P2M/111111/SWIGGY,450.00,,50000.00",
      "07-11-2026,POS 000123 NETFLIX.COM,649.00,,49351.00",
      "03-12-2026,UPI/P2M/222222/SWIGGY,550.00,,48801.00",
      "07-12-2026,POS 000123 NETFLIX.COM,649.00,,48152.00",
    ].join("\n");

    await engine.commitImport(
      await engine.importStatement(new File([csv], "two_months.csv", { type: "text/csv" }), acc.id)
    );

    const txs = await testDb.transactions.toArray();
    const cats = await testDb.categories.toArray();

    const foodAnswer = await answerFinancialQuestion("How much did I spend on food in November?", txs, cats);
    expect(foodAnswer.structuredData.totalPaise).toBe(45000);
    expect(foodAnswer.text).toContain("450");

    const recurring = detectRecurringPayments(txs, cats);
    expect(recurring.some((r) => r.merchantName === "Netflix")).toBe(true);
    expect(recurring.some((r) => r.merchantName === "Swiggy")).toBe(true);
  });

  it("encrypts database backup with AES-GCM and restores transactions and rules accurately", async () => {
    const acc = await accountRepo.create(
      { bankName: "SBI", accountName: "Savings", accountType: "savings" },
      testDb
    );
    const csv = "Txn Date,Description,Debit,Credit,Balance\n08/12/2026,UPI/ZOMATO,350.00,,10000.00";
    await engine.commitImport(
      await engine.importStatement(new File([csv], "sbi.csv", { type: "text/csv" }), acc.id)
    );

    const encrypted = await createEncryptedBackup("StrongPass123", testDb);
    expect(encrypted.encrypted).toBe(true);
    const serialized = JSON.stringify(encrypted);

    // Restoring into a fresh DB with wrong password must fail
    const restoreDb = new ExpenseTrackerDB(`RestoreDB-${Math.random().toString(36).slice(2)}`);
    await expect(restoreFromBackupContent(serialized, "WrongPass", restoreDb)).rejects.toThrow();

    // Restoring with correct password restores everything
    const restored = await restoreFromBackupContent(serialized, "StrongPass123", restoreDb);
    expect(restored.transactionsRestored).toBe(1);
    expect(restored.accountsRestored).toBe(1);
    expect(restored.rulesRestored).toBeGreaterThan(10);

    const restoredTxs = await restoreDb.transactions.toArray();
    expect(restoredTxs[0].amount).toBe(35000);
    expect(restoredTxs[0].merchantName).toBe("Zomato");
  });
});
