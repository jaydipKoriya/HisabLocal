import type { ClassifiedTransaction } from "../../types";
import { parseAndValidateLLMResponse, type LLMClassificationItem } from "./outputValidator";
import {
  buildAssistantNarrativePrompt,
  buildBatchClassificationPrompt,
  CLASSIFICATION_SYSTEM_PROMPT,
  WEBLLM_MODEL_CONFIG,
} from "./prompts";

export type LLMStatus = "idle" | "checking" | "downloading" | "ready" | "unsupported" | "error";

export interface LLMProgressInfo {
  status: LLMStatus;
  progress: number; // 0 to 1
  message: string;
  modelId: string;
  logEntry?: string;
}

interface MLCEngineLike {
  chat: {
    completions: {
      create: (req: {
        messages: Array<{ role: "system" | "user" | "assistant"; content: string }>;
        temperature?: number;
        max_tokens?: number;
        logprobs?: boolean;
        response_format?: { type: string; schema?: string };
      }) => Promise<{
        choices: Array<{
          message: { content?: string | null };
          logprobs?: { content?: Array<{ logprob?: number }> } | null;
        }>;
      }>;
    };
  };
  unload?: () => Promise<void>;
}

const FALLBACK_F32_MODEL_ID = "Qwen2.5-0.5B-Instruct-q4f32_1-MLC";

let engineInstance: MLCEngineLike | null = null;
let currentStatus: LLMStatus = "idle";
let initInFlight: Promise<boolean> | null = null;
let activeModelId: string = WEBLLM_MODEL_CONFIG.modelId;

export function isWebGPUSupported(): boolean {
  return typeof navigator !== "undefined" && "gpu" in navigator;
}

export async function checkWebGPUAdapter(): Promise<{
  supported: boolean;
  hasF16: boolean;
  maxStorageBufferMB?: number;
  reason?: string;
}> {
  if (!isWebGPUSupported()) {
    return {
      supported: false,
      hasF16: false,
      reason: "WebGPU is not available in this browser/device. Deterministic rules remain active.",
    };
  }
  try {
    const gpu = (
      navigator as unknown as {
        gpu: {
          requestAdapter: () => Promise<{
            features?: Set<string>;
            limits?: { maxStorageBufferBindingSize?: number; maxBufferSize?: number };
          } | null>;
        };
      }
    ).gpu;
    const adapter = await gpu.requestAdapter();
    if (!adapter) {
      return {
        supported: false,
        hasF16: false,
        reason: "No WebGPU adapter found on this device. Deterministic rules remain active.",
      };
    }
    const hasF16 = adapter.features ? adapter.features.has("shader-f16") : false;
    const maxStorageBufferMB = adapter.limits?.maxStorageBufferBindingSize
      ? Math.round(adapter.limits.maxStorageBufferBindingSize / (1024 * 1024))
      : undefined;
    return { supported: true, hasF16, maxStorageBufferMB };
  } catch (err) {
    return {
      supported: false,
      hasF16: false,
      reason: err instanceof Error ? err.message : "Failed to query WebGPU adapter.",
    };
  }
}

export function isLLMReady(): boolean {
  return engineInstance !== null && currentStatus === "ready";
}

export function getLLMStatus(): LLMStatus {
  return currentStatus;
}

export function getActiveModelId(): string {
  return activeModelId;
}

export function getActiveEngineForFallback(): MLCEngineLike | null {
  return engineInstance;
}

