import Dexie, { type EntityTable } from "dexie";
import type {
  BankAccount,
  Budget,
  Category,
  ClassificationLog,
  ImportBatch,
  ImportProfile,
  LabeledExample,
  MerchantRule,
  MonthlyRollup,
  RecurringSeries,
  SettingRecord,
  Transaction,
} from "../types";
import { getMonthKey } from "../utils/dates";
import { buildDefaultMerchantRules, DEFAULT_CATEGORIES } from "./defaultData";

export class ExpenseTrackerDB extends Dexie {
  bankAccounts!: EntityTable<BankAccount, "id">;
  importBatches!: EntityTable<ImportBatch, "id">;
  transactions!: EntityTable<Transaction, "id">;
  categories!: EntityTable<Category, "id">;
  merchantRules!: EntityTable<MerchantRule, "id">;
  budgets!: EntityTable<Budget, "id">;
  classificationLogs!: EntityTable<ClassificationLog, "id">;
  importProfiles!: EntityTable<ImportProfile, "id">;
  labeledExamples!: EntityTable<LabeledExample, "id">;
  settings!: EntityTable<SettingRecord, "key">;
  recurringSeries!: EntityTable<RecurringSeries, "id">;
  monthlyRollups!: Dexie.Table<MonthlyRollup, [string, string]>;

  constructor(name = "LedgerLocalDB") {
    super(name);
    this.version(1).stores({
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

    // Non-destructive v2 migration: preserves all v1 stores & adds labeledExamples, settings, and vpa index
    this.version(2).stores({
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

    // Non-destructive v3 migration: adds source, yearMonth, mergedIntoId indexes + RecurringSeries & MonthlyRollup
    this.version(3)
      .stores({
        bankAccounts: "id, bankName, accountType, isActive, createdAt",
        importBatches: "id, accountId, fileHash, status, createdAt",
        transactions:
          "id, accountId, importBatchId, transactionDate, yearMonth, categoryId, [yearMonth+categoryId], type, source, isTransfer, isDuplicate, mergedIntoId, fingerprintHash, referenceNumber, merchantName, vpa, payeeKey, [accountId+fingerprintHash]",
        categories: "id, name, type, isDefault",
        merchantRules: "id, vpa, merchantPattern, categoryId, matchType, priority, source",
        budgets: "id, categoryId, month, startMonth, [categoryId+month]",
        classificationLogs: "id, transactionId, method, wasCorrected, createdAt",
        importProfiles: "id, bankName, headersSignature, createdAt",
        labeledExamples: "++id, &textKey, vpa, categoryId",
        settings: "&key",
        recurringSeries: "id, payeeKey, categoryId, status, nextExpected",
        monthlyRollups: "[yearMonth+categoryId], yearMonth, categoryId",
      })
      .upgrade(async (tx) => {
        await tx
          .table("transactions")
          .toCollection()
          .modify((row: Partial<Transaction>) => {
            if (!row.source) {
              row.source = "import";
            }
            if (!row.yearMonth && typeof row.transactionDate === "number") {
              row.yearMonth = getMonthKey(row.transactionDate);
            }
          });

        await tx
          .table("budgets")
          .toCollection()
          .modify((b: Partial<Budget>) => {
            const limit = b.monthlyLimit ?? b.amount ?? 0;
            const start = b.startMonth ?? b.month ?? getMonthKey(Date.now());
            b.monthlyLimit = limit;
            b.amount = limit;
            b.alertAt = b.alertAt ?? 0.8;
            b.startMonth = start;
            b.month = b.month ?? start;
          });
      });
  }
}

export const db = new ExpenseTrackerDB();

let initPromise: Promise<void> | null = null;

export async function ensureDatabaseSeeded(database: ExpenseTrackerDB = db): Promise<void> {
  if (!initPromise || database !== db) {
    const run = async () => {
      const catCount = await database.categories.count();
      if (catCount === 0) {
        await database.categories.bulkPut(DEFAULT_CATEGORIES);
      } else {
        // Ensure new default categories (e.g. investments, uncategorized, personal_transfer) & hints exist
        for (const cat of DEFAULT_CATEGORIES) {
          const existing = await database.categories.get(cat.id);
          if (!existing) {
            await database.categories.put(cat);
          } else {
            const patch: Partial<Category> = {};
            if (!existing.hint && cat.hint) patch.hint = cat.hint;
            if (cat.isSystem && !existing.isSystem) patch.isSystem = true;
            if (Object.keys(patch).length > 0) {
              await database.categories.update(cat.id, patch);
            }
          }
        }
      }
      const ruleCount = await database.merchantRules.count();
      if (ruleCount === 0) {
        await database.merchantRules.bulkPut(buildDefaultMerchantRules());
      }
    };

    if (database === db) {
      initPromise = run();
      return initPromise;
    }
    return run();
  }
  return initPromise;
}

export function resetSeedCache(): void {
  initPromise = null;
}
