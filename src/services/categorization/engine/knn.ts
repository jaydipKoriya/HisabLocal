import { db, type ExpenseTrackerDB } from "../../../database/db";
import type { LabeledExample } from "../../../types";
import type { KnnNeighbor, KnnPrediction } from "./types";

const indexCache = new WeakMap<ExpenseTrackerDB, LabeledExample[]>();

export function invalidateIndex(database: ExpenseTrackerDB = db): void {
  indexCache.delete(database);
}

export async function loadIndex(database: ExpenseTrackerDB = db): Promise<LabeledExample[]> {
  const cached = indexCache.get(database);
  if (cached) return cached;
  const rows = await database.labeledExamples.toArray();
  indexCache.set(database, rows);
  return rows;
}

export function dotProduct(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += a[i] * b[i];
  }
  return sum;
}

/**
 * Pure kNN classifier over preloaded normalized vectors.
 * Uses k = 5 and vote weight = sim^8.
 * Empty index returns null.
 */
export function predictKnnFromExamples(
  queryVec: Float32Array,
  examples: LabeledExample[],
  k = 5
): KnnPrediction | null {
  if (examples.length === 0) return null;

  const scored: KnnNeighbor[] = examples.map((ex) => ({
    textKey: ex.textKey,
    vpa: ex.vpa,
    categoryId: ex.categoryId,
    sim: dotProduct(queryVec, ex.embedding),
  }));

  scored.sort((a, b) => b.sim - a.sim);
  const topK = scored.slice(0, Math.min(k, scored.length));
  if (topK.length === 0) return null;

  const categoryWeights = new Map<string, number>();
  let totalWeight = 0;

  for (const n of topK) {
    const clampedSim = Math.max(0, n.sim);
    const w = Math.pow(clampedSim, 8);
    if (w <= 0) continue;
    categoryWeights.set(n.categoryId, (categoryWeights.get(n.categoryId) ?? 0) + w);
    totalWeight += w;
  }

  if (totalWeight <= 0) {
    return {
      topCategoryId: topK[0].categoryId,
      score: 0,
      bestSim: topK[0].sim,
      neighbors: topK,
    };
  }

  const ranked = Array.from(categoryWeights.entries()).sort((a, b) => b[1] - a[1]);
  const [topCategoryId, topWeight] = ranked[0];
  const runnerUpCategoryId = ranked[1]?.[0];

  return {
    topCategoryId,
    runnerUpCategoryId,
    score: topWeight / totalWeight,
    bestSim: topK[0].sim,
    neighbors: topK,
  };
}

export async function predictKnn(
  queryVec: Float32Array,
  database: ExpenseTrackerDB = db,
  k = 5
): Promise<KnnPrediction | null> {
  const examples = await loadIndex(database);
  return predictKnnFromExamples(queryVec, examples, k);
}
