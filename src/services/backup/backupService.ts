import { db, ensureDatabaseSeeded, type ExpenseTrackerDB } from "../../database/db";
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
} from "../../types";

export interface SerializedLabeledExample {
  id?: number;
  textKey: string;
  vpa?: string;
  categoryId: string;
  embedding: number[];
  source: LabeledExample["source"];
  updatedAt: number;
}

export interface BackupPayload {
  version: 1;
  exportedAt: number;
  data: {
    bankAccounts: BankAccount[];
    importBatches: ImportBatch[];
    transactions: Transaction[];
    categories: Category[];
    merchantRules: MerchantRule[];
    budgets: Budget[];
    classificationLogs: ClassificationLog[];
    importProfiles: ImportProfile[];
    labeledExamples?: SerializedLabeledExample[];
    settings?: SettingRecord[];
    recurringSeries?: RecurringSeries[];
    monthlyRollups?: MonthlyRollup[];
  };
}

export interface EncryptedBackupEnvelope {
  encrypted: true;
  algorithm: "AES-GCM";
  kdf: "PBKDF2-SHA256";
  iterations: number;
  saltBase64: string;
  ivBase64: string;
  ciphertextBase64: string;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAESKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await globalThis.crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export async function exportDatabasePayload(database: ExpenseTrackerDB = db): Promise<BackupPayload> {
  await ensureDatabaseSeeded(database);
  const [
    bankAccounts,
    importBatches,
    transactions,
    categories,
    merchantRules,
    budgets,
    classificationLogs,
    importProfiles,
    labeledExamplesRaw,
    settings,
    recurringSeries,
    monthlyRollups,
  ] = await Promise.all([
    database.bankAccounts.toArray(),
    database.importBatches.toArray(),
    database.transactions.toArray(),
    database.categories.toArray(),
    database.merchantRules.toArray(),
    database.budgets.toArray(),
    database.classificationLogs.toArray(),
    database.importProfiles.toArray(),
    database.labeledExamples.toArray(),
    database.settings.toArray(),
    database.recurringSeries.toArray(),
    database.monthlyRollups.toArray(),
  ]);

  const labeledExamples: SerializedLabeledExample[] = labeledExamplesRaw.map((ex) => ({
    id: ex.id,
    textKey: ex.textKey,
    vpa: ex.vpa,
    categoryId: ex.categoryId,
    embedding: Array.from(ex.embedding),
    source: ex.source,
    updatedAt: ex.updatedAt,
  }));

  return {
    version: 1,
    exportedAt: Date.now(),
    data: {
      bankAccounts,
      importBatches,
      transactions,
      categories,
      merchantRules,
      budgets,
      classificationLogs,
      importProfiles,
      labeledExamples,
      settings,
      recurringSeries,
      monthlyRollups,
    },
  };
}

export async function createEncryptedBackup(
  password: string,
  database: ExpenseTrackerDB = db
): Promise<EncryptedBackupEnvelope> {
  if (!password || password.length < 4) {
    throw new Error("Please use a backup password of at least 4 characters.");
  }
  const payload = await exportDatabasePayload(database);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const iterations = 100000;

  const key = await deriveAESKey(password, salt, iterations);
  const cipherBuffer = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource },
    key,
    plaintext
  );

  return {
    encrypted: true,
    algorithm: "AES-GCM",
    kdf: "PBKDF2-SHA256",
    iterations,
    saltBase64: toBase64(salt),
    ivBase64: toBase64(iv),
    ciphertextBase64: toBase64(new Uint8Array(cipherBuffer)),
  };
}

export async function restoreFromBackupContent(
  rawJsonText: string,
  password?: string,
  database: ExpenseTrackerDB = db
): Promise<{ transactionsRestored: number; accountsRestored: number; rulesRestored: number }> {
  const parsed = JSON.parse(rawJsonText) as BackupPayload | EncryptedBackupEnvelope;

  let payload: BackupPayload;
  if ("encrypted" in parsed && parsed.encrypted) {
    if (!password) {
      throw new Error("This backup is encrypted. Please enter the backup password.");
    }
    const salt = fromBase64(parsed.saltBase64);
    const iv = fromBase64(parsed.ivBase64);
    const ciphertext = fromBase64(parsed.ciphertextBase64);
    const key = await deriveAESKey(password, salt, parsed.iterations || 100000);
    let plainBuffer: ArrayBuffer;
    try {
      plainBuffer = await globalThis.crypto.subtle.decrypt(
        { name: "AES-GCM", iv: iv as BufferSource },
        key,
        ciphertext as BufferSource
      );
    } catch {
      throw new Error("Incorrect password or corrupted encrypted backup.");
    }
    payload = JSON.parse(new TextDecoder().decode(plainBuffer)) as BackupPayload;
  } else {
    payload = parsed as BackupPayload;
  }

  if (!payload || payload.version !== 1 || !payload.data) {
    throw new Error("Unsupported or invalid backup file format.");
  }

  await database.transaction(
    "rw",
    [
      database.bankAccounts,
      database.importBatches,
      database.transactions,
      database.categories,
      database.merchantRules,
      database.budgets,
      database.classificationLogs,
      database.importProfiles,
      database.labeledExamples,
      database.settings,
      database.recurringSeries,
      database.monthlyRollups,
    ],
    async () => {
      await Promise.all([
        database.bankAccounts.clear(),
        database.importBatches.clear(),
        database.transactions.clear(),
        database.categories.clear(),
        database.merchantRules.clear(),
        database.budgets.clear(),
        database.classificationLogs.clear(),
        database.importProfiles.clear(),
        database.labeledExamples.clear(),
        database.settings.clear(),
        database.recurringSeries.clear(),
        database.monthlyRollups.clear(),
      ]);

      const restoredExamples: LabeledExample[] = (payload.data.labeledExamples ?? []).map((ex) => ({
        id: ex.id,
        textKey: ex.textKey,
        vpa: ex.vpa,
        categoryId: ex.categoryId,
        embedding: new Float32Array(ex.embedding),
        source: ex.source,
        updatedAt: ex.updatedAt,
      }));

      await Promise.all([
        database.bankAccounts.bulkPut(payload.data.bankAccounts ?? []),
        database.importBatches.bulkPut(payload.data.importBatches ?? []),
        database.transactions.bulkPut(payload.data.transactions ?? []),
        database.categories.bulkPut(payload.data.categories ?? []),
        database.merchantRules.bulkPut(payload.data.merchantRules ?? []),
        database.budgets.bulkPut(payload.data.budgets ?? []),
        database.classificationLogs.bulkPut(payload.data.classificationLogs ?? []),
        database.importProfiles.bulkPut(payload.data.importProfiles ?? []),
        database.labeledExamples.bulkPut(restoredExamples),
        database.settings.bulkPut(payload.data.settings ?? []),
        database.recurringSeries.bulkPut(payload.data.recurringSeries ?? []),
        database.monthlyRollups.bulkPut(payload.data.monthlyRollups ?? []),
      ]);
    }
  );

  return {
    transactionsRestored: payload.data.transactions?.length ?? 0,
    accountsRestored: payload.data.bankAccounts?.length ?? 0,
    rulesRestored: payload.data.merchantRules?.length ?? 0,
  };
}

export async function requestPersistentStorage(): Promise<{ supported: boolean; persisted: boolean }> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) {
    return { supported: false, persisted: false };
  }
  try {
    const already = await navigator.storage.persisted();
    if (already) return { supported: true, persisted: true };
    const granted = await navigator.storage.persist();
    return { supported: true, persisted: granted };
  } catch {
    return { supported: false, persisted: false };
  }
}
