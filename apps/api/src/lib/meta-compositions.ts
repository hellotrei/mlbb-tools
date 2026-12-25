import { and, asc, desc, eq, ne } from "drizzle-orm";
import { db, heroRolePool, heroStatsLatest, heroes, synergyMatrix, tierResults } from "@mlbb/db";
import {
  DRAFT_LANES,
  analyzeDamageBalance,
  buildRolePoolMap,
  detectArchetypes,
  evaluateDraftFeasibility,
  type DraftLane,
  type Lane,
  type MetaCompPlayStyle,
  type MetaCompositionHeroSlot,
  type MetaCompositionItem,
  type MetaCompositionsResponse,
  type Tier,
  type TierResultRow
} from "@mlbb/shared";
import { cacheGet, cacheSet } from "./cache.js";
import { loadConsensusPrior, resolveHierarchicalSynergy, type ConsensusPrior } from "./consensus-prior.js";
import { TOURNAMENT_ENGINE_CONFIG } from "./tournament-engine-config.js";
import { loadPersistedTournamentDataset } from "./tournament-snapshot-store.js";

const L1_TTL_MS = 5 * 60 * 1000;
const L2_TTL_SECONDS = 1800;

const LEAGUE_LABELS: Record<string, string> = {
  mpl_id_s18: "MPL ID S18",
  mpl_ph_s18: "MPL PH S18",
  mct_2026: "MCT SEA 2026"
};

const TIER_BASE_SCORE: Record<Tier, number> = {
  SS: 1.0,
  S: 0.86,
  A: 0.72,
  B: 0.56,
  C: 0.4,
  D: 0.25
};

type PersistedMapLite = {
  bluePicks?: number[];
  redPicks?: number[];
  winner?: "blue" | "red";
};

type PersistedHeroAggLite = {
  winRate?: number;
  pickRate?: number;
  banRate?: number;
  picks?: number;
  bans?: number;
  tier?: Tier;
};

type PersistedDatasetLite = {
  maps?: PersistedMapLite[];
  heroes?: Array<[number, PersistedHeroAggLite]>;
  totalMaps?: number;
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
  winRate: number; // 0..100
  pickRate: number; // 0..100
  banRate: number; // 0..100
  tier: Tier | null;
};

type LineupCandidate = {
  mlids: number[];
  key: string;
  proMatches: number;
  proWins: number;
  sources: Set<string>;
  fromPreferredLeague: boolean;
};

const l1Cache = new Map<string, { expiresAt: number; payload: MetaCompositionsResponse }>();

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

function canonicalKey(mlids: number[]): string {
  return [...mlids].sort((a, b) => a - b).join(",");
}

function synergyKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function classifyPlayStyle(heroesInLineup: HeroRecord[]): { playStyle: MetaCompPlayStyle; topConfidence: number } {
  const archetypes = detectArchetypes(
    heroesInLineup.map((h) => ({ rolePrimary: h.rolePrimary, specialities: h.specialities ?? [] }))
  );
  const top = archetypes[0]?.archetype ?? "balanced";
  const second = archetypes[1]?.archetype ?? null;
  const topConfidence = archetypes[0]?.confidence ?? 0.25;

  if (top === "dive" && (second === "burst" || second === "teamfight" || second === "splitpush")) {
    return { playStyle: "early_snowball", topConfidence };
  }
  if (top === "dive") {
    return { playStyle: "early_snowball", topConfidence };
  }
  if (top === "burst" && second !== "teamfight") {
    return { playStyle: "pick_off", topConfidence };
  }
  if (top === "splitpush") {
    return { playStyle: "pick_off", topConfidence };
  }
  if (top === "sustain") {
    return { playStyle: "sustain_obj", topConfidence };
  }
  if (top === "poke") {
    return { playStyle: "siege_poke", topConfidence };
  }
  return { playStyle: "late_teamfight", topConfidence };
}

