import { NavigationShell } from "../components/common/NavigationShell";
import { useTrackerData } from "../hooks/useTrackerData";
import { Accounts } from "../pages/Accounts";
import { Analytics } from "../pages/Analytics";
import { Assistant } from "../pages/Assistant";
import { Budgets } from "../pages/Budgets";
import { Dashboard } from "../pages/Dashboard";
import { ImportStatements } from "../pages/ImportStatements";
import { Settings } from "../pages/Settings";
import { Transactions } from "../pages/Transactions";
import { useAppStore } from "../stores/appStore";

export function App() {
  const { activePage } = useAppStore();
  const { accounts, transactions, categories, merchantRules, importBatches, budgets, classificationLogs } =
    useTrackerData();

  const reviewCount = transactions.filter(
    (t) => !t.isDuplicate && (t.needsReview || (t.isP2P && t.classificationSource !== "manual"))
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
    </NavigationShell>
  );
}
export default App;
