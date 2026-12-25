import { cacheGet } from "./cache.js";
import { TOURNAMENT_ENGINE_CONFIG } from "./tournament-engine-config.js";
import { loadPersistedTournamentDataset } from "./tournament-snapshot-store.js";

const COMMUNITY_VOTES_KEY = "community:votes";
const COMMUNITY_FEEDBACK_KEY = "community:feedback:v1";
const PRIOR_CACHE_TTL_MS = 5 * 60 * 1000;
const NEUTRAL_SIGNAL = 0.5;

type PersistedCounterEntry = {
  candidateMlid: number;
  enemyMlid: number;
  matches: number;
  wins: number;
  sameLaneMatches: number;
  score: number;
};

type PersistedSynergyEntry = {
  heroA: number;
  heroB: number;
  matches: number;
  wins: number;
  score: number;
};

type PersistedDatasetLite = {
  totalMaps?: number;
  counterPairs?: Array<[string, PersistedCounterEntry]>;
  synergyPairs?: Array<[string, PersistedSynergyEntry]>;
};

type VotePair = {
  heroMlid: number;
  counterMlid: number;
};

export interface ProCounterAggregate {
  matches: number;
  wins: number;
  sameLaneMatches: number;
  weightedScoreSum: number;
  score: number;
}

export interface ProSynergyAggregate {
  matches: number;
  wins: number;
  weightedScoreSum: number;
  score: number;
}

export interface CommunityEnemyVotes {
  total: number;
  maxCount: number;
  counts: Map<number, number>;
}

export interface ConsensusPrior {
  proCounters: Map<string, ProCounterAggregate>;
  proSynergies: Map<string, ProSynergyAggregate>;
  communityVotesByEnemy: Map<number, CommunityEnemyVotes>;
  totalProMaps: number;
  totalCommunityVotes: number;
  loadedAt: number;
}

export interface HierarchicalCounterResult {
  score: number;
  confidence: number;
  localMatches: number;
  proMatches: number;
  communityVotes: number;
  sameLaneMatches: number;
  source: "local" | "pro_consensus" | "community" | "neutral";
}

export interface HierarchicalSynergyResult {
  score: number;
  confidence: number;
  localMatches: number;
  proMatches: number;
  source: "local" | "pro_consensus" | "neutral";
}

let priorCache: { expiresAt: number; data: ConsensusPrior } | null = null;
let priorPending: Promise<ConsensusPrior> | null = null;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function counterPairKey(candidateMlid: number, enemyMlid: number): string {
  return `${candidateMlid}:${enemyMlid}`;
}

export function synergyPairKey(heroA: number, heroB: number): string {
  return heroA < heroB ? `${heroA}:${heroB}` : `${heroB}:${heroA}`;
}

export function invalidateConsensusPriorCache(): void {
  priorCache = null;
}

