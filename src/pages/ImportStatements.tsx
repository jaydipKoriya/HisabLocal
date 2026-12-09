import { useState, type ChangeEvent } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  FileText,
  Plus,
  Save,
  Sparkles,
  Terminal,
  Upload,
} from "lucide-react";
import { accountRepo, importProfileRepo, settingsRepo } from "../database/repositories";
import { TopPayeesOnboarding } from "../components/transactions/TopPayeesOnboarding";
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

export function ImportStatements({ accounts, categories, importBatches, transactions }: ImportStatementsProps) {
  const { useLLMForImports, setUseLLMForImports, llmStatus, setActivePage } = useAppStore();

  const [selectedAccountId, setSelectedAccountId] = useState<string>(accounts[0]?.id ?? "");
  const [enableOCR, setEnableOCR] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progressMsg, setProgressMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [commitSuccess, setCommitSuccess] = useState<string | null>(null);
  const [profileSavedMsg, setProfileSavedMsg] = useState<string | null>(null);
  const [diagnosticLogs, setDiagnosticLogs] = useState<string[]>([]);
  const [showLogs, setShowLogs] = useState(false);
  const [copiedLogs, setCopiedLogs] = useState(false);
  const [showTop30Onboarding, setShowTop30Onboarding] = useState(false);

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
      setErrorMsg("Please create or select a bank account before importing.");
      return;
    }

    setErrorMsg(null);
    setCommitSuccess(null);
    setProfileSavedMsg(null);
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
        setShowLogs(true);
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
    setProfileSavedMsg("Column mapping saved for future statements with these headers.");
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

  async function handleCommitImport() {
    if (!preview) return;
    setIsProcessing(true);
    try {
      const res = await expenseEngine.commitImport(preview);
      setPreview(null);
      setCommitSuccess(
        `Imported ${res.importedCount} transactions (${res.duplicateSkippedCount} duplicates skipped, ${res.transferCount} transfers & ${res.refundCount} refunds detected).`
      );
      const onboardingDone = await settingsRepo.getFlag("top30OnboardingDone");
      if (!onboardingDone && res.importedCount > 0) {
        await settingsRepo.setFlag("top30OnboardingDone", true);
        setShowTop30Onboarding(true);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to save transactions.");
    } finally {
      setIsProcessing(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-50">Import Bank Statements</h2>
        <p className="text-sm text-slate-400">
          Parse CSV, Excel (.xlsx/.xls), or digital PDF statements completely on-device.
        </p>
      </div>

      {commitSuccess && (
        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2.5 text-sm text-emerald-200">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
            <span>{commitSuccess}</span>
          </div>
          <button
            onClick={() => setActivePage("dashboard")}
            className="rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
          >
            View Dashboard
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-200">
          <AlertCircle className="h-5 w-5 shrink-0 text-rose-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Account Selection or Quick Setup */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
        <h3 className="text-sm font-semibold text-slate-100">1. Select Destination Account</h3>
        {accounts.length === 0 ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-4">
            <input
              type="text"
              value={newBankName}
              onChange={(e) => setNewBankName(e.target.value)}
              placeholder="Bank (e.g. HDFC Bank)"
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
            <input
              type="text"
              value={newAccName}
              onChange={(e) => setNewAccName(e.target.value)}
              placeholder="Account Name"
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
            <select
              value={newAccType}
              onChange={(e) => setNewAccType(e.target.value as BankAccount["accountType"])}
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            >
              <option value="savings">Savings</option>
              <option value="current">Current</option>
              <option value="credit_card">Credit Card</option>
              <option value="cash">Cash</option>
            </select>
            <button
              onClick={handleQuickCreateAccount}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Plus className="h-4 w-4" />
              Create Account
            </button>
          </div>
        ) : (
          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <select
              value={activeAccountId}
              onChange={(e) => setSelectedAccountId(e.target.value)}
              aria-label="Select bank account"
              className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:outline-none sm:w-80"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.bankName} — {a.accountName} ({a.accountType.replace("_", " ")})
                </option>
              ))}
            </select>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={useLLMForImports}
                  onChange={(e) => setUseLLMForImports(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-950 text-emerald-500"
                />
                <Sparkles className="h-3.5 w-3.5 text-purple-400" />
                Use Local WebLLM for unknowns ({llmStatus === "ready" ? "Ready" : "Not loaded"})
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={enableOCR}
                  onChange={(e) => setEnableOCR(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-700 bg-slate-950 text-emerald-500"
                />
                OCR fallback for scanned PDFs
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Upload Dropzone & Sample Loaders */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-5">
        <h3 className="text-sm font-semibold text-slate-100">2. Upload Statement File</h3>
        <label className="mt-3 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-slate-700 bg-slate-950/60 px-6 py-10 text-center transition hover:border-emerald-500/60 hover:bg-slate-900/80">
          <Upload className="h-8 w-8 text-emerald-400" />
          <p className="mt-3 text-sm font-medium text-slate-100">
            {isProcessing ? progressMsg || "Processing..." : "Click to choose CSV, XLSX, XLS, or PDF"}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Processed 100% locally in your browser · Nothing leaves your device
          </p>
          <input
            type="file"
            accept=".csv,.xlsx,.xls,.pdf"
            onChange={handleFileChange}
            disabled={isProcessing}
            className="hidden"
          />
        </label>

        {/* Anonymized sample statements for safe testing */}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400">Try anonymized sample statements:</span>
          <button
            onClick={() => handleLoadSample("hdfc")}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1.5 text-slate-200 hover:border-emerald-500/50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-400" />
            HDFC Sample CSV
          </button>
          <button
            onClick={() => handleLoadSample("sbi")}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1.5 text-slate-200 hover:border-emerald-500/50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-sky-400" />
            SBI Sample CSV
          </button>
          <button
            onClick={() => handleLoadSample("icici")}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/70 px-2.5 py-1.5 text-slate-200 hover:border-emerald-500/50"
          >
            <FileText className="h-3.5 w-3.5 text-amber-400" />
            ICICI Credit Card CSV
          </button>
        </div>
      </div>

      {/* Preview & Column Mapping */}
      {preview && (
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <h3 className="text-base font-semibold text-slate-50">
                3. Import Preview — {preview.fileName}
              </h3>
              <p className="text-xs text-slate-400">
                Detected format: {preview.detectedBank ?? "Generic Statement"} · {preview.totalRows} raw rows ·{" "}
                {preview.failedRows} non-transaction/skipped rows
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handleSaveBankProfile}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <Save className="h-3.5 w-3.5" />
                Save Bank Profile
              </button>
              <button
                onClick={handleCommitImport}
                disabled={isProcessing}
                className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
              >
                Commit {preview.transactions.length - preview.duplicateCount} Transactions
              </button>
            </div>
          </div>

          {profileSavedMsg && (
            <p className="text-xs text-emerald-400">{profileSavedMsg}</p>
          )}

          {preview.previousBatchWarning && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
              Note: A file with this exact SHA-256 hash was previously imported on{" "}
              {formatDateShort(preview.previousBatchWarning.createdAt)}. Duplicate transactions are automatically flagged below.
            </div>
          )}

          {/* Column Mapping Controls */}
          <div className="grid gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 sm:grid-cols-4 lg:grid-cols-7">
            {(
              [
                ["date", "Date Column"],
                ["description", "Description"],
                ["debit", "Debit / Withdrawal"],
                ["credit", "Credit / Deposit"],
                ["amount", "Single Amount (opt)"],
                ["typeColumn", "Dr/Cr Column (opt)"],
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

          {preview.transactions.length === 0 && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
              No transactions were extracted with the current column mapping. Check the{" "}
              <strong>Diagnostic Logs</strong> below or adjust the column dropdowns above (for example, map{" "}
              <strong>Single Amount</strong> + <strong>Dr/Cr Column</strong> if your bank does not use separate Debit/Credit columns).
            </div>
          )}

          {/* Summary Badges */}
          {(() => {
            const activePreviewTxs = preview.transactions.filter((t) => !(t.isDuplicate && !t.forceKeep));
            const autoPayees = new Set<string>();
            const reviewPayees = new Set<string>();
            for (const tx of activePreviewTxs) {
              const k = tx.payeeKey || (tx.payeeName ?? tx.normalizedDescription).toLowerCase();
              if (tx.needsReview) reviewPayees.add(k);
              else autoPayees.add(k);
            }
            const autoRows = activePreviewTxs.filter((t) => !t.needsReview).length;
            const reviewRows = activePreviewTxs.filter((t) => t.needsReview).length;
            return (
              <div className="grid gap-3 sm:grid-cols-6">
                <div className="rounded-xl bg-slate-950/70 p-3">
                  <p className="text-[11px] text-slate-400">New Debits</p>
                  <p className="text-base font-semibold text-rose-400">{formatINR(preview.totalDebitPaise)}</p>
                </div>
                <div className="rounded-xl bg-slate-950/70 p-3">
                  <p className="text-[11px] text-slate-400">New Credits</p>
                  <p className="text-base font-semibold text-emerald-400">{formatINR(preview.totalCreditPaise)}</p>
                </div>
                <div className="rounded-xl bg-slate-950/70 p-3">
                  <p className="text-[11px] text-slate-400">Auto-Categorized</p>
                  <p className="text-base font-semibold text-emerald-300">
                    {autoRows} rows ({autoPayees.size} payees)
                  </p>
                </div>
                <div className="rounded-xl bg-slate-950/70 p-3">
                  <p className="text-[11px] text-slate-400">Needs Review</p>
                  <p className="text-base font-semibold text-amber-300">
                    {reviewRows} rows ({reviewPayees.size} payees)
                  </p>
                </div>
                <div className="rounded-xl bg-slate-950/70 p-3">
                  <p className="text-[11px] text-slate-400">Duplicates Skipped</p>
                  <p className="text-base font-semibold text-slate-300">{preview.duplicateCount}</p>
                </div>
                <div className="rounded-xl bg-slate-950/70 p-3">
                  <p className="text-[11px] text-slate-400">Transfers / Refunds</p>
                  <p className="text-base font-semibold text-sky-400">
                    {preview.transferCount} / {preview.refundCount}
                  </p>
                </div>
              </div>
            );
          })()}

          {/* Preview Rows Table */}
          <div className="max-h-96 overflow-auto rounded-xl border border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-900 text-slate-400">
                <tr>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Narration / Merchant</th>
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
                    <td className="whitespace-nowrap px-3 py-2 text-slate-200">
                      {tx.isTransfer ? "Transfer" : categoryMap.get(tx.categoryId) ?? "Other"}{" "}
                      <span className="text-[10px] text-slate-500">({tx.classificationSource})</span>
                    </td>
                    <td
                      className={`whitespace-nowrap px-3 py-2 text-right font-semibold ${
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
                          {tx.forceKeep ? "Keeping (Override)" : "Duplicate · Keep?"}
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

      {/* Diagnostic Logs Panel */}
      {diagnosticLogs.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
          <div className="flex items-center justify-between gap-2">
            <button
              onClick={() => setShowLogs((v) => !v)}
              className="flex items-center gap-2 text-xs font-semibold text-slate-200 hover:text-emerald-300"
            >
              <Terminal className="h-4 w-4 text-emerald-400" />
              Import Diagnostic Logs ({diagnosticLogs.length} entries) — {showLogs ? "Hide" : "Show"}
            </button>
            <button
              onClick={async () => {
                await navigator.clipboard?.writeText(diagnosticLogs.join("\n"));
                setCopiedLogs(true);
                setTimeout(() => setCopiedLogs(false), 2000);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
            >
              <Copy className="h-3 w-3" />
              {copiedLogs ? "Copied" : "Copy Logs"}
            </button>
          </div>
          {showLogs && (
            <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
              {diagnosticLogs.join("\n")}
            </pre>
          )}
        </div>
      )}

      {/* Recent Import History */}
      {importBatches.length > 0 && (
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/60 p-5">
          <h3 className="text-sm font-semibold text-slate-100">Import History</h3>
          <div className="mt-3 space-y-2">
            {importBatches.slice(0, 8).map((b) => (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-950/60 px-3.5 py-2.5 text-xs"
              >
                <div>
                  <span className="font-medium text-slate-100">{b.fileName}</span>
                  <span className="ml-2 text-slate-500">{formatDateShort(b.createdAt)}</span>
                </div>
                <div className="flex items-center gap-3 text-slate-400">
                  <span className="text-emerald-400">+{b.importedRows} imported</span>
                  <span>{b.duplicateRows} duplicates</span>
                  <span className="uppercase">{b.fileType}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {/* Top 30 Payees Onboarding Modal after first import */}
      {showTop30Onboarding && transactions.length > 0 && (
        <TopPayeesOnboarding
          transactions={transactions}
          categories={categories}
          onClose={() => setShowTop30Onboarding(false)}
        />
      )}
    </div>
  );
}
