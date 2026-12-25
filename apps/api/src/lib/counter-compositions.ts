import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { db, counterMatrix, heroRolePool, heroStatsLatest, heroes, synergyMatrix, tierResults } from "@mlbb/db";
import {
  DRAFT_LANES,
  analyzeDamageBalance,
  buildRolePoolMap,
  classifyCounterRelation,
  computeCalibratedWinProb,
  counterArchetypeBonus,
  detectArchetypes,
  evaluateDraftFeasibility,
  type CounterCompositionLaneSlot,
  type CounterCompositionOption,
  type CounterCompositionStrategyKey,
  type CounterCompositionsResponse,
  type DraftLane,
  type HeroBuildsPayload,
  type Lane,
  type MetaCompPlayStyle,
  type Tier,
  type TierResultRow
} from "@mlbb/shared";
import { cacheGet, cacheSet } from "./cache.js";
import {
  counterPairKey,
  loadConsensusPrior,
  resolveHierarchicalCounter,
  resolveHierarchicalSynergy,
  synergyPairKey,
  type ConsensusPrior
} from "./consensus-prior.js";
import { loadPersistedTournamentDataset } from "./tournament-snapshot-store.js";

const L1_TTL_MS = 5 * 60 * 1000;
const L2_TTL_SECONDS = 900;
const NEUTRAL_SIGNAL = 0.5;
const BEAM_WIDTH = 28;
const CANDIDATES_PER_LANE = 12;
const BEAM_LANE_ORDER: DraftLane[] = ["roam", "mid", "jungle", "exp", "gold"];

const TIER_BASE_SCORE: Record<Tier, number> = {
  SS: 1.0,
  S: 0.86,
  A: 0.72,
  B: 0.56,
  C: 0.4,
  D: 0.25
};

type HeroRecord = {
  mlid: number;
  name: string;
  imageKey: string;
  rolePrimary: string;
  roleSecondary: string | null;
  lanes: string[];
  specialities: string[];
};

type HeroStatNormalized = {
  winRate: number;
  pickRate: number;
  banRate: number;
  tier: Tier | null;
};

type PersistedCounterEntry = {
  candidateMlid: number;
  enemyMlid: number;
  matches: number;
  sameLaneMatches: number;
  score: number;
};

type PersistedHeroAggLite = {
  winRate?: number;
  pickRate?: number;
  banRate?: number;
  tier?: Tier;
};

type PersistedDatasetLite = {
  counterPairs?: Array<[string, PersistedCounterEntry]>;
  heroes?: Array<[number, PersistedHeroAggLite]>;
};

type CandidateMetrics = {
  mlid: number;
  avgCounter: number;
  metaPower: number;
  primaryTargetMlid: number;
  primaryTargetName: string;
  primaryTargetScore: number;
  sameLaneCounter: boolean;
  archetypeBonus: number;
  isEarlyAggro: boolean;
  isTeamfight: boolean;
  isPickOff: boolean;
  isSustain: boolean;
  isFrontline: boolean;
  isCc: boolean;
};

type BeamState = {
  assignment: Partial<Record<DraftLane, number>>;
  used: Set<number>;
  score: number;
};

const l1Cache = new Map<string, { expiresAt: number; payload: CounterCompositionsResponse }>();

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function toNum(value: unknown): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

function normalizeEngineSlug(raw: string | undefined): string {
  const cleaned = (raw ?? "community").trim().toLowerCase().replace(/_/g, "-");
  if (cleaned === "mct-2026" || cleaned === "mpl-id-s18" || cleaned === "mpl-ph-s18") {
    return cleaned;
  }
  return "community";
}

function engineSlugToId(slug: string): string {
  return slug.replace(/-/g, "_");
}

function heroMetaPower(stat: HeroStatNormalized | undefined): number {
  if (!stat) return 0.5;
  const wrNorm = clamp((stat.winRate - 45) / 15, 0, 1);
  const banNorm = clamp(stat.banRate / 55, 0, 1);
  const pickNorm = clamp(stat.pickRate / 25, 0, 1);
  const tierNorm = stat.tier ? TIER_BASE_SCORE[stat.tier] : 0.5;
  return clamp(wrNorm * 0.4 + tierNorm * 0.35 + banNorm * 0.15 + pickNorm * 0.1, 0, 1);
}

