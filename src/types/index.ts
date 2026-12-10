export type AccountType = "savings" | "current" | "credit_card" | "cash" | "other";

export interface BankAccount {
  id: string;
  bankName: string;
  accountName: string;
  /** Masked last 4 digits only. Never store full account numbers, PINs, or passwords. */
  accountNumberLast4?: string;
  accountType: AccountType;
  currency: "INR";
  isActive: boolean;
  createdAt: number;
}

export type ImportFileType = "csv" | "xlsx" | "pdf";
export type ImportStatus = "pending" | "processing" | "completed" | "failed";

export interface ImportBatch {
  id: string;
  accountId: string;
  fileName: string;
  fileType: ImportFileType;
  fileHash: string;
  statementFrom?: number;
  statementTo?: number;
  totalRows: number;
  importedRows: number;
  duplicateRows: number;
  failedRows: number;
  status: ImportStatus;
  createdAt: number;
}

export type TransactionType = "debit" | "credit" | "transfer" | "refund";
export type PaymentMode = "UPI" | "IMPS" | "NEFT" | "RTGS" | "CARD" | "ATM" | "CASH" | "OTHER";
export type ClassificationSource = "rule" | "knn" | "llm" | "mcc" | "manual" | "unknown";
export type AmbiguityReason =
  | "person_payment"
  | "generic_gateway"
  | "multi_purpose_merchant"
  | "truncated_name"
  | "layer_disagreement"
  | "overlapping_categories"
  | "unseen_merchant";

/**
 * Core Transaction entity.
 * All monetary values (amount, balanceAfterTransaction) are stored as integer paise (1 INR = 100 paise).
 */
export interface Transaction {
  id: string;
  accountId: string;
  importBatchId?: string;
  transactionDate: number;
  description: string;
  merchantName?: string;
  payeeName?: string;
  vpa?: string;
  note?: string;
  payeeKey?: string;
  isP2P?: boolean;
  /** Integer paise (e.g., ₹450 = 45000) */
  amount: number;
  type: TransactionType;
  categoryId?: string;
  paymentMode?: PaymentMode;
  referenceNumber?: string;
  /** Integer paise */
  balanceAfterTransaction?: number;
  isTransfer: boolean;
  isDuplicate: boolean;
  classificationSource?: ClassificationSource;
  confidence?: number;
  suggestion?: string;
  alternatives?: string[];
  ambiguityReason?: AmbiguityReason;
  needsReview?: boolean;
  fingerprintHash?: string;
  mcc?: string;
  linkedTransactionId?: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Category {
  id: string;
  name: string;
  type: "expense" | "income";
  hint?: string;
  parentId?: string;
  icon?: string;
  isDefault: boolean;
}

export type MerchantMatchType = "exact" | "contains" | "regex";
export type MerchantRuleSource = "default" | "user_correction";

export interface MerchantRule {
  id: string;
  vpa?: string;
  merchantPattern: string;
  merchantName: string;
  categoryId: string;
  matchType: MerchantMatchType;
  priority: number;
  source: MerchantRuleSource;
  createdAt: number;
}

export interface Budget {
  id: string;
  categoryId: string;
  /** Format: YYYY-MM */
  month: string;
  /** Integer paise */
  amount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ClassificationLog {
  id: string;
  transactionId: string;
  method: "rule" | "knn" | "llm" | "mcc" | "manual";
  predictedCategoryId?: string;
  finalCategoryId?: string;
  confidence?: number;
  wasCorrected: boolean;
  createdAt: number;
}

export interface LabeledExample {
  id?: number;
  textKey: string;
  vpa?: string;
  categoryId: string;
  embedding: Float32Array;
  source: "seed" | "rule" | "user_correction";
  updatedAt: number;
}

export interface RouterThresholds {
  knnAutoScore: number;
  knnAutoSim: number;
  knnSuggest: number;
  llmMinProb: number;
  llmModelId: string;
}

export interface SettingRecord {
  key: string;
  value: unknown;
  updatedAt: number;
}

export interface ColumnMapping {
  date: string;
  description: string;
  debit?: string;
  credit?: string;
  /** Optional single amount column with Dr/Cr indicator or signed number */
  amount?: string;
  typeColumn?: string;
  balance?: string;
  referenceNumber?: string;
  mcc?: string;
}

export interface ImportProfile {
  id: string;
  bankName: string;
  headersSignature: string;
  mapping: ColumnMapping;
  createdAt: number;
}

// --- Pipeline Intermediate Types ---

export interface RawTransaction {
  date: string;
  description: string;
  /** Rupees or numeric raw string converted to number before normalization, or integer paise */
  debit?: number;
  credit?: number;
  balance?: number;
  referenceNumber?: string;
  mcc?: string;
  rowIndex?: number;
}

export interface NormalizedTransaction {
  tempId: string;
  accountId: string;
  transactionDate: number;
  rawDate: string;
  description: string;
  normalizedDescription: string;
  merchantName?: string;
  payeeName?: string;
  vpa?: string;
  note?: string;
  payeeKey?: string;
  isP2P?: boolean;
  /** Integer paise */
  amount: number;
  type: TransactionType;
  paymentMode: PaymentMode;
  referenceNumber?: string;
  /** Integer paise */
  balanceAfterTransaction?: number;
  mcc?: string;
  fingerprintHash: string;
  isTransfer: boolean;
  isDuplicate: boolean;
  duplicateReason?: string;
  /** User can override to keep genuinely separate identical transactions */
  forceKeep?: boolean;
  linkedTransactionId?: string;
}

export interface ClassifiedTransaction extends NormalizedTransaction {
  categoryId: string;
  classificationSource: ClassificationSource;
  confidence: number;
  suggestion?: string;
  alternatives?: string[];
  ambiguityReason?: AmbiguityReason;
  needsReview: boolean;
  ruleId?: string;
  llmReason?: string;
}

export interface DuplicateResult {
  transactions: NormalizedTransaction[];
  duplicateCount: number;
  uniqueCount: number;
}

export interface ImportPreview {
  accountId: string;
  fileName: string;
  fileType: ImportFileType;
  fileHash: string;
  previousBatchWarning?: ImportBatch;
  detectedBank?: string;
  headers: string[];
  mapping: ColumnMapping;
  rawRows: Record<string, unknown>[];
  totalRows: number;
  failedRows: number;
  transactions: ClassifiedTransaction[];
  duplicateCount: number;
  transferCount: number;
  refundCount: number;
  unknownCount: number;
  totalDebitPaise: number;
  totalCreditPaise: number;
  categoryDistribution: Record<string, { count: number; totalPaise: number }>;
  statementFrom?: number;
  statementTo?: number;
  logs?: string[];
}

export interface ImportResult {
  batch: ImportBatch;
  importedCount: number;
  duplicateSkippedCount: number;
  transferCount: number;
  refundCount: number;
}

export interface ExpenseEngine {
  importStatement(file: File, accountId: string, overrideMapping?: ColumnMapping): Promise<ImportPreview>;
  normalizeTransactions(transactions: RawTransaction[], accountId: string): Promise<NormalizedTransaction[]>;
  detectDuplicates(transactions: NormalizedTransaction[], accountId: string): Promise<DuplicateResult>;
  categorizeTransactions(
    transactions: NormalizedTransaction[],
    options?: { useLLM?: boolean }
  ): Promise<ClassifiedTransaction[]>;
  commitImport(preview: ImportPreview): Promise<ImportResult>;
}
