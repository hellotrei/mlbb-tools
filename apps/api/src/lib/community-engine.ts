import { and, asc, desc, eq } from "drizzle-orm";
import { db, heroes, heroStatsLatest, tierResults, counterMatrix, synergyMatrix, heroRolePool } from "@mlbb/db";
import type { Tier, TierResultRow, DraftLane, DraftBanIntel, DraftBanIntelCategory } from "@mlbb/shared";
import {
  analyzeDamageBalance,
  archetypeBoost,
  buildRolePoolMap,
  buildTacticalReasons,
  classifyCounterRelation,
  classifyHeroDamageType,
  computeCalibratedWinProb,
  counterArchetypeBonus,
  damageBalanceBonus,
  detectArchetypes,
  evaluateDraftFeasibility,
  phaseWeights,
  summarizeArchetype
} from "@mlbb/shared";
import {
  counterPairKey,
  loadConsensusPrior,
  resolveHierarchicalCounter,
  resolveHierarchicalSynergy,
  synergyPairKey
} from "./consensus-prior.js";
// ── Types ──────────────────────────────────────────────────────────────────────

type EngineReadiness = "empty" | "limited" | "ready";

type EngineCapabilities = {
  meta: boolean;
  counter: boolean;
  matchup: boolean;
  patterns: boolean;
};

type RolePoolEntry = {
  lane: DraftLane;
  confidence: number;
  source: string;
};

type HeroRow = {
  mlid: number;
  name: string;
  slug: string;
  rolePrimary: string;
  roleSecondary: string | null;
  lanes: string[];
  specialities: string[];
  imageKey: string;
};

export type HeroAggregate = {
  hero: HeroRow;
  picks: number;
  bans: number;
  wins: number;
  weightedWins: number;
  totalWeight: number;
  bluePicks: number;
  redPicks: number;
  blueWins: number;
  redWins: number;
  protectedBans: number;
  pickRate: number;
  banRate: number;
  winRate: number;
  flexValue: number;
  rolePool: RolePoolEntry[];
  score: number;
  tier: Tier;
};

type PreviewDelta = {
  winProbDelta: number;
  projectedWinProb: number;
  fillsLane?: string | null;
  damageFix?: boolean;
};

type RecommendationRow = {
  mlid: number;
  score: number;
  tier?: Tier;
  pickPhase?: "meta" | "flex" | "counter";
  reasons: string[];
  breakdown: {
    counterImpact: number;
    tierPower: number;
    laneCoverage: number;
    flexValue: number;
    feasibilityGain: number;
    denyValue: number;
    synergyValue?: number;
    denialValue?: number;
    protectionValue?: number;
  };
  preview: PreviewDelta | null;
};

type AnalyzeResponse = {
  recommendedPicks: RecommendationRow[];
  recommendedBans: RecommendationRow[];
  recommendedMetaPicks: RecommendationRow[];
  recommendedCounterPicks: RecommendationRow[];
  notes: string[];
  banIntel?: DraftBanIntel;
  archetype: { primary: string; confidence: number; secondary: string | null } | null;
  draftProbability: { allyWinProb: number; enemyWinProb: number; confidence: number } | null;
  dataset: {
    engine: string;
    totalMaps: number;
    generatedAt: string;
    unmatchedHeroes: string[];
    readiness: EngineReadiness;
    capabilities: EngineCapabilities;
    degradedReason: string | null;
  };
};

type MatchupResponse = {
  verdict: string;
  allyScore: number;
  enemyScore: number;
  allyWinProb: number;
  enemyWinProb: number;
  confidence: number;
  components: {
    allyTierPower: number;
    enemyTierPower: number;
    allyCounterEdge: number;
    enemyCounterEdge: number;
    allySynergy: number;
    enemySynergy: number;
  };
  details: {
    ally: {
      coveredLanes: DraftLane[];
      missingLanes: DraftLane[];
      topCounterPairs: Array<{ counterMlid: number; enemyMlid: number; score: number }>;
      tierCounts: Record<string, number>;
    };
    enemy: {
      coveredLanes: DraftLane[];
      missingLanes: DraftLane[];
      topCounterPairs: Array<{ counterMlid: number; enemyMlid: number; score: number }>;
      tierCounts: Record<string, number>;
    };
    keyFactors: string[];
  };
  dataset: {
    engine: string;
    totalMaps: number;
    readiness: EngineReadiness;
    capabilities: EngineCapabilities;
    degradedReason: string | null;
  };
};

type HeroProfile = {
  hero: HeroRow;
  statistic: {
    timeframe: string;
    rankScope: "tournament" | "community";
    winRate: number;
    pickRate: number;
    banRate: number;
    appearance: number;
    picks: number;
    bans: number;
    wins: number;
    totalMaps: number;
  };
  tier: { timeframe: string; rankScope: "tournament" | "community"; tier: Tier; score: number };
  rolePool: Array<{ lane: DraftLane; confidence: number; source: string }>;
  counterSignals: Array<{
    enemyMlid: number;
    enemyName: string;
    score: number;
    matches: number;
    winRate: number;
    sameLaneMatches: number;
    protectionBans: number;
  }>;
  synergySignals: Array<{
    heroMlid: number;
    heroName: string;
    score: number;
    matches: number;
    winRate: number;
    source: string;
  }>;
};

type TournamentPostmatchRecommendation = {
  lane: string;
  mlid: number;
  heroName: string;
  confidence: string;
  reason: string;
  swapOutHeroName?: string | null;
};

type TournamentPostmatchItem = {
  matchId: number;
  weekNumber: number;
  roundNumber: number | null;
  roundLabel: string | null;
  scoreline: string;
  winnerTeam: { id: number; name: string } | null;
  loserTeam: { id: number; name: string } | null;
  winnerAnalysis: string[];
  loserAnalysis: string[];
  loserRecommendations: TournamentPostmatchRecommendation[];
  confidence: string;
  confidenceReason: string;
  dataMode: string;
  matchDate?: string | null;
  gameDetails?: Array<{
    gameNumber: number;
    mapName?: string | null;
    duration?: string | null;
    mvp?: string | null;
    winnerSide: "blue" | "red";
    winnerTeamName: string;
    blueTeamName: string;
    redTeamName: string;
    bluePicks: Array<{ mlid: number; heroName: string }>;
    redPicks: Array<{ mlid: number; heroName: string }>;
    blueBans: Array<{ mlid: number; heroName: string }>;
    redBans: Array<{ mlid: number; heroName: string }>;
  }>;
};

type CommunityEngineParams = {
  timeframe?: string;
  rankScope?: string;
};

// ── Constants ──────────────────────────────────────────────────────────────────

const DRAFT_LANES: DraftLane[] = ["exp", "jungle", "mid", "gold", "roam"];
const NEUTRAL_SIGNAL = 0.5;
const MIN_MAPS_FOR_ADVANCED_SIGNALS = 20;
const PICK_REC_COUNT = 8;
const BAN_REC_COUNT = 8;

// ── Helpers ────────────────────────────────────────────────────────────────────

function toNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") { const n = Number(value); return Number.isFinite(n) ? n : 0; }
  return 0;
}

function rate100(value: number | undefined): number {
  return Number(((value ?? 0) * 100).toFixed(4));
}

