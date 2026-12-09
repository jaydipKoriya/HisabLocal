import { useEffect, useState, type ChangeEvent } from "react";
import {
  Cpu,
  Database,
  Download,
  FlaskConical,
  HardDrive,
  KeyRound,
  Plus,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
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
import { WEBLLM_MODEL_CONFIG } from "../services/ai/prompts";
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

  const [newPattern, setNewPattern] = useState("");
  const [newMerchantName, setNewMerchantName] = useState("");
  const [newCategoryId, setNewCategoryId] = useState("food");

  // Embeddings & kNN
  const [embProgress, setEmbProgress] = useState<EmbeddingProgressEvent>(() => {
    const cur = getEmbeddingStatus();
    return {
      status: cur.status,
      backend: cur.backend,
      progress: cur.status === "ready" ? 1 : 0,
      message: `${EMBEDDING_MODEL_ID} (${cur.status})`,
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

  async function handleInitAndSeedEmbeddings() {
    setErrorMsg(null);
    const ok = await initializeEmbeddings(setEmbProgress);
    if (!ok) {
      setErrorMsg("Could not initialize local embedding worker.");
      return;
    }
    const added = await embedSeedMerchantsIfAvailable();
    setStatusMsg(`Embeddings ready (${embProgress.backend.toUpperCase()}). Seeded ${added} merchant vectors into kNN index.`);
  }

  async function handleBenchmark100Strings() {
    setErrorMsg(null);
    setEmbBenchMsg("Embedding 100 strings...");
    const sampleStrings = Array.from({ length: 100 }, (_, i) => `upi merchant sample ${i + 1} payment`);
    const t0 = performance.now();
    const vectors = await embedTexts(sampleStrings, setEmbProgress);
    const elapsed = Math.round(performance.now() - t0);
    if (!vectors || vectors.length !== 100) {
      setEmbBenchMsg("Embedding benchmark failed or worker unavailable.");
      return;
    }
    const st = getEmbeddingStatus();
    setEmbBenchMsg(
      `Embedded 100 strings (${vectors[0].length}-dim) in ${elapsed} ms using ${st.backend.toUpperCase()}.`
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
    setStatusMsg("Saved router thresholds to IndexedDB settings.");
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
          Manage on-device embeddings, WebGPU LLM, deterministic merchant rules, and AES-GCM encrypted backups.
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

      {/* Local Embeddings + kNN Section */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              On-Device Embeddings ({EMBEDDING_MODEL_ID})
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              WebGPU (fp32) with automatic WASM (q8) fallback · Backend:{" "}
              <strong className="uppercase text-slate-200">{embProgress.backend}</strong> · {embProgress.message}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleInitAndSeedEmbeddings}
              disabled={embProgress.status === "loading"}
              className="rounded-xl bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              {embProgress.status === "loading"
                ? `Loading ${Math.round(embProgress.progress * 100)}%`
                : embProgress.status === "ready"
                  ? "Re-seed kNN Vectors"
                  : "Load Embedding Model"}
            </button>
            <button
              onClick={handleBenchmark100Strings}
              className="rounded-xl border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              Test 100 Strings
            </button>
          </div>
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
      </div>

      {/* Local WebLLM Section */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-slate-100">
              <Cpu className="h-4 w-4 text-emerald-400" />
              On-Device WebGPU LLM Fallback
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Context: {WEBLLM_MODEL_CONFIG.contextWindowSize} tokens · Temp: {WEBLLM_MODEL_CONFIG.temperature} ·
              Max output: {WEBLLM_MODEL_CONFIG.maxTokens} tokens · Status: {llmMessage}
            </p>
            <div className="mt-2 flex items-center gap-2">
              <label className="text-xs text-slate-400">Model:</label>
              <select
                value={thresholds.llmModelId}
                onChange={(e) => handleSaveThresholds({ llmModelId: e.target.value })}
                className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
              >
                {SUPPORTED_LLM_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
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
                    modelId: thresholds.llmModelId,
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
                      initializeLLM(setLLMProgress, thresholds.llmModelId);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Clear Cache & Retry
                  </button>
                )}
                <button
                  onClick={() => initializeLLM(setLLMProgress, thresholds.llmModelId)}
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
