import { useState, type ChangeEvent, type DragEvent } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileSpreadsheet,
  FileText,
  Link2,
  Plus,
  Save,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Upload,
} from "lucide-react";
import { CategoryBadge } from "../components/common/CategoryBadge";
import { accountRepo, importProfileRepo } from "../database/repositories";
import { buildHeadersSignature } from "../services/import/columnMapper";
import { expenseEngine } from "../services/expenseEngine";
import { useAppStore } from "../stores/appStore";
import type {
  BankAccount,
  Category,
  ColumnMapping,
  ImportBatch,
  ImportPreview,
  Transaction,
  TransactionType,
} from "../types";
import { formatINR } from "../utils/currency";
import { formatDateShort } from "../utils/dates";
import {
  makeSampleFile,
  SAMPLE_HDFC_CSV,
  SAMPLE_ICICI_CC_CSV,
  SAMPLE_SBI_CSV,
} from "../utils/sampleStatements";

interface ImportStatementsProps {
  accounts: BankAccount[];
  categories: Category[];
  importBatches: ImportBatch[];
  transactions: Transaction[];
}

export function ImportStatements({
  accounts,
  categories,
  importBatches,
}: ImportStatementsProps) {
  const { useLLMForImports, setUseLLMForImports, llmStatus, setActivePage } = useAppStore();

  const [selectedAccountId, setSelectedAccountId] = useState<string>(accounts[0]?.id ?? "");
  const [enableOCR, setEnableOCR] = useState(false);
  const [showImportOptions, setShowImportOptions] = useState(false);
  const [showColumnMapping, setShowColumnMapping] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [progressMsg, setProgressMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [commitResultInfo, setCommitResultInfo] = useState<{
    message: string;
    reviewCount: number;
  } | null>(null);
  const [profileSavedMsg, setProfileSavedMsg] = useState<string | null>(null);
  const [diagnosticLogs, setDiagnosticLogs] = useState<string[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [ackReconciliationMismatch, setAckReconciliationMismatch] = useState(false);

  // Quick add account inline if none exist
  const [newBankName, setNewBankName] = useState("HDFC Bank");
  const [newAccName, setNewAccName] = useState("Primary Savings");
  const [newAccType, setNewAccType] = useState<BankAccount["accountType"]>("savings");

  const activeAccountId = selectedAccountId || accounts[0]?.id || "";
  const categoryMap = new Map(categories.map((c) => [c.id, c.name]));

  async function handleQuickCreateAccount() {
    if (!newBankName.trim() || !newAccName.trim()) return;
    const acc = await accountRepo.create({
      bankName: newBankName,
      accountName: newAccName,
      accountType: newAccType,
    });
    setSelectedAccountId(acc.id);
  }

  async function runImportPipeline(file: File, overrideAccountId?: string) {
    const targetAccId = overrideAccountId || activeAccountId;
    if (!targetAccId) {
      setErrorMsg("Please create or select a bank account first.");
      return;
    }

    setErrorMsg(null);
    setCommitResultInfo(null);
    setProfileSavedMsg(null);
    setAckReconciliationMismatch(false);
    setDiagnosticLogs([`Starting import for "${file.name}" (${Math.round(file.size / 1024)} KB)...`]);
    setIsProcessing(true);
    setProgressMsg("Reading statement file...");

    try {
      const result = await expenseEngine.importStatement(file, targetAccId, undefined, {
        useLLM: useLLMForImports && llmStatus === "ready",
        enableOCRFallback: enableOCR,
        onProgress: (msg) => setProgressMsg(msg),
      });
      setPreview(result);
      const logs = result.logs ?? [];
      setDiagnosticLogs(logs);
      if (result.transactions.length === 0) {
        setShowColumnMapping(true);
        setShowLogs(true);
      } else {
        setShowColumnMapping(false);
        setShowLogs(false);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to parse statement.";
      setErrorMsg(message);
      setDiagnosticLogs((prev) => [...prev, `ERROR: ${message}`]);
      setShowLogs(true);
      console.error("[LedgerLocal Import Error]", err);
    } finally {
      setIsProcessing(false);
      setProgressMsg(null);
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (file) {
      runImportPipeline(file);
    }
    e.target.value = "";
  }

  function handleDrop(e: DragEvent<HTMLLabelElement>) {
    e.preventDefault();
    setIsDragging(false);
    if (isProcessing) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      runImportPipeline(file);
    }
  }

  async function handleLoadSample(sampleKey: "hdfc" | "sbi" | "icici") {
    let targetId = activeAccountId;
    if (!targetId) {
      const bank =
        sampleKey === "hdfc" ? "HDFC Bank" : sampleKey === "sbi" ? "SBI" : "ICICI Bank";
      const acc = await accountRepo.create({
        bankName: bank,
        accountName: sampleKey === "icici" ? "Coral Credit Card" : "Savings Account",
        accountType: sampleKey === "icici" ? "credit_card" : "savings",
      });
      targetId = acc.id;
      setSelectedAccountId(acc.id);
    }

    const file =
      sampleKey === "hdfc"
        ? makeSampleFile(SAMPLE_HDFC_CSV, "hdfc_sample_nov_dec_2026.csv")
        : sampleKey === "sbi"
          ? makeSampleFile(SAMPLE_SBI_CSV, "sbi_sample_nov_dec_2026.csv")
          : makeSampleFile(SAMPLE_ICICI_CC_CSV, "icici_cc_sample_2026.csv");

    await runImportPipeline(file, targetId);
  }

  async function handleMappingUpdate(field: keyof ColumnMapping, value: string) {
    if (!preview) return;
    const updatedMapping: ColumnMapping = {
      ...preview.mapping,
      [field]: value || undefined,
    };
    setIsProcessing(true);
    try {
      const rebuilt = await expenseEngine.buildPreviewFromTable({
        accountId: preview.accountId,
        fileName: preview.fileName,
        fileType: preview.fileType,
        fileHash: preview.fileHash,
        previousBatchWarning: preview.previousBatchWarning,
        detectedBank: preview.detectedBank,
        headers: preview.headers,
        rows: preview.rawRows,
        mapping: updatedMapping,
        useLLM: useLLMForImports && llmStatus === "ready",
        initialLogs: preview.logs,
      });
      setPreview(rebuilt);
      setDiagnosticLogs(rebuilt.logs ?? []);
    } finally {
      setIsProcessing(false);
    }
  }

  async function handleSaveBankProfile() {
    if (!preview) return;
    const sig = buildHeadersSignature(preview.headers);
    const acc = accounts.find((a) => a.id === preview.accountId);
    await importProfileRepo.save({
      bankName: preview.detectedBank || acc?.bankName || "Custom Bank",
      headersSignature: sig,
      mapping: preview.mapping,
    });
    setProfileSavedMsg("Column layout saved for future statements.");
  }

  function toggleForceKeep(tempId: string) {
    if (!preview) return;
    const updatedTxs = preview.transactions.map((t) =>
      t.tempId === tempId ? { ...t, forceKeep: !t.forceKeep } : t
    );
    setPreview(
      expenseEngine.summarizePreview({
        ...preview,
        transactions: updatedTxs,
      })
    );
  }

  function toggleRowDirection(tempId: string) {
    if (!preview) return;
    const updatedTxs = preview.transactions.map((t) => {
      if (t.tempId !== tempId) return t;
      const nextType: TransactionType = t.type === "debit" ? "credit" : "debit";
      const nextCategory =
        nextType === "credit" && t.categoryId === "other"
          ? "other_income"
          : nextType === "debit" && t.categoryId === "other_income"
            ? "other"
            : t.categoryId;
      return {
        ...t,
        type: nextType,
        isTransfer: false,
        categoryId: nextCategory,
      };
    });
    setPreview(
      expenseEngine.summarizePreview({
        ...preview,
        transactions: updatedTxs,
      })
    );
  }

  function updateManualLink(tempId: string, manualTxId: string | undefined) {
    if (!preview) return;
    const updatedTxs = preview.transactions.map((t) =>
      t.tempId === tempId ? { ...t, selectedManualLinkId: manualTxId || undefined } : t
    );
    setPreview(
      expenseEngine.summarizePreview({
        ...preview,
        transactions: updatedTxs,
        reconciliation: preview.reconciliation,
      })
    );
  }

  async function handleCommitImport() {
    if (!preview) return;
    setIsProcessing(true);
    try {
      const reviewInPreview = preview.transactions.filter(
        (t) => !(t.isDuplicate && !t.forceKeep) && t.needsReview
      ).length;
      const res = await expenseEngine.commitImport(preview);
      setPreview(null);
      setAckReconciliationMismatch(false);
      const linkedInfo =
        res.linkedManualCount && res.linkedManualCount > 0
          ? `, ${res.linkedManualCount} linked to manual`
          : "";
      setCommitResultInfo({
        message: `Imported ${res.importedCount} transactions (${res.duplicateSkippedCount} duplicates skipped${linkedInfo}).`,
        reviewCount: reviewInPreview,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save transactions.");
    } finally {
      setIsProcessing(false);
    }
  }

  const currentStep = preview ? 3 : activeAccountId ? 2 : 1;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-50">Import Statement</h2>
          <p className="text-sm text-slate-400">
            Upload CSV, Excel, or PDF bank statements — processed 100% on your device.
          </p>
        </div>

        {/* Visual Stepper */}
        <div className="flex items-center gap-2 text-xs">
          {[
            { step: 1, label: "Account" },
            { step: 2, label: "File" },
            { step: 3, label: "Confirm" },
          ].map((item, idx) => (
            <div key={item.step} className="flex items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold ${
                  currentStep >= item.step
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-slate-900 text-slate-500"
                }`}
              >
                <span>{item.step}.</span>
                <span>{item.label}</span>
              </span>
              {idx < 2 && <span className="text-slate-700">→</span>}
            </div>
          ))}
        </div>
      </div>

      {commitResultInfo && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2.5 text-sm text-emerald-100">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
            <span>{commitResultInfo.message}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {commitResultInfo.reviewCount > 0 && (
              <button
                onClick={() => setActivePage("transactions")}
                className="min-h-[38px] rounded-xl bg-amber-400 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-300"
              >
                Review {commitResultInfo.reviewCount} Payees
              </button>
            )}
            <button
              onClick={() => setActivePage("dashboard")}
              className="min-h-[38px] rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              View Overview
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          <AlertCircle className="h-5 w-5 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Step 1: Account Selection */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">1. Which account is this statement for?</h3>
          {accounts.length > 0 && (
            <button
              type="button"
              onClick={() => setShowImportOptions((v) => !v)}
              className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Options
              {showImportOptions ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>

        {accounts.length === 0 ? (
          <div className="grid gap-3 sm:grid-cols-4">
            <input
              type="text"
              value={newBankName}
              onChange={(e) => setNewBankName(e.target.value)}
              placeholder="Bank (e.g. HDFC Bank)"
              className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
            <input
              type="text"
              value={newAccName}
              onChange={(e) => setNewAccName(e.target.value)}
              placeholder="Account Name"
              className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
            <select
              value={newAccType}
              onChange={(e) => setNewAccType(e.target.value as BankAccount["accountType"])}
              className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            >
              <option value="savings">Savings</option>
              <option value="current">Current</option>
              <option value="credit_card">Credit Card</option>
              <option value="cash">Cash</option>
            </select>
            <button
              onClick={handleQuickCreateAccount}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Plus className="h-4 w-4" />
              Create Account
            </button>
          </div>
        ) : (
          <select
            value={activeAccountId}
            onChange={(e) => setSelectedAccountId(e.target.value)}
            aria-label="Select bank account"
            className="min-h-[44px] w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none sm:max-w-md"
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.bankName} — {a.accountName} ({a.accountType.replace("_", " ")})
              </option>
            ))}
          </select>
        )}

        {showImportOptions && (
          <div className="flex flex-wrap items-center gap-4 border-t border-slate-800/80 pt-3 text-xs text-slate-300">
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={useLLMForImports}
                onChange={(e) => setUseLLMForImports(e.target.checked)}
                className="h-4 w-4 rounded border-slate-700 bg-slate-950 text-emerald-500"
              />
              <Sparkles className="h-3.5 w-3.5 text-purple-400" />
              <span>
                Use local AI for unclear payees ({llmStatus === "ready" ? "Ready" : "Optional — load in Settings"})
              </span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="checkbox"
                checked={enableOCR}
                onChange={(e) => setEnableOCR(e.target.checked)}
                className="h-4 w-4 rounded border-slate-700 bg-slate-950 text-emerald-500"
              />
              <span>Scan text from image-based PDFs (OCR)</span>
            </label>
          </div>
        )}
      </div>

      {/* Step 2: Upload Dropzone & Sample Loaders */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
        <h3 className="text-sm font-semibold text-slate-100">2. Choose or Drop Your Statement</h3>
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`mt-3 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-9 text-center transition ${
            isDragging
              ? "border-emerald-400 bg-emerald-500/10"
              : "border-slate-700 bg-slate-950/60 hover:border-emerald-500/60 hover:bg-slate-900/80"
          }`}
        >
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400">
            <Upload className="h-6 w-6" />
          </div>
          <p className="mt-3 text-sm font-semibold text-slate-100">
            {isProcessing
              ? progressMsg || "Reading statement..."
              : "Tap to select a file or drag & drop here"}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Supports CSV, Excel (.xlsx / .xls), and PDF · Nothing leaves your device
          </p>
          <input
            type="file"
            accept=".csv,.xlsx,.xls,.pdf"
            onChange={handleFileChange}
            disabled={isProcessing}
            className="hidden"
          />
        </label>

        {/* Anonymized sample statements */}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400">Or try a sample statement:</span>
          <button
            type="button"
            onClick={() => handleLoadSample("hdfc")}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-slate-200 hover:border-emerald-500/50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
            HDFC Sample
          </button>
          <button
            type="button"
            onClick={() => handleLoadSample("sbi")}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-slate-200 hover:border-emerald-500/50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-sky-400" />
            SBI Sample
          </button>
          <button
            type="button"
            onClick={() => handleLoadSample("icici")}
            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-slate-200 hover:border-emerald-500/50"
          >
            <FileText className="h-3.5 w-3.5 text-amber-400" />
            ICICI Credit Card
          </button>
        </div>
      </div>

      {/* Step 3: Preview & Confirm */}
      {preview && (
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-4 sm:p-5">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h3 className="text-base font-bold text-slate-50">
                3. Review Before Importing — {preview.fileName}
              </h3>
              <p className="text-xs text-slate-400">
                {preview.detectedBank ?? "Generic format"} · {preview.transactions.length} transactions found
                {preview.failedRows > 0 ? ` · ${preview.failedRows} non-transaction rows skipped` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowColumnMapping((v) => !v)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                {showColumnMapping ? "Hide Columns" : "Adjust Columns"}
              </button>
              <button
                type="button"
                onClick={handleCommitImport}
                disabled={
                  isProcessing ||
                  preview.transactions.length === 0 ||
                  (preview.reconciliation?.status === "mismatch" && !ackReconciliationMismatch)
                }
                className="inline-flex min-h-[40px] items-center justify-center rounded-xl bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                Import {preview.transactions.length - preview.duplicateCount} Transactions
              </button>
            </div>
          </div>

          {profileSavedMsg && (
            <p className="text-xs text-emerald-400">{profileSavedMsg}</p>
          )}

          {preview.previousBatchWarning && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              Heads up: You already imported this file on{" "}
              {formatDateShort(preview.previousBatchWarning.createdAt)}. Duplicate rows are skipped automatically below.
            </div>
          )}

          {/* Statement Balance Reconciliation Banner (Section 10) */}
          {preview.reconciliation?.status === "ok" && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3.5 py-2 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>
                Balance check passed ({preview.reconciliation.checkedRows} row transitions verified in{" "}
                {preview.reconciliation.order} order).
              </span>
            </div>
          )}

          {preview.reconciliation?.status === "mismatch" && (
            <div className="space-y-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-100">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <div>
                  <p className="font-bold text-rose-100">
                    {preview.reconciliation.mismatchCount}{" "}
                    {preview.reconciliation.mismatchCount === 1 ? "row does" : "rows do"} not add up
                  </p>
                  <p className="mt-0.5 text-rose-200/80">
                    Running balance arithmetic did not match for some rows (this can indicate a column mapping or parser issue).
                  </p>
                </div>
              </div>

              {preview.reconciliation.offendingRows.length > 0 && (
                <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-rose-500/25 bg-slate-950/60 p-2.5 font-mono text-[11px]">
                  {preview.reconciliation.offendingRows.slice(0, 10).map((row) => (
                    <div key={`${row.rowIndex}-${row.rawDate}`} className="flex flex-wrap justify-between gap-2">
                      <span className="text-rose-200">
                        Row #{row.rowIndex} ({row.rawDate}): {row.description.slice(0, 32)}
                      </span>
                      <span className="text-rose-300 tabular-nums">
                        expected {formatINR(row.expectedBalancePaise)}, got {formatINR(row.actualBalancePaise)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <label className="flex cursor-pointer items-center gap-2 font-medium text-rose-100">
                <input
                  type="checkbox"
                  checked={ackReconciliationMismatch}
                  onChange={(e) => setAckReconciliationMismatch(e.target.checked)}
                  className="h-4 w-4 rounded border-rose-400 bg-slate-950 text-rose-500"
                />
                <span>I acknowledge these balance mismatches and want to import anyway</span>
              </label>
            </div>
          )}

          {/* Manual Link Summary */}
          {(preview.linkedManualCount ?? 0) > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-200">
              <Link2 className="h-4 w-4 shrink-0 text-sky-400" />
              <span>
                {preview.linkedManualCount} transaction(s) matched with existing manual entries (your manual category & notes will be preserved without double-counting).
              </span>
            </div>
          )}

          {/* Collapsible Column Mapping Controls */}
          {showColumnMapping && (
            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-slate-200">Column Mapping</p>
                <button
                  type="button"
                  onClick={handleSaveBankProfile}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
                >
                  <Save className="h-3 w-3" />
                  Remember this layout
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-4 lg:grid-cols-7">
                {(
                  [
                    ["date", "Date"],
                    ["description", "Description"],
                    ["debit", "Debit / Out"],
                    ["credit", "Credit / In"],
                    ["amount", "Single Amount"],
                    ["typeColumn", "Dr/Cr Column"],
                    ["balance", "Balance"],
                  ] as Array<[keyof ColumnMapping, string]>
                ).map(([field, label]) => (
                  <div key={field}>
                    <label className="block text-[11px] font-medium text-slate-400">{label}</label>
                    <select
                      value={preview.mapping[field] ?? ""}
                      onChange={(e) => handleMappingUpdate(field, e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-800 bg-slate-900 px-2 py-1.5 text-xs text-slate-100"
                    >
                      <option value="">-- None --</option>
                      {preview.headers.map((h) => (
                        <option key={h} value={h}>
                          {h}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {preview.transactions.length === 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
              No transactions matched these columns. Adjust the column dropdowns above (for instance, choose{" "}
              <strong>Single Amount</strong> + <strong>Dr/Cr Column</strong> if your bank combines debits and credits in one column).
            </div>
          )}

          {/* Summary Badges */}
          {(() => {
            const activePreviewTxs = preview.transactions.filter((t) => !(t.isDuplicate && !t.forceKeep));
            const autoRows = activePreviewTxs.filter((t) => !t.needsReview).length;
            const reviewRows = activePreviewTxs.filter((t) => t.needsReview).length;
            return (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                <div className="rounded-xl bg-slate-950/70 p-3">
                  <p className="text-[11px] text-slate-400">New Spending</p>
                  <p className="text-base font-bold text-rose-400 tabular-nums">
                    {formatINR(preview.totalDebitPaise, true)}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-950/70 p-3">
                  <p className="text-[11px] text-slate-400">New Credits</p>
                  <p className="text-base font-bold text-emerald-400 tabular-nums">
                    {formatINR(preview.totalCreditPaise, true)}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-950/70 p-3">
                  <p className="text-[11px] text-slate-400">Auto-Sorted</p>
                  <p className="text-base font-bold text-emerald-300 tabular-nums">{autoRows}</p>
                </div>
                <div className="rounded-xl bg-slate-950/70 p-3">
                  <p className="text-[11px] text-slate-400">Needs Review</p>
                  <p className="text-base font-bold text-amber-300 tabular-nums">{reviewRows}</p>
                </div>
                <div className="col-span-2 rounded-xl bg-slate-950/70 p-3 sm:col-span-1">
                  <p className="text-[11px] text-slate-400">Duplicates Skipped</p>
                  <p className="text-base font-bold text-slate-300 tabular-nums">
                    {preview.duplicateCount}
                  </p>
                </div>
              </div>
            );
          })()}

          {/* Mobile Preview Cards */}
          <div className="max-h-96 space-y-2 overflow-y-auto md:hidden">
            {preview.transactions.map((tx) => (
              <div
                key={tx.tempId}
                className={`rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2 ${
                  tx.isDuplicate && !tx.forceKeep ? "opacity-55" : ""
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-100">
                      {tx.merchantName || tx.normalizedDescription}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {formatDateShort(tx.transactionDate)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 text-xs font-bold tabular-nums ${
                      tx.isTransfer || tx.type === "transfer"
                        ? "text-sky-400"
                        : tx.type === "credit" || tx.type === "refund"
                          ? "text-emerald-400"
                          : "text-rose-300"
                    }`}
                  >
                    {tx.type === "credit" || tx.type === "refund" ? "+" : "-"}
                    {formatINR(tx.amount)}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => toggleRowDirection(tx.tempId)}
                      className="rounded-md border border-slate-700 px-2 py-0.5 text-[10px] font-semibold capitalize text-slate-300"
                    >
                      {tx.type} ⇄
                    </button>
                    <CategoryBadge
                      categoryId={tx.isTransfer ? undefined : tx.categoryId}
                      label={tx.isTransfer ? "Transfer" : categoryMap.get(tx.categoryId) ?? "Other"}
                    />
                  </div>
                  {tx.isDuplicate ? (
                    <button
                      type="button"
                      onClick={() => toggleForceKeep(tx.tempId)}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                        tx.forceKeep
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-amber-500/20 text-amber-300"
                      }`}
                    >
                      {tx.forceKeep ? "Keeping" : "Duplicate · Keep?"}
                    </button>
                  ) : (
                    <span className="text-[10px] text-emerald-400">Ready</span>
                  )}
                </div>

                {tx.linkCandidates && tx.linkCandidates.length > 0 && !tx.isDuplicate && (
                  <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-2 text-[11px]">
                    <div className="flex items-center gap-1.5 font-medium text-sky-200">
                      <Link2 className="h-3.5 w-3.5" />
                      <span>
                        {tx.linkCandidates.length === 1
                          ? "Matches manual entry:"
                          : `${tx.linkCandidates.length} matching manual entries:`}
                      </span>
                    </div>
                    <select
                      value={tx.selectedManualLinkId ?? ""}
                      onChange={(e) => updateManualLink(tx.tempId, e.target.value || undefined)}
                      aria-label={`Link manual entry for ${tx.merchantName || tx.normalizedDescription}`}
                      className="mt-1 w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                    >
                      <option value="">Don&apos;t link (import separately)</option>
                      {tx.linkCandidates.map((cand) => (
                        <option key={cand.manualTxId} value={cand.manualTxId}>
                          {cand.merchantOrNote} · {formatDateShort(cand.transactionDate)} ({Math.round(cand.score * 100)}% match)
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Desktop Preview Table */}
          <div className="hidden max-h-96 overflow-auto rounded-xl border border-slate-800 md:block">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-900 text-slate-400">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Payee / Description</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Category</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                  <th className="px-3 py-2 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {preview.transactions.map((tx) => (
                  <tr
                    key={tx.tempId}
                    className={tx.isDuplicate && !tx.forceKeep ? "bg-amber-950/20 opacity-60" : ""}
                  >
                    <td className="whitespace-nowrap px-3 py-2 text-slate-400">
                      {formatDateShort(tx.transactionDate)}
                    </td>
                    <td className="max-w-xs px-3 py-2">
                      <p className="truncate font-medium text-slate-100">
                        {tx.merchantName || tx.normalizedDescription}
                      </p>
                      <p className="truncate text-[11px] text-slate-500">{tx.description}</p>
                      {tx.linkCandidates && tx.linkCandidates.length > 0 && !tx.isDuplicate && (
                        <div className="mt-1 flex items-center gap-1.5">
                          <Link2 className="h-3 w-3 shrink-0 text-sky-400" />
                          <select
                            value={tx.selectedManualLinkId ?? ""}
                            onChange={(e) => updateManualLink(tx.tempId, e.target.value || undefined)}
                            aria-label={`Link manual entry for ${tx.merchantName || tx.normalizedDescription}`}
                            className="max-w-[220px] rounded border border-sky-500/35 bg-slate-900 px-1.5 py-0.5 text-[11px] text-sky-200"
                          >
                            <option value="">Don&apos;t link</option>
                            {tx.linkCandidates.map((cand) => (
                              <option key={cand.manualTxId} value={cand.manualTxId}>
                                Link: {cand.merchantOrNote} ({formatDateShort(cand.transactionDate)})
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <button
                        type="button"
                        onClick={() => toggleRowDirection(tx.tempId)}
                        title="Click to switch Debit / Credit"
                        className={`rounded-md px-2 py-0.5 text-[10px] font-semibold capitalize ${
                          tx.isTransfer || tx.type === "transfer"
                            ? "bg-sky-500/20 text-sky-300"
                            : tx.type === "credit" || tx.type === "refund"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        {tx.type}
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      {tx.isTransfer ? (
                        <span className="rounded-md bg-sky-500/15 px-2 py-0.5 text-[11px] text-sky-300">
                          Transfer
                        </span>
                      ) : (
                        <CategoryBadge
                          categoryId={tx.categoryId}
                          label={categoryMap.get(tx.categoryId) ?? "Other"}
                        />
                      )}
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums ${
                        tx.isTransfer || tx.type === "transfer"
                          ? "text-sky-400"
                          : tx.type === "credit" || tx.type === "refund"
                            ? "text-emerald-400"
                            : "text-rose-300"
                      }`}
                    >
                      {tx.type === "credit" || tx.type === "refund" ? "+" : "-"}
                      {formatINR(tx.amount)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-center">
                      {tx.isDuplicate ? (
                        <button
                          onClick={() => toggleForceKeep(tx.tempId)}
                          title={tx.duplicateReason}
                          className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                            tx.forceKeep
                              ? "bg-emerald-500/20 text-emerald-300"
                              : "bg-amber-500/20 text-amber-300"
                          }`}
                        >
                          {tx.forceKeep ? "Keeping" : "Duplicate · Keep?"}
                        </button>
                      ) : (
                        <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-300">
                          Ready
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Diagnostic Logs Toggle */}
      {diagnosticLogs.length > 0 && (
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <button
              onClick={() => setShowLogs((v) => !v)}
              className="flex items-center gap-2 text-xs font-medium text-slate-400 hover:text-slate-200"
            >
              <Terminal className="h-3.5 w-3.5 text-emerald-400" />
              Import details ({diagnosticLogs.length}) · {showLogs ? "Hide" : "Show"}
            </button>
            {showLogs && (
              <button
                onClick={async () => {
                  await navigator.clipboard?.writeText(diagnosticLogs.join("\n"));
                  setCopiedLogs(true);
                  setTimeout(() => setCopiedLogs(false), 2000);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
              >
                <Copy className="h-3 w-3" />
                {copiedLogs ? "Copied" : "Copy"}
              </button>
            )}
          </div>
          {showLogs && (
            <pre className="mt-3 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
              {diagnosticLogs.join("\n")}
            </pre>
          )}
        </div>
      )}

      {/* Recent Import History */}
      {importBatches.length > 0 && (
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4 sm:p-5">
          <h3 className="text-sm font-semibold text-slate-100">Past Imports</h3>
          <div className="mt-3 space-y-2">
            {importBatches.slice(0, 6).map((b) => (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-950/60 px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-medium text-slate-100">{b.fileName}</span>
                  <span className="ml-2 text-slate-500">{formatDateShort(b.createdAt)}</span>
                </div>
                <div className="flex items-center gap-3 text-slate-400 tabular-nums">
                  <span className="text-emerald-400">+{b.importedRows} added</span>
                  {b.duplicateRows > 0 && <span>{b.duplicateRows} duplicates</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