function classifyPlayStyle(heroesInLineup: HeroRecord[]): MetaCompPlayStyle {
  const archetypes = detectArchetypes(
    heroesInLineup.map((h) => ({ rolePrimary: h.rolePrimary, specialities: h.specialities ?? [] }))
  );
  const top = archetypes[0]?.archetype ?? "balanced";
  const second = archetypes[1]?.archetype ?? null;
  if (top === "dive") return "early_snowball";
  if (top === "burst" && second !== "teamfight") return "pick_off";
  if (top === "splitpush") return "pick_off";
  if (top === "sustain") return "sustain_obj";
  if (top === "poke") return "siege_poke";
  return "late_teamfight";
}

function pairSynergyScore(
  a: number,
  b: number,
  dbSynergyMap: Map<string, number>,
  prior: ConsensusPrior
): number {
  const dbVal = dbSynergyMap.get(synergyPairKey(a, b));
  const hier = resolveHierarchicalSynergy(prior, null, a, b, false);
  if (dbVal !== undefined && hier.source !== "neutral") {
    return clamp(hier.score * 0.65 + dbVal * 0.35, 0, 1);
  }
  if (hier.source !== "neutral") return hier.score;
  if (dbVal !== undefined) return dbVal;
  return NEUTRAL_SIGNAL;
}

function avgTeamSynergy(
  mlids: number[],
  dbSynergyMap: Map<string, number>,
  prior: ConsensusPrior
): number {
  if (mlids.length < 2) return NEUTRAL_SIGNAL;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < mlids.length; i += 1) {
    for (let j = i + 1; j < mlids.length; j += 1) {
      const a = mlids[i];
      const b = mlids[j];
      if (a === undefined || b === undefined) continue;
      sum += pairSynergyScore(a, b, dbSynergyMap, prior);
      count += 1;
    }
  }
  return count > 0 ? sum / count : NEUTRAL_SIGNAL;
}

function countSharedHeroes(a: number[], b: number[]): number {
  const setA = new Set(a);
  let shared = 0;
  for (const id of b) {
    if (setA.has(id)) shared += 1;
  }
  return shared;
}

function scoreLineup(params: {
  mlids: number[];
  strategy: CounterCompositionStrategyKey;
  metricsByMlid: Map<number, CandidateMetrics>;
  heroByMlid: Map<number, HeroRecord>;
  dbSynergyMap: Map<string, number>;
  prior: ConsensusPrior;
}): number {
  const { mlids, strategy, metricsByMlid, heroByMlid, dbSynergyMap, prior } = params;
  if (mlids.length === 0) return 0;

  let counterSum = 0;
  let metaSum = 0;
  let archSum = 0;
  let earlyHits = 0;
  let tfHits = 0;
  let pickHits = 0;
  let susHits = 0;
  let frontlineHits = 0;
  let ccHits = 0;
  const heroObjs: HeroRecord[] = [];

  for (const mlid of mlids) {
    const m = metricsByMlid.get(mlid);
    const h = heroByMlid.get(mlid);
    if (m) {
      counterSum += m.avgCounter;
      metaSum += m.metaPower;
      archSum += m.archetypeBonus;
      if (m.isEarlyAggro) earlyHits += 1;
      if (m.isTeamfight) tfHits += 1;
      if (m.isPickOff) pickHits += 1;
      if (m.isSustain) susHits += 1;
      if (m.isFrontline) frontlineHits += 1;
      if (m.isCc) ccHits += 1;
    }
    if (h) heroObjs.push(h);
  }

  const n = mlids.length;
  const counterAvg = counterSum / n;
  const metaAvg = metaSum / n;
  const archAvg = archSum / n;
  const synAvg = avgTeamSynergy(mlids, dbSynergyMap, prior);

  const dmg = analyzeDamageBalance(
    heroObjs.map((h) => ({
      rolePrimary: h.rolePrimary,
      roleSecondary: h.roleSecondary,
      specialities: h.specialities ?? []
    }))
  );

  let balanceScore = clamp(0.95 - dmg.penalty * 3.5, 0.2, 1.0);
  if (n >= 4) {
    if (frontlineHits === 0) balanceScore -= 0.16;
    if (ccHits === 0) balanceScore -= 0.1;
  } else if (n >= 3 && frontlineHits >= 1) {
    balanceScore += 0.04;
  }
  balanceScore = clamp(balanceScore, 0.1, 1.0);

  let styleBonus = 0;
  if (strategy === "early_snowball") {
    styleBonus = (earlyHits / n) * 0.16;
  } else if (strategy === "teamfight_5v5") {
    styleBonus = ((tfHits + ccHits * 0.5) / n) * 0.14;
  } else if (strategy === "pick_off") {
    styleBonus = (pickHits / n) * 0.16;
  } else if (strategy === "sustain_obj") {
    styleBonus = ((susHits + frontlineHits * 0.4) / n) * 0.15;
  }

  return counterAvg * 0.52 + synAvg * 0.2 + balanceScore * 0.14 + metaAvg * 0.1 + archAvg * 0.25 + styleBonus;
}