export const SUPPORTED_LLM_MODELS = [
  { id: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC", label: "Qwen2.5-0.5B Instruct (Default · Low RAM)" },
  { id: "Qwen2.5-1.5B-Instruct-q4f16_1-MLC", label: "Qwen2.5-1.5B Instruct (Higher Accuracy)" },
] as const;

function isRetryableNetworkError(msg: string): boolean {
  return /failed to fetch|networkerror|network error|load failed|timeout|aborted|5\d\d/i.test(msg);
}

export async function initializeLLM(
  onProgress?: (info: LLMProgressInfo) => void,
  preferredModelId?: string
): Promise<boolean> {
  if (engineInstance && currentStatus === "ready" && (!preferredModelId || preferredModelId === activeModelId)) {
    onProgress?.({
      status: "ready",
      progress: 1,
      message: `${activeModelId} is ready on WebGPU.`,
      modelId: activeModelId,
    });
    return true;
  }

  if (engineInstance && preferredModelId && preferredModelId !== activeModelId) {
    await unloadLLM();
  }

  if (initInFlight) {
    return initInFlight;
  }

  initInFlight = (async () => {
    const emit = (info: Omit<LLMProgressInfo, "modelId">, modelId = activeModelId) => {
      if (info.logEntry) {
        console.info(`[LedgerLocal WebLLM] ${info.logEntry}`);
      }
      onProgress?.({ ...info, modelId });
    };

    currentStatus = "checking";
    emit({
      status: "checking",
      progress: 0,
      message: "Checking WebGPU adapter & storage quota...",
      logEntry: "Checking WebGPU adapter and browser storage quota...",
    });

    // Check browser storage availability so mobile quota issues are surfaced clearly
    if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        const freeMB = est.quota && est.usage !== undefined ? Math.round((est.quota - est.usage) / (1024 * 1024)) : null;
        emit({
          status: "checking",
          progress: 0,
          message: "Checking WebGPU adapter & storage quota...",
          logEntry: `Storage estimate: ${freeMB !== null ? `${freeMB} MB free` : "unknown"} (quota: ${est.quota ? Math.round(est.quota / (1024 * 1024)) : "?"} MB).`,
        });
        if (navigator.storage.persist) {
          await navigator.storage.persist().catch(() => false);
        }
      } catch {
        // Ignore estimate errors
      }
    }

    const gpuCheck = await checkWebGPUAdapter();
    if (!gpuCheck.supported) {
      currentStatus = "unsupported";
      emit({
        status: "unsupported",
        progress: 0,
        message: gpuCheck.reason ?? "WebGPU unsupported.",
        logEntry: `WebGPU unsupported: ${gpuCheck.reason ?? "no adapter"}`,
      });
      return false;
    }

    // Automatically select f32 quantization if device WebGPU adapter lacks shader-f16
    const requestedModel = preferredModelId || WEBLLM_MODEL_CONFIG.modelId;
    activeModelId = gpuCheck.hasF16
      ? requestedModel
      : requestedModel.replace("-q4f16_1-", "-q4f32_1-");
    emit({
      status: "downloading",
      progress: 0.01,
      message: `Preparing ${activeModelId}...`,
      logEntry: `WebGPU adapter OK (shader-f16=${gpuCheck.hasF16}, maxStorageBuffer=${gpuCheck.maxStorageBufferMB ?? "?"} MB). Selected model: ${activeModelId}.`,
    });

    currentStatus = "downloading";
    let lastProgress = 0.01;
    let lastLoggedPercent = -10;

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const { CreateMLCEngine } = await import("@mlc-ai/web-llm");

        engineInstance = (await CreateMLCEngine(
          activeModelId,
          {
            initProgressCallback: (report: { progress: number; text: string }) => {
              const p = typeof report.progress === "number" ? report.progress : 0;
              // Detect phase transition from Fetching shards -> Loading onto WebGPU
              const isGpuLoadPhase = /loading model from cache/i.test(report.text ?? "");
              const displayProgress = isGpuLoadPhase
                ? Math.max(0.85, 0.85 + p * 0.15)
                : Math.min(0.85, Math.max(lastProgress, p * 0.85));
              lastProgress = displayProgress;

              const pct = Math.round(displayProgress * 100);
              const logMilestone =
                pct - lastLoggedPercent >= 15 || isGpuLoadPhase && lastLoggedPercent < 85
                  ? report.text
                  : undefined;
              if (logMilestone) lastLoggedPercent = pct;

              emit({
                status: "downloading",
                progress: displayProgress,
                message: report.text || "Downloading/compiling model weights...",
                logEntry: logMilestone,
              });
            },
          },
          // 3rd argument is ChatOptions!
          {
            context_window_size: WEBLLM_MODEL_CONFIG.contextWindowSize,
          }
        )) as unknown as MLCEngineLike;

        currentStatus = "ready";
        emit({
          status: "ready",
          progress: 1,
          message: `${activeModelId} loaded locally on WebGPU.`,
          logEntry: `Ready: ${activeModelId} initialized successfully on WebGPU.`,
        });
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`[LedgerLocal WebLLM] Attempt ${attempt}/${maxAttempts} failed:`, err);

        if (attempt < maxAttempts && isRetryableNetworkError(msg)) {
          emit({
            status: "downloading",
            progress: lastProgress,
            message: `Network blip at ${Math.round(lastProgress * 100)}% — resuming from cached shards (retry ${attempt}/${maxAttempts - 1})...`,
            logEntry: `Attempt ${attempt} transient network error (${msg}). Retrying from cached shards...`,
          });
          await new Promise((r) => setTimeout(r, 1500));
          continue;
        }

        currentStatus = "error";
        engineInstance = null;
        emit({
          status: "error",
          progress: lastProgress,
          message: `Stopped at ${Math.round(lastProgress * 100)}%: ${msg}`,
          logEntry: `FAILED at ${Math.round(lastProgress * 100)}%: ${msg}`,
        });
        return false;
      }
    }

    return false;
  })().finally(() => {
    initInFlight = null;
  });

  return initInFlight;
}