function heroMetaPower(stat: HeroStatNormalized | undefined): number {
  if (!stat) return 0.5;
  const wrNorm = clamp((stat.winRate - 45) / 15, 0, 1);
  const banNorm = clamp(stat.banRate / 55, 0, 1);
  const pickNorm = clamp(stat.pickRate / 25, 0, 1);
  const tierNorm = stat.tier ? TIER_BASE_SCORE[stat.tier] : 0.5;
  return clamp(wrNorm * 0.4 + tierNorm * 0.35 + banNorm * 0.15 + pickNorm * 0.1, 0, 1);
}

function generateBeamCandidates(
  rolePool: Map<number, DraftLane[]>,
  heroByMlid: Map<number, HeroRecord>,
  statsByMlid: Map<number, HeroStatNormalized>,
  dbSynergyMap: Map<string, number>,
  prior: ConsensusPrior
): LineupCandidate[] {
  const topByLane: Record<DraftLane, number[]> = {
    exp: [],
    jungle: [],
    mid: [],
    gold: [],
    roam: []
  };

  for (const lane of DRAFT_LANES) {
    const scored: Array<{ mlid: number; power: number }> = [];
    for (const [mlid, lanes] of rolePool.entries()) {
      if (!lanes.includes(lane) || !heroByMlid.has(mlid)) continue;
      scored.push({ mlid, power: heroMetaPower(statsByMlid.get(mlid)) });
    }
    scored.sort((a, b) => b.power - a.power);
    topByLane[lane] = scored.slice(0, 6).map((s) => s.mlid);
  }

  const pairSyn = (a: number, b: number): number => {
    const dbScore = dbSynergyMap.get(synergyKey(a, b));
    const local = dbScore != null ? { matches: 6, score: dbScore } : null;
    return resolveHierarchicalSynergy(prior, local, a, b, false).score;
  };

  // Beam search over the 5 lanes keeping top 16 partial lineups per lane.
  let beam: Array<{ mlids: number[]; score: number }> = [{ mlids: [], score: 0 }];
  for (const lane of DRAFT_LANES) {
    const nextBeam: Array<{ mlids: number[]; score: number }> = [];
    for (const partial of beam) {
      for (const candidate of topByLane[lane]) {
        if (partial.mlids.includes(candidate)) continue;
        let synAdd = 0;
        for (const existing of partial.mlids) {
          synAdd += pairSyn(existing, candidate);
        }
        const power = heroMetaPower(statsByMlid.get(candidate));
        const nextScore = partial.score + power * 1.15 + synAdd * 0.7;
        nextBeam.push({ mlids: [...partial.mlids, candidate], score: nextScore });
      }
    }
    nextBeam.sort((a, b) => b.score - a.score);
    beam = nextBeam.slice(0, 18);
  }

  return beam.map((entry) => ({
    mlids: entry.mlids,
    key: canonicalKey(entry.mlids),
    proMatches: 0,
    proWins: 0,
    sources: new Set<string>(["Live Meta"]),
    fromPreferredLeague: false
  }));
}

