import { db, ensureDatabaseSeeded, type ExpenseTrackerDB } from "../database/db";
import { importBatchRepo, importProfileRepo } from "../database/repositories";
import type {
  ClassifiedTransaction,
  ColumnMapping,
  DuplicateResult,
  ExpenseEngine,
  ImportBatch,
  ImportFileType,
  ImportPreview,
  ImportResult,
  NormalizedTransaction,
  RawTransaction,
  Transaction,
} from "../types";
import { generateId, sha256Hex } from "../utils/crypto";
import { readFileAsArrayBuffer } from "../utils/fileReader";
import { categorizeTransactions } from "./categorization/categoryEngine";
import {
  buildHeadersSignature,
  detectBankAndMapping,
  mapRowsToRawTransactions,
} from "./import/columnMapper";
import { parseCSV } from "./import/csvParser";
import { parseExcel } from "./import/excelParser";
import { parsePDF } from "./import/pdfParser";
import { detectDuplicates } from "./transaction/deduplicator";
import {
  normalizeTransactions,
  normalizeTransactionsWithDiagnostics,
} from "./transaction/normalizer";
import { detectRefunds } from "./transaction/refundDetector";
import { detectTransfers } from "./transaction/transferDetector";

const MAX_STATEMENT_BYTES = 25 * 1024 * 1024; // 25 MB safety limit

export interface ImportStatementOptions {
  overrideMapping?: ColumnMapping;
  useLLM?: boolean;
  enableOCRFallback?: boolean;
  onProgress?: (message: string) => void;
}

export function detectFileType(fileName: string): ImportFileType {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".csv") || lower.endsWith(".txt")) return "csv";
  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) return "xlsx";
  if (lower.endsWith(".pdf")) return "pdf";
  throw new Error("Unsupported file format. Please upload a CSV, Excel (.xlsx/.xls), or PDF statement.");
}

export class LocalExpenseEngine implements ExpenseEngine {
  private database: ExpenseTrackerDB;

  constructor(database: ExpenseTrackerDB = db) {
    this.database = database;
  }

  async importStatement(
    file: File,
    accountId: string,
    overrideMapping?: ColumnMapping,
    options: Omit<ImportStatementOptions, "overrideMapping"> = {}
  ): Promise<ImportPreview> {
    await ensureDatabaseSeeded(this.database);

    if (file.size > MAX_STATEMENT_BYTES) {
      throw new Error("File exceeds the 25 MB safety limit.");
    }

    const fileType = detectFileType(file.name);
    const buffer = await readFileAsArrayBuffer(file);
    const fileHash = await sha256Hex(buffer);
    const previousBatchWarning = await importBatchRepo.findByFileHash(fileHash, this.database);

    options.onProgress?.(`Parsing ${fileType.toUpperCase()} statement...`);
    const logs: string[] = [
      `File: ${file.name} (${Math.round(file.size / 1024)} KB, type: ${fileType.toUpperCase()})`,
    ];

    let parsed: { headers: string[]; rows: Record<string, unknown>[]; logs?: string[] };
    if (fileType === "csv") {
      parsed = await parseCSV(file);
    } else if (fileType === "xlsx") {
      parsed = await parseExcel(file);
    } else {
      parsed = await parsePDF(file, {
        enableOCRFallback: options.enableOCRFallback,
        onProgress: options.onProgress,
      });
    }

    if (parsed.logs?.length) {
      logs.push(...parsed.logs);
    }

    const headersSignature = buildHeadersSignature(parsed.headers);
    const savedProfile = headersSignature
      ? await importProfileRepo.findBySignature(headersSignature, this.database)
      : undefined;

    const autoDetected = detectBankAndMapping(parsed.headers);
    const mapping = overrideMapping ?? savedProfile?.mapping ?? autoDetected.mapping;
    const detectedBank = savedProfile?.bankName ?? autoDetected.detectedBank;

    logs.push(
      `Bank detection: ${detectedBank ?? "Generic"} | Saved profile: ${savedProfile ? "yes" : "no"}`
    );
    logs.push(
      `Column mapping: date="${mapping.date}", desc="${mapping.description}", debit="${mapping.debit ?? "-"}", credit="${mapping.credit ?? "-"}", amount="${mapping.amount ?? "-"}", type="${mapping.typeColumn ?? "-"}", balance="${mapping.balance ?? "-"}"`
    );

    return this.buildPreviewFromTable({
      accountId,
      fileName: file.name,
      fileType,
      fileHash,
      previousBatchWarning,
      detectedBank,
      headers: parsed.headers,
      rows: parsed.rows,
      mapping,
      useLLM: options.useLLM,
      onProgress: options.onProgress,
      initialLogs: logs,
    });
  }