export async function clearLLMModelCache(onLog?: (entry: string) => void): Promise<void> {
  try {
    const { deleteModelAllInfoInCache } = await import("@mlc-ai/web-llm");
    await Promise.all([
      deleteModelAllInfoInCache(WEBLLM_MODEL_CONFIG.modelId).catch(() => undefined),
      deleteModelAllInfoInCache(FALLBACK_F32_MODEL_ID).catch(() => undefined),
    ]);
    onLog?.("Cleared WebLLM cached model shards from browser storage.");
  } catch (err) {
    onLog?.(`Cache clear warning: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export async function unloadLLM(): Promise<void> {
  if (engineInstance?.unload) {
    await engineInstance.unload();
  }
  engineInstance = null;
  currentStatus = "idle";
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("LLM inference timed out")), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Classifies 1-5 uncertain transactions using on-device Qwen2.5-0.5B-Instruct.
 * Gracefully falls back to null entries on timeout, malformed JSON, or engine unavailability.
 */
export async function classifyTransactionsWithLLM(
  batch: ClassifiedTransaction[]
): Promise<(LLMClassificationItem | null)[]> {
  if (!engineInstance || batch.length === 0) {
    return Array.from({ length: batch.length }, () => null);
  }

  const slice = batch.slice(0, WEBLLM_MODEL_CONFIG.maxTransactionsPerRequest);
  const prompt = buildBatchClassificationPrompt(slice);

  try {
    const response = await withTimeout(
      engineInstance.chat.completions.create({
        messages: [
          { role: "system", content: CLASSIFICATION_SYSTEM_PROMPT },
          { role: "user", content: prompt },
        ],
        temperature: WEBLLM_MODEL_CONFIG.temperature,
        max_tokens: WEBLLM_MODEL_CONFIG.maxTokens,
      }),
      20000
    );

    const content = response.choices[0]?.message?.content ?? "";
    return parseAndValidateLLMResponse(content, slice.length);
  } catch {
    return Array.from({ length: slice.length }, () => null);
  }
}

export async function generateAssistantNarrative(
  question: string,
  calculatedSummary: Record<string, unknown>
): Promise<string | null> {
  if (!engineInstance || currentStatus !== "ready") {
    return null;
  }

  try {
    const response = await withTimeout(
      engineInstance.chat.completions.create({
        messages: [
          {
            role: "system",
            content:
              "You are a concise personal finance assistant. Use only the provided verified numbers in INR (₹).",
          },
          {
            role: "user",
            content: buildAssistantNarrativePrompt(question, JSON.stringify(calculatedSummary)),
          },
        ],
        temperature: WEBLLM_MODEL_CONFIG.temperature,
        max_tokens: WEBLLM_MODEL_CONFIG.maxTokens,
      }),
      15000
    );
    return response.choices[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  }
}
