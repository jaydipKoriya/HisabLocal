import { Check } from "lucide-react";
import type { Category } from "../../types";
import { getCategoryVisual } from "../../utils/categoryVisuals";

interface CategoryBadgeProps {
  categoryId?: string;
  label?: string;
  size?: "sm" | "md";
}

export function CategoryBadge({ categoryId, label, size = "sm" }: CategoryBadgeProps) {
  const { Icon, badgeClass } = getCategoryVisual(categoryId);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-lg border font-medium ${badgeClass} ${
        size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs"
      }`}
    >
      <Icon className={size === "sm" ? "h-3 w-3 shrink-0" : "h-3.5 w-3.5 shrink-0"} />
      <span className="truncate">{label ?? categoryId ?? "Other"}</span>
    </span>
  );
}

interface CategoryIconBoxProps {
  categoryId?: string;
  size?: "sm" | "md";
}

export function CategoryIconBox({ categoryId, size = "md" }: CategoryIconBoxProps) {
  const { Icon, badgeClass } = getCategoryVisual(categoryId);
  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-xl border ${badgeClass} ${
        size === "sm" ? "h-8 w-8" : "h-10 w-10"
      }`}
    >
      <Icon className={size === "sm" ? "h-4 w-4" : "h-4.5 w-4.5"} />
    </div>
  );
}

interface CategoryPickerGridProps {
  categories: Category[];
  selectedId: string;
  onSelect: (categoryId: string) => void;
  filterType?: "all" | "expense" | "income";
}

export function CategoryPickerGrid({
  categories,
  selectedId,
  onSelect,
  filterType = "all",
}: CategoryPickerGridProps) {
  const visible = (
    filterType === "all" ? categories : categories.filter((c) => c.type === filterType)
  ).filter((c) => !c.isSystem);

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {visible.map((cat) => {
        const { Icon, badgeClass } = getCategoryVisual(cat.id);
        const active = cat.id === selectedId;
        return (
          <button
            key={cat.id}
            type="button"
            onClick={() => onSelect(cat.id)}
            className={`flex min-h-[44px] items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-medium transition ${
              active
                ? "border-emerald-400 bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-400/40"
                : "border-slate-800 bg-slate-950/70 text-slate-300 hover:border-slate-700 hover:bg-slate-900"
            }`}
          >
            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${badgeClass}`}
            >
              <Icon className="h-3.5 w-3.5" />
            </span>
            <span className="flex-1 truncate">{cat.name}</span>
            {active && <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />}
          </button>
        );
      })}
    </div>
  );
}
