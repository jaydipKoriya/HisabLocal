import { db, ensureDatabaseSeeded, type ExpenseTrackerDB } from "../database/db";
import { importBatchRepo, importProfileRepo, monthlyRollupRepo } from "../database/repositories";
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
  StatementReconciliationResult,
  Transaction,
} from "../types";
import { generateId, sha256Hex } from "../utils/crypto";
import { getMonthKey } from "../utils/dates";
import { readFileAsArrayBuffer } from "../utils/fileReader";
import { invalidateOverviewCache } from "./analytics/overviewAnalytics";
import { syncRecurringSeries } from "./analytics/recurringDetector";
import { getEffectiveYearMonth } from "./analytics/transactionRules";
import { categorizeTransactions } from "./categorization/categoryEngine";
import {
  buildHeadersSignature,
  detectBankAndMapping,
  mapRowsToRawTransactions,
} from "./import/columnMapper";
import { parseCSV } from "./import/csvParser";
import { parseExcel } from "./import/excelParser";
import { findManualLinkCandidates } from "./import/manualLinkMatcher";
import { parsePDF } from "./import/pdfParser";
import { reconcileStatementBalances } from "./import/reconciliation";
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

    // Reconcile running balances before duplicate/transfer transformations
    const reconciliation = reconcileStatementBalances(normalized);
    if (reconciliation.status !== "unavailable") {
      logs.push(
        `Reconciliation (${reconciliation.order}): ${reconciliation.status} (${reconciliation.checkedRows} transitions checked, ${reconciliation.mismatchCount} mismatch(es)).`
      );
    }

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

    params.onProgress?.("Checking matching manual entries...");
    const withManualLinks = await findManualLinkCandidates(classified, this.database);
    logs.push(`Final classified transactions in preview: ${withManualLinks.length}.`);

    // Emit aggregate counts only to console (never log raw transaction text)
    console.info(
      `[LedgerLocal Import] rows=${params.rows.length}, mapped=${rawTransactions.length}, normalized=${normalized.length}, duplicates=${dupResult.duplicateCount}, auto=${withManualLinks.filter((t) => !t.needsReview).length}, review=${withManualLinks.filter((t) => t.needsReview).length}`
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
      transactions: withManualLinks,
      reconciliation,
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
    reconciliation?: StatementReconciliationResult;
    logs?: string[];
  }): ImportPreview {
    let duplicateCount = 0;
    let transferCount = 0;
    let refundCount = 0;
    let unknownCount = 0;
    let linkedManualCount = 0;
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

      if (tx.selectedManualLinkId) linkedManualCount++;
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
      linkedManualCount,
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

    const selectedLinkIds = preview.transactions
      .filter((t) => !(t.isDuplicate && !t.forceKeep) && t.selectedManualLinkId)
      .map((t) => t.selectedManualLinkId!);
    const manualRows =
      selectedLinkIds.length > 0
        ? await this.database.transactions.bulkGet(selectedLinkIds)
        : [];
    const manualById = new Map(
      manualRows.filter((r): r is Transaction => Boolean(r)).map((r) => [r.id, r])
    );

    const toInsert: Transaction[] = [];
    const manualMerges: Array<{ manualId: string; importedId: string; manualYearMonth: string }> = [];
    const affectedMonths = new Set<string>();

    let duplicateSkippedCount = 0;
    let transferCount = 0;
    let refundCount = 0;
    let linkedManualCount = 0;

    for (const tx of preview.transactions) {
      if (tx.isDuplicate && !tx.forceKeep) {
        duplicateSkippedCount++;
        continue;
      }

      if (tx.isTransfer || tx.type === "transfer") transferCount++;
      if (tx.type === "refund") refundCount++;

      const importedId = generateId();
      const yearMonth = getMonthKey(tx.transactionDate);
      affectedMonths.add(yearMonth);

      const linkedManual = tx.selectedManualLinkId
        ? manualById.get(tx.selectedManualLinkId)
        : undefined;

      // User's manual category, note, and tags win when linked (Section 5.5)
      const resolvedCategoryId =
        linkedManual?.categoryId && linkedManual.categoryId !== "uncategorized"
          ? linkedManual.categoryId
          : tx.categoryId;
      const resolvedNote = linkedManual?.note ?? tx.note;
      const resolvedNotes = linkedManual?.notes ?? linkedManual?.note;
      const resolvedTags = linkedManual?.tags;
      const resolvedMerchantName = linkedManual?.merchantName?.trim() || tx.merchantName;
      const resolvedClassSource = linkedManual ? "manual" : tx.classificationSource;
      const resolvedNeedsReview = linkedManual ? false : tx.needsReview;

      if (linkedManual) {
        linkedManualCount++;
        affectedMonths.add(getEffectiveYearMonth(linkedManual));
        manualMerges.push({
          manualId: linkedManual.id,
          importedId,
          manualYearMonth: getEffectiveYearMonth(linkedManual),
        });
      }

      toInsert.push({
        id: importedId,
        accountId: preview.accountId,
        importBatchId: batchId,
        transactionDate: tx.transactionDate,
        yearMonth,
        source: "import",
        description: tx.description,
        merchantName: resolvedMerchantName,
        payeeName: tx.payeeName,
        vpa: tx.vpa,
        note: resolvedNote,
        notes: resolvedNotes,
        tags: resolvedTags,
        payeeKey: tx.payeeKey,
        isP2P: tx.isP2P,
        amount: tx.amount,
        type: tx.type,
        categoryId: resolvedCategoryId,
        paymentMode: tx.paymentMode,
        referenceNumber: tx.referenceNumber,
        balanceAfterTransaction: tx.balanceAfterTransaction,
        isTransfer: tx.isTransfer,
        isDuplicate: false,
        classificationSource: resolvedClassSource,
        confidence: linkedManual ? 1 : tx.confidence,
        suggestion: tx.suggestion,
        alternatives: tx.alternatives,
        ambiguityReason: linkedManual ? undefined : tx.ambiguityReason,
        needsReview: resolvedNeedsReview,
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
      reconciliationStatus: preview.reconciliation?.status ?? "unavailable",
      reconciliationMismatchCount: preview.reconciliation?.mismatchCount ?? 0,
      createdAt: now,
    };

    await this.database.transaction(
      "rw",
      [this.database.transactions, this.database.importBatches],
      async () => {
        if (toInsert.length > 0) {
          await this.database.transactions.bulkAdd(toInsert);
        }
        for (const m of manualMerges) {
          await this.database.transactions.update(m.manualId, {
            mergedIntoId: m.importedId,
            updatedAt: now,
          });
        }
        await this.database.importBatches.put(batch);
      }
    );

    for (const ym of affectedMonths) {
      invalidateOverviewCache(ym);
    }
    await monthlyRollupRepo.recomputeMonths(Array.from(affectedMonths), this.database);
    await syncRecurringSeries(this.database);

    return {
      batch,
      importedCount: toInsert.length,
      duplicateSkippedCount,
      transferCount,
      refundCount,
      linkedManualCount,
    };
  }
}

export const expenseEngine = new LocalExpenseEngine();