async function buildConsensusPrior(): Promise<ConsensusPrior> {
  const engineConfigs = Object.values(TOURNAMENT_ENGINE_CONFIG);
  const [votesPayload, feedbackPayload, ...datasetPayloads] = await Promise.all([
    cacheGet<VotePair[]>(COMMUNITY_VOTES_KEY),
    cacheGet<Record<string, { up?: number; down?: number }>>(COMMUNITY_FEEDBACK_KEY),
    ...engineConfigs.map((cfg) =>
      loadPersistedTournamentDataset<PersistedDatasetLite>(cfg.engineId)
    )
  ]);

  const proCounters = new Map<string, ProCounterAggregate>();
  const proSynergies = new Map<string, ProSynergyAggregate>();
  let totalProMaps = 0;

  for (const ds of datasetPayloads) {
    if (!ds) continue;
    totalProMaps += Number(ds.totalMaps ?? 0);

    for (const [, entry] of ds.counterPairs ?? []) {
      const candidateMlid = Number(entry?.candidateMlid);
      const enemyMlid = Number(entry?.enemyMlid);
      const matches = Number(entry?.matches ?? 0);
      if (!Number.isFinite(candidateMlid) || !Number.isFinite(enemyMlid) || matches <= 0) continue;

      const key = counterPairKey(candidateMlid, enemyMlid);
      const existing = proCounters.get(key) ?? {
        matches: 0,
        wins: 0,
        sameLaneMatches: 0,
        weightedScoreSum: 0,
        score: NEUTRAL_SIGNAL
      };
      existing.matches += matches;
      existing.wins += Number(entry.wins ?? 0);
      existing.sameLaneMatches += Number(entry.sameLaneMatches ?? 0);
      existing.weightedScoreSum += clamp01(Number(entry.score ?? NEUTRAL_SIGNAL)) * matches;
      existing.score = Number((existing.weightedScoreSum / existing.matches).toFixed(4));
      proCounters.set(key, existing);
    }

    for (const [, entry] of ds.synergyPairs ?? []) {
      const heroA = Number(entry?.heroA);
      const heroB = Number(entry?.heroB);
      const matches = Number(entry?.matches ?? 0);
      if (!Number.isFinite(heroA) || !Number.isFinite(heroB) || matches <= 0) continue;

      const key = synergyPairKey(heroA, heroB);
      const existing = proSynergies.get(key) ?? {
        matches: 0,
        wins: 0,
        weightedScoreSum: 0,
        score: NEUTRAL_SIGNAL
      };
      existing.matches += matches;
      existing.wins += Number(entry.wins ?? 0);
      existing.weightedScoreSum += clamp01(Number(entry.score ?? NEUTRAL_SIGNAL)) * matches;
      existing.score = Number((existing.weightedScoreSum / existing.matches).toFixed(4));
      proSynergies.set(key, existing);
    }
  }

  const communityVotesByEnemy = new Map<number, CommunityEnemyVotes>();
  let totalCommunityVotes = 0;

  for (const vote of votesPayload ?? []) {
    const enemyMlid = Number(vote?.heroMlid);
    const counterMlid = Number(vote?.counterMlid);
    if (!Number.isFinite(enemyMlid) || !Number.isFinite(counterMlid) || enemyMlid <= 0 || counterMlid <= 0) {
      continue;
    }
    totalCommunityVotes += 1;
    let bucket = communityVotesByEnemy.get(enemyMlid);
    if (!bucket) {
      bucket = { total: 0, maxCount: 0, counts: new Map<number, number>() };
      communityVotesByEnemy.set(enemyMlid, bucket);
    }
    const nextCount = (bucket.counts.get(counterMlid) ?? 0) + 1;
    bucket.counts.set(counterMlid, nextCount);
    bucket.total += 1;
    if (nextCount > bucket.maxCount) {
      bucket.maxCount = nextCount;
    }
  }

  for (const [pairKey, counts] of Object.entries(feedbackPayload ?? {})) {
    const [enemyStr, counterStr] = pairKey.split(":");
    const enemyMlid = Number(enemyStr);
    const counterMlid = Number(counterStr);
    const netBoost = Math.max(0, Number(counts?.up ?? 0) * 2 - Number(counts?.down ?? 0));
    if (!Number.isFinite(enemyMlid) || !Number.isFinite(counterMlid) || enemyMlid <= 0 || counterMlid <= 0 || netBoost <= 0) {
      continue;
    }
    totalCommunityVotes += netBoost;
    let bucket = communityVotesByEnemy.get(enemyMlid);
    if (!bucket) {
      bucket = { total: 0, maxCount: 0, counts: new Map<number, number>() };
      communityVotesByEnemy.set(enemyMlid, bucket);
    }
    const nextCount = (bucket.counts.get(counterMlid) ?? 0) + netBoost;
    bucket.counts.set(counterMlid, nextCount);
    bucket.total += netBoost;
    if (nextCount > bucket.maxCount) {
      bucket.maxCount = nextCount;
    }
  }

  return {
    proCounters,
    proSynergies,
    communityVotesByEnemy,
    totalProMaps,
    totalCommunityVotes,
    loadedAt: Date.now()
  };
}

export async function loadConsensusPrior(): Promise<ConsensusPrior> {
  if (priorCache && priorCache.expiresAt > Date.now()) {
    return priorCache.data;
  }
  if (priorPending) {
    return priorPending;
  }
  priorPending = buildConsensusPrior()
    .then((data) => {
      priorCache = { expiresAt: Date.now() + PRIOR_CACHE_TTL_MS, data };
      return data;
    })
    .finally(() => {
      priorPending = null;
    });
  return priorPending;
}

