import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  Cpu,
  Database,
  Download,
  FlaskConical,
  HardDrive,
  KeyRound,
  Plus,
  RotateCcw,
  Search,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { CategoryBadge } from "../components/common/CategoryBadge";
import { db } from "../database/db";
import {
  DEFAULT_ROUTER_THRESHOLDS,
  merchantRuleRepo,
  settingsRepo,
} from "../database/repositories";
import {
  EMBEDDING_MODEL_ID,
  embedTexts,
  getEmbeddingStatus,
  initializeEmbeddings,
  type EmbeddingProgressEvent,
} from "../services/ai/embeddingClient";
import {
  clearLLMModelCache,
  initializeLLM,
  SUPPORTED_LLM_MODELS,
  unloadLLM,
} from "../services/ai/llmEngine";
import {
  createEncryptedBackup,
  exportDatabasePayload,
  requestPersistentStorage,
  restoreFromBackupContent,
} from "../services/backup/backupService";
import {
  calibrateThresholdsOnCSV,
  type CalibrationResult,
} from "../services/categorization/engine/calibrate";
import { embedSeedMerchantsIfAvailable } from "../services/categorization/engine/learn";
import { useAppStore } from "../stores/appStore";
import type { Category, MerchantRule, RouterThresholds } from "../types";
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
  const [confirmReset, setConfirmReset] = useState(false);

  const [newPattern, setNewPattern] = useState("");
  const [newMerchantName, setNewMerchantName] = useState("");
  const [newCategoryId, setNewCategoryId] = useState("food");
  const [ruleSearch, setRuleSearch] = useState("");

  // Embeddings & kNN
  const [embProgress, setEmbProgress] = useState<EmbeddingProgressEvent>(() => {
    const cur = getEmbeddingStatus();
    return {
      status: cur.status,
      backend: cur.backend,
      progress: cur.status === "ready" ? 1 : 0,
      message: cur.status === "ready" ? "Ready" : "Not loaded yet",
    };
  });
  const [embBenchMsg, setEmbBenchMsg] = useState<string | null>(null);

  // Router thresholds & hidden developer calibration panel
  const [thresholds, setThresholds] = useState<RouterThresholds>(DEFAULT_ROUTER_THRESHOLDS);
  const [devTapCount, setDevTapCount] = useState(0);
  const [showDevPanel, setShowDevPanel] = useState(false);
  const [calibrationResult, setCalibrationResult] = useState<CalibrationResult | null>(null);

  useEffect(() => {
    settingsRepo.getRouterThresholds().then(setThresholds);
  }, []);

  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.storage?.persisted) {
      navigator.storage.persisted().then((ok) => {
        setStoragePersisted(ok ? "Protected (persistent)" : "Standard browser storage");
      });
    } else {
      setStoragePersisted("Not supported in this browser");
    }
  }, []);

  async function handleRequestPersist() {
    const res = await requestPersistentStorage();
    setStoragePersisted(
      !res.supported
        ? "Not supported in this browser"
        : res.persisted
          ? "Protected (persistent)"
          : "Browser declined (still saved locally)"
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
      setStatusMsg("Encrypted backup downloaded. Keep your password safe — it is never saved.");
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
    setStatusMsg("JSON backup downloaded.");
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
    setStatusMsg(`Saved rule for "${newMerchantName.trim()}".`);
  }

  async function handleInitAndSeedEmbeddings() {
    setErrorMsg(null);
    const ok = await initializeEmbeddings(setEmbProgress);
    if (!ok) {
      setErrorMsg("Could not load offline smart matching model.");
      return;
    }
    const added = await embedSeedMerchantsIfAvailable();
    setStatusMsg(
      `Smart matching ready (${embProgress.backend.toUpperCase()}). Loaded ${added} merchant examples.`
    );
  }

  async function handleBenchmark100Strings() {
    setErrorMsg(null);
    setEmbBenchMsg("Running speed test on 100 sample merchants...");
    const sampleStrings = Array.from({ length: 100 }, (_, i) => `upi merchant sample ${i + 1} payment`);
    const t0 = performance.now();
    const vectors = await embedTexts(sampleStrings, setEmbProgress);
    const elapsed = Math.round(performance.now() - t0);
    if (!vectors || vectors.length !== 100) {
      setEmbBenchMsg("Speed test failed or model unavailable.");
      return;
    }
    const st = getEmbeddingStatus();
    setEmbBenchMsg(
      `Processed 100 merchants in ${elapsed} ms (${st.backend.toUpperCase()}).`
    );
  }

  async function handleCalibrationCsv(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErrorMsg(null);
    try {
      const text = await readFileAsText(file);
      const res = await calibrateThresholdsOnCSV(text);
      setCalibrationResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Calibration failed.");
    }
  }

  async function handleSaveThresholds(override?: Partial<RouterThresholds>) {
    const next = await settingsRepo.saveRouterThresholds(override ?? thresholds);
    setThresholds(next);
    setStatusMsg("Saved threshold settings.");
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
    setConfirmReset(false);
    setStatusMsg("Cleared all local transactions, accounts, budgets, and import history.");
  }

  const catMap = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);

  const filteredRules = useMemo(() => {
    const q = ruleSearch.trim().toLowerCase();
    const sorted = [...merchantRules].sort((a, b) => {
      if (a.source !== b.source) return a.source === "user_correction" ? -1 : 1;
      return b.priority - a.priority;
    });
    if (!q) return sorted.slice(0, 60);
    return sorted
      .filter(
        (r) =>
          r.merchantName.toLowerCase().includes(q) ||
          r.merchantPattern.toLowerCase().includes(q) ||
          (r.vpa?.toLowerCase().includes(q) ?? false)
      )
      .slice(0, 60);
  }, [merchantRules, ruleSearch]);

  return (
    <div className="space-y-6">
      <div>
        <h2
          onClick={() => {
            const next = devTapCount + 1;
            setDevTapCount(next);
            if (next >= 5) setShowDevPanel(true);
          }}
          className="cursor-pointer select-none text-2xl font-bold tracking-tight text-slate-50"
        >
          Settings & Privacy
        </h2>
        <p className="text-sm text-slate-400">
          Manage offline AI models, encrypted backups, and saved merchant rules.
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

      {/* Offline Smart Matching & Local AI */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
                <Sparkles className="h-4 w-4 text-emerald-400" />
                Smart Merchant Matching
              </h3>
              <p className="mt-1 text-xs text-slate-400">
                Learns from merchants you label so similar payees get recognized automatically offline.
              </p>
            </div>
            <span className="shrink-0 rounded-full bg-slate-800 px-2.5 py-1 text-[11px] font-medium uppercase text-slate-300">
              {embProgress.backend}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              onClick={handleInitAndSeedEmbeddings}
              disabled={embProgress.status === "loading"}
              className="min-h-[40px] rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {embProgress.status === "loading"
                ? `Downloading ${Math.round(embProgress.progress * 100)}%`
                : embProgress.status === "ready"
                  ? "Refresh Merchant Index"
                  : "Download Smart Matcher"}
            </button>
            <button
              onClick={handleBenchmark100Strings}
              className="min-h-[40px] rounded-xl border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Test Speed
            </button>
          </div>

          {embProgress.status === "loading" && (
            <div className="h-2 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${Math.round(embProgress.progress * 100)}%` }}
              />
            </div>
          )}
          {embBenchMsg && <p className="text-xs text-emerald-300">{embBenchMsg}</p>}
          <p className="text-[11px] text-slate-500">Model: {EMBEDDING_MODEL_ID} · {embProgress.message}</p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
              <Cpu className="h-4 w-4 text-emerald-400" />
              On-Device AI Model (Optional)
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Helps guess unfamiliar merchant names when rules aren&apos;t sure. Status: {llmMessage}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs text-slate-400">Model:</label>
            <select
              value={thresholds.llmModelId}
              onChange={(e) => handleSaveThresholds({ llmModelId: e.target.value })}
              className="min-h-[38px] flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs text-slate-200"
            >
              {SUPPORTED_LLM_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            {llmStatus === "ready" ? (
              <button
                onClick={async () => {
                  await unloadLLM();
                  setLLMProgress({
                    status: "idle",
                    progress: 0,
                    message: "Model unloaded from memory.",
                    modelId: thresholds.llmModelId,
                  });
                }}
                className="min-h-[40px] rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                Unload Model
              </button>
            ) : (
              <>
                {llmStatus === "error" && (
                  <button
                    onClick={async () => {
                      await clearLLMModelCache();
                      initializeLLM(setLLMProgress, thresholds.llmModelId);
                    }}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Clear Cache & Retry
                  </button>
                )}
                <button
                  onClick={() => initializeLLM(setLLMProgress, thresholds.llmModelId)}
                  disabled={llmStatus === "downloading" || llmStatus === "checking"}
                  className="min-h-[40px] rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  {llmStatus === "downloading"
                    ? `Downloading ${Math.round(llmProgress * 100)}%`
                    : llmStatus === "error"
                      ? "Resume Download"
                      : "Download Local AI"}
                </button>
              </>
            )}
          </div>

          {(llmStatus === "downloading" || llmStatus === "error") && (
            <div className="h-2 overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-all ${llmStatus === "error" ? "bg-rose-500" : "bg-emerald-500"}`}
                style={{ width: `${Math.round(llmProgress * 100)}%` }}
              />
            </div>
          )}
          {llmLogs.length > 0 && (
            <pre className="max-h-28 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-slate-300">
              {llmLogs.join("\n")}
            </pre>
          )}
        </div>
      </div>

      {/* Encrypted Backup & Persistent Storage */}
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
            <KeyRound className="h-4 w-4 text-emerald-400" />
            Export Backup
          </h3>
          <p className="text-xs text-slate-400">
            Save a password-protected backup file of your transactions, budgets, and learned rules.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              value={backupPassword}
              onChange={(e) => setBackupPassword(e.target.value)}
              placeholder="Choose backup password"
              className="min-h-[42px] flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
            <button
              onClick={handleEncryptedBackup}
              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Download className="h-3.5 w-3.5" />
              Export Encrypted
            </button>
          </div>
          <button
            onClick={handlePlainBackup}
            className="text-xs text-slate-400 underline hover:text-slate-200"
          >
            Or export unencrypted JSON file
          </button>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
          <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
            <Upload className="h-4 w-4 text-sky-400" />
            Restore & Device Storage
          </h3>
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="password"
              value={restorePassword}
              onChange={(e) => setRestorePassword(e.target.value)}
              placeholder="Backup password (if encrypted)"
              className="min-h-[42px] flex-1 rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
            />
            <label className="inline-flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700">
              <Database className="h-3.5 w-3.5" />
              Choose Backup File
              <input type="file" accept=".json" onChange={handleRestoreFile} className="hidden" />
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 pt-3 text-xs">
            <span className="flex items-center gap-1.5 text-slate-400">
              <HardDrive className="h-3.5 w-3.5" />
              Storage: <strong className="text-slate-200">{storagePersisted}</strong>
            </span>
            <button
              onClick={handleRequestPersist}
              className="rounded-lg border border-slate-700 px-2.5 py-1.5 text-slate-200 hover:bg-slate-800"
            >
              Keep Persistent
            </button>
          </div>

          <div className="border-t border-slate-800 pt-3">
            {confirmReset ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-950/30 p-3">
                <span className="text-xs text-rose-200">
                  Erase all transactions, accounts & budgets?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setConfirmReset(false)}
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-200"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleClearAllData}
                    className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-400"
                  >
                    Yes, Erase All
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => setConfirmReset(true)}
                className="text-xs font-medium text-rose-400 hover:text-rose-300"
              >
                Reset all local transactions & accounts
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Merchant Rules Editor */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
        <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              Saved Merchant Rules ({merchantRules.length})
            </h3>
            <p className="text-xs text-slate-400">
              Your custom rules always take priority over built-in rules.
            </p>
          </div>
          <div className="relative sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={ruleSearch}
              onChange={(e) => setRuleSearch(e.target.value)}
              placeholder="Search rules or UPI ID..."
              className="min-h-[36px] w-full rounded-xl border border-slate-800 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500"
            />
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-4">
          <input
            type="text"
            value={newPattern}
            onChange={(e) => setNewPattern(e.target.value)}
            placeholder="Keyword (e.g. STARBUCKS)"
            className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm uppercase text-slate-100"
          />
          <input
            type="text"
            value={newMerchantName}
            onChange={(e) => setNewMerchantName(e.target.value)}
            placeholder="Display Name"
            className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          />
          <select
            value={newCategoryId}
            onChange={(e) => setNewCategoryId(e.target.value)}
            className="min-h-[42px] rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            onClick={handleAddRule}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400"
          >
            <Plus className="h-4 w-4" />
            Add Rule
          </button>
        </div>

        <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-800">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-900 text-slate-400">
              <tr>
                <th className="px-3 py-2.5">Keyword / UPI</th>
                <th className="px-3 py-2.5">Merchant</th>
                <th className="px-3 py-2.5">Category</th>
                <th className="hidden px-3 py-2.5 sm:table-cell">Origin</th>
                <th className="px-3 py-2.5 text-right">Remove</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filteredRules.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-slate-300">
                    {r.vpa || r.merchantPattern}
                  </td>
                  <td className="px-3 py-2.5 font-medium text-slate-100">{r.merchantName}</td>
                  <td className="px-3 py-2.5">
                    <CategoryBadge
                      categoryId={r.categoryId}
                      label={catMap.get(r.categoryId) ?? r.categoryId}
                    />
                  </td>
                  <td className="hidden px-3 py-2.5 sm:table-cell">
                    <span
                      className={`rounded-md px-2 py-0.5 text-[10px] font-medium ${
                        r.source === "user_correction"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {r.source === "user_correction" ? "Custom" : "Built-in"}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right">
                    <button
                      onClick={() => merchantRuleRepo.remove(r.id)}
                      aria-label={`Remove rule ${r.merchantName}`}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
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

      {/* Discreet Toggle + Hidden Developer Calibration Screen */}
      <div className="flex justify-end">
        <button
          onClick={() => setShowDevPanel((v) => !v)}
          className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-300"
        >
          <FlaskConical className="h-3.5 w-3.5" />
          {showDevPanel ? "Hide Developer Calibration" : "Developer Calibration & Thresholds"}
        </button>
      </div>

      {showDevPanel && (
        <div className="space-y-4 rounded-2xl border border-purple-500/30 bg-slate-900/80 p-5">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-purple-400" />
            <h3 className="text-base font-semibold text-slate-100">
              Developer Screen: Router Thresholds & Calibration Sweep
            </h3>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            {(
              [
                ["knnAutoScore", "kNN Auto Score"],
                ["knnAutoSim", "kNN Min Sim"],
                ["knnSuggest", "kNN Suggest Min"],
                ["llmMinProb", "LLM Min Logprob"],
              ] as Array<[keyof Omit<RouterThresholds, "llmModelId">, string]>
            ).map(([key, label]) => (
              <div key={key}>
                <label className="block text-xs text-slate-400">{label}</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="1"
                  value={thresholds[key]}
                  onChange={(e) =>
                    setThresholds((prev) => ({
                      ...prev,
                      [key]: Number.parseFloat(e.target.value) || 0,
                    }))
                  }
                  className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => handleSaveThresholds()}
              className="rounded-xl bg-purple-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-purple-400"
            >
              Save Thresholds
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700">
              <Upload className="h-3.5 w-3.5" />
              Run Calibration Sweep CSV (text, truth)
              <input type="file" accept=".csv" onChange={handleCalibrationCsv} className="hidden" />
            </label>
          </div>

          {calibrationResult && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-300">
                  Evaluated <strong>{calibrationResult.totalRows}</strong> held-out labeled rows.{" "}
                  {calibrationResult.recommendedThreshold !== null ? (
                    <span className="text-emerald-400">
                      Lowest threshold ≥97% precision:{" "}
                      <strong>{calibrationResult.recommendedThreshold.toFixed(2)}</strong>
                    </span>
                  ) : (
                    <span className="text-amber-300">No threshold reached 97% precision yet.</span>
                  )}
                </span>
                {calibrationResult.recommendedThreshold !== null && (
                  <button
                    onClick={() =>
                      handleSaveThresholds({ knnAutoScore: calibrationResult.recommendedThreshold! })
                    }
                    className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
                  >
                    Apply {calibrationResult.recommendedThreshold.toFixed(2)}
                  </button>
                )}
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950 text-slate-400">
                    <tr>
                      <th className="px-3 py-2">Threshold</th>
                      <th className="px-3 py-2">Auto-Accepted</th>
                      <th className="px-3 py-2">Coverage</th>
                      <th className="px-3 py-2">Precision</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {calibrationResult.points.map((pt) => (
                      <tr key={pt.threshold}>
                        <td className="px-3 py-2 font-mono text-slate-200">{pt.threshold.toFixed(2)}</td>
                        <td className="px-3 py-2 text-slate-300">
                          {pt.autoAccepted} / {pt.total}
                        </td>
                        <td className="px-3 py-2 text-slate-300">
                          {(pt.coverage * 100).toFixed(1)}%
                        </td>
                        <td
                          className={`px-3 py-2 font-semibold ${
                            pt.precision >= 0.97 ? "text-emerald-400" : "text-slate-300"
                          }`}
                        >
                          {pt.autoAccepted > 0 ? `${(pt.precision * 100).toFixed(1)}%` : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