function runDiverseBeamSearch(params: {
  strategy: CounterCompositionStrategyKey;
  topByLane: Record<DraftLane, number[]>;
  metricsByMlid: Map<number, CandidateMetrics>;
  heroByMlid: Map<number, HeroRecord>;
  dbSynergyMap: Map<string, number>;
  prior: ConsensusPrior;
  existingLineups: number[][];
  maxShared: number;
}): { assignment: Record<DraftLane, number>; heroMlids: number[]; score: number } | null {
  const { strategy, topByLane, metricsByMlid, heroByMlid, dbSynergyMap, prior, existingLineups, maxShared } = params;

  let beam: BeamState[] = [{ assignment: {}, used: new Set<number>(), score: 0 }];

  for (const lane of BEAM_LANE_ORDER) {
    const laneCands = topByLane[lane];
    const nextBeam: BeamState[] = [];

    for (const state of beam) {
      for (const mlid of laneCands) {
        if (state.used.has(mlid)) continue;
        const nextUsed = new Set(state.used);
        nextUsed.add(mlid);
        const nextAssign: Partial<Record<DraftLane, number>> = { ...state.assignment, [lane]: mlid };
        const mlids = Array.from(nextUsed);
        const score = scoreLineup({ mlids, strategy, metricsByMlid, heroByMlid, dbSynergyMap, prior });
        nextBeam.push({ assignment: nextAssign, used: nextUsed, score });
      }
    }

    nextBeam.sort((a, b) => b.score - a.score);
    // Keep extra states on final lane so diversity filter can pick the best distinct lineup
    const cap = lane === "gold" ? BEAM_WIDTH * 6 : BEAM_WIDTH;
    beam = nextBeam.slice(0, cap);
    if (beam.length === 0) return null;
  }

  for (const state of beam) {
    const mlids = DRAFT_LANES.map((l) => state.assignment[l]).filter((v): v is number => typeof v === "number");
    if (mlids.length !== 5) continue;
    const violates = existingLineups.some((prev) => countSharedHeroes(mlids, prev) > maxShared);
    if (violates) continue;
    return {
      assignment: state.assignment as Record<DraftLane, number>,
      heroMlids: mlids,
      score: state.score
    };
  }

  return null;
}

