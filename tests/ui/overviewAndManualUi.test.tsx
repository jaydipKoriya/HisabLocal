import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ManualEntryModal } from "../../src/components/manual/ManualEntryModal";
import { DEFAULT_CATEGORIES } from "../../src/database/defaultData";
import { Overview } from "../../src/pages/Overview";
import { useAppStore } from "../../src/stores/appStore";
import type { BankAccount, Transaction } from "../../src/types";

afterEach(() => {
  cleanup();
  useAppStore.setState({ activePage: "dashboard", selectedOverviewMonth: null });
  window.history.replaceState(null, "", "/");
});

const ACCOUNTS: BankAccount[] = [
  {
    id: "acc-1",
    bankName: "HDFC Bank",
    accountName: "Savings",
    accountType: "savings",
    currency: "INR",
    isActive: true,
    createdAt: 1700000000000,
  },
];

const TXS: Transaction[] = [
  {
    id: "t-jan-1",
    accountId: "acc-1",
    transactionDate: new Date(2026, 0, 10).getTime(),
    yearMonth: "2026-01",
    source: "import",
    description: "SWIGGY",
    merchantName: "Swiggy",
    payeeKey: "swiggy",
    amount: 45000,
    type: "debit",
    categoryId: "food",
    isTransfer: false,
    isDuplicate: false,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: "t-jan-2",
    accountId: "acc-1",
    transactionDate: new Date(2026, 0, 12).getTime(),
    yearMonth: "2026-01",
    source: "manual",
    description: "METRO CARD",
    merchantName: "Metro Card",
    payeeKey: "metro",
    amount: 20000,
    type: "debit",
    categoryId: "transport",
    isTransfer: false,
    isDuplicate: false,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: "t-jan-sal",
    accountId: "acc-1",
    transactionDate: new Date(2026, 0, 1).getTime(),
    yearMonth: "2026-01",
    source: "import",
    description: "SALARY",
    merchantName: "Salary",
    amount: 6000000,
    type: "credit",
    categoryId: "salary",
    isTransfer: false,
    isDuplicate: false,
    createdAt: 1,
    updatedAt: 1,
  },
];

describe("UI: Overview Drill-down & Manual Entry Modal", () => {
  it("renders Monthly Overview, drills down into Month Detail, and filters transactions by category", () => {
    render(
      <Overview
        seeded={true}
        transactions={TXS}
        accounts={ACCOUNTS}
        categories={DEFAULT_CATEGORIES}
        budgets={[]}
        recurringSeries={[]}
        settings={[]}
      />
    );

    expect(screen.getByText("Monthly & Yearly Overview")).toBeTruthy();
    const janButtons = screen.getAllByText("Jan 2026");
    fireEvent.click(janButtons[0]);

    expect(useAppStore.getState().selectedOverviewMonth).toBe("2026-01");

    // All 3 month transactions appear initially in Month Detail
    expect(screen.getByText("Transactions (3)")).toBeTruthy();
    expect(screen.getAllByText("Swiggy").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Metro Card").length).toBeGreaterThan(0);

    // Tapping Transport category filters the transaction list down to Metro Card (1 row)
    const transportButtons = screen.getAllByText("Transport");
    fireEvent.click(transportButtons[0]);
    expect(screen.getByText("Transactions (1)")).toBeTruthy();
    expect(screen.getAllByText("Metro Card").length).toBeGreaterThan(0);
  });

  it("toggles Overview between Monthly / Yearly and Calendar / FY Apr-Mar", () => {
    render(
      <Overview
        seeded={true}
        transactions={TXS}
        accounts={ACCOUNTS}
        categories={DEFAULT_CATEGORIES}
        budgets={[]}
        recurringSeries={[]}
        settings={[]}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /^yearly$/i }));
    expect(screen.getByText("Average Monthly Spend")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^fy apr-mar$/i }));
    expect(screen.getAllByText(/FY 2025-26/i).length).toBeGreaterThan(0);
  });

  it("ManualEntryModal parses quick text entry into editable preview fields", async () => {
    render(
      <ManualEntryModal
        open={true}
        onClose={() => {}}
        accounts={ACCOUNTS}
        categories={DEFAULT_CATEGORIES}
        transactions={TXS}
      />
    );

    const quickInput = screen.getByLabelText("Quick text entry");
    fireEvent.change(quickInput, { target: { value: "chai 25 yesterday" } });
    fireEvent.click(screen.getByRole("button", { name: /^parse$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Preview applied:/i)).toBeTruthy();
    });
    const amountInput = screen.getByLabelText("Amount") as HTMLInputElement;
    expect(amountInput.value).toBe("25");
  });
});
