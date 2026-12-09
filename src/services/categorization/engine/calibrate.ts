import Papa from "papaparse";
import { db, type ExpenseTrackerDB } from "../../../database/db";
import { settingsRepo } from "../../../database/repositories";
import { embedTexts } from "../../ai/embeddingClient";
import { loadIndex, predictKnnFromExamples } from "./knn";

export interface CalibrationRow {
  text: string;
  truth: string;
}

export interface ThresholdSweepPoint {
  threshold: number;
  total: number;
  autoAccepted: number;
  correct: number;
  coverage: number; // 0..1
  precision: number; // 0..1
}

export interface CalibrationResult {
  points: ThresholdSweepPoint[];
  recommendedThreshold: number | null;
  totalRows: number;
}

export function parseLabeledCalibrationCSV(csvText: string): CalibrationRow[] {
  const parsed = Papa.parse<Record<string, string>>(csvText, {
    header: true,
    skipEmptyLines: true,
  });

  const rows: CalibrationRow[] = [];
  for (const r of parsed.data) {
    const text = (r.text ?? r.Text ?? r.narration ?? r.payee ?? "").trim();
    const truth = (r.truth ?? r.Truth ?? r.category ?? r.categoryId ?? "").trim();
    if (text && truth) {
      rows.push({ text, truth });
    }
  }
  return rows;
}

/**
 * Pure threshold sweep from 0.50 to 0.95 over precomputed kNN predictions on held-out labeled rows.
 */
export function runThresholdSweepFromPredictions(
  predictions: Array<{ truth: string; predicted?: string; score: number; bestSim: number }>,
  minBestSim = 0.82
): CalibrationResult {
  const points: ThresholdSweepPoint[] = [];
  let recommendedThreshold: number | null = null;

  for (let t = 50; t <= 95; t += 5) {
    const threshold = t / 100;
    let autoAccepted = 0;
    let correct = 0;

    for (const p of predictions) {
      if (p.predicted && p.score >= threshold && p.bestSim >= Math.min(threshold, minBestSim)) {
        autoAccepted++;
        if (p.predicted.toLowerCase() === p.truth.toLowerCase()) {
          correct++;
        }
      }
    }

    const total = predictions.length;
    const coverage = total > 0 ? autoAccepted / total : 0;
    const precision = autoAccepted > 0 ? correct / autoAccepted : 0;

    points.push({
      threshold,
      total,
      autoAccepted,
      correct,
      coverage,
      precision,
    });

    if (recommendedThreshold === null && autoAccepted > 0 && precision >= 0.97) {
      recommendedThreshold = threshold;
    }
  }

  return {
    points,
    recommendedThreshold,
    totalRows: predictions.length,
  };
}

/**
 * Loads held-out labeled CSV (`text, truth`), excludes any row already in the index,
 * embeds them, and sweeps thresholds 0.50..0.95.
 */
export async function calibrateThresholdsOnCSV(
  csvText: string,
  database: ExpenseTrackerDB = db
): Promise<CalibrationResult> {
  const rows = parseLabeledCalibrationCSV(csvText);
  if (rows.length === 0) {
    throw new Error("CSV must have 'text' and 'truth' columns with at least 1 row.");
  }

  const [indexExamples, thresholds] = await Promise.all([
    loadIndex(database),
    settingsRepo.getRouterThresholds(database),
  ]);

  const indexKeys = new Set(indexExamples.map((e) => e.textKey.toLowerCase()));
  const heldOut = rows.filter((r) => !indexKeys.has(r.text.toLowerCase()));
  if (heldOut.length === 0) {
    throw new Error("All CSV rows are already present in labeledExamples. Provide held-out test rows.");
  }

  const vectors = await embedTexts(heldOut.map((r) => r.text.toLowerCase()));
  if (!vectors) {
    throw new Error("Embedding service unavailable. Initialize embeddings before running calibration.");
  }

  const predictions = heldOut.map((row, idx) => {
    const vec = vectors[idx];
    const knn = vec ? predictKnnFromExamples(vec, indexExamples, 5) : null;
    return {
      truth: row.truth,
      predicted: knn?.topCategoryId,
      score: knn?.score ?? 0,
      bestSim: knn?.bestSim ?? 0,
    };
  });

  return runThresholdSweepFromPredictions(predictions, thresholds.knnAutoSim);
}