export async function getTopCounterCompositions(
  engineRaw: string,
  enemyMlidsRaw: number[],
  limit = 3
): Promise<CounterCompositionsResponse> {
  const engineSlug = normalizeEngineSlug(engineRaw);
  const engineId = engineSlugToId(engineSlug);
  const enemyMlids = Array.from(
    new Set(enemyMlidsRaw.filter((id) => Number.isInteger(id) && id > 0))
  ).slice(0, 5);

  const sortedKey = [...enemyMlids].sort((a, b) => a - b).join(",");
  const safeLimit = Math.max(1, Math.min(3, Math.floor(limit)));
  const cacheKey = `draft:counter-comps:v2:${engineSlug}:${sortedKey}:${safeLimit}`;

  const l1 = l1Cache.get(cacheKey);
  if (l1 && l1.expiresAt > Date.now()) {
    return l1.payload;
  }

  const l2 = await cacheGet<CounterCompositionsResponse>(cacheKey);
  if (l2) {
    l1Cache.set(cacheKey, { expiresAt: Date.now() + L1_TTL_MS, payload: l2 });
    return l2;
  }

  const isTournament = engineSlug !== "community";
  const [heroRows, rolePoolRows, latestStatsRows, tierRowResult, dbCounterRows, dbSynergyRows, prior, tournDataset] =
    await Promise.all([
      db
        .select({
          mlid: heroes.mlid,
          name: heroes.name,
          imageKey: heroes.imageKey,
          rolePrimary: heroes.rolePrimary,
          roleSecondary: heroes.roleSecondary,
          lanes: heroes.lanes,
          specialities: heroes.specialities
        })
        .from(heroes)
        .orderBy(asc(heroes.mlid)),
      db
        .select({
          mlid: heroRolePool.mlid,
          lane: heroRolePool.lane,
          confidence: heroRolePool.confidence
        })
        .from(heroRolePool),
      db
        .select({
          mlid: heroStatsLatest.mlid,
          winRate: heroStatsLatest.winRate,
          pickRate: heroStatsLatest.pickRate,
          banRate: heroStatsLatest.banRate
        })
        .from(heroStatsLatest)
        .where(eq(heroStatsLatest.timeframe, "7d")),
      db
        .select({ rows: tierResults.rows })
        .from(tierResults)
        .where(and(eq(tierResults.timeframe, "7d"), eq(tierResults.segment, "all")))
        .orderBy(desc(tierResults.computedAt))
        .limit(1),
      enemyMlids.length > 0
        ? db
            .select({
              enemyMlid: counterMatrix.enemyMlid,
              counterMlid: counterMatrix.counterMlid,
              score: counterMatrix.score
            })
            .from(counterMatrix)
            .where(and(eq(counterMatrix.timeframe, "7d"), inArray(counterMatrix.enemyMlid, enemyMlids)))
        : Promise.resolve([]),
      db
        .select({
          heroMlid: synergyMatrix.heroMlid,
          synergyMlid: synergyMatrix.synergyMlid,
          score: synergyMatrix.score
        })
        .from(synergyMatrix)
        .where(and(eq(synergyMatrix.timeframe, "7d"), ne(synergyMatrix.heroMlid, synergyMatrix.synergyMlid))),
      loadConsensusPrior(),
      isTournament ? loadPersistedTournamentDataset<PersistedDatasetLite>(engineId) : Promise.resolve(null)
    ]);

  const heroByMlid = new Map<number, HeroRecord>();
  for (const row of heroRows) {
    heroByMlid.set(row.mlid, {
      mlid: row.mlid,
      name: row.name,
      imageKey: row.imageKey,
      rolePrimary: row.rolePrimary,
      roleSecondary: row.roleSecondary,
      lanes: Array.isArray(row.lanes) ? row.lanes : [],
      specialities: Array.isArray(row.specialities) ? row.specialities : []
    });
  }

  const enemySet = new Set(enemyMlids);
  const enemyHeroes = enemyMlids
    .map((id) => heroByMlid.get(id))
    .filter((h): h is HeroRecord => Boolean(h));

  if (enemyHeroes.length === 0) {
    return {
      engine: engineSlug,
      enemyMlids,
      generatedAt: new Date().toISOString(),
      options: []
    };
  }

  // Stats & Tiers
  const statsByMlid = new Map<number, HeroStatNormalized>();
  for (const row of latestStatsRows) {
    statsByMlid.set(row.mlid, {
      winRate: clamp(toNum(row.winRate) <= 1 ? toNum(row.winRate) * 100 : toNum(row.winRate), 35, 70),
      pickRate: clamp(toNum(row.pickRate) <= 1 ? toNum(row.pickRate) * 100 : toNum(row.pickRate), 0, 100),
      banRate: clamp(toNum(row.banRate) <= 1 ? toNum(row.banRate) * 100 : toNum(row.banRate), 0, 100),
      tier: null
    });
  }

  const tierRawRows = (tierRowResult[0]?.rows ?? []) as unknown as TierResultRow[];
  for (const r of tierRawRows) {
    const mlid = Number(r.mlid);
    const prev = statsByMlid.get(mlid);
    if (prev && r.tier) {
      prev.tier = r.tier;
    }
  }

  if (tournDataset?.heroes) {
    for (const [mlid, agg] of tournDataset.heroes) {
      const prev = statsByMlid.get(mlid);
      const wr = agg.winRate !== undefined ? (agg.winRate <= 1 ? agg.winRate * 100 : agg.winRate) : prev?.winRate ?? 50;
      const pr = agg.pickRate !== undefined ? (agg.pickRate <= 1 ? agg.pickRate * 100 : agg.pickRate) : prev?.pickRate ?? 0;
      const br = agg.banRate !== undefined ? (agg.banRate <= 1 ? agg.banRate * 100 : agg.banRate) : prev?.banRate ?? 0;
      statsByMlid.set(mlid, {
        winRate: clamp(wr, 35, 70),
        pickRate: clamp(pr, 0, 100),
        banRate: clamp(br, 0, 100),
        tier: agg.tier ?? prev?.tier ?? null
      });
    }
  }

  // DB Counter & Synergy lookups
  const dbCounterMap = new Map<string, number>();
  for (const row of dbCounterRows) {
    dbCounterMap.set(counterPairKey(row.counterMlid, row.enemyMlid), clamp(toNum(row.score), 0, 1));
  }

  const tournCounterMap = new Map<string, PersistedCounterEntry>();
  if (tournDataset?.counterPairs) {
    for (const [, entry] of tournDataset.counterPairs) {
      tournCounterMap.set(counterPairKey(entry.candidateMlid, entry.enemyMlid), entry);
    }
  }

  const dbSynergyMap = new Map<string, number>();
  for (const row of dbSynergyRows) {
    const key = synergyPairKey(row.heroMlid, row.synergyMlid);
    if (!dbSynergyMap.has(key)) {
      dbSynergyMap.set(key, clamp(toNum(row.score), 0, 1));
    }
  }

  // Role pool — strictly official meta lanes (confidence >= 0.9) so heroes never land off-role
  // (e.g. never put Estes/Lolita in Mid, Argus in Gold, or Lesley in Mid).
  const poolEntries = rolePoolRows
    .filter((r) => toNum(r.confidence) >= 0.9)
    .map((r) => ({ mlid: r.mlid, lanes: [r.lane as DraftLane] }));
  const groupedPool = new Map<number, Set<DraftLane>>();
  for (const e of poolEntries) {
    const set = groupedPool.get(e.mlid) ?? new Set<DraftLane>();
    for (const l of e.lanes) set.add(l);
    groupedPool.set(e.mlid, set);
  }
  const rolePool = buildRolePoolMap(
    Array.from(heroByMlid.values()).map((h) => {
      const fromDb = groupedPool.get(h.mlid);
      const fallback = (h.lanes ?? []).filter((l): l is DraftLane => DRAFT_LANES.includes(l as DraftLane));
      return {
        mlid: h.mlid,
        lanes: fromDb && fromDb.size > 0 ? Array.from(fromDb) : fallback
      };
    })
  );

  // Enemy archetypes
  const enemyArchetypes = detectArchetypes(
    enemyHeroes.map((h) => ({ rolePrimary: h.rolePrimary, specialities: h.specialities ?? [] }))
  );

  // Score every eligible candidate vs the 5 enemies
  const metricsByMlid = new Map<number, CandidateMetrics>();
  for (const h of heroByMlid.values()) {
    if (enemySet.has(h.mlid)) continue;
    const hLanes = rolePool.get(h.mlid) ?? [];
    if (hLanes.length === 0) continue;

    let counterSum = 0;
    let bestTarget: { mlid: number; name: string; score: number; sameLane: boolean } | null = null;

    for (const enemy of enemyHeroes) {
      const pair = counterPairKey(h.mlid, enemy.mlid);
      const localPair = isTournament ? tournCounterMap.get(pair) ?? null : null;
      const hier = resolveHierarchicalCounter(prior, localPair, h.mlid, enemy.mlid, isTournament);
      const dbScore = dbCounterMap.get(pair);

      let score = hier.score;
      if (dbScore !== undefined) {
        score = hier.source === "neutral"
          ? dbScore
          : hier.source === "community"
            ? clamp(hier.score * 0.68 + dbScore * 0.32, 0, 1)
            : clamp(hier.score * 0.8 + dbScore * 0.2, 0, 1);
      }
      const sameLane = classifyCounterRelation(hLanes, enemy.lanes) === "lane";
      const targetRankScore = score + (sameLane ? 0.04 : 0);

      counterSum += score;
      if (!bestTarget || targetRankScore > bestTarget.score + (bestTarget.sameLane ? 0.04 : 0)) {
        bestTarget = {
          mlid: enemy.mlid,
          name: enemy.name,
          score,
          sameLane
        };
      }
    }

    const avgCounter = counterSum / enemyHeroes.length;
    const metaPower = heroMetaPower(statsByMlid.get(h.mlid));
    const arch = counterArchetypeBonus(
      { rolePrimary: h.rolePrimary, roleSecondary: h.roleSecondary, specialities: h.specialities ?? [] },
      enemyArchetypes
    );
    const specs = h.specialities ?? [];
    const roleP = h.rolePrimary.toLowerCase();
    const roleS = (h.roleSecondary ?? "").toLowerCase();

    metricsByMlid.set(h.mlid, {
      mlid: h.mlid,
      avgCounter,
      metaPower,
      primaryTargetMlid: bestTarget?.mlid ?? enemyHeroes[0]!.mlid,
      primaryTargetName: bestTarget?.name ?? enemyHeroes[0]!.name,
      primaryTargetScore: bestTarget?.score ?? NEUTRAL_SIGNAL,
      sameLaneCounter: bestTarget?.sameLane ?? false,
      archetypeBonus: arch.bonus,
      isEarlyAggro: specs.includes("Chase") || specs.includes("Burst") || roleP === "assassin",
      isTeamfight: specs.includes("Crowd Control") || specs.includes("Initiator") || specs.includes("Magic Damage"),
      isPickOff: specs.includes("Burst") || specs.includes("Charge") || specs.includes("Control"),
      isSustain: specs.includes("Regen") || specs.includes("Guard") || roleP === "support",
      isFrontline: roleP === "tank" || roleS === "tank" || roleP === "fighter",
      isCc: specs.includes("Crowd Control") || specs.includes("Control") || roleP === "tank"
    });
  }

  // Pick top candidates per lane (preferring official meta lanes)
  const topByLane: Record<DraftLane, number[]> = { exp: [], jungle: [], mid: [], gold: [], roam: [] };
  for (const lane of DRAFT_LANES) {
    const scored: Array<{ mlid: number; rank: number }> = [];
    for (const [mlid, lanes] of rolePool) {
      if (enemySet.has(mlid) || !lanes.includes(lane)) continue;
      const m = metricsByMlid.get(mlid);
      if (!m) continue;
      scored.push({ mlid, rank: m.avgCounter * 0.7 + m.metaPower * 0.3 + m.archetypeBonus * 0.35 });
    }
    scored.sort((a, b) => b.rank - a.rank);
    topByLane[lane] = scored.slice(0, CANDIDATES_PER_LANE).map((x) => x.mlid);
  }

  // 3-pass diverse beam search
  const selectedRaw: Array<{
    strategy: CounterCompositionStrategyKey;
    assignment: Record<DraftLane, number>;
    heroMlids: number[];
    playStyle: MetaCompPlayStyle;
  }> = [];

  const pass1 = runDiverseBeamSearch({
    strategy: "best_counter",
    topByLane,
    metricsByMlid,
    heroByMlid,
    dbSynergyMap,
    prior,
    existingLineups: [],
    maxShared: 5
  });

  if (pass1) {
    const p1Style = classifyPlayStyle(
      pass1.heroMlids.map((id) => heroByMlid.get(id)).filter((h): h is HeroRecord => Boolean(h))
    );
    selectedRaw.push({ strategy: "best_counter", ...pass1, playStyle: p1Style });
  }

  const remainingStrategies: CounterCompositionStrategyKey[] =
    selectedRaw[0]?.playStyle === "early_snowball"
      ? ["teamfight_5v5", "sustain_obj", "pick_off"]
      : selectedRaw[0]?.playStyle === "late_teamfight"
        ? ["early_snowball", "pick_off", "sustain_obj"]
        : ["early_snowball", "teamfight_5v5", "sustain_obj"];

  for (const strat of remainingStrategies) {
    if (selectedRaw.length >= safeLimit) break;
    const existing = selectedRaw.map((x) => x.heroMlids);
    let candidate = runDiverseBeamSearch({
      strategy: strat,
      topByLane,
      metricsByMlid,
      heroByMlid,
      dbSynergyMap,
      prior,
      existingLineups: existing,
      maxShared: 2
    });
    if (!candidate) {
      candidate = runDiverseBeamSearch({
        strategy: strat,
        topByLane,
        metricsByMlid,
        heroByMlid,
        dbSynergyMap,
        prior,
        existingLineups: existing,
        maxShared: 3
      });
    }
    if (candidate) {
      const style = classifyPlayStyle(
        candidate.heroMlids.map((id) => heroByMlid.get(id)).filter((h): h is HeroRecord => Boolean(h))
      );
      selectedRaw.push({ strategy: strat, ...candidate, playStyle: style });
    }
  }

  // Batch fetch core build items from Redis for all unique counter heroes
  const uniqueCounterMlids = Array.from(new Set(selectedRaw.flatMap((x) => x.heroMlids)));
  const buildMap = new Map<number, Array<{ name: string; imageUrl: string }>>();
  await Promise.all(
    uniqueCounterMlids.map(async (mlid) => {
      try {
        const build = await cacheGet<HeroBuildsPayload>(`hero:builds:v1:${mlid}`);
        const v = build?.variants?.[0];
        if (!v) return;
        const items = (v.items ?? [])
          .slice(0, 3)
          .map((it) => ({ name: it.name, imageUrl: it.imageUrl }))
          .filter((it) => Boolean(it.name));
        if (items.length > 0) buildMap.set(mlid, items);
      } catch {
        // leave empty cleanly
      }
    })
  );

  // Enemy baseline metrics for calibrated win prob
  const enemyTierAvg =
    enemyHeroes.reduce((s, h) => s + (statsByMlid.get(h.mlid)?.tier ? TIER_BASE_SCORE[statsByMlid.get(h.mlid)!.tier!] : 0.55), 0) /
    enemyHeroes.length;
  const enemySynergy = avgTeamSynergy(enemyMlids, dbSynergyMap, prior);
  const enemyDmg = analyzeDamageBalance(
    enemyHeroes.map((h) => ({
      rolePrimary: h.rolePrimary,
      roleSecondary: h.roleSecondary,
      specialities: h.specialities ?? []
    }))
  );

  const options: CounterCompositionOption[] = selectedRaw.map((raw, idx) => {
    // Re-check feasibility to ensure unique 5-lane assignment
    const feas = evaluateDraftFeasibility(raw.heroMlids, rolePool);
    const laneAssign: Record<DraftLane, number> = {
      exp: feas.assignment.exp ?? raw.assignment.exp,
      jungle: feas.assignment.jungle ?? raw.assignment.jungle,
      mid: feas.assignment.mid ?? raw.assignment.mid,
      gold: feas.assignment.gold ?? raw.assignment.gold,
      roam: feas.assignment.roam ?? raw.assignment.roam
    };

    const lanes = {} as Record<Lane, CounterCompositionLaneSlot>;
    let counterSum = 0;
    let tierSum = 0;
    const heroObjs: HeroRecord[] = [];

    for (const lane of DRAFT_LANES) {
      const mlid = laneAssign[lane];
      const h = heroByMlid.get(mlid)!;
      const st = statsByMlid.get(mlid);
      const m = metricsByMlid.get(mlid);
      heroObjs.push(h);
      counterSum += m?.avgCounter ?? NEUTRAL_SIGNAL;
      tierSum += st?.tier ? TIER_BASE_SCORE[st.tier] : 0.55;

      lanes[lane] = {
        mlid,
        name: h.name,
        imageKey: h.imageKey,
        rolePrimary: h.rolePrimary,
        lane,
        tier: st?.tier ?? null,
        winRate: Number((st?.winRate ?? 50).toFixed(1)),
        pickRate: Number((st?.pickRate ?? 0).toFixed(1)),
        banRate: Number((st?.banRate ?? 0).toFixed(1)),
        counterScore: Math.round(clamp((m?.avgCounter ?? NEUTRAL_SIGNAL) * 100, 45, 99)),
        primaryTargetMlid: m?.primaryTargetMlid ?? enemyHeroes[0]!.mlid,
        primaryTargetName: m?.primaryTargetName ?? enemyHeroes[0]!.name,
        primaryTargetScore: Math.round(clamp((m?.primaryTargetScore ?? NEUTRAL_SIGNAL) * 100, 45, 99)),
        sameLaneCounter: m?.sameLaneCounter ?? false,
        coreItems: buildMap.get(mlid) ?? []
      };
    }

    const avgCounter = counterSum / 5;
    const allyTierAvg = tierSum / 5;
    const allySyn = avgTeamSynergy(raw.heroMlids, dbSynergyMap, prior);
    const allyDmg = analyzeDamageBalance(
      heroObjs.map((h) => ({
        rolePrimary: h.rolePrimary,
        roleSecondary: h.roleSecondary,
        specialities: h.specialities ?? []
      }))
    );

    const cal = computeCalibratedWinProb({
      allyTierAvg,
      enemyTierAvg,
      allyCounterEdge: clamp(0.5 + (avgCounter - 0.5) * 1.15, 0.25, 0.85),
      enemyCounterEdge: clamp(0.5 - (avgCounter - 0.5) * 1.05, 0.2, 0.75),
      allySynergy: allySyn,
      enemySynergy,
      allyLaneRatio: 1,
      enemyLaneRatio: 1,
      allyArchetypeEdge: 0.56,
      enemyArchetypeEdge: 0.44,
      allyDamagePenalty: allyDmg.penalty,
      enemyDamagePenalty: enemyDmg.penalty,
      confidence: 0.78
    });

    const orderedMlids = DRAFT_LANES.map((l) => laneAssign[l]);
    return {
      rank: idx + 1,
      id: `${engineSlug}-cnt-${raw.strategy}-${orderedMlids.join("-")}`,
      strategyKey: raw.strategy,
      playStyle: raw.playStyle,
      draftWinProb: Math.round(clamp(cal.allyWinProb, 48, 78)),
      counterScore: Math.round(clamp(avgCounter * 100, 50, 96)),
      synergyScore: Math.round(clamp(62 + (allySyn - 0.42) * 82, 68, 98)),
      damageSplit: {
        physical: allyDmg.physicalCount,
        magic: allyDmg.magicCount,
        mixed: allyDmg.mixedCount
      },
      lanes,
      heroMlids: orderedMlids
    };
  });

  const payload: CounterCompositionsResponse = {
    engine: engineSlug,
    enemyMlids,
    generatedAt: new Date().toISOString(),
    options
  };

  l1Cache.set(cacheKey, { expiresAt: Date.now() + L1_TTL_MS, payload });
  await cacheSet(cacheKey, payload, L2_TTL_SECONDS);
  return payload;
}
