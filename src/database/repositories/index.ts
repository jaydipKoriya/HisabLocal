import { db, ensureDatabaseSeeded, type ExpenseTrackerDB } from "../db";
import type {
  BankAccount,
  Budget,
  Category,
  ClassificationLog,
  ImportBatch,
  ImportProfile,
  MerchantRule,
  RouterThresholds,
  Transaction,
} from "../../types";
import { generateId } from "../../utils/crypto";

export const accountRepo = {
  async list(database: ExpenseTrackerDB = db): Promise<BankAccount[]> {
    await ensureDatabaseSeeded(database);
    return database.bankAccounts.orderBy("createdAt").toArray();
  },

  async getById(id: string, database: ExpenseTrackerDB = db): Promise<BankAccount | undefined> {
    return database.bankAccounts.get(id);
  },

  async create(
    input: Omit<BankAccount, "id" | "createdAt" | "currency" | "isActive"> & {
      currency?: "INR";
      isActive?: boolean;
    },
    database: ExpenseTrackerDB = db
  ): Promise<BankAccount> {
    const account: BankAccount = {
      id: generateId(),
      bankName: input.bankName.trim(),
      accountName: input.accountName.trim(),
      accountNumberLast4: input.accountNumberLast4?.replace(/\D/g, "").slice(-4) || undefined,
      accountType: input.accountType,
      currency: "INR",
      isActive: input.isActive ?? true,
      createdAt: Date.now(),
    };
    await database.bankAccounts.add(account);
    return account;
  },

  async update(id: string, patch: Partial<BankAccount>, database: ExpenseTrackerDB = db): Promise<void> {
    await database.bankAccounts.update(id, patch);
  },

  async remove(id: string, database: ExpenseTrackerDB = db): Promise<void> {
    await database.bankAccounts.delete(id);
  },
};

export const categoryRepo = {
  async list(database: ExpenseTrackerDB = db): Promise<Category[]> {
    await ensureDatabaseSeeded(database);
    return database.categories.toArray();
  },
};

export const merchantRuleRepo = {
  async list(database: ExpenseTrackerDB = db): Promise<MerchantRule[]> {
    await ensureDatabaseSeeded(database);
    const rules = await database.merchantRules.toArray();
    return rules.sort((a, b) => b.priority - a.priority || b.createdAt - a.createdAt);
  },

  async addOrUpdateUserRule(
    pattern: string,
    merchantName: string,
    categoryId: string,
    matchType: MerchantRule["matchType"] = "contains",
    database: ExpenseTrackerDB = db,
    vpa?: string
  ): Promise<MerchantRule> {
    await ensureDatabaseSeeded(database);
    const normalizedVpa = vpa?.trim().toLowerCase() || undefined;
    const normalizedPattern = pattern.trim().toUpperCase();

    const existing = normalizedVpa
      ? await database.merchantRules.where("vpa").equals(normalizedVpa).first()
      : await database.merchantRules.where("merchantPattern").equals(normalizedPattern).first();

    if (existing) {
      const updated: MerchantRule = {
        ...existing,
        vpa: normalizedVpa ?? existing.vpa,
        merchantPattern: normalizedPattern || existing.merchantPattern,
        merchantName: merchantName.trim() || existing.merchantName,
        categoryId,
        matchType: normalizedVpa ? "exact" : matchType,
        priority: normalizedVpa ? 300 : 250,
        source: "user_correction",
      };
      await database.merchantRules.put(updated);
      return updated;
    }

    const rule: MerchantRule = {
      id: generateId(),
      vpa: normalizedVpa,
      merchantPattern: normalizedPattern,
      merchantName: merchantName.trim() || normalizedPattern || normalizedVpa || "Merchant",
      categoryId,
      matchType: normalizedVpa ? "exact" : matchType,
      priority: normalizedVpa ? 300 : 250,
      source: "user_correction",
      createdAt: Date.now(),
    };
    await database.merchantRules.add(rule);
    return rule;
  },

  async remove(id: string, database: ExpenseTrackerDB = db): Promise<void> {
    await database.merchantRules.delete(id);
  },
};

export const transactionRepo = {
  async listAll(database: ExpenseTrackerDB = db): Promise<Transaction[]> {
    await ensureDatabaseSeeded(database);
    return database.transactions.orderBy("transactionDate").reverse().toArray();
  },

  async listByAccount(accountId: string, database: ExpenseTrackerDB = db): Promise<Transaction[]> {
    return database.transactions.where("accountId").equals(accountId).toArray();
  },

  async bulkAdd(txs: Transaction[], database: ExpenseTrackerDB = db): Promise<void> {
    await database.transactions.bulkAdd(txs);
  },

  async update(id: string, patch: Partial<Transaction>, database: ExpenseTrackerDB = db): Promise<void> {
    await database.transactions.update(id, { ...patch, updatedAt: Date.now() });
  },

  async remove(id: string, database: ExpenseTrackerDB = db): Promise<void> {
    await database.transactions.delete(id);
  },
};

