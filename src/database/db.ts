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
  SettingRecord,
  Transaction,
} from "../types";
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
        // Ensure new default categories (e.g. investments) & category hints exist without clobbering custom categories
        for (const cat of DEFAULT_CATEGORIES) {
          const existing = await database.categories.get(cat.id);
          if (!existing) {
            await database.categories.put(cat);
          } else if (!existing.hint && cat.hint) {
            await database.categories.update(cat.id, { hint: cat.hint });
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
