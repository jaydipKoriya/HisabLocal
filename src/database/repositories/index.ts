import { db, ensureDatabaseSeeded, type ExpenseTrackerDB } from "../db";
import type {
  BankAccount,
  Budget,
  Category,
  ClassificationLog,
  ImportBatch,
  ImportProfile,
  MerchantRule,
  MonthlyRollup,
  RecurringSeries,
  RouterThresholds,
  Transaction,
} from "../../types";
import { generateId } from "../../utils/crypto";
import { getMonthKey } from "../../utils/dates";
import {
  countsAsIncome,
  countsAsSpend,
  getEffectiveYearMonth,
  getSpendDeltaPaise,
  resolveEffectiveCategoryId,
} from "../../services/analytics/transactionRules";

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

  async ensureCashAccount(database: ExpenseTrackerDB = db): Promise<BankAccount> {
    await ensureDatabaseSeeded(database);
    const all = await database.bankAccounts.toArray();
    const existing = all.find((a) => a.accountType === "cash" && a.isActive) ?? all.find((a) => a.accountType === "cash");
    if (existing) return existing;

    const cashAccount: BankAccount = {
      id: generateId(),
      bankName: "Cash",
      accountName: "Cash Wallet",
      accountType: "cash",
      currency: "INR",
      isActive: true,
      createdAt: Date.now(),
    };
    await database.bankAccounts.add(cashAccount);
    return cashAccount;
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
    const nextPatch: Partial<Transaction> = { ...patch, updatedAt: Date.now() };
    if (typeof patch.transactionDate === "number" && !patch.yearMonth) {
      nextPatch.yearMonth = getMonthKey(patch.transactionDate);
    }
    await database.transactions.update(id, nextPatch);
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
    const all = await database.budgets.toArray();
    return getEffectiveBudgetsForMonth(all, month);
  },

  async upsert(
    categoryId: string,
    month: string,
    amountPaise: number,
    database: ExpenseTrackerDB = db,
    options?: { alertAt?: number; startMonth?: string }
  ): Promise<Budget> {
    const startMonth = options?.startMonth ?? month;
    const alertAt = options?.alertAt ?? 0.8;
    const existing = await database.budgets
      .where("[categoryId+month]")
      .equals([categoryId, month])
      .first();
    const now = Date.now();
    const limit = Math.max(0, Math.round(amountPaise));
    const record: Budget = {
      id: existing?.id ?? generateId(),
      categoryId,
      month,
      amount: limit,
      monthlyLimit: limit,
      alertAt,
      startMonth,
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

export function getEffectiveBudgetsForMonth(budgets: Budget[], yearMonth: string): Budget[] {
  const byCategory = new Map<string, Budget>();
  // Prefer exact month match; otherwise pick the latest budget whose startMonth <= yearMonth
  const sorted = [...budgets].sort((a, b) => {
    const startA = a.startMonth ?? a.month;
    const startB = b.startMonth ?? b.month;
    return startA.localeCompare(startB) || a.updatedAt - b.updatedAt;
  });

  for (const b of sorted) {
    const start = b.startMonth ?? b.month;
    if (b.month === yearMonth) {
      byCategory.set(b.categoryId, b);
    } else if (b.startMonth && start <= yearMonth) {
      const current = byCategory.get(b.categoryId);
      if (!current || current.month !== yearMonth) {
        byCategory.set(b.categoryId, b);
      }
    }
  }
  return Array.from(byCategory.values());
}

export const recurringSeriesRepo = {
  async list(database: ExpenseTrackerDB = db): Promise<RecurringSeries[]> {
    return database.recurringSeries.toArray();
  },

  async upsertByPayeeKey(
    input: Omit<RecurringSeries, "id" | "createdAt" | "updatedAt">,
    database: ExpenseTrackerDB = db
  ): Promise<RecurringSeries> {
    const existing = await database.recurringSeries.where("payeeKey").equals(input.payeeKey).first();
    const now = Date.now();
    const record: RecurringSeries = {
      id: existing?.id ?? generateId(),
      ...input,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    await database.recurringSeries.put(record);
    return record;
  },

  async remove(id: string, database: ExpenseTrackerDB = db): Promise<void> {
    await database.recurringSeries.delete(id);
  },
};

export const monthlyRollupRepo = {
  async listByMonth(yearMonth: string, database: ExpenseTrackerDB = db): Promise<MonthlyRollup[]> {
    return database.monthlyRollups.where("yearMonth").equals(yearMonth).toArray();
  },

  async listAll(database: ExpenseTrackerDB = db): Promise<MonthlyRollup[]> {
    return database.monthlyRollups.toArray();
  },

  async recomputeMonth(yearMonth: string, database: ExpenseTrackerDB = db): Promise<MonthlyRollup[]> {
    const [monthTxs, categories] = await Promise.all([
      database.transactions.where("yearMonth").equals(yearMonth).toArray(),
      database.categories.toArray(),
    ]);

    const byCat = new Map<string, MonthlyRollup>();

    for (const tx of monthTxs) {
      if (tx.isDuplicate || tx.mergedIntoId || tx.isSplitParent) continue;
      if (getEffectiveYearMonth(tx) !== yearMonth) continue;

      const catId = resolveEffectiveCategoryId(tx);
      const entry = byCat.get(catId) ?? {
        yearMonth,
        categoryId: catId,
        spent: 0,
        income: 0,
        count: 0,
      };

      if (countsAsSpend(tx)) {
        entry.spent += getSpendDeltaPaise(tx);
        entry.count += 1;
      } else if (countsAsIncome(tx, categories)) {
        entry.income += tx.amount;
        entry.count += 1;
      }
      byCat.set(catId, entry);
    }

    const rows = Array.from(byCat.values());
    await database.transaction("rw", database.monthlyRollups, async () => {
      await database.monthlyRollups.where("yearMonth").equals(yearMonth).delete();
      if (rows.length > 0) {
        await database.monthlyRollups.bulkPut(rows);
      }
    });
    return rows;
  },

  async recomputeMonths(yearMonths: string[], database: ExpenseTrackerDB = db): Promise<void> {
    const unique = Array.from(new Set(yearMonths.filter(Boolean)));
    for (const ym of unique) {
      await this.recomputeMonth(ym, database);
    }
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

  async getValue<T>(key: string, fallback: T, database: ExpenseTrackerDB = db): Promise<T> {
    const rec = await database.settings.get(key);
    if (!rec || rec.value === undefined || rec.value === null) {
      return fallback;
    }
    return rec.value as T;
  },

  async setValue<T>(key: string, value: T, database: ExpenseTrackerDB = db): Promise<void> {
    await database.settings.put({
      key,
      value,
      updatedAt: Date.now(),
    });
  },
};
