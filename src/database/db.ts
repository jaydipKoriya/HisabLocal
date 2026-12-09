import Dexie, { type EntityTable } from "dexie";
import type {
  BankAccount,
  Budget,
  Category,
  ClassificationLog,
  ImportBatch,
  ImportProfile,
  MerchantRule,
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
