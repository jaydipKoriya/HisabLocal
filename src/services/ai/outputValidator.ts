import { z } from "zod";

export const ALLOWED_LLM_CATEGORIES = [
  "Food & Dining",
  "Groceries",
  "Shopping",
  "Transport",
  "Bills & Utilities",
  "Entertainment",
  "Healthcare",
  "Education",
  "Travel",
  "Rent",
  "Financial Charges",
  "Salary",
  "Freelance",
  "Interest",
  "Refund",
  "Other Income",
  "Other",
] as const;

export const LLMClassificationItemSchema = z.object({
  index: z.number().int().min(0).optional(),
  merchant: z.string().min(1).max(80).default("Unknown"),
  category: z.string().min(1).max(50).default("Other"),
  type: z.enum(["expense", "income", "transfer", "refund"]).optional().default("expense"),
  confidence: z.number().min(0).max(1),
  reason: z.string().max(160).optional(),
});

export type LLMClassificationItem = z.infer<typeof LLMClassificationItemSchema>;

export const LLMBatchResponseSchema = z.union([
  z.object({
    items: z.array(LLMClassificationItemSchema),
  }),
  z.array(LLMClassificationItemSchema),
  LLMClassificationItemSchema,
]);

/**
 * Extracts and validates JSON from potentially markdown-fenced LLM output.
 */
export function parseAndValidateLLMResponse(
  rawText: string,
  expectedCount: number
): (LLMClassificationItem | null)[] {
  const empty = Array.from({ length: expectedCount }, () => null);
  if (!rawText || typeof rawText !== "string") return empty;

  // Strip ```json ... ``` fences if present
  const cleaned = rawText
    .replace(/```json\s*/gi, "")
    .replace(/```/g, "")
    .trim();

  // Extract first JSON object or array
  const jsonMatch = cleaned.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
  if (!jsonMatch) return empty;

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(jsonMatch[1]);
  } catch {
    return empty;
  }

  const validation = LLMBatchResponseSchema.safeParse(parsedJson);
  if (!validation.success) {
    return empty;
  }

  const data = validation.data;
  const list: LLMClassificationItem[] = Array.isArray(data)
    ? data
    : "items" in data
      ? data.items
      : [data];

  const results: (LLMClassificationItem | null)[] = Array.from({ length: expectedCount }, () => null);
  list.forEach((item, idx) => {
    const targetIdx = item.index !== undefined && item.index < expectedCount ? item.index : idx;
    if (targetIdx >= 0 && targetIdx < expectedCount) {
      results[targetIdx] = item;
    }
  });

  return results;
}
