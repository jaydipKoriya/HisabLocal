import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { NavigationShell } from "../../src/components/common/NavigationShell";
import { GroupedReviewQueue } from "../../src/components/transactions/GroupedReviewQueue";
import { DEFAULT_CATEGORIES } from "../../src/database/defaultData";
import { Settings } from "../../src/pages/Settings";
import { Transactions } from "../../src/pages/Transactions";
import { useAppStore } from "../../src/stores/appStore";
import type { BankAccount, Transaction } from "../../src/types";
import { getDateRangeForPreset } from "../../src/utils/dates";

afterEach(() => {
  cleanup();
  useAppStore.setState({ activePage: "dashboard" });
});

const SAMPLE_ACCOUNTS: BankAccount[] = [
  {
    id: "acc-1",
    bankName: "HDFC Bank",
    accountName: "Primary Savings",
    accountType: "savings",
    currency: "INR",
    isActive: true,
    createdAt: 1700000000000,
  },
];

const SAMPLE_TXS: Transaction[] = [
  {
    id: "tx-1",
    accountId: "acc-1",
    transactionDate: new Date("2026-12-01").getTime(),
    description: "UPI/VIRAM PAN/XX5544@ybl/UPI",
    merchantName: "Viram Pan",
    payeeName: "VIRAM PAN",
    vpa: "xx5544@ybl",
    payeeKey: "xx5544@ybl|",
    amount: 25000,
    type: "debit",
    categoryId: "other",
    isTransfer: false,
    isDuplicate: false,
    needsReview: true,
    suggestion: "food",
    classificationSource: "unknown",
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
  {
    id: "tx-2",
    accountId: "acc-1",
    transactionDate: new Date("2026-12-02").getTime(),
    description: "UPI/LOCAL STORE/store@ybl/UPI",
    merchantName: "Local Store",
    payeeName: "LOCAL STORE",
    vpa: "store@ybl",
    payeeKey: "store@ybl|",
    amount: 95000,
    type: "debit",
    categoryId: "groceries",
    isTransfer: false,
    isDuplicate: false,
    needsReview: true,
    suggestion: "groceries",
    classificationSource: "knn",
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  },
];

describe("UI/UX improvements", () => {
  it("NavigationShell opens the mobile More sheet and navigates to Budgets", () => {
    render(
      <NavigationShell reviewCount={3}>
        <div>Content</div>
      </NavigationShell>
    );

    const moreBtn = screen.getByRole("button", { name: /more/i });
    fireEvent.click(moreBtn);
    expect(screen.getByText("More Tools")).toBeTruthy();

    const budgetsMatches = screen.getAllByText("Budgets");
    fireEvent.click(budgetsMatches[budgetsMatches.length - 1]);
    expect(useAppStore.getState().activePage).toBe("budgets");
  });

  it("GroupedReviewQueue shows highest-spend payee first in Focus Mode and allows Skip / Restore", () => {
    render(<GroupedReviewQueue transactions={SAMPLE_TXS} categories={DEFAULT_CATEGORIES} />);

    // Highest spend payee (Local Store ₹950) appears first in One-by-One focus mode
    expect(screen.getByText("Local Store")).toBeTruthy();
    expect(screen.queryByText("Viram Pan")).toBeNull();

    // Skipping advances to Viram Pan
    fireEvent.click(screen.getByRole("button", { name: /skip/i }));
    expect(screen.getByText("Viram Pan")).toBeTruthy();

    // Restore skipped brings Local Store back
    fireEvent.click(screen.getByRole("button", { name: /restore skipped \(1\)/i }));
    expect(screen.getByText("Local Store")).toBeTruthy();
  });

  it("Transactions lets user switch to All, filter, and open the visual Edit Transaction sheet", () => {
    render(
      <Transactions
        transactions={SAMPLE_TXS}
        accounts={SAMPLE_ACCOUNTS}
        categories={DEFAULT_CATEGORIES}
      />
    );

    fireEvent.click(screen.getAllByRole("button", { name: /^all \(2\)$/i })[0]);
    const searchInput = screen.getByPlaceholderText(/search merchant/i);
    fireEvent.change(searchInput, { target: { value: "Viram" } });

    expect(screen.getAllByText("Viram Pan").length).toBeGreaterThan(0);
    expect(screen.queryByText("Local Store")).toBeNull();

    fireEvent.click(screen.getAllByText("Viram Pan")[0]);
    expect(screen.getByText("Edit Transaction")).toBeTruthy();
    expect(screen.getByText("Remember for future payments & update matching past transactions")).toBeTruthy();
  });

  it("Settings requires two-step confirmation before erasing all local data", () => {
    render(<Settings merchantRules={[]} categories={DEFAULT_CATEGORIES} />);

    const resetBtn = screen.getByRole("button", {
      name: /reset all local transactions & accounts/i,
    });
    fireEvent.click(resetBtn);

    expect(screen.getByText(/erase all transactions, accounts & budgets\?/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /yes, erase all/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(screen.queryByText(/erase all transactions, accounts & budgets\?/i)).toBeNull();
  });

  it("getDateRangeForPreset computes accurate bounds for today, last 7 days, last 30 days, this month, last month, and custom", () => {
    const refNow = new Date(2026, 11, 10, 14, 30, 0); // Dec 10, 2026

    const today = getDateRangeForPreset("today", refNow);
    expect(new Date(today.fromMs!).getDate()).toBe(10);
    expect(new Date(today.toMs!).getDate()).toBe(10);

    const last7 = getDateRangeForPreset("last_7_days", refNow);
    expect(new Date(last7.fromMs!).getDate()).toBe(4);
    expect(new Date(last7.toMs!).getDate()).toBe(10);

    const last30 = getDateRangeForPreset("last_30_days", refNow);
    expect(new Date(last30.fromMs!).getMonth()).toBe(10); // Nov
    expect(new Date(last30.fromMs!).getDate()).toBe(11);

    const thisMonth = getDateRangeForPreset("this_month", refNow);
    expect(new Date(thisMonth.fromMs!).getMonth()).toBe(11);
    expect(new Date(thisMonth.fromMs!).getDate()).toBe(1);
    expect(new Date(thisMonth.toMs!).getDate()).toBe(31);

    const lastMonth = getDateRangeForPreset("last_month", refNow);
    expect(new Date(lastMonth.fromMs!).getMonth()).toBe(10); // Nov
    expect(new Date(lastMonth.fromMs!).getDate()).toBe(1);
    expect(new Date(lastMonth.toMs!).getDate()).toBe(30);

    const custom = getDateRangeForPreset("custom", refNow, "2026-12-01", "2026-12-05");
    expect(new Date(custom.fromMs!).getDate()).toBe(1);
    expect(new Date(custom.toMs!).getDate()).toBe(5);
  });

  it("Transactions filters rows using Today, Last Month, and Custom date range filters", () => {
    const now = new Date();
    const todayTx: Transaction = {
      ...SAMPLE_TXS[0],
      id: "tx-today",
      merchantName: "Today Cafe",
      transactionDate: now.getTime(),
      needsReview: false,
    };
    const lastMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 15);
    const lastMonthTx: Transaction = {
      ...SAMPLE_TXS[1],
      id: "tx-last-month",
      merchantName: "Last Month Mart",
      transactionDate: lastMonthDate.getTime(),
      needsReview: false,
    };

    render(
      <Transactions
        transactions={[todayTx, lastMonthTx]}
        accounts={SAMPLE_ACCOUNTS}
        categories={DEFAULT_CATEGORIES}
      />
    );

    // Default tab is "all" since needsReview is false on both
    expect(screen.getAllByText("Today Cafe").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Last Month Mart").length).toBeGreaterThan(0);

    // Filter to Today
    fireEvent.click(screen.getByRole("button", { name: /^today$/i }));
    expect(screen.getAllByText("Today Cafe").length).toBeGreaterThan(0);
    expect(screen.queryByText("Last Month Mart")).toBeNull();

    // Filter to Last Month
    fireEvent.click(screen.getByRole("button", { name: /^last month$/i }));
    expect(screen.queryByText("Today Cafe")).toBeNull();
    expect(screen.getAllByText("Last Month Mart").length).toBeGreaterThan(0);

    // Custom range selects From / To inputs
    fireEvent.click(screen.getByRole("button", { name: /^custom$/i }));
    const fromInput = screen.getByLabelText("From date");
    const toInput = screen.getByLabelText("To date");
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const dd = String(now.getDate()).padStart(2, "0");
    const todayStr = `${yyyy}-${mm}-${dd}`;
    fireEvent.change(fromInput, { target: { value: todayStr } });
    fireEvent.change(toInput, { target: { value: todayStr } });
    expect(screen.getAllByText("Today Cafe").length).toBeGreaterThan(0);
    expect(screen.queryByText("Last Month Mart")).toBeNull();
  });
});
