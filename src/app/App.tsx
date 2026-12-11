import { useEffect } from "react";
import { Undo2, X } from "lucide-react";
import { NavigationShell } from "../components/common/NavigationShell";
import { ManualEntryModal } from "../components/manual/ManualEntryModal";
import { useTrackerData } from "../hooks/useTrackerData";
import { Accounts } from "../pages/Accounts";
import { Analytics } from "../pages/Analytics";
import { Assistant } from "../pages/Assistant";
import { Budgets } from "../pages/Budgets";
import { Dashboard } from "../pages/Dashboard";
import { ImportStatements } from "../pages/ImportStatements";
import { Overview } from "../pages/Overview";
import { Settings } from "../pages/Settings";
import { Transactions } from "../pages/Transactions";
import { undoDeleteTransaction } from "../services/manual/manualTransactionService";
import { useAppStore } from "../stores/appStore";

export function App() {
  const {
    activePage,
    manualModalOpen,
    closeManualModal,
    undoToast,
    clearUndoToast,
  } = useAppStore();

  const {
    seeded,
    accounts,
    transactions,
    categories,
    merchantRules,
    importBatches,
    budgets,
    classificationLogs,
    recurringSeries,
    settings,
  } = useTrackerData();

  useEffect(() => {
    if (!undoToast) return;
    const timer = setTimeout(() => {
      clearUndoToast();
    }, 5000);
    return () => clearTimeout(timer);
  }, [undoToast, clearUndoToast]);

  const reviewCount = transactions.filter(
    (t) =>
      !t.isDuplicate &&
      !t.mergedIntoId &&
      (t.needsReview || (t.isP2P && t.classificationSource !== "manual"))
  ).length;

  return (
    <NavigationShell reviewCount={reviewCount}>
      {activePage === "dashboard" && (
        <Dashboard
          transactions={transactions}
          categories={categories}
          classificationLogs={classificationLogs}
        />
      )}
      {activePage === "overview" && (
        <Overview
          seeded={seeded}
          transactions={transactions}
          accounts={accounts}
          categories={categories}
          budgets={budgets}
          recurringSeries={recurringSeries}
          settings={settings}
        />
      )}
      {activePage === "transactions" && (
        <Transactions
          transactions={transactions}
          accounts={accounts}
          categories={categories}
        />
      )}
      {activePage === "import" && (
        <ImportStatements
          accounts={accounts}
          categories={categories}
          importBatches={importBatches}
          transactions={transactions}
        />
      )}
      {activePage === "analytics" && (
        <Analytics transactions={transactions} categories={categories} />
      )}
      {activePage === "assistant" && (
        <Assistant transactions={transactions} categories={categories} />
      )}
      {activePage === "budgets" && (
        <Budgets budgets={budgets} categories={categories} transactions={transactions} />
      )}
      {activePage === "accounts" && (
        <Accounts accounts={accounts} transactions={transactions} />
      )}
      {activePage === "settings" && (
        <Settings merchantRules={merchantRules} categories={categories} />
      )}

      <ManualEntryModal
        open={manualModalOpen}
        onClose={closeManualModal}
        accounts={accounts}
        categories={categories}
        transactions={transactions}
      />

      {/* 5-second Undo Toast after Delete */}
      {undoToast && (
        <div className="fixed bottom-24 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-center justify-between gap-3 rounded-2xl border border-slate-700 bg-slate-900 px-4 py-3 text-xs text-slate-100 shadow-2xl lg:bottom-6">
          <span className="truncate">{undoToast.message}</span>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                const snap = undoToast.snapshot;
                clearUndoToast();
                await undoDeleteTransaction(snap);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Undo2 className="h-3.5 w-3.5" />
              Undo
            </button>
            <button
              type="button"
              onClick={clearUndoToast}
              aria-label="Dismiss"
              className="rounded-lg p-1 text-slate-400 hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </NavigationShell>
  );
}
export default App;
