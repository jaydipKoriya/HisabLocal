import { useEffect, useState, type ChangeEvent } from "react";
import {
  Cpu,
  Database,
  Download,
  HardDrive,
  KeyRound,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { db } from "../database/db";
import { merchantRuleRepo } from "../database/repositories";
import { clearLLMModelCache, initializeLLM, unloadLLM } from "../services/ai/llmEngine";
import { WEBLLM_MODEL_CONFIG } from "../services/ai/prompts";
import {
  createEncryptedBackup,
  exportDatabasePayload,
  requestPersistentStorage,
  restoreFromBackupContent,
} from "../services/backup/backupService";
import { useAppStore } from "../stores/appStore";
import type { Category, MerchantRule } from "../types";
import { readFileAsText } from "../utils/fileReader";

interface SettingsProps {
  merchantRules: MerchantRule[];
  categories: Category[];
}

export function Settings({ merchantRules, categories }: SettingsProps) {
  const { llmStatus, llmProgress, llmMessage, llmLogs, setLLMProgress } = useAppStore();

  const [storagePersisted, setStoragePersisted] = useState<string>("Checking...");
  const [backupPassword, setBackupPassword] = useState("");
  const [restorePassword, setRestorePassword] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [newPattern, setNewPattern] = useState("");
  const [newMerchantName, setNewMerchantName] = useState("");
  const [newCategoryId, setNewCategoryId] = useState("food");

  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.storage?.persisted) {
      navigator.storage.persisted().then((ok) => {
        setStoragePersisted(ok ? "Granted (persistent)" : "Not yet granted");
      });
    } else {
      setStoragePersisted("Unsupported in this browser");
    }
  }, []);

  async function handleRequestPersist() {
    const res = await requestPersistentStorage();
    setStoragePersisted(
      !res.supported
        ? "Unsupported in this browser"
        : res.persisted
          ? "Granted (persistent)"
          : "Browser declined (still stored locally)"
    );
  }

  function downloadFile(content: string, filename: string) {
    const blob = new Blob([content], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleEncryptedBackup() {
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const envelope = await createEncryptedBackup(backupPassword);
      const dateStr = new Date().toISOString().slice(0, 10);
      downloadFile(JSON.stringify(envelope, null, 2), `ledgerlocal-backup-${dateStr}.enc.json`);
      setStatusMsg("Encrypted AES-GCM backup downloaded. Keep your password safe — it is never stored.");
      setBackupPassword("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Backup failed.");
    }
  }

  async function handlePlainBackup() {
    setErrorMsg(null);
    const payload = await exportDatabasePayload();
    const dateStr = new Date().toISOString().slice(0, 10);
    downloadFile(JSON.stringify(payload, null, 2), `ledgerlocal-backup-${dateStr}.json`);
    setStatusMsg("Unencrypted JSON backup downloaded.");
  }

  async function handleRestoreFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const text = await readFileAsText(file);
      const res = await restoreFromBackupContent(text, restorePassword || undefined);
      setStatusMsg(
        `Restored ${res.transactionsRestored} transactions, ${res.accountsRestored} accounts, and ${res.rulesRestored} merchant rules.`
      );
      setRestorePassword("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to restore backup.");
    }
  }

  async function handleAddRule() {
    if (!newPattern.trim() || !newMerchantName.trim()) return;
    await merchantRuleRepo.addOrUpdateUserRule(newPattern, newMerchantName, newCategoryId, "contains");
    setNewPattern("");
    setNewMerchantName("");
  }

  async function handleClearAllData() {
    await Promise.all([
      db.transactions.clear(),
      db.importBatches.clear(),
      db.bankAccounts.clear(),
      db.budgets.clear(),
      db.classificationLogs.clear(),
      db.importProfiles.clear(),
    ]);
    setStatusMsg("Cleared all user accounts, transactions, budgets, and import history.");
  }

  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-50">Settings & Privacy</h2>
        <p className="text-sm text-slate-400">
          Manage your on-device WebGPU model, deterministic merchant rules, and AES-GCM encrypted backups.
        </p>
      </div>

      {statusMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-200">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Local WebLLM Section */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
              <Cpu className="h-4 w-4 text-emerald-400" />
              On-Device WebGPU LLM ({WEBLLM_MODEL_CONFIG.modelId})
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Context: {WEBLLM_MODEL_CONFIG.contextWindowSize} tokens · Temp: {WEBLLM_MODEL_CONFIG.temperature} ·
              Max output: {WEBLLM_MODEL_CONFIG.maxTokens} tokens · Status: {llmMessage}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {llmStatus === "ready" ? (
              <button
                onClick={async () => {
                  await unloadLLM();
                  setLLMProgress({
                    status: "idle",
                    progress: 0,
                    message: "Model unloaded from GPU memory.",
                    modelId: WEBLLM_MODEL_CONFIG.modelId,
                  });
                }}
                className="rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                Unload Model
              </button>
            ) : (
              <>
                {llmStatus === "error" && (
                  <button
                    onClick={async () => {
                      await clearLLMModelCache();
                      initializeLLM(setLLMProgress);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Clear Cache & Retry
                  </button>
                )}
                <button
                  onClick={() => initializeLLM(setLLMProgress)}
                  disabled={llmStatus === "downloading" || llmStatus === "checking"}
                  className="rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  {llmStatus === "downloading"
                    ? `Downloading ${Math.round(llmProgress * 100)}%`
                    : llmStatus === "error"
                      ? "Resume Download"
                      : "Initialize WebGPU Model"}
                </button>
              </>
            )}
          </div>
        </div>
        {(llmStatus === "downloading" || llmStatus === "error") && (
          <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full transition-all ${llmStatus === "error" ? "bg-rose-500" : "bg-emerald-500"}`}
              style={{ width: `${Math.round(llmProgress * 100)}%` }}
            />
          </div>
        )}
        {llmLogs.length > 0 && (
          <pre className="mt-3 max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-slate-300">
            {llmLogs.join("\n")}
          </pre>
        )}
      </div>

      {/* Encrypted Backup & Persistent Storage */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
            <KeyRound className="h-4 w-4 text-emerald-400" />
            Encrypted Backup (AES-GCM 256-bit)
          </h3>
          <p className="text-xs text-slate-400">
            Exported backups use PBKDF2 + Web Crypto AES-GCM. Passwords are never saved to localStorage.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              value={backupPassword}
              onChange={(e) => setBackupPassword(e.target.value)}
              placeholder="Backup encryption password"
              className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
            <button
              onClick={handleEncryptedBackup}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Download className="h-3.5 w-3.5" />
              Export Encrypted
            </button>
          </div>
          <button
            onClick={handlePlainBackup}
            className="text-xs text-slate-400 underline hover:text-slate-200"
          >
            Or export unencrypted JSON backup
          </button>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
            <Upload className="h-4 w-4 text-sky-400" />
            Restore & Browser Storage
          </h3>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              value={restorePassword}
              onChange={(e) => setRestorePassword(e.target.value)}
              placeholder="Password (if encrypted)"
              className="flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
            <label className="inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700">
              <Database className="h-3.5 w-3.5" />
              Restore Backup File
              <input type="file" accept=".json" onChange={handleRestoreFile} className="hidden" />
            </label>
          </div>

          <div className="flex items-center justify-between border-t border-slate-800 pt-3 text-xs">
            <span className="flex items-center gap-1.5 text-slate-400">
              <HardDrive className="h-3.5 w-3.5" />
              Persistent storage: <strong className="text-slate-200">{storagePersisted}</strong>
            </span>
            <button
              onClick={handleRequestPersist}
              className="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-200 hover:bg-slate-800"
            >
              Request Persist
            </button>
          </div>

          <div className="border-t border-slate-800 pt-3">
            <button
              onClick={handleClearAllData}
              className="text-xs font-medium text-rose-400 hover:text-rose-300"
            >
              Reset all local transactions & accounts
            </button>
          </div>
        </div>
      </div>

      {/* Merchant Rules Editor */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
        <div>
          <h3 className="text-base font-semibold text-slate-100">
            Deterministic Merchant Rules ({merchantRules.length})
          </h3>
          <p className="text-xs text-slate-400">
            User-corrected rules run with priority 250 before default rules (priority 100) and before WebLLM.
          </p>
        </div>

        <div className="grid gap-2 sm:grid-cols-4">
          <input
            type="text"
            value={newPattern}
            onChange={(e) => setNewPattern(e.target.value)}
            placeholder="Pattern (e.g. STARBUCKS)"
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm uppercase text-slate-100"
          />
          <input
            type="text"
            value={newMerchantName}
            onChange={(e) => setNewMerchantName(e.target.value)}
            placeholder="Display Name"
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          />
          <select
            value={newCategoryId}
            onChange={(e) => setNewCategoryId(e.target.value)}
            className="rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            onClick={handleAddRule}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
          >
            <Plus className="h-4 w-4" />
            Add Rule
          </button>
        </div>

        <div className="max-h-64 overflow-y-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-900 text-slate-400">
              <tr>
                <th className="px-3 py-2">Pattern</th>
                <th className="px-3 py-2">Merchant</th>
                <th className="px-3 py-2">Category</th>
                <th className="px-3 py-2">Source</th>
                <th className="px-3 py-2 text-right">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {merchantRules.slice(0, 60).map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2 font-mono text-slate-200">{r.merchantPattern}</td>
                  <td className="px-3 py-2 text-slate-100">{r.merchantName}</td>
                  <td className="px-3 py-2 text-slate-300">{catMap.get(r.categoryId) ?? r.categoryId}</td>
                  <td className="px-3 py-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        r.source === "user_correction"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {r.source}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button
                      onClick={() => merchantRuleRepo.remove(r.id)}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="inline h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
