export const CONFIDENCE_THRESHOLDS = {
  AUTO_CATEGORIZE: 0.9,
  REVIEW_MIN: 0.7,
} as const;

export function evaluateConfidence(confidence: number): {
  shouldAssignCategory: boolean;
  needsReview: boolean;
} {
  if (confidence >= CONFIDENCE_THRESHOLDS.AUTO_CATEGORIZE) {
    return { shouldAssignCategory: true, needsReview: false };
  }
  if (confidence >= CONFIDENCE_THRESHOLDS.REVIEW_MIN) {
    return { shouldAssignCategory: true, needsReview: true };
  }
  return { shouldAssignCategory: false, needsReview: true };
}
