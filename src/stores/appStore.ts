import { create } from "zustand";
import type { LLMProgressInfo, LLMStatus } from "../services/ai/llmEngine";
import { WEBLLM_MODEL_CONFIG } from "../services/ai/prompts";
import type { DeletedTransactionSnapshot } from "../services/manual/manualTransactionService";

export type AppPage =
  | "dashboard"
  | "overview"
  | "transactions"
  | "import"
  | "analytics"
  | "assistant"
  | "budgets"
  | "accounts"
  | "settings";

function parseInitialRoute(): { page: AppPage; overviewMonth: string | null } {
  if (typeof window === "undefined") {
    return { page: "dashboard", overviewMonth: null };
  }
  const path = window.location.pathname || "/";
  const detailMatch = path.match(/^\/overview\/(\d{4}-\d{2})\/?$/);
  if (detailMatch) {
    return { page: "overview", overviewMonth: detailMatch[1] };
  }
  if (/^\/overview\/?$/.test(path)) {
    return { page: "overview", overviewMonth: null };
  }
  return { page: "dashboard", overviewMonth: null };
}

function syncBrowserPath(page: AppPage, overviewMonth: string | null): void {
  if (typeof window === "undefined" || !window.history?.pushState) return;
  try {
    const targetPath =
      page === "overview"
        ? overviewMonth
          ? `/overview/${overviewMonth}`
          : "/overview"
        : "/";
    if (window.location.pathname !== targetPath) {
      window.history.pushState({ page, overviewMonth }, "", targetPath);
    }
  } catch {
    // Ignore restricted history API in sandboxed environments
  }
}

const initialRoute = parseInitialRoute();

interface AppState {
  activePage: AppPage;
  selectedMonth: string; // YYYY-MM or "all"
  selectedOverviewMonth: string | null; // YYYY-MM for /overview/:yearMonth
  manualModalOpen: boolean;
  undoToast: { message: string; snapshot: DeletedTransactionSnapshot } | null;
  llmStatus: LLMStatus;
  llmProgress: number;
  llmMessage: string;
  llmLogs: string[];
  useLLMForImports: boolean;
  setActivePage: (page: AppPage) => void;
  openOverview: (yearMonth?: string | null) => void;
  setSelectedMonth: (month: string) => void;
  openManualModal: () => void;
  closeManualModal: () => void;
  showUndoToast: (message: string, snapshot: DeletedTransactionSnapshot) => void;
  clearUndoToast: () => void;
  setLLMProgress: (info: LLMProgressInfo) => void;
  setUseLLMForImports: (val: boolean) => void;
}

export const useAppStore = create<AppState>((set) => ({
  activePage: initialRoute.page,
  selectedMonth: "all",
  selectedOverviewMonth: initialRoute.overviewMonth,
  manualModalOpen: false,
  undoToast: null,
  llmStatus: "idle",
  llmProgress: 0,
  llmMessage: `${WEBLLM_MODEL_CONFIG.modelId} not loaded (optional — deterministic rules active)`,
  llmLogs: [],
  useLLMForImports: true,
  setActivePage: (activePage) => {
    const nextMonth = activePage === "overview" ? null : null;
    syncBrowserPath(activePage, nextMonth);
    set({ activePage, selectedOverviewMonth: nextMonth });
  },
  openOverview: (yearMonth = null) => {
    syncBrowserPath("overview", yearMonth ?? null);
    set({ activePage: "overview", selectedOverviewMonth: yearMonth ?? null });
  },
  setSelectedMonth: (selectedMonth) => set({ selectedMonth }),
  openManualModal: () => set({ manualModalOpen: true }),
  closeManualModal: () => set({ manualModalOpen: false }),
  showUndoToast: (message, snapshot) => set({ undoToast: { message, snapshot } }),
  clearUndoToast: () => set({ undoToast: null }),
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

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    const parsed = parseInitialRoute();
    useAppStore.setState({
      activePage: parsed.page,
      selectedOverviewMonth: parsed.overviewMonth,
    });
  });
}
