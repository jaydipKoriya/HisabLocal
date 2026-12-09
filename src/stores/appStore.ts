import { create } from "zustand";
import type { LLMProgressInfo, LLMStatus } from "../services/ai/llmEngine";
import { WEBLLM_MODEL_CONFIG } from "../services/ai/prompts";

export type AppPage =
  | "dashboard"
  | "transactions"
  | "import"
  | "analytics"
  | "assistant"
  | "budgets"
  | "accounts"
  | "settings";

interface AppState {
  activePage: AppPage;
  selectedMonth: string; // YYYY-MM or "all"
  llmStatus: LLMStatus;
  llmProgress: number;
  llmMessage: string;
  llmLogs: string[];
  useLLMForImports: boolean;
  setActivePage: (page: AppPage) => void;
  setSelectedMonth: (month: string) => void;
  setLLMProgress: (info: LLMProgressInfo) => void;
  setUseLLMForImports: (val: boolean) => void;
}

export const useAppStore = create<AppState>((set) => ({
  activePage: "dashboard",
  selectedMonth: "all",
  llmStatus: "idle",
  llmProgress: 0,
  llmMessage: `${WEBLLM_MODEL_CONFIG.modelId} not loaded (optional — deterministic rules active)`,
  llmLogs: [],
  useLLMForImports: true,
  setActivePage: (activePage) => set({ activePage }),
  setSelectedMonth: (selectedMonth) => set({ selectedMonth }),
  setLLMProgress: (info) =>
    set((state) => {
      const nextLogs = info.logEntry
        ? [...state.llmLogs.slice(-49), info.logEntry]
        : state.llmLogs;
      return {
        llmStatus: info.status,
        llmProgress: info.progress,
        llmMessage: info.message,
        llmLogs: nextLogs,
      };
    }),
  setUseLLMForImports: (useLLMForImports) => set({ useLLMForImports }),
}));
