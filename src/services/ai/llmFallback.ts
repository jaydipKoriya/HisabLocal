import { z } from "zod";
import type { Category } from "../../types";
import type { KnnNeighbor, TxInput } from "../categorization/engine/types";
import { paiseToRupees } from "../../utils/currency";
import { getActiveEngineForFallback, isLLMReady } from "./llmEngine";

export interface LlmFallbackResult {
  categoryId: string;
  /** Mean token probability derived from logprobs (0..1), never self-reported */
  prob: number;
}

type CustomLlmFallback = (params: {
  tx: TxInput;
  neighbors: KnnNeighbor[];
  categories: Category[];
}) => Promise<LlmFallbackResult | null>;

let customFallbackForTests: CustomLlmFallback | null = null;

export function setCustomLlmFallbackForTests(fn: CustomLlmFallback | null): void {
  customFallbackForTests = fn;
}

export function isLlmFallbackAvailable(): boolean {
  return customFallbackForTests !== null || isLLMReady();
}

function computeMeanTokenProb(logprobsContent?: Array<{ logprob?: number }> | null): number {
  if (!logprobsContent || logprobsContent.length === 0) return 0;
  let sumProb = 0;
  let count = 0;
  for (const tok of logprobsContent) {
    if (typeof tok.logprob === "number" && Number.isFinite(tok.logprob)) {
      sumProb += Math.min(1, Math.max(0, Math.exp(tok.logprob)));
      count++;
    }
  }
  return count > 0 ? sumProb / count : 0;
}

/**
 * Layer 7: Single-transaction LLM fallback with 5 retrieved kNN examples,
 * JSON schema category enum constraint, Zod validation, logprob confidence, and 20s abort timeout.
 */
export async function classifySingleWithLlmFallback(params: {
  tx: TxInput;
  neighbors: KnnNeighbor[];
  categories: Category[];
  timeoutMs?: number;
}): Promise<LlmFallbackResult | null> {
  if (customFallbackForTests) {
    try {
      return await customFallbackForTests({
        tx: params.tx,
        neighbors: params.neighbors,
        categories: params.categories,
      });
    } catch {
      return null;
    }
  }

  const engine = getActiveEngineForFallback();
  if (!engine || !isLLMReady()) {
    return null;
  }

  const validIds = params.categories
    .filter((c) => (params.tx.direction === "credit" ? c.type === "income" || c.id === "other" : c.type === "expense"))
    .map((c) => c.id);

  if (validIds.length === 0) return null;

  const categoryLines = params.categories
    .filter((c) => validIds.includes(c.id))
    .map((c) => `- ${c.id}: ${c.hint ?? c.name}`)
    .join("\n");

  const neighborLines =
    params.neighbors.length > 0
      ? params.neighbors
          .slice(0, 5)
          .map((n) => `- "${n.textKey}" -> ${n.categoryId}`)
          .join("\n")
      : "- (none)";

  const rupees = paiseToRupees(params.tx.amount).toFixed(2);
  const prompt = [
    "Categories:",
    categoryLines,
    "",
    "Already categorized similar examples:",
    neighborLines,
    "",
    "Transaction to classify:",
    `Payee: ${params.tx.payeeName}`,
    params.tx.note ? `Note: ${params.tx.note}` : null,
    params.tx.recurrenceHint ? `Recurrence: ${params.tx.recurrenceHint}` : null,
    `Amount: Rs ${rupees} (${params.tx.direction})`,
    "",
    'Return JSON only: {"category":"<valid_category_id>"}',
  ]
    .filter((l) => l !== null)
    .join("\n");

  const jsonSchema = JSON.stringify({
    type: "object",
    properties: {
      category: {
        type: "string",
        enum: validIds,
      },
    },
    required: ["category"],
    additionalProperties: false,
  });

  const OutputSchema = z.object({
    category: z.string().refine((v) => validIds.includes(v), {
      message: "Invalid category id",
    }),
  });

  const controller = new AbortController();
  const timeoutMs = params.timeoutMs ?? 20000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await Promise.race([
      engine.chat.completions.create({
        messages: [
          {
            role: "system",
            content: "You classify Indian bank transactions into one exact category id. JSON only.",
          },
          { role: "user", content: prompt },
        ],
        temperature: 0.1,
        max_tokens: 100,
        logprobs: true,
        response_format: {
          type: "json_object",
          schema: jsonSchema,
        },
      }),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener("abort", () => reject(new Error("LLM timeout")));
      }),
    ]);

    const raw = response.choices[0]?.message?.content ?? "";
    const cleaned = raw.replace(/```json\s*/gi, "").replace(/```/g, "").trim();
    const parsedJson = JSON.parse(cleaned);
    const validated = OutputSchema.safeParse(parsedJson);
    if (!validated.success) {
      return null;
    }

    const cat = validated.data.category;
    if (cat === "other") {
      return null;
    }

    const tokenLogprobs = response.choices[0]?.logprobs?.content;
    const prob = computeMeanTokenProb(tokenLogprobs);

    return {
      categoryId: cat,
      prob,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
