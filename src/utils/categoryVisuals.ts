import type { ComponentType } from "react";
import {
  ArrowLeftRight,
  Briefcase,
  Car,
  CircleDot,
  Film,
  GraduationCap,
  HeartPulse,
  HelpCircle,
  Home,
  Landmark,
  Laptop,
  Percent,
  Plane,
  RotateCcw,
  ShoppingBag,
  ShoppingBasket,
  TrendingUp,
  Utensils,
  Wallet,
  Zap,
} from "lucide-react";

export interface CategoryVisual {
  Icon: ComponentType<{ className?: string }>;
  badgeClass: string;
  dotClass: string;
  shortLabel: string;
}

const VISUAL_BY_CATEGORY_ID: Record<string, CategoryVisual> = {
  food: {
    Icon: Utensils,
    badgeClass: "bg-amber-500/15 text-amber-300 border-amber-500/25",
    dotClass: "bg-amber-400",
    shortLabel: "Food",
  },
  groceries: {
    Icon: ShoppingBasket,
    badgeClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/25",
    dotClass: "bg-emerald-400",
    shortLabel: "Groceries",
  },
  shopping: {
    Icon: ShoppingBag,
    badgeClass: "bg-purple-500/15 text-purple-300 border-purple-500/25",
    dotClass: "bg-purple-400",
    shortLabel: "Shopping",
  },
  transport: {
    Icon: Car,
    badgeClass: "bg-sky-500/15 text-sky-300 border-sky-500/25",
    dotClass: "bg-sky-400",
    shortLabel: "Transport",
  },
  utilities: {
    Icon: Zap,
    badgeClass: "bg-yellow-500/15 text-yellow-300 border-yellow-500/25",
    dotClass: "bg-yellow-400",
    shortLabel: "Utilities",
  },
  entertainment: {
    Icon: Film,
    badgeClass: "bg-pink-500/15 text-pink-300 border-pink-500/25",
    dotClass: "bg-pink-400",
    shortLabel: "Fun",
  },
  healthcare: {
    Icon: HeartPulse,
    badgeClass: "bg-rose-500/15 text-rose-300 border-rose-500/25",
    dotClass: "bg-rose-400",
    shortLabel: "Health",
  },
  education: {
    Icon: GraduationCap,
    badgeClass: "bg-indigo-500/15 text-indigo-300 border-indigo-500/25",
    dotClass: "bg-indigo-400",
    shortLabel: "Education",
  },
  travel: {
    Icon: Plane,
    badgeClass: "bg-cyan-500/15 text-cyan-300 border-cyan-500/25",
    dotClass: "bg-cyan-400",
    shortLabel: "Travel",
  },
  rent: {
    Icon: Home,
    badgeClass: "bg-orange-500/15 text-orange-300 border-orange-500/25",
    dotClass: "bg-orange-400",
    shortLabel: "Rent",
  },
  investments: {
    Icon: TrendingUp,
    badgeClass: "bg-teal-500/15 text-teal-300 border-teal-500/25",
    dotClass: "bg-teal-400",
    shortLabel: "Invest",
  },
  financial_charges: {
    Icon: Percent,
    badgeClass: "bg-slate-500/20 text-slate-300 border-slate-500/30",
    dotClass: "bg-slate-400",
    shortLabel: "Fees",
  },
  uncategorized: {
    Icon: HelpCircle,
    badgeClass: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    dotClass: "bg-amber-400",
    shortLabel: "Uncat",
  },
  personal_transfer: {
    Icon: ArrowLeftRight,
    badgeClass: "bg-sky-500/15 text-sky-300 border-sky-500/25",
    dotClass: "bg-sky-400",
    shortLabel: "Transfer",
  },
  salary: {
    Icon: Briefcase,
    badgeClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/25",
    dotClass: "bg-emerald-400",
    shortLabel: "Salary",
  },
  freelance: {
    Icon: Laptop,
    badgeClass: "bg-teal-500/15 text-teal-300 border-teal-500/25",
    dotClass: "bg-teal-400",
    shortLabel: "Freelance",
  },
  interest: {
    Icon: Landmark,
    badgeClass: "bg-sky-500/15 text-sky-300 border-sky-500/25",
    dotClass: "bg-sky-400",
    shortLabel: "Interest",
  },
  refund: {
    Icon: RotateCcw,
    badgeClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/25",
    dotClass: "bg-emerald-400",
    shortLabel: "Refund",
  },
  other_income: {
    Icon: Wallet,
    badgeClass: "bg-emerald-500/15 text-emerald-300 border-emerald-500/25",
    dotClass: "bg-emerald-400",
    shortLabel: "Income",
  },
};

const DEFAULT_VISUAL: CategoryVisual = {
  Icon: CircleDot,
  badgeClass: "bg-slate-800/90 text-slate-300 border-slate-700/70",
  dotClass: "bg-slate-400",
  shortLabel: "Other",
};

export function getCategoryVisual(categoryId?: string): CategoryVisual {
  if (!categoryId) return DEFAULT_VISUAL;
  return VISUAL_BY_CATEGORY_ID[categoryId] ?? DEFAULT_VISUAL;
}
