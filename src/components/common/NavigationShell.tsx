import type { ReactNode } from "react";
import {
  ArrowLeftRight,
  BarChart3,
  Bot,
  Cpu,
  CreditCard,
  LayoutDashboard,
  PiggyBank,
  Settings,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { useAppStore, type AppPage } from "../../stores/appStore";

interface NavItem {
  id: AppPage;
  label: string;
  icon: ReactNode;
  primaryMobile?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard className="h-4 w-4" />, primaryMobile: true },
  { id: "transactions", label: "Transactions", icon: <ArrowLeftRight className="h-4 w-4" />, primaryMobile: true },
  { id: "import", label: "Import", icon: <Upload className="h-4 w-4" />, primaryMobile: true },
  { id: "analytics", label: "Analytics", icon: <BarChart3 className="h-4 w-4" />, primaryMobile: true },
  { id: "assistant", label: "AI Assistant", icon: <Bot className="h-4 w-4" />, primaryMobile: true },
  { id: "budgets", label: "Budgets", icon: <PiggyBank className="h-4 w-4" /> },
  { id: "accounts", label: "Accounts", icon: <CreditCard className="h-4 w-4" /> },
  { id: "settings", label: "Settings", icon: <Settings className="h-4 w-4" /> },
];

export function NavigationShell({
  children,
  reviewCount,
}: {
  children: ReactNode;
  reviewCount: number;
}) {
  const { activePage, setActivePage, llmStatus } = useAppStore();

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:border-r lg:border-slate-800/80 lg:bg-slate-900/50 lg:p-4">
        <div className="flex items-center gap-2.5 px-2 py-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400 ring-1 ring-emerald-500/30">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight text-slate-50">LedgerLocal</h1>
            <p className="text-[11px] text-slate-400">Zero-Cloud · WebGPU AI</p>
          </div>
        </div>

        <nav className="mt-6 flex-1 space-y-1">
          {NAV_ITEMS.map((item) => {
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActivePage(item.id)}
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
                  <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                    {reviewCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="mt-4 rounded-xl border border-slate-800 bg-slate-900/80 p-3 text-xs">
          <div className="flex items-center gap-2 text-slate-300">
            <Cpu className="h-3.5 w-3.5 text-emerald-400" />
            <span className="font-medium">On-Device Engine</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            {llmStatus === "ready"
              ? "Qwen2.5-0.5B ready on WebGPU"
              : "Rules engine active · Local IndexedDB"}
          </p>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex min-h-screen flex-1 flex-col pb-20 lg:pb-0">
        {/* Mobile Top Bar */}
        <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-800/80 bg-slate-950/90 px-4 py-3 backdrop-blur-md lg:hidden">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-400" />
            <span className="text-sm font-bold text-slate-50">LedgerLocal</span>
          </div>
          <div className="flex items-center gap-1.5">
            {(["budgets", "accounts", "settings"] as AppPage[]).map((p) => (
              <button
                key={p}
                onClick={() => setActivePage(p)}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium capitalize ${
                  activePage === p
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "text-slate-400 hover:bg-slate-800"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">{children}</main>
      </div>

      {/* Mobile Bottom Nav */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-slate-800 bg-slate-950/95 px-2 py-2 backdrop-blur-md lg:hidden">
        {NAV_ITEMS.filter((i) => i.primaryMobile).map((item) => {
          const active = activePage === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActivePage(item.id)}
              className={`relative flex flex-col items-center gap-1 rounded-xl px-3 py-1.5 text-[11px] font-medium ${
                active ? "text-emerald-400" : "text-slate-400"
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.id === "transactions" && reviewCount > 0 && (
                <span className="absolute right-1 top-0.5 h-2 w-2 rounded-full bg-amber-400" />
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
