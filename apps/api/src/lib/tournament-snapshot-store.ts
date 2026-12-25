import { eq } from "drizzle-orm";
import { db, tournamentEngineSnapshots } from "@mlbb/db";
import { cacheGet, cacheSet } from "./cache.js";

const REDIS_DATASET_TTL_SECONDS = 7 * 24 * 60 * 60;

export function tournamentDatasetRedisKey(engineId: string): string {
  return `tournament:${engineId}:dataset:v2`;
}

export interface SnapshotLoadResult<T> {
  dataset: T;
  source: "redis" | "postgres";
}

/**
 * Loads a persisted tournament dataset from Redis first (fast path),
 * falling back to PostgreSQL `tournament_engine_snapshots` (permanent store)
 * and re-warming Redis automatically on a Redis miss.
 */
export async function loadPersistedTournamentDatasetWithSource<T>(
  engineId: string
): Promise<SnapshotLoadResult<T> | null> {
  const redisKey = tournamentDatasetRedisKey(engineId);
  try {
    const fromRedis = await cacheGet<T>(redisKey);
    if (fromRedis) {
      return { dataset: fromRedis, source: "redis" };
    }
  } catch {
    // fall through to PostgreSQL
  }

  try {
    const rows = await db
      .select({
        datasetJson: tournamentEngineSnapshots.datasetJson
      })
      .from(tournamentEngineSnapshots)
      .where(eq(tournamentEngineSnapshots.engineId, engineId))
      .limit(1);

    const row = rows[0];
    if (!row?.datasetJson) {
      return null;
    }

    const dataset = row.datasetJson as unknown as T;
    // Best-effort Redis warm-up for fast subsequent reads across modules
    void cacheSet(redisKey, dataset, REDIS_DATASET_TTL_SECONDS).catch(() => undefined);
    return { dataset, source: "postgres" };
  } catch (error) {
    console.warn(`[tournament-snapshot] postgres read failed for ${engineId}:`, error);
    return null;
  }
}

export async function loadPersistedTournamentDataset<T>(engineId: string): Promise<T | null> {
  const result = await loadPersistedTournamentDatasetWithSource<T>(engineId);
  return result?.dataset ?? null;
}

export async function hasPostgresTournamentSnapshot(engineId: string): Promise<boolean> {
  try {
    const rows = await db
      .select({ engineId: tournamentEngineSnapshots.engineId })
      .from(tournamentEngineSnapshots)
      .where(eq(tournamentEngineSnapshots.engineId, engineId))
      .limit(1);
    return rows.length > 0;
  } catch {
    return false;
  }
}

export async function savePersistedTournamentDataset(params: {
  engineId: string;
  status: "completed" | "live";
  pages: readonly string[];
  totalMaps: number;
  totalMatches: number;
  generatedAt: string;
  dataset: unknown;
}): Promise<void> {
  const { engineId, status, pages, totalMaps, totalMatches, generatedAt, dataset } = params;
  const parsedDate = new Date(generatedAt);
  const safeGeneratedAt = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
  const now = new Date();

  await Promise.all([
    db
      .insert(tournamentEngineSnapshots)
      .values({
        engineId,
        status,
        pages: [...pages],
        totalMaps,
        totalMatches,
        datasetJson: dataset as Record<string, unknown>,
        generatedAt: safeGeneratedAt,
        updatedAt: now
      })
      .onConflictDoUpdate({
        target: tournamentEngineSnapshots.engineId,
        set: {
          status,
          pages: [...pages],
          totalMaps,
          totalMatches,
          datasetJson: dataset as Record<string, unknown>,
          generatedAt: safeGeneratedAt,
          updatedAt: now
        }
      }),
    cacheSet(tournamentDatasetRedisKey(engineId), dataset, REDIS_DATASET_TTL_SECONDS)
  ]);
}
