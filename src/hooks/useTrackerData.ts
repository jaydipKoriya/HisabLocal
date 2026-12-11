import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { db, ensureDatabaseSeeded } from "../database/db";
import type {
  BankAccount,
  Budget,
  Category,
  ClassificationLog,
  ImportBatch,
  MerchantRule,
  MonthlyRollup,
  RecurringSeries,
  SettingRecord,
  Transaction,
} from "../types";

export function useTrackerData() {
  const [seeded, setSeeded] = useState(false);

  useEffect(() => {
    ensureDatabaseSeeded().then(() => setSeeded(true));
  }, []);

  const accounts = useLiveQuery(
    () => db.bankAccounts.orderBy("createdAt").toArray(),
    [seeded],
    [] as BankAccount[]
  );

  const transactions = useLiveQuery(
    () => db.transactions.orderBy("transactionDate").reverse().toArray(),
    [seeded],
    [] as Transaction[]
  );

  const categories = useLiveQuery(
    () => db.categories.toArray(),
    [seeded],
    [] as Category[]
  );

  const merchantRules = useLiveQuery(
    async () => {
      const all = await db.merchantRules.toArray();
      return all.sort((a, b) => b.priority - a.priority || b.createdAt - a.createdAt);
    },
    [seeded],
    [] as MerchantRule[]
  );

  const importBatches = useLiveQuery(
    () => db.importBatches.orderBy("createdAt").reverse().toArray(),
    [seeded],
    [] as ImportBatch[]
  );

  const budgets = useLiveQuery(
    () => db.budgets.toArray(),
    [seeded],
    [] as Budget[]
  );

  const classificationLogs = useLiveQuery(
    () => db.classificationLogs.orderBy("createdAt").reverse().limit(100).toArray(),
    [seeded],
    [] as ClassificationLog[]
  );

  const recurringSeries = useLiveQuery(
    () => db.recurringSeries.toArray(),
    [seeded],
    [] as RecurringSeries[]
  );

  const monthlyRollups = useLiveQuery(
    () => db.monthlyRollups.toArray(),
    [seeded],
    [] as MonthlyRollup[]
  );

  const settings = useLiveQuery(
    () => db.settings.toArray(),
    [seeded],
    [] as SettingRecord[]
  );

  return {
    seeded,
    accounts,
    transactions,
    categories,
    merchantRules,
    importBatches,
    budgets,
    classificationLogs,
    recurringSeries,
    monthlyRollups,
    settings,
  };
}
