import type { AmbiguityReason } from "../../../types";

export interface TxInput {
  payeeName: string;
  vpa?: string;
  note?: string;
  description: string;
  /** Integer paise */
  amount: number;
  direction: "debit" | "credit";
  recurrenceHint?: string;
}

export type DecisionSource = "rule" | "knn" | "llm" | "none";

export interface Decision {
  categoryId?: string;
  source: DecisionSource;
  /** 0..1 (from rules=1, kNN vote share, or token logprobs — never LLM self-reported) */
  confidence: number;
  status: "auto" | "review";
  /** Best guess shown in the review UI */
  suggestion?: string;
  /** Up to 2 candidate category IDs for one-tap chips */
  alternatives?: string[];
  /** Diagnostic reason why this payee remained ambiguous */
  ambiguityReason?: AmbiguityReason;
  isPersonalTransfer?: boolean;
  ruleId?: string;
}

export interface KnnNeighbor {
  textKey: string;
  vpa?: string;
  categoryId: string;
  sim: number;
}

export interface KnnPrediction {
  topCategoryId: string;
  runnerUpCategoryId?: string;
  /** Vote share 0..1 of topCategoryId using sim^8 weights */
  score: number;
  /** Highest cosine similarity among k=5 neighbors */
  bestSim: number;
  neighbors: KnnNeighbor[];
}