export function resolveHierarchicalCounter(
  prior: ConsensusPrior,
  localPair: { matches: number; score: number; sameLaneMatches?: number } | null | undefined,
  candidateMlid: number,
  enemyMlid: number,
  subtractLocalFromProPool = true
): HierarchicalCounterResult {
  const localMatches = Math.max(0, localPair?.matches ?? 0);
  const localScore = clamp01(localPair?.score ?? NEUTRAL_SIGNAL);

  const pooled = prior.proCounters.get(counterPairKey(candidateMlid, enemyMlid));
  const rawProMatches = pooled?.matches ?? 0;
  const externalProMatches = subtractLocalFromProPool
    ? Math.max(0, rawProMatches - localMatches)
    : rawProMatches;
  const externalProScore =
    externalProMatches > 0 && pooled
      ? clamp01((pooled.weightedScoreSum - (subtractLocalFromProPool ? localScore * localMatches : 0)) / externalProMatches)
      : NEUTRAL_SIGNAL;

  const proW = externalProMatches > 0 ? externalProMatches / (externalProMatches + 5) : 0;

  const enemyBucket = prior.communityVotesByEnemy.get(enemyMlid);
  const communityVotes = enemyBucket?.counts.get(candidateMlid) ?? 0;
  let commScore = NEUTRAL_SIGNAL;
  let commW = 0;
  if (communityVotes > 0 && enemyBucket) {
    const rel = communityVotes / Math.max(1, enemyBucket.maxCount);
    const share = communityVotes / Math.max(1, enemyBucket.total);
    const logNorm = Math.log2(communityVotes + 1) / Math.log2(Math.max(2, enemyBucket.maxCount) + 1);
    commScore = clamp01(0.55 + rel * 0.22 + logNorm * 0.14 + clamp01(share * 2.5) * 0.06);
    commW =
      proW === 0
        ? clamp01(Math.log2(communityVotes + 1) / 4.5) * 0.88
        : clamp01(Math.log2(communityVotes + 1) / 5) * 0.58;
  }

  const neutralW = communityVotes >= 5 ? 0.08 : 0.15;
  const externalWeightSum = proW + commW;
  const externalPrior =
    externalWeightSum > 0
      ? (proW * externalProScore + commW * commScore + neutralW * NEUTRAL_SIGNAL) / (externalWeightSum + neutralW)
      : NEUTRAL_SIGNAL;

  const localW = localMatches > 0 ? localMatches / (localMatches + 4) : 0;
  const score = Number(clamp01(localW * localScore + (1 - localW) * externalPrior).toFixed(4));
  const confidence = Number(clamp01(Math.max(localW, proW * 0.85, commW * 0.8)).toFixed(4));

  const sameLaneMatches =
    (localPair?.sameLaneMatches ?? 0) > 0 || (pooled?.sameLaneMatches ?? 0) > 0
      ? Math.max(localPair?.sameLaneMatches ?? 0, pooled?.sameLaneMatches ?? 0)
      : 0;

  const source: HierarchicalCounterResult["source"] =
    localMatches >= 2
      ? "local"
      : externalProMatches >= 2
        ? "pro_consensus"
        : communityVotes >= 1
          ? "community"
          : "neutral";

  return {
    score,
    confidence,
    localMatches,
    proMatches: externalProMatches,
    communityVotes,
    sameLaneMatches,
    source
  };
}

export function resolveHierarchicalSynergy(
  prior: ConsensusPrior,
  localPair: { matches: number; score: number } | null | undefined,
  heroA: number,
  heroB: number,
  subtractLocalFromProPool = true
): HierarchicalSynergyResult {
  const localMatches = Math.max(0, localPair?.matches ?? 0);
  const localScore = clamp01(localPair?.score ?? NEUTRAL_SIGNAL);

  const pooled = prior.proSynergies.get(synergyPairKey(heroA, heroB));
  const rawProMatches = pooled?.matches ?? 0;
  const externalProMatches = subtractLocalFromProPool
    ? Math.max(0, rawProMatches - localMatches)
    : rawProMatches;
  const externalProScore =
    externalProMatches > 0 && pooled
      ? clamp01((pooled.weightedScoreSum - (subtractLocalFromProPool ? localScore * localMatches : 0)) / externalProMatches)
      : NEUTRAL_SIGNAL;

  const proW = externalProMatches > 0 ? externalProMatches / (externalProMatches + 5) : 0;
  const externalPrior = proW * externalProScore + (1 - proW) * NEUTRAL_SIGNAL;

  const localW = localMatches > 0 ? localMatches / (localMatches + 4) : 0;
  const score = Number(clamp01(localW * localScore + (1 - localW) * externalPrior).toFixed(4));
  const confidence = Number(clamp01(Math.max(localW, proW * 0.85)).toFixed(4));

  const source: HierarchicalSynergyResult["source"] =
    localMatches >= 2
      ? "local"
      : externalProMatches >= 2
        ? "pro_consensus"
        : "neutral";

  return {
    score,
    confidence,
    localMatches,
    proMatches: externalProMatches,
    source
  };
}
