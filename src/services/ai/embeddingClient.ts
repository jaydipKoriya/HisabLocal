export const EMBEDDING_MODEL_ID = "Xenova/bge-small-en-v1.5";

export type EmbeddingBackend = "webgpu" | "wasm" | "unknown";

export interface EmbeddingProgressEvent {
  status: "idle" | "loading" | "ready" | "error";
  backend: EmbeddingBackend;
  progress: number;
  message: string;
}

type CustomEmbedder = (texts: string[]) => Promise<Float32Array[]>;

let workerInstance: Worker | null = null;
let customEmbedder: CustomEmbedder | null = null;
let currentBackend: EmbeddingBackend = "unknown";
let currentStatus: EmbeddingProgressEvent["status"] = "idle";
let reqCounter = 0;

const pendingRequests = new Map<
  string,
  {
    resolve: (value: unknown) => void;
    reject: (reason?: unknown) => void;
    onProgress?: (ev: EmbeddingProgressEvent) => void;
  }
>();

export function setCustomEmbedderForTests(fn: CustomEmbedder | null): void {
  customEmbedder = fn;
}

export function getEmbeddingStatus(): {
  status: EmbeddingProgressEvent["status"];
  backend: EmbeddingBackend;
} {
  return { status: currentStatus, backend: currentBackend };
}

function getOrCreateWorker(): Worker | null {
  if (typeof Worker === "undefined") return null;
  if (!workerInstance) {
    workerInstance = new Worker(new URL("./embedding.worker.ts", import.meta.url), {
      type: "module",
    });

    workerInstance.onmessage = (
      event: MessageEvent<{
        type: "progress" | "ready" | "result" | "error";
        requestId?: string;
        backend?: "webgpu" | "wasm";
        status?: string;
        progress?: number;
        file?: string;
        vectors?: Float32Array[];
        error?: string;
      }>
    ) => {
      const msg = event.data;
      const pending = msg.requestId ? pendingRequests.get(msg.requestId) : undefined;
      if (msg.backend) currentBackend = msg.backend;

      if (msg.type === "progress") {
        currentStatus = "loading";
        pending?.onProgress?.({
          status: "loading",
          backend: currentBackend,
          progress: msg.progress ?? 0,
          message: msg.file ? `Loading ${msg.file}...` : `Loading ${EMBEDDING_MODEL_ID}...`,
        });
        return;
      }

      if (msg.type === "ready") {
        currentStatus = "ready";
        pending?.onProgress?.({
          status: "ready",
          backend: currentBackend,
          progress: 1,
          message: `${EMBEDDING_MODEL_ID} ready (${currentBackend.toUpperCase()})`,
        });
        if (msg.requestId) {
          pendingRequests.delete(msg.requestId);
          pending?.resolve(true);
        }
        return;
      }

      if (msg.type === "result") {
        currentStatus = "ready";
        if (msg.requestId) {
          pendingRequests.delete(msg.requestId);
          pending?.resolve(msg.vectors ?? []);
        }
        return;
      }

      if (msg.type === "error") {
        currentStatus = "error";
        pending?.onProgress?.({
          status: "error",
          backend: currentBackend,
          progress: 0,
          message: msg.error ?? "Embedding worker failed",
        });
        if (msg.requestId) {
          pendingRequests.delete(msg.requestId);
          pending?.reject(new Error(msg.error ?? "Embedding worker failed"));
        }
      }
    };

    workerInstance.onerror = (err) => {
      currentStatus = "error";
      for (const [id, p] of pendingRequests.entries()) {
        p.reject(new Error(err.message || "Embedding worker error"));
        pendingRequests.delete(id);
      }
      workerInstance = null;
    };
  }
  return workerInstance;
}

export async function initializeEmbeddings(
  onProgress?: (ev: EmbeddingProgressEvent) => void
): Promise<boolean> {
  if (customEmbedder) {
    currentStatus = "ready";
    onProgress?.({
      status: "ready",
      backend: "wasm",
      progress: 1,
      message: "Test embedder ready",
    });
    return true;
  }

  const worker = getOrCreateWorker();
  if (!worker) {
    return false;
  }

  const requestId = `init-${++reqCounter}`;
  currentStatus = "loading";
  onProgress?.({
    status: "loading",
    backend: currentBackend,
    progress: 0.02,
    message: `Initializing ${EMBEDDING_MODEL_ID}...`,
  });

  try {
    return await new Promise<boolean>((resolve, reject) => {
      pendingRequests.set(requestId, {
        resolve: (v) => resolve(Boolean(v)),
        reject,
        onProgress,
      });
      worker.postMessage({ type: "init", requestId });
    });
  } catch {
    return false;
  }
}

/**
 * Embeds an array of texts in the Web Worker (chunks of 32 inside worker).
 * Returns null if embeddings fail or are unavailable so callers gracefully fall back to review.
 */
export async function embedTexts(
  texts: string[],
  onProgress?: (ev: EmbeddingProgressEvent) => void
): Promise<Float32Array[] | null> {
  if (texts.length === 0) return [];

  if (customEmbedder) {
    try {
      return await customEmbedder(texts);
    } catch {
      return null;
    }
  }

  const worker = getOrCreateWorker();
  if (!worker) return null;

  const requestId = `embed-${++reqCounter}`;
  try {
    return await new Promise<Float32Array[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRequests.delete(requestId);
        reject(new Error("Embedding timed out"));
      }, 120000);

      pendingRequests.set(requestId, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as Float32Array[]);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
        onProgress,
      });
      worker.postMessage({ type: "embed", requestId, texts });
    });
  } catch {
    return null;
  }
}

export async function embedSingle(text: string): Promise<Float32Array | null> {
  const res = await embedTexts([text]);
  return res && res[0] ? res[0] : null;
}