export async function getTopMetaCompositions(
  rawEngine = "community",
  rawLimit = 5
): Promise<MetaCompositionsResponse> {
  const engineSlug = normalizeEngineSlug(rawEngine);
  const limit = Math.max(1, Math.min(10, Math.floor(rawLimit || 5)));
  const cacheKey = `meta:compositions:${engineSlug}:${limit}:v2`;

  const now = Date.now();
  const mem = l1Cache.get(cacheKey);
  if (mem && mem.expiresAt > now) {
    return mem.payload;
  }

  const redisHit = await cacheGet<MetaCompositionsResponse>(cacheKey);
  if (redisHit && Array.isArray(redisHit.items) && redisHit.items.length > 0) {
    l1Cache.set(cacheKey, { expiresAt: now + L1_TTL_MS, payload: redisHit });
    return redisHit;
  }

  const engineConfigs = Object.values(TOURNAMENT_ENGINE_CONFIG);

  const [heroRows, rolePoolRows, latestStatsRows, tierRowResult, synergyRows, prior, ...datasets] =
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
      db
        .select({
          heroMlid: synergyMatrix.heroMlid,
          synergyMlid: synergyMatrix.synergyMlid,
          score: synergyMatrix.score
        })
        .from(synergyMatrix)
        .where(and(eq(synergyMatrix.timeframe, "7d"), ne(synergyMatrix.heroMlid, synergyMatrix.synergyMlid))),
      loadConsensusPrior(),
      ...engineConfigs.map((cfg) => loadPersistedTournamentDataset<PersistedDatasetLite>(cfg.engineId))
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

  const laneEntriesMap = new Map<number, Set<DraftLane>>();
  for (const hero of heroRows) {
    const set = new Set<DraftLane>();
    for (const lane of hero.lanes ?? []) {
      if (DRAFT_LANES.includes(lane as DraftLane)) set.add(lane as DraftLane);
    }
    laneEntriesMap.set(hero.mlid, set);
  }
  for (const rp of rolePoolRows) {
    if (!DRAFT_LANES.includes(rp.lane as DraftLane)) continue;
    // Strictly official meta lanes (>= 0.9) so synthetic derived rows (e.g. Support->Mid, Fighter->Gold)
    // never place heroes like Marcel/Angela/Estes in Mid or Sun in Gold.
    if (toNum(rp.confidence) < 0.9) continue;
    const set = laneEntriesMap.get(rp.mlid) ?? new Set<DraftLane>();
    set.add(rp.lane as DraftLane);
    laneEntriesMap.set(rp.mlid, set);
  }

  const rolePool = buildRolePoolMap(
    Array.from(laneEntriesMap.entries()).map(([mlid, set]) => ({
      mlid,
      lanes: Array.from(set)
    }))
  );

  const tierMap = new Map<number, Tier>();
  for (const r of ((tierRowResult[0]?.rows ?? []) as unknown as TierResultRow[])) {
    tierMap.set(r.mlid, r.tier);
  }

  // Base community stats (DB values are 0..100 percentages)
  const communityStatsByMlid = new Map<number, HeroStatNormalized>();
  for (const row of latestStatsRows) {
    communityStatsByMlid.set(row.mlid, {
      winRate: Number(clamp(toNum(row.winRate), 0, 100).toFixed(1)),
      pickRate: Number(clamp(toNum(row.pickRate), 0, 100).toFixed(1)),
      banRate: Number(clamp(toNum(row.banRate), 0, 100).toFixed(1)),
      tier: tierMap.get(row.mlid) ?? null
    });
  }

  const preferredEngineId = engineSlug === "community" ? null : engineSlug.replace(/-/g, "_");
  const preferredStatsByMlid = new Map<number, HeroStatNormalized>(communityStatsByMlid);

  if (preferredEngineId) {
    const idx = engineConfigs.findIndex((c) => c.engineId === preferredEngineId);
    const ds = idx >= 0 ? datasets[idx] : null;
    if (ds?.heroes && Array.isArray(ds.heroes)) {
      for (const [mlid, agg] of ds.heroes) {
        if (!agg) continue;
        // Tournament aggregates store rates as 0..1 fractions in TournamentDataset.
        const rawWr = toNum(agg.winRate);
        const rawPr = toNum(agg.pickRate);
        const rawBr = toNum(agg.banRate);
        const scale = rawWr > 0 && rawWr <= 1 && rawPr <= 1 && rawBr <= 1 ? 100 : 1;
        preferredStatsByMlid.set(mlid, {
          winRate: Number(clamp(rawWr * scale, 0, 100).toFixed(1)),
          pickRate: Number(clamp(rawPr * scale, 0, 100).toFixed(1)),
          banRate: Number(clamp(rawBr * scale, 0, 100).toFixed(1)),
          tier: agg.tier ?? tierMap.get(mlid) ?? null
        });
      }
    }
  }

  const dbSynergyMap = new Map<string, number>();
  for (const row of synergyRows) {
    const key = synergyKey(row.heroMlid, row.synergyMlid);
    const val = clamp(toNum(row.score), 0, 1);
    const prev = dbSynergyMap.get(key);
    dbSynergyMap.set(key, prev == null ? val : (prev + val) / 2);
  }

  // Collect winning & played 5-hero compositions from persisted pro tournament datasets.
  const candidateMap = new Map<string, LineupCandidate>();
  for (let i = 0; i < engineConfigs.length; i++) {
    const cfg = engineConfigs[i];
    const ds = datasets[i];
    if (!cfg || !ds?.maps || !Array.isArray(ds.maps)) continue;
    const leagueLabel = LEAGUE_LABELS[cfg.engineId] ?? cfg.engineId.toUpperCase();
    const isPreferred = preferredEngineId !== null && cfg.engineId === preferredEngineId;

    for (const m of ds.maps) {
      const sides: Array<{ picks: number[]; won: boolean }> = [];
      if (Array.isArray(m.bluePicks) && m.bluePicks.length === 5) {
        sides.push({ picks: m.bluePicks, won: m.winner === "blue" });
      }
      if (Array.isArray(m.redPicks) && m.redPicks.length === 5) {
        sides.push({ picks: m.redPicks, won: m.winner === "red" });
      }

      for (const side of sides) {
        const unique = Array.from(new Set(side.picks.filter((id) => Number.isInteger(id) && heroByMlid.has(id))));
        if (unique.length !== 5) continue;
        const key = canonicalKey(unique);
        let existing = candidateMap.get(key);
        if (!existing) {
          existing = {
            mlids: unique,
            key,
            proMatches: 0,
            proWins: 0,
            sources: new Set<string>(),
            fromPreferredLeague: false
          };
          candidateMap.set(key, existing);
        }
        existing.proMatches += 1;
        if (side.won) existing.proWins += 1;
        existing.sources.add(leagueLabel);
        if (isPreferred) existing.fromPreferredLeague = true;
      }
    }
  }

  const allCandidates: LineupCandidate[] = Array.from(candidateMap.values()).filter((c) => c.proWins > 0);
  if (allCandidates.length < limit * 3 || engineSlug === "community") {
    const beamCandidates = generateBeamCandidates(rolePool, heroByMlid, preferredStatsByMlid, dbSynergyMap, prior);
    for (const bc of beamCandidates) {
      if (!candidateMap.has(bc.key)) {
        allCandidates.push(bc);
      }
    }
  }

  type ScoredDraft = {
    item: Omit<MetaCompositionItem, "rank">;
    rawSort: number;
    fromPreferredLeague: boolean;
  };

  const scoredDrafts: ScoredDraft[] = [];

  for (const cand of allCandidates) {
    const feas = evaluateDraftFeasibility(cand.mlids, rolePool);
    if (!feas.isFeasible || feas.matchedCount !== 5) continue;

    const lineupHeroes: HeroRecord[] = [];
    const laneSlots = {} as Record<Lane, MetaCompositionHeroSlot>;
    let sumWr = 0;
    let sumMetaPower = 0;
    let missingHero = false;

    for (const lane of DRAFT_LANES) {
      const mlid = feas.assignment[lane];
      const hero = mlid ? heroByMlid.get(mlid) : undefined;
      if (!mlid || !hero) {
        missingHero = true;
        break;
      }
      const stat = preferredStatsByMlid.get(mlid) ?? communityStatsByMlid.get(mlid);
      lineupHeroes.push(hero);
      const wr = stat?.winRate ?? 50;
      sumWr += wr;
      sumMetaPower += heroMetaPower(stat);

      laneSlots[lane] = {
        mlid: hero.mlid,
        name: hero.name,
        imageKey: hero.imageKey,
        rolePrimary: hero.rolePrimary,
        lane,
        tier: stat?.tier ?? tierMap.get(mlid) ?? null,
        winRate: wr,
        pickRate: stat?.pickRate ?? 0,
        banRate: stat?.banRate ?? 0
      };
    }

    if (missingHero) continue;

    // 10 pairwise synergies across the 5 heroes
    let synTotal = 0;
    let synPairs = 0;
    for (let i = 0; i < cand.mlids.length; i++) {
      for (let j = i + 1; j < cand.mlids.length; j++) {
        const a = cand.mlids[i];
        const b = cand.mlids[j];
        if (a === undefined || b === undefined) continue;
        const dbVal = dbSynergyMap.get(synergyKey(a, b));
        const local = dbVal != null ? { matches: 5, score: dbVal } : null;
        const resolved = resolveHierarchicalSynergy(prior, local, a, b, false);
        synTotal += resolved.score;
        synPairs += 1;
      }
    }

    const metaPower = sumMetaPower / 5;
    const pairwiseSynergy = synPairs > 0 ? synTotal / synPairs : 0.5;
    const proProof =
      cand.proMatches > 0
        ? clamp((cand.proWins + 1.5) / (cand.proMatches + 3) + Math.min(0.18, Math.log2(cand.proMatches + 1) * 0.06), 0, 1)
        : 0.52;
    const damageBalance = analyzeDamageBalance(
      lineupHeroes.map((h) => ({
        rolePrimary: h.rolePrimary,
        roleSecondary: h.roleSecondary,
        specialities: h.specialities ?? []
      }))
    );
    const { playStyle, topConfidence } = classifyPlayStyle(lineupHeroes);
    const physicsBalance = clamp(1 - damageBalance.penalty * 4 + (topConfidence - 0.25) * 0.12, 0.3, 1);

    const composite =
      metaPower * 0.35 +
      pairwiseSynergy * 0.3 +
      proProof * 0.2 +
      physicsBalance * 0.15;

    // Map realistic composite (~0.50..0.85) cleanly onto esports-readable 68..99 scale
    const synergyScore = Math.round(clamp(62 + (composite - 0.42) * 82, 68, 99));
    const orderedMlids = DRAFT_LANES.map((lane) => laneSlots[lane].mlid);
    const sourcesList = Array.from(cand.sources);
    const proSourceLabel =
      cand.proMatches > 0
        ? sourcesList.slice(0, 2).join(" · ")
        : preferredEngineId
          ? `${LEAGUE_LABELS[preferredEngineId] ?? "Pro"} · Meta`
          : "Live Meta · Synergy";

    scoredDrafts.push({
      fromPreferredLeague: cand.fromPreferredLeague,
      rawSort:
        composite +
        (cand.fromPreferredLeague ? 0.08 : 0) +
        (cand.proMatches > 0 ? 0.03 : 0),
      item: {
        id: `comp-${engineSlug}-${cand.key.replace(/,/g, "-")}`,
        playStyle,
        synergyScore,
        avgWinRate: Number((sumWr / 5).toFixed(1)),
        proMatches: cand.proMatches,
        proWinRate: cand.proMatches > 0 ? Number(((cand.proWins / cand.proMatches) * 100).toFixed(1)) : null,
        proSourceLabel,
        damageSplit: {
          physical: damageBalance.physicalCount,
          magic: damageBalance.magicCount,
          mixed: damageBalance.mixedCount
        },
        lanes: laneSlots,
        heroMlids: orderedMlids
      }
    });
  }

  scoredDrafts.sort((a, b) => b.rawSort - a.rawSort || b.item.synergyScore - a.item.synergyScore);

  const selected: MetaCompositionItem[] = [];
  const pickWithMaxOverlap = (maxOverlap: number) => {
    for (const candidate of scoredDrafts) {
      if (selected.length >= limit) break;
      if (selected.some((s) => s.id === candidate.item.id)) continue;
      const candSet = new Set(candidate.item.heroMlids);
      const tooSimilar = selected.some((existing) => {
        let overlap = 0;
        for (const id of existing.heroMlids) {
          if (candSet.has(id)) overlap += 1;
        }
        return overlap > maxOverlap;
      });
      if (!tooSimilar) {
        selected.push({ ...candidate.item, rank: selected.length + 1 });
      }
    }
  };

  pickWithMaxOverlap(2);
  if (selected.length < limit) pickWithMaxOverlap(3);
  if (selected.length < limit) pickWithMaxOverlap(4);

  const payload: MetaCompositionsResponse = {
    engine: engineSlug,
    generatedAt: new Date().toISOString(),
    items: selected
  };

  l1Cache.set(cacheKey, { expiresAt: now + L1_TTL_MS, payload });
  void cacheSet(cacheKey, payload, L2_TTL_SECONDS);

  return payload;
}
