import Dexie from "dexie";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureDatabaseSeeded, ExpenseTrackerDB } from "../../src/database/db";
import { accountRepo, merchantRuleRepo } from "../../src/database/repositories";
import { setCustomEmbedderForTests } from "../../src/services/ai/embeddingClient";
import { setCustomLlmFallbackForTests } from "../../src/services/ai/llmFallback";
import { runThresholdSweepFromPredictions } from "../../src/services/categorization/engine/calibrate";
import { invalidateIndex, predictKnnFromExamples } from "../../src/services/categorization/engine/knn";
import { applyGroupCorrectionAndLearn, learn, seedExamples } from "../../src/services/categorization/engine/learn";
import { classifyBatchWithRouter } from "../../src/services/categorization/engine/router";
import { LocalExpenseEngine } from "../../src/services/expenseEngine";
import type { LabeledExample } from "../../src/types";

function unitVec(vals: number[]): Float32Array {
  const norm = Math.hypot(...vals) || 1;
  return new Float32Array(vals.map((v) => v / norm));
}

describe("M2-M7: Database Migration, kNN, Router, Learning Loop, Fallback & Calibration", () => {
  let testDb: ExpenseTrackerDB;

  beforeEach(async () => {
    testDb = new ExpenseTrackerDB(`CatTestDB-${Math.random().toString(36).slice(2)}`);
    await ensureDatabaseSeeded(testDb);
  });

  afterEach(() => {
    setCustomEmbedderForTests(null);
    setCustomLlmFallbackForTests(null);
    invalidateIndex(testDb);
  });

  it("M2: upgrades Dexie v1 database non-destructively to v2 preserving existing transactions", async () => {
    const dbName = `UpgradeTestDB-${Math.random().toString(36).slice(2)}`;
    const v1 = new Dexie(dbName);
    v1.version(1).stores({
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
    await v1.open();
    await v1.table("transactions").add({
      id: "tx-legacy-1",
      accountId: "acc-1",
      transactionDate: Date.now(),
      description: "LEGACY TX",
      amount: 12500,
      type: "debit",
      isTransfer: false,
      isDuplicate: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    v1.close();

    const v2 = new ExpenseTrackerDB(dbName);
    await ensureDatabaseSeeded(v2);
    const preserved = await v2.transactions.get("tx-legacy-1");
    expect(preserved?.amount).toBe(12500);
    expect(await v2.labeledExamples.count()).toBe(0);
    v2.close();
  });

  it("M4: scores kNN with sim^8 voting, handles empty index, and upserts learned examples idempotently", async () => {
    expect(predictKnnFromExamples(unitVec([1, 0, 0]), [])).toBeNull();

    const synthetic: LabeledExample[] = [
      { textKey: "cafe alpha", categoryId: "food", embedding: unitVec([1, 0.05, 0]), source: "seed", updatedAt: 1 },
      { textKey: "cafe beta", categoryId: "food", embedding: unitVec([0.98, 0.1, 0]), source: "seed", updatedAt: 1 },
      { textKey: "uber ride", categoryId: "transport", embedding: unitVec([0, 1, 0]), source: "seed", updatedAt: 1 },
    ];
    const pred = predictKnnFromExamples(unitVec([0.99, 0.06, 0]), synthetic, 5);
    expect(pred?.topCategoryId).toBe("food");
    expect(pred?.runnerUpCategoryId).toBe("transport");
    expect(pred?.score).toBeGreaterThan(0.95);
    expect(pred?.bestSim).toBeGreaterThan(0.95);

    // Upsert idempotence on learn()
    await learn(
      { payeeName: "LOCAL BAKERY", description: "UPI/LOCAL BAKERY", amount: 15000, direction: "debit" },
      "groceries",
      "user_correction",
      testDb,
      unitVec([1, 0, 0])
    );
    await learn(
      { payeeName: "LOCAL BAKERY", description: "UPI/LOCAL BAKERY", amount: 15000, direction: "debit" },
      "food",
      "user_correction",
      testDb,
      unitVec([1, 0, 0])
    );
    const allExamples = await testDb.labeledExamples.toArray();
    expect(allExamples).toHaveLength(1);
    expect(allExamples[0].categoryId).toBe("food");
  });

  it("M4/M5: seeds merchants, runs router grouping + kNN + LLM agreement/disagreement, and handles embedding failure gracefully", async () => {
    await seedExamples(testDb);
    // Idempotent second call
    const secondSeed = await seedExamples(testDb);
    expect(secondSeed.rulesAdded).toBe(0);

    // Add VPA rule (user correction beats defaults)
    await merchantRuleRepo.addOrUpdateUserRule("RAJESH", "Rajesh Store", "groceries", "contains", testDb, "rajesh@ybl");

    // Seed synthetic labeled example for kNN
    await learn(
      { payeeName: "GREEN ROASTERS", description: "UPI/GREEN ROASTERS", amount: 20000, direction: "debit" },
      "food",
      "user_correction",
      testDb,
      unitVec([1, 0, 0])
    );

    // Custom embedder: close to food for "BLUE ROASTERS", ambiguous for "MYSTERY SHOP"
    let embedCalls = 0;
    setCustomEmbedderForTests(async (texts) => {
      embedCalls += texts.length;
      return texts.map((t) =>
        t.includes("blue roasters") ? unitVec([0.99, 0.02, 0]) : unitVec([0.65, 0.75, 0])
      );
    });

    // Mock LLM fallback returning "food" with high prob? Wait: for MYSTERY SHOP, kNN bestSim ~0.65 < 0.82 so Layer 7 runs!
    setCustomLlmFallbackForTests(async () => ({ categoryId: "food", prob: 0.82 }));

    const decisions = await classifyBatchWithRouter(
      [
        // 1. Seeded merchant -> Rule
        { payeeName: "BLINKIT", vpa: "blinkit@hdfcbank", description: "UPI/BLINKIT/blinkit@hdfcbank", amount: 40000, direction: "debit" },
        // 2. VPA rule -> Rule
        { payeeName: "ANY NAME", vpa: "rajesh@ybl", description: "UPI/ANY/rajesh@ybl", amount: 15000, direction: "debit" },
        // 3. Duplicate key (same VPA+note) -> grouped and classified once!
        { payeeName: "BLUE ROASTERS", vpa: "blue@ybl", description: "UPI/BLUE ROASTERS/blue@ybl", amount: 25000, direction: "debit" },
        { payeeName: "BLUE ROASTERS", vpa: "blue@ybl", description: "UPI/BLUE ROASTERS/blue@ybl", amount: 30000, direction: "debit" },
        // 4. P2A person-to-person -> personal transfer, skips embedding/LLM
        { payeeName: "FRIEND", vpa: "9988@ybl", description: "UPI/P2A/FRIEND/9988@ybl", amount: 50000, direction: "debit", isP2P: true },
        // 5. Ambiguous -> kNN agrees with LLM -> llm auto? Wait: kNN top for [0.65,0.75,0] vs [1,0,0] is "food" (only 1 class in index!), score=1.0, bestSim=0.65 < 0.82 -> goes to Layer 7 -> agrees with LLM ("food", prob 0.82 >= 0.70) -> auto source="llm"
        { payeeName: "MYSTERY SHOP", vpa: "mystery@ybl", description: "UPI/MYSTERY SHOP/mystery@ybl", amount: 10000, direction: "debit" },
      ],
      { database: testDb, useLLM: true }
    );

    expect(decisions[0].source).toBe("rule");
    expect(decisions[0].categoryId).toBe("groceries");
    expect(decisions[1].source).toBe("rule");
    expect(decisions[1].categoryId).toBe("groceries");
    expect(decisions[2].source).toBe("knn");
    expect(decisions[2].categoryId).toBe("food");
    expect(decisions[3].source).toBe("knn");
    expect(decisions[4].isPersonalTransfer).toBe(true);
    expect(decisions[5].source).toBe("llm");
    expect(decisions[5].status).toBe("auto");
    // Grouped: BLUE ROASTERS (2 rows) + MYSTERY SHOP (1 row) = 2 unique keys embedded!
    expect(embedCalls).toBe(2);

    // LLM disagreement -> goes to review with LLM suggestion
    setCustomLlmFallbackForTests(async () => ({ categoryId: "shopping", prob: 0.9 }));
    const disagreed = await classifyBatchWithRouter(
      [{ payeeName: "MYSTERY SHOP", vpa: "mystery@ybl", description: "UPI/MYSTERY SHOP/mystery@ybl", amount: 10000, direction: "debit" }],
      { database: testDb, useLLM: true }
    );
    expect(disagreed[0].status).toBe("review");
    expect(disagreed[0].source).toBe("none");
    expect(disagreed[0].suggestion).toBe("shopping");

    // If embedding fails (returns null) -> skips layers 6 & 7 gracefully -> review without crashing
    setCustomEmbedderForTests(async () => {
      throw new Error("WASM crash");
    });
    const fallbackDecisions = await classifyBatchWithRouter(
      [{ payeeName: "UNKNOWN TRADER", vpa: "u1@ybl", description: "UPI/UNKNOWN TRADER/u1@ybl", amount: 9000, direction: "debit" }],
      { database: testDb, useLLM: true }
    );
    expect(fallbackDecisions[0].status).toBe("review");
    expect(fallbackDecisions[0].source).toBe("none");
  });

  it("M6: grouped correction learns VPA rule and automatically categorizes future imports", async () => {
    const engine = new LocalExpenseEngine(testDb);
    const acc = await accountRepo.create(
      { bankName: "ICICI Bank", accountName: "Savings", accountType: "savings" },
      testDb
    );

    const csv1 = [
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "01-12-2026,UPI/VIRAM PAN/XX5544@ybl/UPI/YES BANK L/668075749568/ICI1,60.00,,50000.00",
      "02-12-2026,UPI/VIRAM PAN/XX5544@ybl/UPI/YES BANK L/668075749569/ICI2,80.00,,49920.00",
    ].join("\n");

    const p1 = await engine.importStatement(new File([csv1], "icici1.csv", { type: "text/csv" }), acc.id);
    expect(p1.transactions).toHaveLength(2);
    expect(p1.transactions[0].vpa).toBe("xx5544@ybl");
    expect(p1.transactions[0].referenceNumber).toBe("668075749568");
    expect(p1.transactions[0].needsReview).toBe(true);
    await engine.commitImport(p1);

    const stored = await testDb.transactions.toArray();
    await applyGroupCorrectionAndLearn({
      transactions: stored,
      newCategoryId: "food",
      merchantName: "Viram Pan",
      vpa: "xx5544@ybl",
      database: testDb,
    });

    // Next import of same VPA matches Layer 2 automatically without review
    const csv2 = [
      "Date,Narration,Withdrawal,Deposit,Closing Balance",
      "05-12-2026,UPI/VIRAM PAN/XX5544@ybl/UPI/YES BANK L/668075749570/ICI3,100.00,,49820.00",
    ].join("\n");
    const p2 = await engine.importStatement(new File([csv2], "icici2.csv", { type: "text/csv" }), acc.id);
    expect(p2.transactions[0].needsReview).toBe(false);
    expect(p2.transactions[0].categoryId).toBe("food");
    expect(p2.transactions[0].classificationSource).toBe("rule");
  });

  it("M7: sweeps thresholds 0.50..0.95 and finds lowest threshold with >= 97% precision", () => {
    const result = runThresholdSweepFromPredictions(
      [
        { truth: "food", predicted: "food", score: 0.92, bestSim: 0.9 },
        { truth: "food", predicted: "food", score: 0.88, bestSim: 0.87 },
        { truth: "transport", predicted: "transport", score: 0.85, bestSim: 0.85 },
        { truth: "shopping", predicted: "food", score: 0.62, bestSim: 0.83 },
      ],
      0.82
    );

    expect(result.points).toHaveLength(10); // 0.50 to 0.95 step 0.05
    expect(result.recommendedThreshold).toBe(0.65);
    const at65 = result.points.find((p) => p.threshold === 0.65);
    expect(at65?.precision).toBe(1);
    expect(at65?.coverage).toBe(0.75);
  });
});
