import type { ReactNode } from "react";

interface StatCardProps {
  label: string;
  value: string;
  sublabel?: string;
  icon: ReactNode;
  accent?: "emerald" | "rose" | "sky" | "amber" | "slate";
}

const ACCENT_CLASSES: Record<NonNullable<StatCardProps["accent"]>, string> = {
  emerald: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
  rose: "bg-rose-500/10 text-rose-400 border-rose-500/20",
  sky: "bg-sky-500/10 text-sky-400 border-sky-500/20",
  amber: "bg-amber-500/10 text-amber-400 border-amber-500/20",
  slate: "bg-slate-800/70 text-slate-300 border-slate-700/60",
};

export function StatCard({ label, value, sublabel, icon, accent = "slate" }: StatCardProps) {
  return (
    <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 backdrop-blur-sm transition hover:border-slate-700/80">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-slate-400">{label}</p>
          <p className="mt-1 text-xl font-bold tracking-tight text-slate-50 tabular-nums sm:text-2xl">
            {value}
          </p>
          {sublabel && <p className="mt-1 truncate text-xs text-slate-400">{sublabel}</p>}
        </div>
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${ACCENT_CLASSES[accent]}`}
        >
          {icon}
        </div>
      </div>
    </div>
  );
}
