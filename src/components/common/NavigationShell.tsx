import { useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  BarChart3,
  Bot,
  CalendarRange,
  CreditCard,
  LayoutDashboard,
  MoreHorizontal,
  PiggyBank,
  Plus,
  Settings,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { useAppStore, type AppPage } from "../../stores/appStore";

interface NavItem {
  id: AppPage;
  label: string;
  mobileLabel?: string;
  description?: string;
  icon: ReactNode;
  section: "primary" | "insights" | "manage";
}

const NAV_ITEMS: NavItem[] = [
  {
    id: "dashboard",
    label: "Dashboard",
    mobileLabel: "Home",
    icon: <LayoutDashboard className="h-4.5 w-4.5" />,
    section: "primary",
  },
  {
    id: "overview",
    label: "Monthly Overview",
    mobileLabel: "Overview",
    icon: <CalendarRange className="h-4.5 w-4.5" />,
    section: "primary",
  },
  {
    id: "transactions",
    label: "Transactions",
    mobileLabel: "Activity",
    icon: <ArrowLeftRight className="h-4.5 w-4.5" />,
    section: "primary",
  },
  {
    id: "import",
    label: "Import Statement",
    mobileLabel: "Import",
    icon: <Upload className="h-4.5 w-4.5" />,
    section: "primary",
  },
  {
    id: "analytics",
    label: "Analytics",
    mobileLabel: "Insights",
    description: "Charts & recurring bills",
    icon: <BarChart3 className="h-4.5 w-4.5" />,
    section: "insights",
  },
  {
    id: "budgets",
    label: "Budgets",
    description: "Monthly category limits",
    icon: <PiggyBank className="h-4.5 w-4.5" />,
    section: "insights",
  },
  {
    id: "assistant",
    label: "AI Assistant",
    description: "Ask questions about your spending",
    icon: <Bot className="h-4.5 w-4.5" />,
    section: "insights",
  },
  {
    id: "accounts",
    label: "Accounts",
    description: "Bank accounts & credit cards",
    icon: <CreditCard className="h-4.5 w-4.5" />,
    section: "manage",
  },
  {
    id: "settings",
    label: "Settings & Privacy",
    description: "AI models, backups & saved rules",
    icon: <Settings className="h-4.5 w-4.5" />,
    section: "manage",
  },
];

const MORE_PAGES: AppPage[] = ["analytics", "budgets", "accounts", "assistant", "settings"];

const FAB_PAGES: AppPage[] = ["dashboard", "overview", "transactions"];

export function NavigationShell({
  children,
  reviewCount,
}: {
  children: ReactNode;
  reviewCount: number;
}) {
  const { activePage, setActivePage, openManualModal, llmStatus } = useAppStore();
  const [moreOpen, setMoreOpen] = useState(false);

  const activeItem = NAV_ITEMS.find((i) => i.id === activePage);
  const isMoreActive = MORE_PAGES.includes(activePage);
  const showFab = FAB_PAGES.includes(activePage);

  function navigateTo(page: AppPage) {
    setActivePage(page);
    setMoreOpen(false);
  }

  function renderDesktopGroup(title: string, section: NavItem["section"]) {
    const items = NAV_ITEMS.filter((i) => i.section === section);
    return (
      <div className="space-y-1">
        <p className="px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          {title}
        </p>
        {items.map((item) => {
          const active = activePage === item.id;
          return (
            <button
              key={item.id}
              onClick={() => navigateTo(item.id)}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                active
                  ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30"
                  : "text-slate-400 hover:bg-slate-800/70 hover:text-slate-100"
              }`}
            >
              <span className="flex items-center gap-3">
                {item.icon}
                {item.label}
              </span>
              {item.id === "transactions" && reviewCount > 0 && (
                <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-300 tabular-nums">
                  {reviewCount}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:flex-col lg:border-r lg:border-slate-800/80 lg:bg-slate-900/50 lg:p-4">
        <div className="flex items-center gap-2.5 px-2 py-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-slate-50">LedgerLocal</h1>
            <p className="text-[11px] text-slate-400">Private · On-Device</p>
          </div>
        </div>

        <nav className="mt-6 flex-1 space-y-5 overflow-y-auto">
          {renderDesktopGroup("Money", "primary")}
          {renderDesktopGroup("Insights", "insights")}
          {renderDesktopGroup("Manage", "manage")}
        </nav>

        <div className="mt-4 rounded-xl border border-slate-800 bg-slate-900/80 p-3 text-xs">
          <div className="flex items-center gap-2 text-slate-200">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span className="font-medium">100% On-Device</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            {llmStatus === "ready"
              ? "Smart AI & rules active locally"
              : "Data stays in local browser storage"}
          </p>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-h-screen flex-1 flex-col pb-24 lg:pb-0">
        {/* Mobile Top Bar */}
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-800/80 bg-slate-950/90 px-4 py-3 backdrop-blur-md lg:hidden">
          <button
            onClick={() => navigateTo("dashboard")}
            className="flex items-center gap-2.5 text-left"
          >
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/25">
              <ShieldCheck className="h-4.5 w-4.5" />
            </div>
            <div>
              <span className="block text-sm font-bold leading-tight text-slate-50">LedgerLocal</span>
              <span className="block text-[11px] text-slate-400">
                {activeItem?.label ?? "Overview"}
              </span>
            </div>
          </button>

          <div className="flex items-center gap-2">
            {reviewCount > 0 && activePage !== "transactions" && (
              <button
                onClick={() => navigateTo("transactions")}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-200"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                {reviewCount} to review
              </button>
            )}
            <button
              onClick={() => navigateTo("settings")}
              aria-label="Open Settings"
              className={`flex h-9 w-9 items-center justify-center rounded-xl border transition ${
                activePage === "settings"
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
              }`}
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">{children}</main>
      </div>

      {/* Mobile "More" Bottom Sheet */}
      {moreOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end bg-slate-950/75 backdrop-blur-sm lg:hidden"
          onClick={() => setMoreOpen(false)}
        >
          <div
            className="w-full rounded-t-3xl border-t border-slate-800 bg-slate-900 p-5 pb-safe shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-50">More Tools</h3>
                <p className="text-xs text-slate-400">All data stays privately on your device</p>
              </div>
              <button
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-800 text-slate-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2">
              {NAV_ITEMS.filter((i) => MORE_PAGES.includes(i.id)).map((item) => {
                const active = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => navigateTo(item.id)}
                    className={`flex min-h-[56px] items-center gap-3.5 rounded-2xl border px-4 py-3 text-left transition ${
                      active
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
                        : "border-slate-800 bg-slate-950/70 text-slate-200 hover:bg-slate-800/80"
                    }`}
                  >
                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                        active ? "bg-emerald-500/20 text-emerald-300" : "bg-slate-800 text-slate-300"
                      }`}
                    >
                      {item.icon}
                    </div>
                    <div>
                      <p className="text-sm font-semibold">{item.label}</p>
                      {item.description && (
                        <p className="text-xs text-slate-400">{item.description}</p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Floating + button on dashboard, overview, and transactions */}
      {showFab && (
        <button
          type="button"
          onClick={openManualModal}
          aria-label="Add manual transaction"
          className="fixed bottom-20 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500 text-slate-950 shadow-xl shadow-emerald-500/30 transition hover:bg-emerald-400 active:scale-95 lg:bottom-6 lg:right-6"
        >
          <Plus className="h-6 w-6 stroke-[2.5]" />
        </button>
      )}

      {/* Mobile Bottom Nav */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-slate-800/90 bg-slate-950/95 px-2 py-1.5 pb-safe backdrop-blur-md lg:hidden">
        {(["dashboard", "overview", "import", "transactions"] as AppPage[]).map((pageId) => {
          const item = NAV_ITEMS.find((i) => i.id === pageId)!;
          const active = activePage === pageId;
          const isImport = pageId === "import";

          if (isImport) {
            return (
              <button
                key={pageId}
                onClick={() => navigateTo(pageId)}
                className="flex min-h-[48px] flex-col items-center justify-center gap-0.5 px-3 py-1"
              >
                <span
                  className={`flex h-9 w-12 items-center justify-center rounded-2xl transition ${
                    active
                      ? "bg-emerald-400 text-slate-950 shadow-lg shadow-emerald-500/25"
                      : "bg-emerald-500/90 text-slate-950 hover:bg-emerald-400"
                  }`}
                >
                  {item.icon}
                </span>
                <span className={`text-[10px] font-semibold ${active ? "text-emerald-300" : "text-slate-300"}`}>
                  {item.mobileLabel}
                </span>
              </button>
            );
          }

          return (
            <button
              key={pageId}
              onClick={() => navigateTo(pageId)}
              className={`relative flex min-h-[48px] min-w-[56px] flex-col items-center justify-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-medium transition ${
                active ? "text-emerald-400" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {item.icon}
              <span>{item.mobileLabel}</span>
              {pageId === "transactions" && reviewCount > 0 && (
                <span className="absolute right-1.5 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-400 px-1 text-[10px] font-bold text-slate-950 tabular-nums">
                  {reviewCount > 99 ? "99+" : reviewCount}
                </span>
              )}
            </button>
          );
        })}

        <button
          onClick={() => setMoreOpen((v) => !v)}
          className={`flex min-h-[48px] min-w-[56px] flex-col items-center justify-center gap-1 rounded-xl px-2.5 py-1 text-[11px] font-medium transition ${
            moreOpen || isMoreActive ? "text-emerald-400" : "text-slate-400 hover:text-slate-200"
          }`}
        >
          <MoreHorizontal className="h-4.5 w-4.5" />
          <span>More</span>
        </button>
      </nav>
    </div>
  );
}