function normalizeRate(value: unknown): number {
  const n = toNumber(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(0, Math.min(1, n / 100));
}

function tierNumeric(tier: Tier | undefined): number {
  if (tier === "SS") return 100;
  if (tier === "S") return 80;
  if (tier === "A") return 60;
  if (tier === "B") return 40;
  if (tier === "C") return 25;
  return 15;
}

function tierWeight(tier: Tier | undefined): number {
  if (tier === "SS") return 1.0;
  if (tier === "S") return 0.83;
  if (tier === "A") return 0.5;
  if (tier === "B") return 0.17;
  return 0;
}

function buildTierCounts(mlids: number[], tierMap: Map<number, Tier>): Record<string, number> {
  const counts: Record<string, number> = { SS: 0, S: 0, A: 0, B: 0, C: 0, D: 0 };
  for (const mlid of mlids) {
    const tier = tierMap.get(mlid) ?? "D";
    counts[tier] = (counts[tier] ?? 0) + 1;
  }
  return counts;
}

function normalizeTierRows(rows: unknown): TierResultRow[] {
  return (rows as TierResultRow[]).map((row) => ({
    mlid: row.mlid,
    tier: row.tier as Tier,
    score: toNumber(row.score),
  }));
}

function buildEngineReadiness(totalMaps: number): EngineReadiness {
  if (totalMaps >= MIN_MAPS_FOR_ADVANCED_SIGNALS) return "ready";
  if (totalMaps > 0) return "limited";
  return "empty";
}

function buildEngineCapabilities(totalMaps: number): EngineCapabilities {
  return {
    meta: totalMaps > 0,
    counter: totalMaps >= MIN_MAPS_FOR_ADVANCED_SIGNALS,
    matchup: totalMaps >= MIN_MAPS_FOR_ADVANCED_SIGNALS,
    patterns: totalMaps >= MIN_MAPS_FOR_ADVANCED_SIGNALS,
  };
}

function buildDegradedReason(totalMaps: number): string | null {
  if (totalMaps >= MIN_MAPS_FOR_ADVANCED_SIGNALS) return null;
  if (totalMaps > 0) return `Limited community data: ${totalMaps} signals. Some features degraded.`;
  return "No community data available yet.";
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function asTurnSide(value: string | undefined): "ally" | "enemy" {
  if (value === "enemy") return "enemy";
  return "ally";
}

function asTurnType(value: string | undefined): "pick" | "ban" {
  if (value === "ban") return "ban";
  return "pick";
}

// ── Cache helpers ──────────────────────────────────────────────────────────────

const CACHE_TTL_MS = 5 * 60 * 1000;

type CacheEntry<T> = { expiresAt: number; data: T };

function isCacheValid<T>(cache: CacheEntry<T> | null): cache is CacheEntry<T> {
  return cache !== null && cache.expiresAt > Date.now();
}

// ── Main Factory ───────────────────────────────────────────────────────────────

type CounterMatrixCacheData = {
  byPair: Map<string, number>;
  byEnemy: Map<number, Array<{ counterMlid: number; score: number }>>;
};

type SynergyMatrixCacheData = {
  byPair: Map<string, number>;
  byHero: Map<number, Array<{ synergyMlid: number; score: number }>>;
};

export function createCommunityEngine(params?: CommunityEngineParams) {
  const timeframe = params?.timeframe ?? "7d";
  const engineId = "community";

  // In-memory caches
  let heroCatalogCache: CacheEntry<Map<number, HeroRow>> | null = null;
  let rolePoolCache: CacheEntry<Map<number, RolePoolEntry[]>> | null = null;
  let tierMapCache: CacheEntry<Map<number, Tier>> | null = null;
  let rankStatsCache: CacheEntry<Map<number, { winRate: number; pickRate: number; banRate: number }>> | null = null;
  let counterMatrixCache: CacheEntry<CounterMatrixCacheData> | null = null;
  let synergyMatrixCache: CacheEntry<SynergyMatrixCacheData> | null = null;

  async function loadHeroCatalog(): Promise<Map<number, HeroRow>> {
    if (isCacheValid(heroCatalogCache)) return heroCatalogCache.data;
    const rows = await db.select({
      mlid: heroes.mlid, name: heroes.name, slug: heroes.slug,
      rolePrimary: heroes.rolePrimary, roleSecondary: heroes.roleSecondary,
      lanes: heroes.lanes, specialities: heroes.specialities, imageKey: heroes.imageKey,
    }).from(heroes).orderBy(asc(heroes.name));

    const map = new Map<number, HeroRow>();
    for (const row of rows) {
      map.set(row.mlid, {
        mlid: row.mlid, name: row.name, slug: row.slug,
        rolePrimary: row.rolePrimary, roleSecondary: row.roleSecondary,
        lanes: ((row.lanes ?? []) as string[]).filter(Boolean),
        specialities: ((row.specialities ?? []) as string[]).filter(Boolean),
        imageKey: row.imageKey ?? "",
      });
    }
    heroCatalogCache = { expiresAt: Date.now() + CACHE_TTL_MS, data: map };
    return map;
  }

  async function loadRolePoolMap(): Promise<Map<number, RolePoolEntry[]>> {
    if (isCacheValid(rolePoolCache)) return rolePoolCache.data;
    const rows = await db.select().from(heroRolePool).orderBy(desc(heroRolePool.confidence));
    const map = new Map<number, RolePoolEntry[]>();
    for (const row of rows) {
      const lane = row.lane as DraftLane;
      if (!DRAFT_LANES.includes(lane)) continue;
      const existing = map.get(row.mlid) ?? [];
      existing.push({ lane, confidence: toNumber(row.confidence), source: row.source ?? "db" });
      map.set(row.mlid, existing);
    }
    rolePoolCache = { expiresAt: Date.now() + CACHE_TTL_MS, data: map };
    return map;
  }

  async function loadTierMap(): Promise<Map<number, Tier>> {
    if (isCacheValid(tierMapCache)) return tierMapCache.data;
    const [snapshot] = await db.select({ rows: tierResults.rows })
      .from(tierResults)
      .where(and(eq(tierResults.timeframe, timeframe), eq(tierResults.segment, "all")))
      .orderBy(desc(tierResults.computedAt)).limit(1);
    const tierRows = normalizeTierRows(snapshot?.rows ?? []);
    const map = new Map(tierRows.map((row) => [row.mlid, row.tier]));
    tierMapCache = { expiresAt: Date.now() + CACHE_TTL_MS, data: map };
    return map;
  }

  async function loadRankStatsMap(): Promise<Map<number, { winRate: number; pickRate: number; banRate: number }>> {
    if (isCacheValid(rankStatsCache)) return rankStatsCache.data;
    const rows = await db.select().from(heroStatsLatest).where(eq(heroStatsLatest.timeframe, timeframe));
    const map = new Map<number, { winRate: number; pickRate: number; banRate: number }>();
    for (const row of rows) {
      map.set(row.mlid, {
        winRate: normalizeRate(row.winRate),
        pickRate: normalizeRate(row.pickRate),
        banRate: normalizeRate(row.banRate),
      });
    }
    rankStatsCache = { expiresAt: Date.now() + CACHE_TTL_MS, data: map };
    return map;
  }

  async function loadCounterMatrixMap(): Promise<CounterMatrixCacheData> {
    if (isCacheValid(counterMatrixCache)) return counterMatrixCache.data;
    const rows = await db
      .select({
        enemyMlid: counterMatrix.enemyMlid,
        counterMlid: counterMatrix.counterMlid,
        score: counterMatrix.score,
      })
      .from(counterMatrix)
      .where(eq(counterMatrix.timeframe, timeframe));

    const byPair = new Map<string, number>();
    const byEnemy = new Map<number, Array<{ counterMlid: number; score: number }>>();
    for (const row of rows) {
      const score = clamp01(toNumber(row.score));
      const key = counterPairKey(row.counterMlid, row.enemyMlid);
      const prev = byPair.get(key);
      if (prev === undefined || score > prev) {
        byPair.set(key, score);
      }
      const list = byEnemy.get(row.enemyMlid) ?? [];
      list.push({ counterMlid: row.counterMlid, score });
      byEnemy.set(row.enemyMlid, list);
    }
    for (const list of byEnemy.values()) {
      list.sort((a, b) => b.score - a.score);
    }
    const data = { byPair, byEnemy };
    counterMatrixCache = { expiresAt: Date.now() + CACHE_TTL_MS, data };
    return data;
  }

  async function loadSynergyMatrixMap(): Promise<SynergyMatrixCacheData> {
    if (isCacheValid(synergyMatrixCache)) return synergyMatrixCache.data;
    const rows = await db
      .select({
        heroMlid: synergyMatrix.heroMlid,
        synergyMlid: synergyMatrix.synergyMlid,
        score: synergyMatrix.score,
      })
      .from(synergyMatrix)
      .where(eq(synergyMatrix.timeframe, timeframe));

    const byPair = new Map<string, number>();
    const byHero = new Map<number, Array<{ synergyMlid: number; score: number }>>();
    for (const row of rows) {
      if (row.heroMlid === row.synergyMlid) continue;
      const score = clamp01(toNumber(row.score));
      const key = synergyPairKey(row.heroMlid, row.synergyMlid);
      const prev = byPair.get(key);
      if (prev === undefined || score > prev) {
        byPair.set(key, score);
      }
      const list = byHero.get(row.heroMlid) ?? [];
      list.push({ synergyMlid: row.synergyMlid, score });
      byHero.set(row.heroMlid, list);
    }
    for (const list of byHero.values()) {
      list.sort((a, b) => b.score - a.score);
    }
    const data = { byPair, byHero };
    synergyMatrixCache = { expiresAt: Date.now() + CACHE_TTL_MS, data };
    return data;
  }

  // ── 1. getStatus ─────────────────────────────────────────────────────────

  async function getStatus() {
    const [heroCatalog, rankStatsMap, prior] = await Promise.all([
      loadHeroCatalog(),
      loadRankStatsMap(),
      loadConsensusPrior(),
    ]);
    const totalMaps = Math.max(
      rankStatsMap.size > 0 ? Math.max(heroCatalog.size, rankStatsMap.size) + prior.totalCommunityVotes + prior.totalProMaps : 0
    );
    const readiness = buildEngineReadiness(totalMaps);
    const capabilities = buildEngineCapabilities(totalMaps);
    const degradedReason = buildDegradedReason(totalMaps);

    return {
      available: heroCatalog.size > 0,
      ready: totalMaps >= MIN_MAPS_FOR_ADVANCED_SIGNALS,
      totalMaps,
      generatedAt: new Date(prior.loadedAt).toISOString(),
      reason: degradedReason,
      readyReason: degradedReason,
      upstreamHealthy: heroCatalog.size > 0,
      readiness,
      capabilities,
      degradedReason,
    };
  }

  // ── 2. getHeroList ───────────────────────────────────────────────────────

  async function getHeroList(): Promise<{ heroes: HeroAggregate[] }> {
    const heroCatalog = await loadHeroCatalog();
    const tierMap = await loadTierMap();
    const rankStatsMap = await loadRankStatsMap();
    const rolePoolMap = await loadRolePoolMap();

    const heroes: HeroAggregate[] = [];
    for (const [mlid, heroRow] of heroCatalog) {
      const stat = rankStatsMap.get(mlid);
      const tier = tierMap.get(mlid) ?? "D";
      const rp = rolePoolMap.get(mlid) ?? [];

      const winRate = stat?.winRate ?? 0;
      const pickRate = stat?.pickRate ?? 0;
      const banRate = stat?.banRate ?? 0;
      const picks = Math.round(pickRate * 100);
      const bans = Math.round(banRate * 100);
      const wins = Math.round(winRate * picks);

      const tierScore = tierNumeric(tier);
      const score = Number((0.40 * tierScore + 0.25 * (winRate * 100) + 0.20 * (pickRate * 100) + 0.15 * (banRate * 100)).toFixed(4));

      heroes.push({
        hero: heroRow,
        picks, bans, wins,
        weightedWins: wins,
        totalWeight: picks + bans,
        bluePicks: Math.round(picks * 0.5),
        redPicks: Math.round(picks * 0.5),
        blueWins: Math.round(wins * 0.5),
        redWins: Math.round(wins * 0.5),
        protectedBans: Math.round(bans * 0.3),
        pickRate, banRate, winRate,
        flexValue: Math.min(1, rp.length / 3),
        rolePool: rp,
        score, tier,
      });
    }

    heroes.sort((a, b) => b.score - a.score);
    return { heroes };
  }

  // ── 3. getHeroCounters ───────────────────────────────────────────────────

  function computeCommunityCounterScore(params: {
    enemyVotesBucket: { total: number; maxCount: number; counts: Map<number, number> } | undefined;
    voteCount: number;
    hierarchicalScore: number;
    proMatches: number;
    matrixScore: number | undefined;
  }): number {
    const { enemyVotesBucket, voteCount, hierarchicalScore, proMatches, matrixScore } = params;
    const hasRichCommunityVotes = Boolean(enemyVotesBucket && enemyVotesBucket.total >= 10);
    if (hasRichCommunityVotes && enemyVotesBucket) {
      if (voteCount > 0) {
        const rel = voteCount / Math.max(1, enemyVotesBucket.maxCount);
        const share = voteCount / Math.max(1, enemyVotesBucket.total);
        const logNorm = Math.log2(voteCount + 1) / Math.log2(Math.max(2, enemyVotesBucket.maxCount) + 1);
        const rawComm = clamp01(0.56 + rel * 0.22 + logNorm * 0.14 + clamp01(share * 2.5) * 0.05);
        const voteW = voteCount / (voteCount + 3);
        return clamp01(voteW * rawComm + (1 - voteW) * 0.52);
      }
      if (proMatches >= 5) {
        return clamp01(0.48 + clamp01(hierarchicalScore) * 0.14);
      }
      if (proMatches > 0) {
        return clamp01(0.45 + clamp01(hierarchicalScore) * 0.12);
      }
      return clamp01(0.42 + clamp01(matrixScore ?? NEUTRAL_SIGNAL) * 0.12);
    }

    const totalEvidence = voteCount + proMatches;
    return totalEvidence >= 5
      ? hierarchicalScore
      : totalEvidence > 0
        ? matrixScore !== undefined
          ? clamp01(hierarchicalScore * 0.85 + Math.min(0.62, matrixScore) * 0.15)
          : hierarchicalScore
        : clamp01(0.42 + clamp01(matrixScore ?? NEUTRAL_SIGNAL) * 0.16);
  }

  async function getHeroCounters(mlid: number) {
    const [heroCatalog, rolePoolMap, matrixCache, prior] = await Promise.all([
      loadHeroCatalog(),
      loadRolePoolMap(),
      loadCounterMatrixMap(),
      loadConsensusPrior(),
    ]);

    const enemyHero = heroCatalog.get(mlid);
    const enemyLanes = (rolePoolMap.get(mlid)?.map((e) => e.lane) ?? enemyHero?.lanes ?? []);
    const enemyVotesBucket = prior.communityVotesByEnemy.get(mlid);
    const items: Array<{
      enemyMlid: number;
      score: number;
      matches: number;
      wins: number;
      sameLaneMatches: number;
      protectionBans: number;
    }> = [];

    for (const [candidateMlid, candidateHero] of heroCatalog) {
      if (candidateMlid === mlid) continue;
      const matrixScore = matrixCache.byPair.get(counterPairKey(candidateMlid, mlid));
      const hierarchical = resolveHierarchicalCounter(prior, null, candidateMlid, mlid, false);
      const voteCount = enemyVotesBucket?.counts.get(candidateMlid) ?? 0;

      const totalEvidence = voteCount + hierarchical.proMatches;
      if (totalEvidence === 0 && matrixScore === undefined) {
        continue;
      }

      const combined01 = computeCommunityCounterScore({
        enemyVotesBucket,
        voteCount,
        hierarchicalScore: hierarchical.score,
        proMatches: hierarchical.proMatches,
        matrixScore,
      });

      const candLanes = (rolePoolMap.get(candidateMlid)?.map((e) => e.lane) ?? candidateHero.lanes ?? []);
      const isSameLane = classifyCounterRelation(candLanes, enemyLanes) === "lane";
      const laneMatches = hierarchical.sameLaneMatches > 0
        ? hierarchical.sameLaneMatches
        : (isSameLane && totalEvidence > 0 ? Math.max(1, Math.round(totalEvidence * 0.4)) : 0);

      items.push({
        enemyMlid: candidateMlid,
        score: Math.round(combined01 * 100),
        matches: totalEvidence,
        wins: totalEvidence > 0 ? Math.round(combined01 * totalEvidence) : 0,
        sameLaneMatches: laneMatches,
        protectionBans: 0,
      });
    }

    items.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.matches - a.matches;
    });

    return { items: items.slice(0, 25) };
  }

  // ── 4. getHeroProfile ────────────────────────────────────────────────────

  async function getHeroProfile(mlid: number): Promise<HeroProfile | null> {
    const [heroCatalog, tierMap, rankStatsMap, rolePoolMap, counterCache, synergyCache, prior] = await Promise.all([
      loadHeroCatalog(),
      loadTierMap(),
      loadRankStatsMap(),
      loadRolePoolMap(),
      loadCounterMatrixMap(),
      loadSynergyMatrixMap(),
      loadConsensusPrior(),
    ]);

    const heroRow = heroCatalog.get(mlid);
    if (!heroRow) return null;

    const stat = rankStatsMap.get(mlid);
    const tier = tierMap.get(mlid) ?? "D";
    const rp = rolePoolMap.get(mlid) ?? [];
    const winRate = stat?.winRate ?? 0;
    const pickRate = stat?.pickRate ?? 0;
    const banRate = stat?.banRate ?? 0;
    const picks = Math.round(pickRate * 100);
    const bans = Math.round(banRate * 100);
    const totalSignals = rankStatsMap.size + prior.totalCommunityVotes + prior.totalProMaps;

    // Counter signals (community-first when rich community votes exist, otherwise hierarchical + capped fallback)
    const counterCandidates = new Map<number, {
      enemyMlid: number;
      score: number;
      matches: number;
      sameLaneMatches: number;
    }>();
    const heroLanes = rp.map((r) => r.lane);
    const enemyVotesBucket = prior.communityVotesByEnemy.get(mlid);

    for (const [otherMlid, otherHero] of heroCatalog) {
      if (otherMlid === mlid) continue;
      const matrixScore = counterCache.byPair.get(counterPairKey(otherMlid, mlid));
      const hierarchical = resolveHierarchicalCounter(prior, null, otherMlid, mlid, false);
      const voteCount = enemyVotesBucket?.counts.get(otherMlid) ?? 0;
      const evidence = hierarchical.proMatches + voteCount;
      if (evidence === 0 && matrixScore === undefined) continue;
      const score = computeCommunityCounterScore({
        enemyVotesBucket,
        voteCount,
        hierarchicalScore: hierarchical.score,
        proMatches: hierarchical.proMatches,
        matrixScore,
      });
      const otherLanes = rolePoolMap.get(otherMlid)?.map((e) => e.lane) ?? otherHero.lanes;
      const isSameLane = classifyCounterRelation(otherLanes, heroLanes) === "lane";
      counterCandidates.set(otherMlid, {
        enemyMlid: otherMlid,
        score: Number(score.toFixed(4)),
        matches: evidence,
        sameLaneMatches: hierarchical.sameLaneMatches || (isSameLane && evidence > 0 ? 1 : 0),
      });
    }

    const counterSignals = Array.from(counterCandidates.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((row) => ({
        enemyMlid: row.enemyMlid,
        enemyName: heroCatalog.get(row.enemyMlid)?.name ?? String(row.enemyMlid),
        score: row.score,
        matches: row.matches,
        winRate: row.score,
        sameLaneMatches: row.sameLaneMatches,
        protectionBans: 0,
      }));

    // Synergy signals (fixed: never returns hero itself or single-lane collisions!)
    const synergyCandidates: Array<{ heroMlid: number; score: number; matches: number; source: string }> = [];
    for (const [otherMlid, otherHero] of heroCatalog) {
      if (otherMlid === mlid) continue;
      if (
        heroRow.lanes.length === 1 &&
        otherHero.lanes.length === 1 &&
        heroRow.lanes[0] === otherHero.lanes[0]
      ) {
        continue;
      }
      const matrixScore = synergyCache.byPair.get(synergyPairKey(mlid, otherMlid));
      const hierarchical = resolveHierarchicalSynergy(prior, null, mlid, otherMlid, false);
      if (matrixScore === undefined && hierarchical.source === "neutral") continue;
      const score =
        matrixScore !== undefined && hierarchical.source !== "neutral"
          ? clamp01(hierarchical.score * 0.72 + matrixScore * 0.28)
          : hierarchical.source !== "neutral"
            ? hierarchical.score
            : clamp01(matrixScore ?? NEUTRAL_SIGNAL);
      if (score < 0.50) continue;
      synergyCandidates.push({
        heroMlid: otherMlid,
        score: Number(score.toFixed(4)),
        matches: Math.max(hierarchical.proMatches, matrixScore !== undefined ? 1 : 0),
        source: hierarchical.source === "pro_consensus" ? "pro_consensus" : `${engineId}_pair`,
      });
    }

    const synergySignals = synergyCandidates
      .sort((a, b) => b.score - a.score)
      .slice(0, 12)
      .map((row) => ({
        heroMlid: row.heroMlid,
        heroName: heroCatalog.get(row.heroMlid)?.name ?? String(row.heroMlid),
        score: row.score,
        matches: row.matches,
        winRate: row.score,
        source: row.source,
      }));

    return {
      hero: heroRow,
      statistic: {
        timeframe: engineId,
        rankScope: "community",
        winRate, pickRate, banRate,
        appearance: picks + bans,
        picks, bans,
        wins: Math.round(winRate * picks),
        totalMaps: totalSignals,
      },
      tier: { timeframe: engineId, rankScope: "community", tier, score: tierNumeric(tier) },
      rolePool: rp.map((r) => ({ lane: r.lane, confidence: r.confidence, source: r.source })),
      counterSignals,
      synergySignals,
    };
  }

  // ── Shared Composition WinProb Evaluator ─────────────────────────────────

  function evaluateTeamWinProb(params: {
    allyMlids: number[];
    enemyMlids: number[];
    heroCatalog: Map<number, HeroRow>;
    tierMap: Map<number, Tier>;
    sharedRolePoolMap: Map<number, DraftLane[]>;
    counterCache: CounterMatrixCacheData;
    synergyCache: SynergyMatrixCacheData;
    prior: Awaited<ReturnType<typeof loadConsensusPrior>>;
  }) {
    const { allyMlids, enemyMlids, heroCatalog, tierMap, sharedRolePoolMap, counterCache, synergyCache, prior } = params;
    const allyHeroes = allyMlids.map((m) => heroCatalog.get(m)).filter((h): h is HeroRow => Boolean(h));
    const enemyHeroes = enemyMlids.map((m) => heroCatalog.get(m)).filter((h): h is HeroRow => Boolean(h));

    const allyTierAvg = allyMlids.length > 0
      ? allyMlids.reduce((s, m) => s + tierWeight(tierMap.get(m)), 0) / allyMlids.length
      : NEUTRAL_SIGNAL;
    const enemyTierAvg = enemyMlids.length > 0
      ? enemyMlids.reduce((s, m) => s + tierWeight(tierMap.get(m)), 0) / enemyMlids.length
      : NEUTRAL_SIGNAL;

    const signalConfs: number[] = [];

    let allyCounterEdge = NEUTRAL_SIGNAL;
    let enemyCounterEdge = NEUTRAL_SIGNAL;
    if (allyMlids.length > 0 && enemyMlids.length > 0) {
      let allySum = 0;
      let enemySum = 0;
      let pairCount = 0;
      for (const a of allyMlids) {
        for (const e of enemyMlids) {
          const hA = resolveHierarchicalCounter(prior, null, a, e, false);
          const mA = counterCache.byPair.get(counterPairKey(a, e));
          const sA = mA !== undefined && hA.source !== "neutral" ? clamp01(hA.score * 0.72 + mA * 0.28) : (hA.source !== "neutral" ? hA.score : (mA ?? NEUTRAL_SIGNAL));
          allySum += sA;

          const hE = resolveHierarchicalCounter(prior, null, e, a, false);
          const mE = counterCache.byPair.get(counterPairKey(e, a));
          const sE = mE !== undefined && hE.source !== "neutral" ? clamp01(hE.score * 0.72 + mE * 0.28) : (hE.source !== "neutral" ? hE.score : (mE ?? NEUTRAL_SIGNAL));
          enemySum += sE;

          signalConfs.push(Math.max(hA.confidence, mA !== undefined ? 0.45 : 0));
          signalConfs.push(Math.max(hE.confidence, mE !== undefined ? 0.45 : 0));
          pairCount += 1;
        }
      }
      allyCounterEdge = allySum / Math.max(1, pairCount);
      enemyCounterEdge = enemySum / Math.max(1, pairCount);
    }

    const computeTeamSynergy = (mlids: number[]) => {
      if (mlids.length < 2) return NEUTRAL_SIGNAL;
      let sum = 0;
      let count = 0;
      for (let i = 0; i < mlids.length; i++) {
        for (let j = i + 1; j < mlids.length; j++) {
          const a = mlids[i]!;
          const b = mlids[j]!;
          const hS = resolveHierarchicalSynergy(prior, null, a, b, false);
          const mS = synergyCache.byPair.get(synergyPairKey(a, b));
          const s = mS !== undefined && hS.source !== "neutral" ? clamp01(hS.score * 0.72 + mS * 0.28) : (hS.source !== "neutral" ? hS.score : (mS ?? NEUTRAL_SIGNAL));
          sum += s;
          signalConfs.push(Math.max(hS.confidence, mS !== undefined ? 0.45 : 0));
          count += 1;
        }
      }
      return sum / Math.max(1, count);
    };

    const allySynergy = computeTeamSynergy(allyMlids);
    const enemySynergy = computeTeamSynergy(enemyMlids);

    const allyFeas = evaluateDraftFeasibility(allyMlids, sharedRolePoolMap);
    const enemyFeas = evaluateDraftFeasibility(enemyMlids, sharedRolePoolMap);
    const allyLaneRatio = allyMlids.length > 0 ? clamp01(allyFeas.matchedCount / allyMlids.length) : 1;
    const enemyLaneRatio = enemyMlids.length > 0 ? clamp01(enemyFeas.matchedCount / enemyMlids.length) : 1;

    const allyDmg = analyzeDamageBalance(allyHeroes);
    const enemyDmg = analyzeDamageBalance(enemyHeroes);

    const enemyArchProfiles = detectArchetypes(enemyHeroes);
    const allyArchProfiles = detectArchetypes(allyHeroes);
    const allyArchetypeEdge = allyHeroes.length > 0 && enemyHeroes.length > 0
      ? allyHeroes.reduce((s, h) => s + counterArchetypeBonus(h, enemyArchProfiles).bonus, 0) / allyHeroes.length
      : 0;
    const enemyArchetypeEdge = allyHeroes.length > 0 && enemyHeroes.length > 0
      ? enemyHeroes.reduce((s, h) => s + counterArchetypeBonus(h, allyArchProfiles).bonus, 0) / enemyHeroes.length
      : 0;

    const avgSignalConf = signalConfs.length > 0
      ? signalConfs.reduce((s, c) => s + c, 0) / signalConfs.length
      : 0.35;

    const calibrated = computeCalibratedWinProb({
      allyTierAvg,
      enemyTierAvg,
      allyCounterEdge,
      enemyCounterEdge,
      allySynergy,
      enemySynergy,
      allyLaneRatio,
      enemyLaneRatio,
      allyDamagePenalty: allyDmg.penalty,
      enemyDamagePenalty: enemyDmg.penalty,
      allyArchetypeEdge,
      enemyArchetypeEdge,
      totalPicks: allyMlids.length + enemyMlids.length,
      signalConfidence: avgSignalConf,
    });

    return {
      ...calibrated,
      allyTierAvg,
      enemyTierAvg,
      allyCounterEdge,
      enemyCounterEdge,
      allySynergy,
      enemySynergy,
      allyFeas,
      enemyFeas,
      allyDmg,
      enemyDmg,
      allyArchProfiles,
      enemyArchProfiles,
    };
  }

  // ── 5. analyzeDraft ──────────────────────────────────────────────────────

  async function analyzeDraft(body: {
    timeframe?: string;
    rankScope?: string;
    allyMlids: number[];
    enemyMlids: number[];
    allyBans?: number[];
    enemyBans?: number[];
    fearlessLockedMlids?: number[];
    turnType?: string;
    turnSide?: string;
    draftSide?: string;
    mode?: string;
  }): Promise<AnalyzeResponse> {
    const turnSide = asTurnSide(body.turnSide);
    const actingPicks = turnSide === "ally" ? body.allyMlids : body.enemyMlids;
    const opposingPicks = turnSide === "ally" ? body.enemyMlids : body.allyMlids;
    const bannedSet = new Set([
      ...body.allyMlids, ...body.enemyMlids,
      ...(body.allyBans ?? []), ...(body.enemyBans ?? []),
      ...(body.fearlessLockedMlids ?? []),
    ]);

    const [heroCatalog, tierMap, rankStatsMap, rolePoolMap, counterCache, synergyCache, prior] = await Promise.all([
      loadHeroCatalog(),
      loadTierMap(),
      loadRankStatsMap(),
      loadRolePoolMap(),
      loadCounterMatrixMap(),
      loadSynergyMatrixMap(),
      loadConsensusPrior(),
    ]);

    const candidateMlids = Array.from(heroCatalog.keys()).filter((mlid) => !bannedSet.has(mlid));

    const rolePoolEntries = Array.from(rolePoolMap.entries()).map(([mlid, entries]) => ({
      mlid,
      lanes: entries.map((e) => e.lane),
    }));
    const sharedRolePoolMap = buildRolePoolMap(rolePoolEntries);
    const actingFeasibility = evaluateDraftFeasibility(actingPicks, sharedRolePoolMap);
    const actingMissingRoles = new Set<string>(actingFeasibility.missingRoles);
    const opposingFeasibility = evaluateDraftFeasibility(opposingPicks, sharedRolePoolMap);
    const opposingMissingLanes: DraftLane[] = opposingFeasibility.missingRoles;
    const opposingMissingSet = new Set<string>(opposingMissingLanes);
    const isPhase2Ban = actingPicks.length >= 2 || opposingPicks.length >= 2;
    const lockedSingleLanes = new Set<string>();
    for (const mlid of actingPicks) {
      const lanes = rolePoolMap.get(mlid) ?? [];
      if (lanes.length === 1 && lanes[0]) lockedSingleLanes.add(lanes[0].lane);
    }

    const actingHeroObjs = actingPicks.map((m) => heroCatalog.get(m)).filter((h): h is HeroRow => Boolean(h));
    const opposingHeroObjs = opposingPicks.map((m) => heroCatalog.get(m)).filter((h): h is HeroRow => Boolean(h));
    const actingArchetype = summarizeArchetype(actingHeroObjs);
    const actingArchetypeProfiles = detectArchetypes(actingHeroObjs);
    const opposingArchetypeProfiles = detectArchetypes(opposingHeroObjs);
    const actingDamageBalance = analyzeDamageBalance(actingHeroObjs);

    const pickNumber = actingPicks.length + 1;
    const pickPhase: "meta" | "flex" | "counter" = pickNumber <= 2 ? "meta" : pickNumber === 3 ? "flex" : "counter";
    const baseWeights = phaseWeights(pickNumber);

    const baseWinEval = body.allyMlids.length > 0 && body.enemyMlids.length > 0
      ? evaluateTeamWinProb({
          allyMlids: body.allyMlids,
          enemyMlids: body.enemyMlids,
          heroCatalog,
          tierMap,
          sharedRolePoolMap,
          counterCache,
          synergyCache,
          prior,
        })
      : null;

    const scored = candidateMlids.map((mlid) => {
      const heroRow = heroCatalog.get(mlid);
      if (!heroRow) return null;

      const tier = tierMap.get(mlid) ?? "D";
      const tierScore = tierNumeric(tier);
      const stat = rankStatsMap.get(mlid);
      const banRate = rate100(stat?.banRate);
      const pickRate = rate100(stat?.pickRate);
      const winRate = rate100(stat?.winRate);
      const rp = rolePoolMap.get(mlid) ?? [];
      const candLanes = rp.length > 0 ? rp.map((l) => l.lane) : (heroRow.lanes as DraftLane[]);

      const fullyBlocked = rp.length > 0 && rp.every((lp) => lockedSingleLanes.has(lp.lane));
      if (fullyBlocked) return null;

      const coveredMissing = rp.filter((lp) => actingMissingRoles.has(lp.lane));
      const fillsLane = coveredMissing[0]?.lane ?? null;

      // Real feasibility gain for acting team (<5 picks)
      let feasibilityGain = coveredMissing.length > 0 ? 1 : 0;
      if (actingPicks.length > 0 && actingPicks.length < 5) {
        const afterFeas = evaluateDraftFeasibility([...actingPicks, mlid], sharedRolePoolMap);
        if (afterFeas.matchedCount > actingFeasibility.matchedCount) {
          feasibilityGain = 1;
        } else if (afterFeas.unassignedHeroes.length > actingFeasibility.unassignedHeroes.length) {
          feasibilityGain = -0.35;
        }
      }

      const coverageBoost = actingMissingRoles.size > 0 ? clamp01(coveredMissing.length / actingMissingRoles.size) : 0.7;
      const laneBonus = fillsLane ? 65 : feasibilityGain > 0 ? 40 : feasibilityGain < 0 ? -35 : 15;
      const flexValue = rp.length > 1 ? Math.min(100, rp.length * 32) : 0;

      // Counter resolution vs each opposing hero (Hierarchical + Matrix)
      let counterSum = 0;
      let enemiesCountered = 0;
      let protectionSum = 0;
      let banThreatSum = 0;
      let bestCounter: {
        enemyName: string;
        score: number;
        relation: "lane" | "comp";
        proMatches: number;
        communityVotes: number;
        source: string;
      } | null = null;
      let bestSynergyWithEnemy: { enemyName: string; synergyScore: number } | null = null;

      for (const enemyMlid of opposingPicks) {
        const enemyHero = heroCatalog.get(enemyMlid);
        const enemyLanes = rolePoolMap.get(enemyMlid)?.map((l) => l.lane) ?? enemyHero?.lanes ?? [];
        const hCtr = resolveHierarchicalCounter(prior, null, mlid, enemyMlid, false);
        const mCtr = counterCache.byPair.get(counterPairKey(mlid, enemyMlid));
        const pairScore = mCtr !== undefined && hCtr.source !== "neutral"
          ? clamp01(hCtr.score * 0.72 + mCtr * 0.28)
          : hCtr.source !== "neutral"
            ? hCtr.score
            : clamp01(mCtr ?? NEUTRAL_SIGNAL);

        counterSum += pairScore;
        if (pairScore >= 0.54) enemiesCountered += 1;

        const relation = classifyCounterRelation(candLanes, enemyLanes);
        const relWeighted = pairScore + (relation === "lane" && pairScore >= 0.54 ? 0.03 : 0);
        if (!bestCounter || relWeighted > bestCounter.score) {
          bestCounter = {
            enemyName: enemyHero?.name ?? String(enemyMlid),
            score: pairScore,
            relation,
            proMatches: hCtr.proMatches,
            communityVotes: hCtr.communityVotes,
            source: mCtr !== undefined && hCtr.source === "neutral" ? "counter_matrix" : hCtr.source,
          };
        }

        // Enemy synergy if enemy picks candidate (for ban denial)
        const eSynH = resolveHierarchicalSynergy(prior, null, mlid, enemyMlid, false);
        const eSynM = synergyCache.byPair.get(synergyPairKey(mlid, enemyMlid));
        const eSyn = eSynM !== undefined && eSynH.source !== "neutral"
          ? clamp01(eSynH.score * 0.72 + eSynM * 0.28)
          : (eSynH.source !== "neutral" ? eSynH.score : clamp01(eSynM ?? NEUTRAL_SIGNAL));
        banThreatSum += eSyn;
        if (!bestSynergyWithEnemy || eSyn > bestSynergyWithEnemy.synergyScore) {
          bestSynergyWithEnemy = { enemyName: enemyHero?.name ?? String(enemyMlid), synergyScore: eSyn };
        }
      }

      // Synergy + Threat protection vs acting team
      let synergySum = 0;
      let bestSynergy: { allyName: string; score: number; matches: number } | null = null;
      let protectsAlly: { allyName: string; threatScore: number } | null = null;

      for (const allyMlid of actingPicks) {
        const allyHero = heroCatalog.get(allyMlid);
        const hSyn = resolveHierarchicalSynergy(prior, null, mlid, allyMlid, false);
        const mSyn = synergyCache.byPair.get(synergyPairKey(mlid, allyMlid));
        const synScore = mSyn !== undefined && hSyn.source !== "neutral"
          ? clamp01(hSyn.score * 0.72 + mSyn * 0.28)
          : (hSyn.source !== "neutral" ? hSyn.score : clamp01(mSyn ?? NEUTRAL_SIGNAL));
        synergySum += synScore;
        if (!bestSynergy || synScore > bestSynergy.score) {
          bestSynergy = {
            allyName: allyHero?.name ?? String(allyMlid),
            score: synScore,
            matches: hSyn.proMatches,
          };
        }

        // How hard candidate counters our existing ally picks (ban protection value)
        const hProt = resolveHierarchicalCounter(prior, null, mlid, allyMlid, false);
        const mProt = counterCache.byPair.get(counterPairKey(mlid, allyMlid));
        const protScore = mProt !== undefined && hProt.source !== "neutral"
          ? clamp01(hProt.score * 0.72 + mProt * 0.28)
          : (hProt.source !== "neutral" ? hProt.score : clamp01(mProt ?? NEUTRAL_SIGNAL));
        protectionSum += protScore;
        if (!protectsAlly || protScore > protectsAlly.threatScore) {
          protectsAlly = { allyName: allyHero?.name ?? String(allyMlid), threatScore: protScore };
        }
      }

      const avgCounter = opposingPicks.length > 0 ? counterSum / opposingPicks.length : tierWeight(tier) * 0.5 + 0.25;
      const coverageMult = opposingPicks.length > 0 ? 0.72 + 0.28 * (enemiesCountered / opposingPicks.length) : 1;
      const counterImpact = Number(clamp01(avgCounter * coverageMult).toFixed(4));
      const synergyValue = actingPicks.length > 0 ? Number(clamp01(synergySum / actingPicks.length).toFixed(4)) : NEUTRAL_SIGNAL;
      const protectionValue = actingPicks.length > 0 ? Number(clamp01(protectionSum / actingPicks.length).toFixed(4)) : 0;
      const denyValue = opposingPicks.length > 0
        ? Number(clamp01((banThreatSum / opposingPicks.length) * 0.65 + (banRate / 100) * 0.35).toFixed(4))
        : Number(clamp01(banRate / 100).toFixed(4));

      // Composition physics (Archetype fit, Counter-Archetype, Damage Split)
      const dmgBonus = damageBalanceBonus(heroRow, actingHeroObjs);
      const damageFix = dmgBonus >= 0.09;
      const fixesDamageType = classifyHeroDamageType(heroRow);
      const archCounter = counterArchetypeBonus(heroRow, opposingArchetypeProfiles);
      const selfArchBoost = actingHeroObjs.length > 0
        ? archetypeBoost(heroRow.specialities, heroRow.rolePrimary, actingArchetypeProfiles)
        : 0;
      const physicsBonus100 = (dmgBonus + archCounter.bonus + selfArchBoost * 0.35) * 100;

      const counterPickScore = Number(clamp01(
        counterImpact * 0.62 +
        (tierScore / 100) * 0.18 +
        synergyValue * 0.1 +
        archCounter.bonus * 0.8 +
        (fillsLane ? 0.05 : 0)
      ).toFixed(4));

      const metaRawScore =
        tierScore * 0.40 +
        winRate * 0.27 +
        pickRate * 0.14 +
        banRate * 0.07 +
        flexValue * 0.05 +
        (fillsLane ? 4 : 0);
      const metaScore = Number(metaRawScore.toFixed(4));

      const pickRawScore =
        baseWeights.counterWeight * counterPickScore * 100 +
        baseWeights.tierWeight * tierScore +
        baseWeights.flexWeight * flexValue +
        baseWeights.banRateWeight * banRate +
        baseWeights.pickRateWeight * pickRate +
        baseWeights.winRateWeight * winRate +
        baseWeights.laneBonusWeight * laneBonus +
        (synergyValue - 0.5) * 20 +
        physicsBonus100;
      const pickScore = Number(Math.max(0, pickRawScore).toFixed(4));

      const fillsEnemyMissingLane = (candLanes.find((l) => opposingMissingSet.has(l)) ?? null) as DraftLane | null;
      const phase2LaneBoost =
        isPhase2Ban && opposingMissingSet.size > 0 && opposingMissingSet.size < 5
          ? fillsEnemyMissingLane !== null
            ? 16
            : candLanes.length > 0
              ? -8
              : 0
          : 0;

      const banRawScore =
        protectionValue * 34 +
        denyValue * 28 +
        tierScore * 0.30 +
        banRate * 0.25 +
        winRate * 0.10 +
        phase2LaneBoost;
      const banScore = Number(banRawScore.toFixed(4));

      return {
        mlid,
        tier,
        tierScore,
        banRate,
        pickRate,
        winRate,
        candLanes,
        fillsLane,
        fillsEnemyMissingLane,
        damageFix,
        fixesDamageType,
        bestCounter,
        bestSynergy,
        protectsAlly,
        deniesEnemySynergy: bestSynergyWithEnemy,
        counteredArchetype: archCounter.counteredArchetype,
        flexValue,
        coverageBoost,
        feasibilityGain: Math.max(0, Number(feasibilityGain.toFixed(4))),
        counterPickScore,
        metaScore,
        pickScore,
        banScore,
        counterImpact,
        tierPower: Number((tierScore / 100).toFixed(4)),
        laneCoverage: Number(coverageBoost.toFixed(4)),
        denyValue,
        synergyValue,
        protectionValue,
      };
    }).filter((r): r is NonNullable<typeof r> => r !== null);

    scored.sort((a, b) => b.pickScore - a.pickScore);

    // Precompute what-if win prob previews only for top shortlisted picks
    const previewCache = new Map<number, PreviewDelta | null>();
    function getPreviewForCandidate(row: (typeof scored)[number]): PreviewDelta | null {
      if (previewCache.has(row.mlid)) return previewCache.get(row.mlid) ?? null;
      if (!baseWinEval) {
        const simple = {
          winProbDelta: 0,
          projectedWinProb: 50,
          fillsLane: row.fillsLane,
          damageFix: row.damageFix,
        };
        previewCache.set(row.mlid, simple);
        return simple;
      }
      const nextAlly = turnSide === "ally" ? [...body.allyMlids, row.mlid] : body.allyMlids;
      const nextEnemy = turnSide === "enemy" ? [...body.enemyMlids, row.mlid] : body.enemyMlids;
      const sim = evaluateTeamWinProb({
        allyMlids: nextAlly,
        enemyMlids: nextEnemy,
        heroCatalog,
        tierMap,
        sharedRolePoolMap,
        counterCache,
        synergyCache,
        prior,
      });
      const baseProb = turnSide === "ally" ? baseWinEval.allyWinProb : baseWinEval.enemyWinProb;
      const projProb = turnSide === "ally" ? sim.allyWinProb : sim.enemyWinProb;
      const preview: PreviewDelta = {
        winProbDelta: Number((projProb - baseProb).toFixed(1)),
        projectedWinProb: projProb,
        fillsLane: row.fillsLane,
        damageFix: row.damageFix,
      };
      previewCache.set(row.mlid, preview);
      return preview;
    }

    function makeRec(
      row: (typeof scored)[number],
      score: number,
      kind: "meta" | "flex" | "counter" | "ban",
      withPreview: boolean
    ): RecommendationRow {
      const reasons = buildTacticalReasons({
        kind: kind === "ban" ? "ban" : "pick",
        tier: row.tier,
        winRatePct: row.winRate,
        banRatePct: row.banRate,
        fillsLane: row.fillsLane,
        flexLanes: row.candLanes,
        damageFix: row.damageFix,
        fixesDamageType: row.fixesDamageType,
        bestCounter: row.bestCounter,
        bestSynergy: row.bestSynergy,
        counteredArchetype: row.counteredArchetype,
        protectsAlly: row.protectsAlly,
        deniesEnemySynergy: row.deniesEnemySynergy,
        isEarlyBlind: pickPhase === "meta",
      });

      return {
        mlid: row.mlid,
        score: Number(score.toFixed(4)),
        tier: row.tier,
        pickPhase: kind === "ban" ? undefined : pickPhase,
        reasons,
        breakdown: {
          counterImpact: row.counterImpact,
          tierPower: row.tierPower,
          laneCoverage: row.laneCoverage,
          flexValue: Number((row.flexValue / 100).toFixed(4)),
          feasibilityGain: row.feasibilityGain,
          denyValue: row.denyValue,
          synergyValue: row.synergyValue,
          denialValue: row.denyValue,
          protectionValue: row.protectionValue,
        },
        preview: withPreview && kind !== "ban" ? getPreviewForCandidate(row) : null,
      };
    }

    const recommendedPicks = scored.slice(0, PICK_REC_COUNT).map((row) => makeRec(row, row.pickScore, pickPhase, true));
    const sortedBanCandidates = [...scored].sort((a, b) => b.banScore - a.banScore);
    const recommendedBans = sortedBanCandidates
      .slice(0, BAN_REC_COUNT)
      .map((row) => makeRec(row, row.banScore, "ban", false));
    const maxBanScore = Math.max(1, sortedBanCandidates[0]?.banScore ?? 1);
    const banIntel: DraftBanIntel = {
      phase: isPhase2Ban ? "phase2" : "phase1",
      enemyMissingLanes: opposingMissingLanes,
      targets: sortedBanCandidates.slice(0, 5).map((row) => {
        let category: DraftBanIntelCategory = "meta_threat";
        if (row.protectsAlly && row.protectsAlly.threatScore >= 0.54) {
          category = "protect_ally";
        } else if (row.deniesEnemySynergy && row.deniesEnemySynergy.synergyScore >= 0.54) {
          category = "break_combo";
        } else if (isPhase2Ban && row.fillsEnemyMissingLane) {
          category = "lane_denial";
        }
        const rel = clamp01(row.banScore / maxBanScore);
        return {
          mlid: row.mlid,
          denialScore: Math.max(50, Math.min(98, Math.round(56 + rel * 40))),
          fillsEnemyLane: row.fillsEnemyMissingLane,
          category,
          protectsAllyName: row.protectsAlly?.allyName ?? null,
          breaksComboWithName: row.deniesEnemySynergy?.enemyName ?? null
        };
      })
    };
    const recommendedMetaPicks = [...scored]
      .sort((a, b) => b.metaScore - a.metaScore)
      .slice(0, PICK_REC_COUNT)
      .map((row) => makeRec(row, row.metaScore, "meta", true));
    const recommendedCounterPicks = [...scored]
      .sort((a, b) => b.counterPickScore - a.counterPickScore)
      .slice(0, PICK_REC_COUNT)
      .map((row) => makeRec(row, row.counterPickScore * 100, "counter", true));

    const totalMaps = rankStatsMap.size + prior.totalCommunityVotes + prior.totalProMaps;
    const capabilities = buildEngineCapabilities(totalMaps);
    const readiness = buildEngineReadiness(totalMaps);
    const degradedReason = buildDegradedReason(totalMaps);

    const notes: string[] = [];
    if (actingDamageBalance.warning) {
      notes.push(actingDamageBalance.warning);
    }
    if (actingMissingRoles.size > 0) {
      notes.push(`Missing lanes: ${Array.from(actingMissingRoles).join(", ")}.`);
    }
    if (actingArchetype && actingArchetype.primary !== "balanced") {
      notes.push(`Team identity: ${actingArchetype.primary} (${Math.round(actingArchetype.confidence * 100)}%).`);
    }

    return {
      recommendedPicks,
      recommendedBans,
      recommendedMetaPicks,
      recommendedCounterPicks,
      notes,
      banIntel,
      archetype: actingArchetype,
      draftProbability: baseWinEval
        ? {
            allyWinProb: baseWinEval.allyWinProb,
            enemyWinProb: baseWinEval.enemyWinProb,
            confidence: baseWinEval.confidence,
          }
        : null,
      dataset: {
        engine: engineId,
        totalMaps,
        generatedAt: new Date(prior.loadedAt).toISOString(),
        unmatchedHeroes: [],
        readiness,
        capabilities,
        degradedReason,
      },
    };
  }

  // ── 6. matchupDraft ──────────────────────────────────────────────────────

  async function matchupDraft(body: {
    allyMlids: number[];
    enemyMlids: number[];
    allyLaneMlids?: number[];
    enemyLaneMlids?: number[];
  }): Promise<MatchupResponse> {
    const ally = body.allyMlids.slice().sort((a, b) => a - b);
    const enemy = body.enemyMlids.slice().sort((a, b) => a - b);

    const [heroCatalog, tierMap, rolePoolMap, counterCache, synergyCache, prior] = await Promise.all([
      loadHeroCatalog(),
      loadTierMap(),
      loadRolePoolMap(),
      loadCounterMatrixMap(),
      loadSynergyMatrixMap(),
      loadConsensusPrior(),
    ]);

    const rolePoolEntries = Array.from(rolePoolMap.entries()).map(([mlid, entries]) => ({
      mlid,
      lanes: entries.map((e) => e.lane),
    }));
    const sharedRolePoolMap = buildRolePoolMap(rolePoolEntries);

    const evalRes = evaluateTeamWinProb({
      allyMlids: ally,
      enemyMlids: enemy,
      heroCatalog,
      tierMap,
      sharedRolePoolMap,
      counterCache,
      synergyCache,
      prior,
    });

    const diff = evalRes.allyScore - evalRes.enemyScore;
    const verdict = Math.abs(diff) < 1.8
      ? "Balanced draft"
      : diff > 0
        ? "Ally draft advantage"
        : "Enemy draft advantage";

    const buildTopPairs = (src: number[], target: number[]) => {
      const pairs: Array<{ counterMlid: number; enemyMlid: number; score: number }> = [];
      for (const c of src) {
        for (const e of target) {
          const h = resolveHierarchicalCounter(prior, null, c, e, false);
          const m = counterCache.byPair.get(counterPairKey(c, e));
          const s = m !== undefined && h.source !== "neutral" ? clamp01(h.score * 0.72 + m * 0.28) : (h.source !== "neutral" ? h.score : (m ?? NEUTRAL_SIGNAL));
          if (s >= 0.52) pairs.push({ counterMlid: c, enemyMlid: e, score: Number(s.toFixed(4)) });
        }
      }
      return pairs.sort((a, b) => b.score - a.score).slice(0, 4);
    };

    const allyTopCounters = buildTopPairs(ally, enemy);
    const enemyTopCounters = buildTopPairs(enemy, ally);

    const keyFactors: string[] = [];
    if (evalRes.allyDmg.warning) keyFactors.push(`Ally warning: ${evalRes.allyDmg.warning}`);
    if (evalRes.enemyDmg.warning) keyFactors.push(`Enemy note: ${evalRes.enemyDmg.warning}`);
    if (allyTopCounters[0]) {
      const cName = heroCatalog.get(allyTopCounters[0].counterMlid)?.name ?? allyTopCounters[0].counterMlid;
      const eName = heroCatalog.get(allyTopCounters[0].enemyMlid)?.name ?? allyTopCounters[0].enemyMlid;
      keyFactors.push(`${cName} holds a ${Math.round(allyTopCounters[0].score * 100)}% counter edge vs ${eName}.`);
    }
    if (Math.abs(evalRes.allyCounterEdge - evalRes.enemyCounterEdge) >= 0.05) {
      keyFactors.push(evalRes.allyCounterEdge > evalRes.enemyCounterEdge
        ? "Ally lineup holds overall stronger counter interactions."
        : "Enemy lineup holds overall stronger counter interactions.");
    }
    if (Math.abs(evalRes.allySynergy - evalRes.enemySynergy) >= 0.05) {
      keyFactors.push(evalRes.allySynergy > evalRes.enemySynergy
        ? "Ally shows stronger duo synergy across picks."
        : "Enemy shows stronger duo synergy across picks.");
    }
    if (evalRes.allyFeas.missingRoles.length > 0 && ally.length >= 4) {
      keyFactors.push(`Ally still missing: ${evalRes.allyFeas.missingRoles.join(", ")}.`);
    }
    if (keyFactors.length === 0) {
      keyFactors.push("Both drafts are closely matched on tier power, counters, and lane balance.");
    }

    const totalMaps = Math.max(heroCatalog.size, prior.totalCommunityVotes + prior.totalProMaps);
    const capabilities = buildEngineCapabilities(totalMaps);
    const readiness = buildEngineReadiness(totalMaps);

    return {
      verdict,
      allyScore: evalRes.allyScore,
      enemyScore: evalRes.enemyScore,
      allyWinProb: evalRes.allyWinProb,
      enemyWinProb: evalRes.enemyWinProb,
      confidence: evalRes.confidence,
      components: {
        allyTierPower: Number(ally.reduce((sum, mlid) => sum + tierWeight(tierMap.get(mlid)), 0).toFixed(2)),
        enemyTierPower: Number(enemy.reduce((sum, mlid) => sum + tierWeight(tierMap.get(mlid)), 0).toFixed(2)),
        allyCounterEdge: Number(evalRes.allyCounterEdge.toFixed(4)),
        enemyCounterEdge: Number(evalRes.enemyCounterEdge.toFixed(4)),
        allySynergy: Number(evalRes.allySynergy.toFixed(4)),
        enemySynergy: Number(evalRes.enemySynergy.toFixed(4)),
      },
      details: {
        ally: {
          coveredLanes: Object.keys(evalRes.allyFeas.assignment) as DraftLane[],
          missingLanes: evalRes.allyFeas.missingRoles,
          topCounterPairs: allyTopCounters,
          tierCounts: buildTierCounts(ally, tierMap),
        },
        enemy: {
          coveredLanes: Object.keys(evalRes.enemyFeas.assignment) as DraftLane[],
          missingLanes: evalRes.enemyFeas.missingRoles,
          topCounterPairs: enemyTopCounters,
          tierCounts: buildTierCounts(enemy, tierMap),
        },
        keyFactors: keyFactors.slice(0, 5),
      },
      dataset: {
        engine: engineId,
        totalMaps,
        readiness,
        capabilities,
        degradedReason: buildDegradedReason(totalMaps),
      },
    };
  }

  // ── 7. getPostmatchIntelligence ──────────────────────────────────────────

  async function getPostmatchIntelligence() {
    return {
      methodologyNote: "Community engine: data from ranked match statistics. No individual match-level intelligence available.",
      draftLogCoverage: 0,
      items: [] as TournamentPostmatchItem[],
    };
  }

  // ── Public Interface ─────────────────────────────────────────────────────

  return {
    getStatus,
    getHeroList,
    getHeroCounters,
    getHeroProfile,
    analyzeDraft,
    matchupDraft,
    getPostmatchIntelligence,
  };
}
