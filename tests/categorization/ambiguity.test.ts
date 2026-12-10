import { beforeEach, describe, expect, it } from "vitest";
import { ensureDatabaseSeeded, ExpenseTrackerDB } from "../../src/database/db";
import { accountRepo } from "../../src/database/repositories";
import {
  applyTaxonomicTieBreak,
  classifyAmbiguityReason,
  detectPersonSignal,
  summarizeAmbiguityBySpend,
} from "../../src/services/categorization/engine/ambiguity";
import { applyGroupCorrectionAndLearn } from "../../src/services/categorization/engine/learn";
import { LocalExpenseEngine } from "../../src/services/expenseEngine";
import type { Transaction } from "../../src/types";

describe("Reducing Ambiguity in Transaction Classification", () => {
  let testDb: ExpenseTrackerDB;

  beforeEach(async () => {
    testDb = new ExpenseTrackerDB(`AmbTestDB-${Math.random().toString(36).slice(2)}`);
    await ensureDatabaseSeeded(testDb);
  });

  it("detects person vs merchant signals accurately", () => {
    expect(
      detectPersonSignal({
        payeeName: "RAHUL SHARMA",
        vpa: "xx8899@ybl",
        description: "UPI/RAHUL SHARMA/XX8899@ybl/UPI",
        amount: 50000,
        direction: "debit",
      }).isPerson
    ).toBe(true);

    // QR/Business VPA prefixes override person-style names
    expect(
      detectPersonSignal({
        payeeName: "RAHUL SHARMA",
        vpa: "paytmqr281005@paytm",
        description: "UPI/RAHUL SHARMA/paytmqr281005@paytm/UPI",
        amount: 12000,
        direction: "debit",
      }).isPerson
    ).toBe(false);

    // Business keywords (PAN, MEDICAL, TRADERS) are not people
    expect(
      detectPersonSignal({
        payeeName: "VIRAM PAN",
        vpa: "xx5544@ybl",
        description: "UPI/VIRAM PAN/XX5544@ybl/UPI",
        amount: 6000,
        direction: "debit",
      }).isPerson
    ).toBe(false);
  });

  it("once a regular person (e.g. milkman) is tagged once, future imports categorize automatically", async () => {
    const engine = new LocalExpenseEngine(testDb);
    const acc = await accountRepo.create(
      { bankName: "ICICI Bank", accountName: "Savings", accountType: "savings" },
      testDb
    );

    const csv1 = [
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "01-12-2026,UPI/RAMESH YADAV/9876543210@ybl/UPI/YES BANK/111122223333/ICI1,1500.00,,40000.00",
    ].join("\n");

    const p1 = await engine.importStatement(new File([csv1], "p1.csv", { type: "text/csv" }), acc.id);
    expect(p1.transactions[0].isP2P).toBe(true);
    expect(p1.transactions[0].isTransfer).toBe(true);
    await engine.commitImport(p1);

    const stored = await testDb.transactions.toArray();
    await applyGroupCorrectionAndLearn({
      transactions: stored,
      newCategoryId: "groceries",
      merchantName: "Ramesh Milkman",
      vpa: "9876543210@ybl",
      database: testDb,
    });

    const csv2 = [
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "08-12-2026,UPI/RAMESH YADAV/9876543210@ybl/UPI/YES BANK/111122223334/ICI2,1500.00,,38500.00",
    ].join("\n");
    const p2 = await engine.importStatement(new File([csv2], "p2.csv", { type: "text/csv" }), acc.id);
    expect(p2.transactions[0].isTransfer).toBe(false);
    expect(p2.transactions[0].categoryId).toBe("groceries");
    expect(p2.transactions[0].classificationSource).toBe("rule");
    expect(p2.transactions[0].needsReview).toBe(false);
  });

  it("resolves Food vs Groceries taxonomic tie-breaks deterministically", () => {
    expect(
      applyTaxonomicTieBreak(
        {
          payeeName: "SHARMA KIRANA SUPERMARKET",
          description: "UPI/SHARMA KIRANA SUPERMARKET",
          amount: 45000,
          direction: "debit",
        },
        "food",
        "groceries"
      )
    ).toBe("groceries");

    expect(
      applyTaxonomicTieBreak(
        {
          payeeName: "BREW HOUSE CAFE",
          description: "UPI/BREW HOUSE CAFE",
          amount: 25000,
          direction: "debit",
        },
        "groceries",
        "food"
      )
    ).toBe("food");
  });

  it("classifies ambiguity reasons and ranks unclear buckets by total spend", () => {
    expect(
      classifyAmbiguityReason({
        tx: {
          payeeName: "RAZORPAY",
          description: "UPI/RAZORPAY/rzp@icici",
          amount: 200000,
          direction: "debit",
        },
        embText: "razorpay",
      })
    ).toBe("generic_gateway");

    expect(
      classifyAmbiguityReason({
        tx: {
          payeeName: "AB",
          description: "UPI/AB",
          amount: 5000,
          direction: "debit",
        },
        embText: "ab",
      })
    ).toBe("truncated_name");

    const txs: Transaction[] = [
      {
        id: "1",
        accountId: "a",
        transactionDate: 1,
        description: "UPI/PAYTM",
        amount: 500000,
        type: "debit",
        isTransfer: false,
        isDuplicate: false,
        needsReview: true,
        ambiguityReason: "generic_gateway",
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "2",
        accountId: "a",
        transactionDate: 2,
        description: "UPI/LOCAL SHOP 1",
        amount: 10000,
        type: "debit",
        isTransfer: false,
        isDuplicate: false,
        needsReview: true,
        ambiguityReason: "unseen_merchant",
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "3",
        accountId: "a",
        transactionDate: 3,
        description: "UPI/LOCAL SHOP 2",
        amount: 15000,
        type: "debit",
        isTransfer: false,
        isDuplicate: false,
        needsReview: true,
        ambiguityReason: "unseen_merchant",
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const stats = summarizeAmbiguityBySpend(txs);
    // Generic gateway has 1 row but ₹5,000 spend vs unseen_merchant 2 rows ₹250 spend -> gateway ranks first!
    expect(stats[0].reason).toBe("generic_gateway");
    expect(stats[0].totalPaise).toBe(500000);
    expect(stats[1].reason).toBe("unseen_merchant");
    expect(stats[1].count).toBe(2);
  });
});
