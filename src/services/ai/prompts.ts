import type { ClassifiedTransaction } from "../../types";
import { paiseToRupees } from "../../utils/currency";

export const WEBLLM_MODEL_CONFIG = {
  modelId: "Qwen2.5-0.5B-Instruct-q4f16_1-MLC",
  contextWindowSize: 2048,
  maxTokens: 150,
  temperature: 0.1,
  maxTransactionsPerRequest: 5,
} as const;

export const CLASSIFICATION_SYSTEM_PROMPT = `You are a financial transaction classifier. Return valid JSON only. No prose.
Available categories:
Food & Dining, Groceries, Shopping, Transport, Bills & Utilities, Entertainment, Healthcare, Education, Travel, Rent, Financial Charges, Salary, Freelance, Interest, Refund, Other Income, Other.
Rules:
1. Do not invent merchant names; use "Unknown" if unclear.
2. Use "Other" if category is uncertain.
3. confidence must be between 0 and 1.
Output schema: {"items":[{"index":0,"merchant":"...","category":"...","confidence":0.85,"reason":"..."}]}`;

export function buildBatchClassificationPrompt(transactions: ClassifiedTransaction[]): string {
  const lines = transactions.slice(0, WEBLLM_MODEL_CONFIG.maxTransactionsPerRequest).map((tx, idx) => {
    const rupees = paiseToRupees(tx.amount).toFixed(2);
    const direction = tx.type === "credit" ? "Credit" : "Debit";
    return `${idx}. Desc: ${tx.normalizedDescription || tx.description} | Amt: ${rupees} INR | Dir: ${direction}`;
  });

  return `Classify these ${lines.length} transactions:\n${lines.join("\n")}\nJSON only:`;
}

export function buildAssistantNarrativePrompt(question: string, calculatedJson: string): string {
  return `Answer the user's question concisely in Indian Rupees (₹) using ONLY the verified JSON data below. Do not recalculate or invent numbers.
Question: ${question}
Verified Data: ${calculatedJson}
Response:`;
}