export const importBatchRepo = {
  async list(database: ExpenseTrackerDB = db): Promise<ImportBatch[]> {
    return database.importBatches.orderBy("createdAt").reverse().toArray();
  },

  async findByFileHash(fileHash: string, database: ExpenseTrackerDB = db): Promise<ImportBatch | undefined> {
    return database.importBatches.where("fileHash").equals(fileHash).first();
  },

  async save(batch: ImportBatch, database: ExpenseTrackerDB = db): Promise<void> {
    await database.importBatches.put(batch);
  },
};

export const importProfileRepo = {
  async findBySignature(headersSignature: string, database: ExpenseTrackerDB = db): Promise<ImportProfile | undefined> {
    return database.importProfiles.where("headersSignature").equals(headersSignature).first();
  },

  async save(profile: Omit<ImportProfile, "id" | "createdAt">, database: ExpenseTrackerDB = db): Promise<ImportProfile> {
    const existing = await this.findBySignature(profile.headersSignature, database);
    const record: ImportProfile = {
      id: existing?.id ?? generateId(),
      bankName: profile.bankName,
      headersSignature: profile.headersSignature,
      mapping: profile.mapping,
      createdAt: existing?.createdAt ?? Date.now(),
    };
    await database.importProfiles.put(record);
    return record;
  },

  async list(database: ExpenseTrackerDB = db): Promise<ImportProfile[]> {
    return database.importProfiles.toArray();
  },
};

export const budgetRepo = {
  async listByMonth(month: string, database: ExpenseTrackerDB = db): Promise<Budget[]> {
    return database.budgets.where("month").equals(month).toArray();
  },

  async upsert(categoryId: string, month: string, amountPaise: number, database: ExpenseTrackerDB = db): Promise<Budget> {
    const existing = await database.budgets
      .where("[categoryId+month]")
      .equals([categoryId, month])
      .first();
    const now = Date.now();
    const record: Budget = {
      id: existing?.id ?? generateId(),
      categoryId,
      month,
      amount: Math.max(0, Math.round(amountPaise)),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await database.budgets.put(record);
    return record;
  },

  async remove(id: string, database: ExpenseTrackerDB = db): Promise<void> {
    await database.budgets.delete(id);
  },
};

export const classificationLogRepo = {
  async add(log: Omit<ClassificationLog, "id" | "createdAt">, database: ExpenseTrackerDB = db): Promise<void> {
    await database.classificationLogs.add({
      id: generateId(),
      ...log,
      createdAt: Date.now(),
    });
  },

  async listRecent(limit = 100, database: ExpenseTrackerDB = db): Promise<ClassificationLog[]> {
    return database.classificationLogs.orderBy("createdAt").reverse().limit(limit).toArray();
  },
};

export const DEFAULT_ROUTER_THRESHOLDS: RouterThresholds = {
  knnAutoScore: 0.85,
  knnAutoSim: 0.82,
  knnSuggest: 0.55,
  llmMinProb: 0.7,
  llmModelId: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC",
};

export const settingsRepo = {
  async getRouterThresholds(database: ExpenseTrackerDB = db): Promise<RouterThresholds> {
    const rec = await database.settings.get("routerThresholds");
    if (!rec || !rec.value || typeof rec.value !== "object") {
      return { ...DEFAULT_ROUTER_THRESHOLDS };
    }
    return { ...DEFAULT_ROUTER_THRESHOLDS, ...(rec.value as Partial<RouterThresholds>) };
  },

  async saveRouterThresholds(
    patch: Partial<RouterThresholds>,
    database: ExpenseTrackerDB = db
  ): Promise<RouterThresholds> {
    const current = await this.getRouterThresholds(database);
    const next = { ...current, ...patch };
    await database.settings.put({
      key: "routerThresholds",
      value: next,
      updatedAt: Date.now(),
    });
    return next;
  },

  async getFlag(key: string, database: ExpenseTrackerDB = db): Promise<boolean> {
    const rec = await database.settings.get(key);
    return Boolean(rec?.value);
  },

  async setFlag(key: string, value: boolean, database: ExpenseTrackerDB = db): Promise<void> {
    await database.settings.put({
      key,
      value,
      updatedAt: Date.now(),
    });
  },
};
