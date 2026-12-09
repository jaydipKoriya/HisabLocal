/**
 * All financial amounts are stored in integer paise (1 INR = 100 paise).
 * Never store floating-point rupees in IndexedDB or calculations.
 */

export function rupeesToPaise(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return 0;
    return Math.round(value * 100);
  }
  const cleaned = String(value)
    .replace(/[₹,\s]/g, "")
    .replace(/^(INR|RS\.?)/i, "")
    .replace(/(CR|DR)\.?$/i, "")
    .trim();

  if (!cleaned || cleaned === "-" || cleaned === "--") return 0;

  // Handle parentheses negative like (450.00)
  const parenMatch = cleaned.match(/^\((.+)\)$/);
  const numericStr = parenMatch ? `-${parenMatch[1]}` : cleaned;

  const match = numericStr.match(/^(-?)(\d+)(?:\.(\d+))?$/);
  if (!match) {
    const parsed = Number.parseFloat(numericStr);
    return Number.isFinite(parsed) ? Math.round(parsed * 100) : 0;
  }

  const sign = match[1] === "-" ? -1 : 1;
  const whole = Number.parseInt(match[2], 10);
  const fracRaw = (match[3] ?? "").padEnd(2, "0").slice(0, 2);
  const frac = Number.parseInt(fracRaw, 10);
  return sign * (whole * 100 + frac);
}

export function paiseToRupees(paise: number): number {
  return paise / 100;
}

const inrFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const inrCompactFormatter = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

export function formatINR(paise: number, compact = false): string {
  const rupees = paise / 100;
  if (compact && Number.isInteger(rupees)) {
    return inrCompactFormatter.format(rupees);
  }
  return inrFormatter.format(rupees);
}