  async buildPreviewFromTable(params: {
    accountId: string;
    fileName: string;
    fileType: ImportFileType;
    fileHash: string;
    previousBatchWarning?: ImportBatch;
    detectedBank?: string;
    headers: string[];
    rows: Record<string, unknown>[];
    mapping: ColumnMapping;
    useLLM?: boolean;
    onProgress?: (message: string) => void;
    initialLogs?: string[];
  }): Promise<ImportPreview> {
    const logs: string[] = [...(params.initialLogs ?? [])];
    const { rawTransactions, failedRows, dropReasons } = mapRowsToRawTransactions(
      params.rows,
      params.mapping
    );

    logs.push(
      `Row mapping: ${params.rows.length} input rows -> ${rawTransactions.length} mapped, ${failedRows} skipped (missing date: ${dropReasons.missingDate}, missing desc: ${dropReasons.missingDescription}, zero/missing amount: ${dropReasons.missingAmount}).`
    );
    if (dropReasons.sampleDropped.length > 0) {
      logs.push(
        `Sample skipped rows: ${dropReasons.sampleDropped
          .map((d) => `Row #${d.rowIndex} [${d.reason}]`)
          .join(" ; ")}`
      );
    }

    params.onProgress?.("Normalizing transactions...");
    const normOutcome = await normalizeTransactionsWithDiagnostics(rawTransactions, params.accountId);
    const normalized = normOutcome.transactions;
    if (normOutcome.invalidDateCount > 0) {
      logs.push(
        `Date normalization: ${normOutcome.invalidDateCount} rows dropped due to unparseable dates (samples: ${normOutcome.invalidDateSamples.join(", ")}).`
      );
    }
    logs.push(`Normalized: ${normalized.length} valid transactions.`);

    params.onProgress?.("Checking duplicates...");
    const dupResult = await this.detectDuplicates(normalized, params.accountId);
    logs.push(
      `Deduplication: ${dupResult.uniqueCount} unique, ${dupResult.duplicateCount} duplicate(s).`
    );

    params.onProgress?.("Detecting transfers & refunds...");
    const withTransfers = await detectTransfers(dupResult.transactions, params.accountId, this.database);
    const withRefunds = await detectRefunds(withTransfers, params.accountId, this.database);

    params.onProgress?.("Categorizing transactions...");
    const classified = await this.categorizeTransactions(withRefunds, {
      useLLM: params.useLLM,
      onProgress: params.onProgress,
    });
    logs.push(`Final classified transactions in preview: ${classified.length}.`);

    // Emit aggregate counts only to console (never log raw transaction text)
    console.info(
      `[LedgerLocal Import] rows=${params.rows.length}, mapped=${rawTransactions.length}, normalized=${normalized.length}, duplicates=${dupResult.duplicateCount}, auto=${classified.filter((t) => !t.needsReview).length}, review=${classified.filter((t) => t.needsReview).length}`
    );

    return this.summarizePreview({
      accountId: params.accountId,
      fileName: params.fileName,
      fileType: params.fileType,
      fileHash: params.fileHash,
      previousBatchWarning: params.previousBatchWarning,
      detectedBank: params.detectedBank,
      headers: params.headers,
      mapping: params.mapping,
      rawRows: params.rows,
      totalRows: params.rows.length,
      failedRows: failedRows + normOutcome.invalidDateCount,
      transactions: classified,
      logs,
    });
  }

  summarizePreview(base: {
    accountId: string;
    fileName: string;
    fileType: ImportFileType;
    fileHash: string;
    previousBatchWarning?: ImportBatch;
    detectedBank?: string;
    headers: string[];
    mapping: ColumnMapping;
    rawRows: Record<string, unknown>[];
    totalRows: number;
    failedRows: number;
    transactions: ClassifiedTransaction[];
    logs?: string[];
  }): ImportPreview {
    let duplicateCount = 0;
    let transferCount = 0;
    let refundCount = 0;
    let unknownCount = 0;
    let totalDebitPaise = 0;
    let totalCreditPaise = 0;
    let statementFrom: number | undefined;
    let statementTo: number | undefined;

    const categoryDistribution: Record<string, { count: number; totalPaise: number }> = {};

    for (const tx of base.transactions) {
      if (statementFrom === undefined || tx.transactionDate < statementFrom) {
        statementFrom = tx.transactionDate;
      }
      if (statementTo === undefined || tx.transactionDate > statementTo) {
        statementTo = tx.transactionDate;
      }

      const willSkipAsDuplicate = tx.isDuplicate && !tx.forceKeep;
      if (willSkipAsDuplicate) {
        duplicateCount++;
        continue;
      }

      if (tx.isTransfer || tx.type === "transfer") transferCount++;
      if (tx.type === "refund") refundCount++;
      if (tx.classificationSource === "unknown") unknownCount++;

      if (tx.type === "debit") totalDebitPaise += tx.amount;
      if (tx.type === "credit" || tx.type === "refund") totalCreditPaise += tx.amount;

      const entry = categoryDistribution[tx.categoryId] ?? { count: 0, totalPaise: 0 };
      entry.count += 1;
      entry.totalPaise += tx.amount;
      categoryDistribution[tx.categoryId] = entry;
    }

    return {
      ...base,
      duplicateCount,
      transferCount,
      refundCount,
      unknownCount,
      totalDebitPaise,
      totalCreditPaise,
      categoryDistribution,
      statementFrom,
      statementTo,
    };
  }

  async normalizeTransactions(
    transactions: RawTransaction[],
    accountId: string
  ): Promise<NormalizedTransaction[]> {
    return normalizeTransactions(transactions, accountId);
  }

  async detectDuplicates(
    transactions: NormalizedTransaction[],
    accountId: string
  ): Promise<DuplicateResult> {
    return detectDuplicates(transactions, accountId, this.database);
  }

  async categorizeTransactions(
    transactions: NormalizedTransaction[],
    options?: { useLLM?: boolean; onProgress?: (message: string) => void }
  ): Promise<ClassifiedTransaction[]> {
    return categorizeTransactions(transactions, {
      useLLM: options?.useLLM,
      database: this.database,
      onProgress: options?.onProgress,
    });
  }

  async commitImport(preview: ImportPreview): Promise<ImportResult> {
    await ensureDatabaseSeeded(this.database);

    const batchId = generateId();
    const now = Date.now();

    const toInsert: Transaction[] = [];
    let duplicateSkippedCount = 0;
    let transferCount = 0;
    let refundCount = 0;

    for (const tx of preview.transactions) {
      if (tx.isDuplicate && !tx.forceKeep) {
        duplicateSkippedCount++;
        continue;
      }

      if (tx.isTransfer || tx.type === "transfer") transferCount++;
      if (tx.type === "refund") refundCount++;

      toInsert.push({
        id: generateId(),
        accountId: preview.accountId,
        importBatchId: batchId,
        transactionDate: tx.transactionDate,
        description: tx.description,
        merchantName: tx.merchantName,
        payeeName: tx.payeeName,
        vpa: tx.vpa,
        note: tx.note,
        payeeKey: tx.payeeKey,
        isP2P: tx.isP2P,
        amount: tx.amount,
        type: tx.type,
        categoryId: tx.categoryId,
        paymentMode: tx.paymentMode,
        referenceNumber: tx.referenceNumber,
        balanceAfterTransaction: tx.balanceAfterTransaction,
        isTransfer: tx.isTransfer,
        isDuplicate: false,
        classificationSource: tx.classificationSource,
        confidence: tx.confidence,
        suggestion: tx.suggestion,
        alternatives: tx.alternatives,
        ambiguityReason: tx.ambiguityReason,
        needsReview: tx.needsReview,
        fingerprintHash: tx.fingerprintHash,
        mcc: tx.mcc,
        linkedTransactionId: tx.linkedTransactionId,
        createdAt: now,
        updatedAt: now,
      });
    }

    const batch: ImportBatch = {
      id: batchId,
      accountId: preview.accountId,
      fileName: preview.fileName,
      fileType: preview.fileType,
      fileHash: preview.fileHash,
      statementFrom: preview.statementFrom,
      statementTo: preview.statementTo,
      totalRows: preview.totalRows,
      importedRows: toInsert.length,
      duplicateRows: duplicateSkippedCount,
      failedRows: preview.failedRows,
      status: "completed",
      createdAt: now,
    };

    await this.database.transaction(
      "rw",
      [this.database.transactions, this.database.importBatches],
      async () => {
        if (toInsert.length > 0) {
          await this.database.transactions.bulkAdd(toInsert);
        }
        await this.database.importBatches.put(batch);
      }
    );

    return {
      batch,
      importedCount: toInsert.length,
      duplicateSkippedCount,
      transferCount,
      refundCount,
    };
  }
}

export const expenseEngine = new LocalExpenseEngine();
