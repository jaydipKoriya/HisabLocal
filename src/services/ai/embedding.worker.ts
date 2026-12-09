import { env, pipeline } from "@huggingface/transformers";

export const EMBEDDING_MODEL_ID = "Xenova/bge-small-en-v1.5";
export const EMBEDDING_DIMENSIONS = 384;
const CHUNK_SIZE = 32;

// Ensure browser CacheStorage is used for offline persistence after first download
env.allowLocalModels = false;
env.useBrowserCache = true;

type ExtractorFn = (
  texts: string[],
  options: { pooling: "mean"; normalize: boolean }
) => Promise<{ data: Float32Array; dims: number[] }>;

let extractorPromise: Promise<{ extractor: ExtractorFn; backend: "webgpu" | "wasm" }> | null = null;

async function detectDeviceBackend(): Promise<"webgpu" | "wasm"> {
  try {
    if (typeof navigator !== "undefined" && "gpu" in navigator) {
      const gpu = (navigator as unknown as { gpu: { requestAdapter: () => Promise<unknown | null> } }).gpu;
      const adapter = await gpu.requestAdapter();
      if (adapter) return "webgpu";
    }
  } catch {
    // Fall back to WASM silently
  }
  return "wasm";
}

function getExtractor(requestId?: string): Promise<{ extractor: ExtractorFn; backend: "webgpu" | "wasm" }> {
  if (!extractorPromise) {
    extractorPromise = (async () => {
      const backend = await detectDeviceBackend();
      const dtype = backend === "webgpu" ? "fp32" : "q8";

      const progressCallback = (info: { status?: string; progress?: number; file?: string }) => {
        self.postMessage({
          type: "progress",
          requestId,
          backend,
          status: info.status ?? "downloading",
          progress: typeof info.progress === "number" ? info.progress / 100 : undefined,
          file: info.file,
        });
      };

      try {
        const extractor = (await pipeline("feature-extraction", EMBEDDING_MODEL_ID, {
          device: backend,
          dtype,
          progress_callback: progressCallback,
        })) as unknown as ExtractorFn;
        return { extractor, backend };
      } catch (err) {
        // If WebGPU pipeline creation fails on a quirky mobile GPU, retry on WASM q8
        if (backend === "webgpu") {
          const extractor = (await pipeline("feature-extraction", EMBEDDING_MODEL_ID, {
            device: "wasm",
            dtype: "q8",
            progress_callback: progressCallback,
          })) as unknown as ExtractorFn;
          return { extractor, backend: "wasm" as const };
        }
        throw err;
      }
    })();
  }
  return extractorPromise;
}

self.onmessage = async (event: MessageEvent<{ type: "init" | "embed"; requestId: string; texts?: string[] }>) => {
  const { type, requestId, texts } = event.data;

  try {
    const { extractor, backend } = await getExtractor(requestId);

    if (type === "init") {
      self.postMessage({ type: "ready", requestId, backend, modelId: EMBEDDING_MODEL_ID });
      return;
    }

    if (type === "embed") {
      const inputs = texts ?? [];
      if (inputs.length === 0) {
        self.postMessage({ type: "result", requestId, backend, vectors: [] });
        return;
      }

      const prefix = EMBEDDING_MODEL_ID.toLowerCase().includes("e5") ? "query: " : "";
      const prefixedInputs = prefix ? inputs.map((t) => `${prefix}${t}`) : inputs;

      const vectors: Float32Array[] = [];
      const transferables: ArrayBuffer[] = [];

      for (let i = 0; i < prefixedInputs.length; i += CHUNK_SIZE) {
        const chunk = prefixedInputs.slice(i, i + CHUNK_SIZE);
        const output = await extractor(chunk, { pooling: "mean", normalize: true });
        const dim = output.dims?.[1] ?? EMBEDDING_DIMENSIONS;

        for (let row = 0; row < chunk.length; row++) {
          const slice = new Float32Array(dim);
          slice.set(output.data.subarray(row * dim, (row + 1) * dim));
          vectors.push(slice);
          transferables.push(slice.buffer);
        }
      }

      (self as unknown as { postMessage: (m: unknown, t: Transferable[]) => void }).postMessage(
        {
          type: "result",
          requestId,
          backend,
          vectors,
        },
        transferables
      );
    }
  } catch (err) {
    extractorPromise = null;
    self.postMessage({
      type: "error",
      requestId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
