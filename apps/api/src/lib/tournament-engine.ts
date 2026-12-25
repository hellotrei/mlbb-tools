import { asc, desc } from "drizzle-orm";
import { db, heroRolePool, heroes } from "@mlbb/db";
import type {
  DraftAnalyzeBody,
  DraftBanIntel,
  DraftBanIntelCategory,
  DraftDiffVerdict,
  DraftLane,
  GameDraftEvaluation,
  TeamScoutingDossier,
  Tier,
  TournamentScoutingResponse
} from "@mlbb/shared";
import {
  analyzeDamageBalance,
  analyzeTeamDraftIntelligence,
  buildTacticalReasons,
  classifyCounterRelation,
  classifyHeroDamageType,
  computeCalibratedWinProb,
  counterArchetypeBonus,
  damageBalanceBonus,
  detectArchetypes,
  summarizeArchetype
} from "@mlbb/shared";
import { cacheGet, cacheSet } from "./cache.js";
import {
  hasPostgresTournamentSnapshot,
  loadPersistedTournamentDatasetWithSource,
  savePersistedTournamentDataset
} from "./tournament-snapshot-store.js";
import {
  loadConsensusPrior,
  resolveHierarchicalCounter,
  resolveHierarchicalSynergy,
  type ConsensusPrior
} from "./consensus-prior.js";

export type TournamentEngineConfig = {
  pages: readonly string[];
  engineId: string;
  status?: "completed" | "live";
};

type EngineReadiness = "empty" | "limited" | "ready";

type EngineCapabilities = {
  meta: boolean;
  counter: boolean;
  matchup: boolean;
  patterns: boolean;
};

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const STATUS_TTL_MS = 5 * 60 * 1000;
const PERSISTED_DATASET_TTL_SECONDS = 7 * 24 * 60 * 60;
const PICK_REC_COUNT = 8;
const BAN_REC_COUNT = 8;
const MATCHUP_LOGISTIC_DIVISOR = 16;
const NEUTRAL_SIGNAL = 0.5;
const MIN_MAPS_FOR_ADVANCED_SIGNALS = 20;
const TEMPORAL_DECAY = 2.0;
const BAYESIAN_PRIOR_STRENGTH = 3;
const DRAFT_LANES: DraftLane[] = ["exp", "jungle", "mid", "gold", "roam"];
const ROLE_ORDER = ["tank", "fighter", "assassin", "mage", "marksman", "support"] as const;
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

type RolePoolEntry = {
  lane: DraftLane;
  confidence: number;
  source: string;
};

type DraftMapRecord = {
  page: string;
  mapNumber: number;
  teamBlueName: string;
  teamRedName: string;
  bluePicks: number[];
  redPicks: number[];
  blueBans: number[];
  redBans: number[];
  winner: "blue" | "red";
  duration: string | null;
  mvp: string | null;
  mapName: string | null;
};

type DraftMatchGame = {
  gameNumber: number;
  team1Side: "blue" | "red";
  winnerTeam: "team1" | "team2";
  team1Picks: number[];
  team2Picks: number[];
  team1Bans: number[];
  team2Bans: number[];
  duration: string | null;
  mvp: string | null;
  mapName: string | null;
};

type DraftMatchRecord = {
  page: string;
  week: number;
  matchIndex: number;
  team1Name: string;
  team2Name: string;
  score1: number;
  score2: number;
  seriesWinner: "team1" | "team2" | null;
  games: DraftMatchGame[];
  matchDate: string | null;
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

type CounterPairAggregate = {
  candidateMlid: number;
  enemyMlid: number;
  matches: number;
  wins: number;
  weightedWins: number;
  totalWeight: number;
  sameLaneMatches: number;
  sameLaneWins: number;
  protectionBans: number;
  score: number;
};

type SynergyPairAggregate = {
  heroA: number;
  heroB: number;
  matches: number;
  wins: number;
  weightedWins: number;
  totalWeight: number;
  score: number;
};

type TournamentDataset = {
  generatedAt: string;
  maps: DraftMapRecord[];
  matches: DraftMatchRecord[];
  totalMaps: number;
  heroes: Map<number, HeroAggregate>;
  rolePool: Map<number, RolePoolEntry[]>;
  counterPairs: Map<string, CounterPairAggregate>;
  synergyPairs: Map<string, SynergyPairAggregate>;
  winningRolePatterns: Map<string, number>;
  winningTrioPatterns: Map<string, number>;
  unmatchedHeroTokens: string[];
};

type PersistedTournamentDataset = {
  generatedAt: string;
  maps: DraftMapRecord[];
  matches: DraftMatchRecord[];
  totalMaps: number;
  heroes: Array<[number, HeroAggregate]>;
  rolePool: Array<[number, RolePoolEntry[]]>;
  counterPairs: Array<[string, CounterPairAggregate]>;
  synergyPairs: Array<[string, SynergyPairAggregate]>;
  winningRolePatterns: Array<[string, number]>;
  winningTrioPatterns: Array<[string, number]>;
  unmatchedHeroTokens: string[];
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
  draftProbability: {
    allyWinProb: number;
    enemyWinProb: number;
    confidence: number;
  } | null;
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

type UpstreamState = {
  upstreamHealthy: boolean;
  reason: string | null;
  checkedAt: string;
};

type HeroProfile = {
  hero: {
    mlid: number;
    name: string;
    rolePrimary: string;
    lanes: string[];
    specialities: string[];
  };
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
  tier: {
    timeframe: string;
    rankScope: "tournament" | "community";
    tier: Tier;
    score: number;
  };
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

type EngineStatus = {
  available: boolean;
  totalMaps: number;
  generatedAt: string | null;
  reason: string | null;
  upstreamHealthy: boolean | null;
  readiness: EngineReadiness;
  capabilities: EngineCapabilities;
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
  draftEvalSummary?: GameDraftEvaluation | null;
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
    draftEval?: GameDraftEvaluation | null;
  }>;
};

// Liquipedia writes short hero forms. One unresolved PICK token makes
// picks.length !== 5 and the WHOLE map is discarded (picks + bans + winner +
// counters + synergies), so every abbreviation used on a configured page must
// be listed here. Must be an exact-token lookup, NOT a regex: /\blapu\b/ also
// rewrites the already-correct "lapu-lapu" (\b matches before "-").
// Ambiguous short forms are deliberately omitted (e.g. "val" = Valir or
// Valentina) — an unresolved token in a BAN slot only loses that ban, it does
// not drop the map, so guessing is never worth it.
const HERO_ALIASES: Record<string, string> = {
  arlot: "arlott",
  guin: "guinevere",
  lapu: "lapu-lapu",
  luo: "luo-yi",
  yuzhong: "yu-zhong",
  yz: "yu-zhong",
  pove: "phoveus",
  xb: "x-borg",
  esme: "esmeralda",
  mino: "minotaur",
  paq: "paquito",
  paqu: "paquito",
  zx: "zhuxin",
  obsi: "obsidia",
  rafa: "rafaela",
  khu: "khufra",
  bene: "benedetta",
  nova: "novaria",
  haya: "hayabusa",
  mathil: "mathilda"
};

function normalizeHeroToken(input: string) {
  const key = input.toLowerCase().trim();
  return (HERO_ALIASES[key] ?? key)
    .replace(/x\.borg/g, "x-borg")
    .replace(/yi sun shin/g, "yi-sun-shin")
    .replace(/\byss\b/g, "yi-sun-shin")
    .replace(/\bphove\b/g, "phoveus")
    .replace(/\bvalen\b/g, "valentina")
    .replace(/\bleo\b/g, "leomord")
    .replace(/\bfred\b/g, "fredrinn")
    .replace(/\bgatot\b/g, "gatotkaca")
    .replace(/\bluo yi\b/g, "luo-yi")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function clamp01(value: number) {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function normalizeMetric(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return 0;
  if (max <= min) return NEUTRAL_SIGNAL;
  return clamp01((value - min) / (max - min));
}

function rolePatternKey(roleCounts: Record<string, number>) {
  return ROLE_ORDER.map((role) => `${role}:${roleCounts[role] ?? 0}`).join("|");
}

function trioPatternKey(mlids: number[]) {
  return mlids.slice().sort((a, b) => a - b).join(":");
}

function getVercelApiUrl() {
  const value = (process.env.VERCEL_API ?? "").trim();
  if (!value) {
    throw new Error("VERCEL_API is required");
  }
  return value;
}

function getVercelApiProxyToken() {
  const value = (process.env.VERCEL_API_PROXY_TOKEN ?? "").trim();
  return value && value.length > 0 ? value : null;
}

function tierByIndex(index: number, length: number): Tier {
  const ss = Math.ceil(length * 0.05);
  const s = Math.ceil(length * 0.15);
  const a = Math.ceil(length * 0.35);
  const b = Math.ceil(length * 0.6);
  const c = Math.ceil(length * 0.8);
  if (index < ss) return "SS";
  if (index < s) return "S";
  if (index < a) return "A";
  if (index < b) return "B";
  if (index < c) return "C";
  return "D";
}

function pairKey(a: number, b: number) {
  return `${a}:${b}`;
}

function synergyKey(a: number, b: number) {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function overlapLanes(left: string[], right: string[]) {
  return left.some((lane) => right.includes(lane));
}

function serializeDataset(dataset: TournamentDataset): PersistedTournamentDataset {
  return {
    generatedAt: dataset.generatedAt,
    maps: dataset.maps,
    matches: dataset.matches,
    totalMaps: dataset.totalMaps,
    heroes: Array.from(dataset.heroes.entries()),
    rolePool: Array.from(dataset.rolePool.entries()),
    counterPairs: Array.from(dataset.counterPairs.entries()),
    synergyPairs: Array.from(dataset.synergyPairs.entries()),
    winningRolePatterns: Array.from(dataset.winningRolePatterns.entries()),
    winningTrioPatterns: Array.from(dataset.winningTrioPatterns.entries()),
    unmatchedHeroTokens: dataset.unmatchedHeroTokens
  };
}

function deserializeDataset(dataset: PersistedTournamentDataset): TournamentDataset {
  return {
    generatedAt: dataset.generatedAt,
    maps: dataset.maps,
    matches: dataset.matches ?? [],
    totalMaps: dataset.totalMaps,
    heroes: new Map(dataset.heroes),
    rolePool: new Map(dataset.rolePool),
    counterPairs: new Map(dataset.counterPairs),
    synergyPairs: new Map(dataset.synergyPairs),
    winningRolePatterns: new Map(dataset.winningRolePatterns),
    winningTrioPatterns: new Map(dataset.winningTrioPatterns),
    unmatchedHeroTokens: dataset.unmatchedHeroTokens
  };
}

function extractSimpleField(body: string, key: string) {
  const match = body.match(new RegExp(`\\|${key}=([^\\n\\r|}]*)`, "i"));
  return match?.[1]?.trim() ?? "";
}

function extractTeamOpponent(body: string, key: string) {
  const match = body.match(new RegExp(`\\|${key}=\\{\\{TeamOpponent\\|([^|}\n\r]+)`, "i"));
  return match?.[1]?.trim() ?? "";
}

function extractHeroSequence(body: string, prefix: string) {
  const out: string[] = [];
  for (let index = 1; index <= 5; index += 1) {
    const value = extractSimpleField(body, `${prefix}${index}`);
    if (value) out.push(value);
  }
  return out;
}

function parseMapBlocks(page: string, wikitext: string) {
  const maps: Array<{
    page: string;
    mapNumber: number;
    team1Side: "blue" | "red";
    team2Side: "blue" | "red";
    team1Name: string;
    team2Name: string;
    winner: "blue" | "red";
    team1Picks: string[];
    team2Picks: string[];
    team1Bans: string[];
    team2Bans: string[];
    duration: string | null;
    mvp: string | null;
    mapName: string | null;
  }> = [];

  const mapRegex = /\|map\d+=\{\{Map\|([\s\S]*?)(?:\n\s*}}|}})/g;
  for (const [mapIndex, match] of Array.from(wikitext.matchAll(mapRegex)).entries()) {
    const block = match[1] ?? "";
    if (!block || /finished=skip/i.test(block)) continue;

    const team1Side = extractSimpleField(block, "team1side") === "red" ? "red" : "blue";
    const team2Side = extractSimpleField(block, "team2side") === "blue" ? "blue" : "red";
    const team1Name =
      extractSimpleField(block, "team1") ||
      extractSimpleField(block, "team1short") ||
      extractSimpleField(block, "team1abbrev") ||
      "Team 1";
    const team2Name =
      extractSimpleField(block, "team2") ||
      extractSimpleField(block, "team2short") ||
      extractSimpleField(block, "team2abbrev") ||
      "Team 2";
    const winnerValue = extractSimpleField(block, "winner");
    const winner = winnerValue === "2" ? team2Side : team1Side;
    const duration = extractSimpleField(block, "length") || extractSimpleField(block, "duration") || null;
    const mvp = extractSimpleField(block, "mvp") || extractSimpleField(block, "playerofthegame") || null;
    const mapName = extractSimpleField(block, "map") || extractSimpleField(block, "decider") || null;

    const team1Picks = extractHeroSequence(block, "t1h");
    const team2Picks = extractHeroSequence(block, "t2h");
    const team1Bans = extractHeroSequence(block, "t1b");
    const team2Bans = extractHeroSequence(block, "t2b");
    if (team1Picks.length !== 5 || team2Picks.length !== 5) continue;

    maps.push({
      page,
      mapNumber: mapIndex + 1,
      team1Side,
      team2Side,
      team1Name,
      team2Name,
      winner,
      team1Picks,
      team2Picks,
      team1Bans,
      team2Bans,
      duration,
      mvp,
      mapName
    });
  }

  return maps;
}

function extractMatchBlocks(wikitext: string): Array<{ pos: number; inner: string }> {
  const results: Array<{ pos: number; inner: string }> = [];
  const matchStartRegex = /\{\{Match\s+\|/g;
  let match: RegExpExecArray | null;

  while ((match = matchStartRegex.exec(wikitext)) !== null) {
    const start = match.index;

    let depth = 0;
    let j = start;
    while (j < wikitext.length) {
      if (wikitext[j] === "{" && wikitext[j + 1] === "{") {
        depth++;
        j += 2;
      } else if (wikitext[j] === "}" && wikitext[j + 1] === "}") {
        depth--;
        j += 2;
        if (depth === 0) break;
      } else {
        j++;
      }
    }

    const innerStart = match.index + match[0].length;
    const inner = wikitext.slice(innerStart, j - 2);
    results.push({ pos: start, inner });
  }

  return results;
}

function extractWeekForPosition(wikitext: string, pos: number): number {
  // Regular season: =={{HiddenSort|RS: Week N}}== (level 2 or 3).
  // The week number lives INSIDE the HiddenSort template, so the old
  // /(?:{{HiddenSort|...}})?Week (\d+)/ form never matched and every match
  // collapsed to week 1.
  const weekRegex = /==\s*(?:\{\{HiddenSort\|[^}]*?Week\s+(\d+)[^}]*\}\}|Week\s+(\d+))\s*==/gi;
  // Playoffs: <!-- Round Name --> comments
  const playoffsRoundRegex = /<!--\s*(Upper Bracket Quarterfinals|Upper Bracket Semifinals|Upper Bracket Final|Lower Bracket Semifinal|Lower Bracket Final|Grand Final)\s*-->/gi;
  const PLAYOFFS_ROUND_MAP: Record<string, number> = {
    "Upper Bracket Quarterfinals": 10,
    "Upper Bracket Semifinals": 11,
    "Upper Bracket Final": 12,
    "Lower Bracket Semifinal": 13,
    "Lower Bracket Final": 14,
    "Grand Final": 15
  };

  let week = 1;
  let m: RegExpExecArray | null;

  // Check regular season week headers
  weekRegex.lastIndex = 0;
  while ((m = weekRegex.exec(wikitext)) !== null) {
    if (m.index <= pos) {
      week = parseInt(m[1] ?? m[2]!, 10);
    } else {
      break;
    }
  }

  // Check playoffs round headers (only if no week header found)
  if (week === 1) {
    playoffsRoundRegex.lastIndex = 0;
    while ((m = playoffsRoundRegex.exec(wikitext)) !== null) {
      if (m.index <= pos) {
        const roundName = m[1]!;
        week = PLAYOFFS_ROUND_MAP[roundName] ?? 10;
      } else {
        break;
      }
    }
  }

  return week;
}

function parseMapsFromMatchInner(inner: string): Array<{
  gameNumber: number;
  team1Side: "blue" | "red";
  winnerTeam: "team1" | "team2";
  team1Picks: string[];
  team2Picks: string[];
  team1Bans: string[];
  team2Bans: string[];
  duration: string | null;
  mvp: string | null;
  mapName: string | null;
}> {
  const maps: ReturnType<typeof parseMapsFromMatchInner> = [];
  const mapBlockRegex = /\|map\d+=\{\{Map\|([\s\S]*?)(?:\n\s*}}|}})/g;
  let gameNumber = 1;

  for (const match of inner.matchAll(mapBlockRegex)) {
    const block = match[1] ?? "";
    if (!block || /finished=skip/i.test(block)) continue;

    const team1Side: "blue" | "red" = extractSimpleField(block, "team1side") === "red" ? "red" : "blue";
    const winnerValue = extractSimpleField(block, "winner");
    const winnerTeam: "team1" | "team2" = winnerValue === "2" ? "team2" : "team1";
    const duration = extractSimpleField(block, "length") || extractSimpleField(block, "duration") || null;
    const mvp = extractSimpleField(block, "mvp") || extractSimpleField(block, "playerofthegame") || null;
    const mapName = extractSimpleField(block, "map") || extractSimpleField(block, "decider") || null;

    const team1Picks = extractHeroSequence(block, "t1h");
    const team2Picks = extractHeroSequence(block, "t2h");
    const team1Bans = extractHeroSequence(block, "t1b");
    const team2Bans = extractHeroSequence(block, "t2b");

    if (team1Picks.length !== 5 || team2Picks.length !== 5) continue;

    maps.push({
      gameNumber: gameNumber++,
      team1Side,
      winnerTeam,
      team1Picks,
      team2Picks,
      team1Bans,
      team2Bans,
      duration: duration || null,
      mvp: mvp || null,
      mapName: mapName || null
    });
  }

  return maps;
}

// Liquipedia dates look like "August 14, 2026 - 15:00 {{abbr/ICT}}",
// "Oct 11, 2026 - 19:30" and (occasionally) "October 21,2026 - 15:00" with no
// space after the comma. Some pages already carry ISO dates. The old
// `rawDate.split(" ")[0]` left just "August", which new Date() cannot parse,
// so the frontend date column rendered "—" for every row.
function toIsoDate(raw: string): string | null {
  const iso = raw.match(/(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1]!;

  const m = raw.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})\s*,\s*(\d{4})/);
  if (!m) return null;

  const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
  const month = months.indexOf(m[1]!.slice(0, 3).toLowerCase());
  if (month < 0) return null;

  const day = String(Number(m[2])).padStart(2, "0");
  return `${m[3]}-${String(month + 1).padStart(2, "0")}-${day}`;
}

function parseMatchesFromWikitext(
  page: string,
  wikitext: string,
  heroesBySlug: Map<string, { mlid: number; name: string; slug: string; rolePrimary: string; roleSecondary: string | null; lanes: string[]; specialities: string[]; imageKey: string }>,
  unmatched: Set<string>
): DraftMatchRecord[] {
  const matchBlocks = extractMatchBlocks(wikitext);
  const records: DraftMatchRecord[] = [];
  const weekCounters: Record<number, number> = {};

  for (const { pos, inner } of matchBlocks) {
    const week = extractWeekForPosition(wikitext, pos);
    const matchIndex = weekCounters[week] ?? 0;
    weekCounters[week] = matchIndex + 1;

    const team1Name =
      extractTeamOpponent(inner, "opponent1") ||
      extractSimpleField(inner, "team1") ||
      extractSimpleField(inner, "team1short") ||
      extractSimpleField(inner, "team1abbrev") ||
      "";
    const team2Name =
      extractTeamOpponent(inner, "opponent2") ||
      extractSimpleField(inner, "team2") ||
      extractSimpleField(inner, "team2short") ||
      extractSimpleField(inner, "team2abbrev") ||
      "";

    if (!team1Name || !team2Name) continue;

    const rawDate = extractSimpleField(inner, "date");
    const matchDate = rawDate ? toIsoDate(rawDate) : null;

    const rawMatchMvp = extractSimpleField(inner, "mvp");
    const matchMvps = rawMatchMvp
      ? rawMatchMvp.split(",").map((entry) => entry.trim()).filter(Boolean)
      : [];

    const winnerValue = extractSimpleField(inner, "winner");

    const rawMaps = parseMapsFromMatchInner(inner);
    if (rawMaps.length === 0) continue;

    const games: DraftMatchGame[] = [];
    for (const rawMap of rawMaps) {
      const team1Picks = resolveHeroMlids(rawMap.team1Picks, heroesBySlug, unmatched);
      const team2Picks = resolveHeroMlids(rawMap.team2Picks, heroesBySlug, unmatched);
      if (team1Picks.length !== 5 || team2Picks.length !== 5) continue;

      const fallbackMvp = matchMvps[games.length] ?? matchMvps[0] ?? null;
      games.push({
        gameNumber: rawMap.gameNumber,
        team1Side: rawMap.team1Side,
        winnerTeam: rawMap.winnerTeam,
        team1Picks,
        team2Picks,
        team1Bans: resolveHeroMlids(rawMap.team1Bans, heroesBySlug, unmatched),
        team2Bans: resolveHeroMlids(rawMap.team2Bans, heroesBySlug, unmatched),
        duration: rawMap.duration,
        mvp: rawMap.mvp || fallbackMvp,
        mapName: rawMap.mapName
      });
    }

    if (games.length === 0) continue;

    const score1 = games.filter((g) => g.winnerTeam === "team1").length;
    const score2 = games.filter((g) => g.winnerTeam === "team2").length;
    const seriesWinner: "team1" | "team2" | null =
      score1 > score2
        ? "team1"
        : score2 > score1
          ? "team2"
          : winnerValue === "1"
            ? "team1"
            : winnerValue === "2"
              ? "team2"
              : null;

    records.push({
      page,
      week,
      matchIndex,
      team1Name,
      team2Name,
      score1,
      score2,
      seriesWinner,
      games,
      matchDate
    });
  }

  return records;
}

function buildRequestUrl(page: string) {
  const url = new URL(getVercelApiUrl());
  url.searchParams.set("action", "parse");
  url.searchParams.set("page", page);
  url.searchParams.set("prop", "wikitext");
  url.searchParams.set("format", "json");
  return url;
}

function vercelApiHeaders() {
  const headers: Record<string, string> = {
    accept: "application/json, text/javascript, */*; q=0.01",
    "accept-encoding": "gzip",
    "user-agent": "DraftArenaBot/1.0 (+https://mlbbdraftarena.vercel.app)"
  };
  const proxyToken = getVercelApiProxyToken();
  if (proxyToken) {
    headers["x-proxy-token"] = proxyToken;
  }
  return headers;
}

function shouldRetryVercelApiStatus(status: number) {
  return status === 403 || status === 429 || status >= 500;
}

function parseRetryAfterMs(response: Response) {
  const header = response.headers.get("retry-after");
  if (!header) return null;
  const asSeconds = Number(header);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return Math.round(asSeconds * 1000);
  }
  const asDate = Date.parse(header);
  if (Number.isFinite(asDate)) {
    const delay = asDate - Date.now();
    return delay > 0 ? delay : null;
  }
  return null;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryBackoffMs(attemptIndex: number, response?: Response) {
  const fromHeader = response ? parseRetryAfterMs(response) : null;
  if (fromHeader !== null) {
    return Math.min(20000, Math.max(500, fromHeader));
  }
  const base = 500 * (2 ** attemptIndex);
  const jitter = Math.floor(Math.random() * 350);
  return Math.min(12000, base + jitter);
}

async function discardResponse(response: Response) {
  try {
    await response.body?.cancel();
  } catch {}
}

async function fetchVercelApiAttempt(url: URL) {
  return fetch(url, {
    headers: vercelApiHeaders()
  });
}

async function fetchVercelApi(url: URL) {
  const maxAttempts = 4;
  let lastError: unknown = null;
  for (let index = 0; index < maxAttempts; index += 1) {
    try {
      const response = await fetchVercelApiAttempt(url);
      if (!shouldRetryVercelApiStatus(response.status) || index === maxAttempts - 1) {
        return response;
      }
      const delay = retryBackoffMs(index, response);
      await discardResponse(response);
      await sleep(delay);
    } catch (error) {
      lastError = error;
      if (index === maxAttempts - 1) {
        throw error;
      }
      await sleep(retryBackoffMs(index));
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Upstream request failed.");
}

async function fetchWikitext(page: string) {
  const response = await fetchVercelApi(buildRequestUrl(page));
  if (!response.ok) {
    throw new Error(`Upstream request failed for ${page}: ${response.status}`);
  }

  const payload = await response.json() as { parse?: { wikitext?: { "*": string } } };
  return payload.parse?.wikitext?.["*"] ?? "";
}

async function loadHeroRows() {
  const heroRows = await db
    .select({
      mlid: heroes.mlid,
      name: heroes.name,
      slug: heroes.slug,
      rolePrimary: heroes.rolePrimary,
      roleSecondary: heroes.roleSecondary,
      lanes: heroes.lanes,
      specialities: heroes.specialities,
      imageKey: heroes.imageKey
    })
    .from(heroes)
    .orderBy(asc(heroes.name));

  const rolePoolRows = await db
    .select({
      mlid: heroRolePool.mlid,
      lane: heroRolePool.lane,
      confidence: heroRolePool.confidence,
      source: heroRolePool.source
    })
    .from(heroRolePool)
    .orderBy(desc(heroRolePool.confidence));

  const rolePoolByMlid = new Map<number, RolePoolEntry[]>();
  for (const row of rolePoolRows) {
    const lane = row.lane as DraftLane;
    if (!DRAFT_LANES.includes(lane)) continue;
    const bucket = rolePoolByMlid.get(row.mlid) ?? [];
    bucket.push({
      lane,
      confidence: Number(row.confidence),
      source: row.source
    });
    rolePoolByMlid.set(row.mlid, bucket);
  }

  const heroesBySlug = new Map<string, HeroRow>();
  const heroesByMlid = new Map<number, HeroRow>();
  for (const row of heroRows) {
    const hero: HeroRow = {
      mlid: row.mlid,
      name: row.name,
      slug: row.slug,
      rolePrimary: row.rolePrimary,
      roleSecondary: row.roleSecondary,
      lanes: (row.lanes as string[]) ?? [],
      specialities: (row.specialities as string[]) ?? [],
      imageKey: row.imageKey
    };
    heroesBySlug.set(normalizeHeroToken(row.slug || row.name), hero);
    heroesBySlug.set(normalizeHeroToken(row.name), hero);
    heroesByMlid.set(hero.mlid, hero);
  }

  return { heroesBySlug, heroesByMlid, rolePoolByMlid };
}

let heroCatalogLiteCache: { expiresAt: number; data: Map<number, HeroRow> } | null = null;
async function getHeroCatalogLite(): Promise<Map<number, HeroRow>> {
  if (heroCatalogLiteCache && heroCatalogLiteCache.expiresAt > Date.now()) {
    return heroCatalogLiteCache.data;
  }
  const { heroesByMlid } = await loadHeroRows();
  heroCatalogLiteCache = { expiresAt: Date.now() + STATUS_TTL_MS, data: heroesByMlid };
  return heroesByMlid;
}

function resolveHeroMlids(
  tokens: string[],
  heroesBySlug: Map<string, HeroRow>,
  unmatched: Set<string>
) {
  const out: number[] = [];
  for (const token of tokens) {
    const normalized = normalizeHeroToken(token);
    const hero = heroesBySlug.get(normalized);
    if (!hero) {
      unmatched.add(token.trim());
      continue;
    }
    out.push(hero.mlid);
  }
  return out;
}

async function buildDataset(pages: readonly string[]): Promise<TournamentDataset> {
  const [{ heroesBySlug, heroesByMlid, rolePoolByMlid }, ...wikitexts] = await Promise.all([
    loadHeroRows(),
    ...pages.map((page) => fetchWikitext(page))
  ]);

  const unmatched = new Set<string>();
  const maps: DraftMapRecord[] = [];
  const matches: DraftMatchRecord[] = [];

  wikitexts.forEach((wikitext, index) => {
    const page = pages[index]!;
    for (const parsed of parseMapBlocks(page, wikitext)) {
      const team1Picks = resolveHeroMlids(parsed.team1Picks, heroesBySlug, unmatched);
      const team2Picks = resolveHeroMlids(parsed.team2Picks, heroesBySlug, unmatched);
      if (team1Picks.length !== 5 || team2Picks.length !== 5) continue;

      const team1Bans = resolveHeroMlids(parsed.team1Bans, heroesBySlug, unmatched);
      const team2Bans = resolveHeroMlids(parsed.team2Bans, heroesBySlug, unmatched);

      maps.push({
        page,
        mapNumber: parsed.mapNumber,
        teamBlueName: parsed.team1Side === "blue" ? parsed.team1Name : parsed.team2Name,
        teamRedName: parsed.team1Side === "red" ? parsed.team1Name : parsed.team2Name,
        bluePicks: parsed.team1Side === "blue" ? team1Picks : team2Picks,
        redPicks: parsed.team1Side === "red" ? team1Picks : team2Picks,
        blueBans: parsed.team1Side === "blue" ? team1Bans : team2Bans,
        redBans: parsed.team1Side === "red" ? team1Bans : team2Bans,
        winner: parsed.winner,
        duration: parsed.duration,
        mvp: parsed.mvp,
        mapName: parsed.mapName
      });
    }

    for (const record of parseMatchesFromWikitext(page, wikitext, heroesBySlug, unmatched)) {
      matches.push(record);
    }
  });

  // Canonicalize case-variant team names across pages (e.g., "189 esports" in Group Stage vs "189 Esports" in Knockout Stage).
  const ACRONYM_WORDS = new Set(["srg", "esb", "evos", "rrq", "onic", "tnc", "ap", "3v", "navi", "id", "ph", "sg", "my"]);
  const toDisplayTeamName = (raw: string) =>
    raw
      .trim()
      .split(/\s+/)
      .map((word) => {
        const lower = word.toLowerCase();
        if (ACRONYM_WORDS.has(lower)) return lower.toUpperCase();
        return word.charAt(0).toUpperCase() + word.slice(1);
      })
      .join(" ");

  const canonicalTeamNames = new Map<string, string>();
  const registerTeamVariant = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    const existing = canonicalTeamNames.get(key);
    const upperCount = (s: string) => (s.match(/[A-Z]/g) ?? []).length;
    if (!existing || upperCount(trimmed) > upperCount(existing)) {
      canonicalTeamNames.set(key, trimmed);
    }
  };
  for (const m of matches) {
    registerTeamVariant(m.team1Name);
    registerTeamVariant(m.team2Name);
  }
  for (const [key, value] of canonicalTeamNames.entries()) {
    if (value === value.toLowerCase()) {
      canonicalTeamNames.set(key, toDisplayTeamName(value));
    }
  }
  const canonicalizeTeamName = (name: string) => canonicalTeamNames.get(name.trim().toLowerCase()) ?? name.trim();
  for (const m of matches) {
    m.team1Name = canonicalizeTeamName(m.team1Name);
    m.team2Name = canonicalizeTeamName(m.team2Name);
  }
  for (const map of maps) {
    map.teamBlueName = canonicalizeTeamName(map.teamBlueName);
    map.teamRedName = canonicalizeTeamName(map.teamRedName);
  }

  const heroAgg = new Map<number, HeroAggregate>();
  const directedCounters = new Map<string, CounterPairAggregate>();
  const synergies = new Map<string, SynergyPairAggregate>();
  const winningRolePatterns = new Map<string, number>();
  const winningTrioPatterns = new Map<string, number>();

  const ensureHero = (mlid: number) => {
    const existing = heroAgg.get(mlid);
    if (existing) return existing;
    const hero = heroesByMlid.get(mlid);
    if (!hero) throw new Error(`Missing hero row for mlid=${mlid}`);
    const rolePool = rolePoolByMlid.get(mlid) ?? [];
    const next: HeroAggregate = {
      hero,
      picks: 0,
      bans: 0,
      wins: 0,
      weightedWins: 0,
      totalWeight: 0,
      bluePicks: 0,
      redPicks: 0,
      blueWins: 0,
      redWins: 0,
      protectedBans: 0,
      pickRate: 0,
      banRate: 0,
      winRate: 0,
      flexValue: clamp01(Math.min(3, Math.max(hero.lanes.length, rolePool.length)) / 3),
      rolePool,
      score: 0,
      tier: "D"
    };
    heroAgg.set(mlid, next);
    return next;
  };

  const recordTeam = (
    teamPicks: number[],
    enemyPicks: number[],
    teamBans: number[],
    didWin: boolean,
    side: "blue" | "red",
    weight: number = 1.0
  ) => {
    for (const mlid of teamPicks) {
      const hero = ensureHero(mlid);
      hero.picks += 1;
      hero.totalWeight += weight;
      if (didWin) { hero.wins += 1; hero.weightedWins += weight; }
      if (side === "blue") {
        hero.bluePicks += 1;
        if (didWin) hero.blueWins += 1;
      } else {
        hero.redPicks += 1;
        if (didWin) hero.redWins += 1;
      }
    }

    for (const mlid of teamBans) {
      ensureHero(mlid).bans += 1;
    }

    for (const enemyMlid of enemyPicks) {
      const enemyHero = heroesByMlid.get(enemyMlid);
      if (!enemyHero) continue;

      for (const candidateMlid of teamPicks) {
        const candidateHero = heroesByMlid.get(candidateMlid);
        if (!candidateHero) continue;
        const key = pairKey(candidateMlid, enemyMlid);
        const current = directedCounters.get(key) ?? {
          candidateMlid,
          enemyMlid,
          matches: 0,
          wins: 0,
          weightedWins: 0,
          totalWeight: 0,
          sameLaneMatches: 0,
          sameLaneWins: 0,
          protectionBans: 0,
          score: NEUTRAL_SIGNAL
        };
        current.matches += 1;
        current.totalWeight += weight;
        if (didWin) { current.wins += 1; current.weightedWins += weight; }
        if (overlapLanes(candidateHero.lanes, enemyHero.lanes)) {
          current.sameLaneMatches += 1;
          if (didWin) current.sameLaneWins += 1;
        }
        directedCounters.set(key, current);
      }

      for (const bannedMlid of teamBans) {
        const bannedHero = heroesByMlid.get(bannedMlid);
        if (!bannedHero) continue;
        if (!overlapLanes(bannedHero.lanes, enemyHero.lanes)) continue;
        const key = pairKey(bannedMlid, enemyMlid);
        const current = directedCounters.get(key) ?? {
          candidateMlid: bannedMlid,
          enemyMlid,
          matches: 0,
          wins: 0,
          weightedWins: 0,
          totalWeight: 0,
          sameLaneMatches: 0,
          sameLaneWins: 0,
          protectionBans: 0,
          score: NEUTRAL_SIGNAL
        };
        current.totalWeight += weight;
        current.protectionBans += 1;
        directedCounters.set(key, current);
        ensureHero(bannedMlid).protectedBans += 1;
      }
    }

    for (let index = 0; index < teamPicks.length; index += 1) {
      for (let inner = index + 1; inner < teamPicks.length; inner += 1) {
        const heroA = teamPicks[index]!;
        const heroB = teamPicks[inner]!;
        const key = synergyKey(heroA, heroB);
        const current = synergies.get(key) ?? {
          heroA: Math.min(heroA, heroB),
          heroB: Math.max(heroA, heroB),
          matches: 0,
          wins: 0,
          weightedWins: 0,
          totalWeight: 0,
          score: NEUTRAL_SIGNAL
        };
        current.matches += 1;
        current.totalWeight += weight;
        if (didWin) { current.wins += 1; current.weightedWins += weight; }
        synergies.set(key, current);
      }
    }
  };

  const totalMapCount = maps.length;
  for (let mapIndex = 0; mapIndex < totalMapCount; mapIndex += 1) {
    const map = maps[mapIndex]!;
    const t = totalMapCount > 1 ? mapIndex / (totalMapCount - 1) : 1;
    const temporalWeight = Math.exp(-TEMPORAL_DECAY * (1 - t));
    recordTeam(map.bluePicks, map.redPicks, map.blueBans, map.winner === "blue", "blue", temporalWeight);
    recordTeam(map.redPicks, map.bluePicks, map.redBans, map.winner === "red", "red", temporalWeight);

    const winningTeam = map.winner === "blue" ? map.bluePicks : map.redPicks;
    const winningCounts: Record<string, number> = {};
    for (const mlid of winningTeam) {
      const hero = heroesByMlid.get(mlid);
      if (!hero) continue;
      winningCounts[hero.rolePrimary] = (winningCounts[hero.rolePrimary] ?? 0) + 1;
    }
    const key = rolePatternKey(winningCounts);
    winningRolePatterns.set(key, (winningRolePatterns.get(key) ?? 0) + 1);

    for (let i = 0; i < winningTeam.length; i += 1) {
      for (let j = i + 1; j < winningTeam.length; j += 1) {
        for (let k = j + 1; k < winningTeam.length; k += 1) {
          const trioKey = trioPatternKey([winningTeam[i]!, winningTeam[j]!, winningTeam[k]!]);
          winningTrioPatterns.set(trioKey, (winningTrioPatterns.get(trioKey) ?? 0) + 1);
        }
      }
    }
  }

  const totalDraftSides = Math.max(1, maps.length * 2);
  const heroRows = Array.from(heroAgg.values());
  for (const row of heroRows) {
    row.pickRate = Number(((row.picks / totalDraftSides) * 100).toFixed(3));
    row.banRate = Number(((row.bans / totalDraftSides) * 100).toFixed(3));
    row.winRate = row.picks > 0 ? Number(((row.wins / row.picks) * 100).toFixed(3)) : 0;
  }
  // Compute weighted win rates for tier scoring (recency-weighted)
  const weightedWinRates = heroRows.map((row) => {
    const tw = (row.totalWeight ?? row.picks) || 1;
    return (row.weightedWins ?? row.wins) / tw * 100;
  });

  const pickRates = heroRows.map((row) => row.pickRate);
  const banRates = heroRows.map((row) => row.banRate);
  const winRates = weightedWinRates;
  const flexValues = heroRows.map((row) => row.flexValue);
  const pickMin = Math.min(...pickRates);
  const pickMax = Math.max(...pickRates);
  const banMin = Math.min(...banRates);
  const banMax = Math.max(...banRates);
  const winMin = Math.min(...winRates);
  const winMax = Math.max(...winRates);
  const flexMin = Math.min(...flexValues);
  const flexMax = Math.max(...flexValues);

  const sortedHeroRows = heroRows
    .map((row) => {
      const pickNorm = normalizeMetric(row.pickRate, pickMin, pickMax);
      const banNorm = normalizeMetric(row.banRate, banMin, banMax);
      const winNorm = normalizeMetric(row.winRate, winMin, winMax);
      const flexNorm = normalizeMetric(row.flexValue, flexMin, flexMax);
      row.score = Number((pickNorm * 0.34 + banNorm * 0.24 + winNorm * 0.30 + flexNorm * 0.12).toFixed(4));
      return row;
    })
    .sort((left, right) => right.score - left.score);

  sortedHeroRows.forEach((row, index) => {
    row.tier = tierByIndex(index, sortedHeroRows.length);
  });

  const protectionValues = Array.from(directedCounters.values()).map((entry) => entry.protectionBans);
  const protectionMin = protectionValues.length > 0 ? Math.min(...protectionValues) : 0;
  const protectionMax = protectionValues.length > 0 ? Math.max(...protectionValues) : 1;

  // Build global win rates for Bayesian shrinkage priors
  const heroGlobalWinRate = new Map<number, number>();
  for (const row of heroRows) {
    heroGlobalWinRate.set(row.hero.mlid, row.picks > 0 ? row.wins / row.picks : NEUTRAL_SIGNAL);
  }

  for (const entry of directedCounters.values()) {
    const tw = (entry.totalWeight ?? entry.matches) || 1;
    const winRate = entry.matches > 0 ? (entry.weightedWins ?? entry.wins) / tw : NEUTRAL_SIGNAL;
    const sameLaneWinRate = entry.sameLaneMatches > 0
      ? entry.sameLaneWins / entry.sameLaneMatches
      : winRate;
    // Bayesian shrinkage: with low data, pull toward candidate hero's global win rate
    const prior = heroGlobalWinRate.get(entry.candidateMlid) ?? NEUTRAL_SIGNAL;
    const effectiveSamples = entry.matches + BAYESIAN_PRIOR_STRENGTH;
    const confidence = clamp01(Math.log2(effectiveSamples) / 3.5);
    const protectionNorm = normalizeMetric(entry.protectionBans, protectionMin, protectionMax);
    const raw = winRate * 0.62 + sameLaneWinRate * 0.23 + protectionNorm * 0.15;
    entry.score = Number((prior * (1 - confidence) + raw * confidence).toFixed(4));
  }

  for (const entry of synergies.values()) {
    const tw = (entry.totalWeight ?? entry.matches) || 1;
    const rawWinRate = entry.matches > 0 ? (entry.weightedWins ?? entry.wins) / tw : NEUTRAL_SIGNAL;
    const effectiveSamples = entry.matches + BAYESIAN_PRIOR_STRENGTH;
    const confidence = clamp01(Math.log2(effectiveSamples) / 3.5);
    entry.score = Number((NEUTRAL_SIGNAL * (1 - confidence) + rawWinRate * confidence).toFixed(4));
  }

  // Observed role pools from tournament data
  const ROLE_TO_LANE: Record<string, DraftLane> = {
    tank: "roam",
    fighter: "exp",
    assassin: "jungle",
    mage: "mid",
    marksman: "gold",
    support: "roam"
  };
  const observedRolePool = new Map<number, RolePoolEntry[]>();
  for (const row of heroRows) {
    if (row.picks < 3) continue;
    const primaryLane = ROLE_TO_LANE[row.hero.rolePrimary];
    if (!primaryLane) continue;
    const observedConfidence = clamp01(0.5 + Math.log2(row.picks) / 10);
    const entries: RolePoolEntry[] = [
      { lane: primaryLane, confidence: observedConfidence, source: "tournament_observed" }
    ];
    // Add secondary lane if hero has high flex value and enough picks
    if (row.flexValue > 0.4 && row.hero.roleSecondary) {
      const secondaryLane = ROLE_TO_LANE[row.hero.roleSecondary];
      if (secondaryLane && secondaryLane !== primaryLane) {
        entries.push({ lane: secondaryLane, confidence: observedConfidence * 0.4, source: "tournament_observed" });
      }
    }
    observedRolePool.set(row.hero.mlid, entries);
  }
  // Merge observed with static: observed takes priority, static fills gaps
  for (const [mlid, observedEntries] of observedRolePool) {
    const staticEntries = rolePoolByMlid.get(mlid) ?? [];
    const merged: RolePoolEntry[] = [...observedEntries];
    for (const staticEntry of staticEntries) {
      if (!merged.some((e) => e.lane === staticEntry.lane)) {
        merged.push(staticEntry);
      }
    }
    rolePoolByMlid.set(mlid, merged);
  }
  // Update hero aggregates with merged role pools
  for (const row of heroRows) {
    const mergedPool = rolePoolByMlid.get(row.hero.mlid);
    if (mergedPool) row.rolePool = mergedPool;
  }

  return {
    generatedAt: new Date().toISOString(),
    maps,
    matches,
    totalMaps: maps.length,
    heroes: heroAgg,
    rolePool: rolePoolByMlid,
    counterPairs: directedCounters,
    synergyPairs: synergies,
    winningRolePatterns,
    winningTrioPatterns,
    unmatchedHeroTokens: Array.from(unmatched).sort((a, b) => a.localeCompare(b))
  };
}

function getRolePool(dataset: TournamentDataset, mlid: number) {
  return dataset.rolePool.get(mlid) ?? [];
}

function getHeroAggregate(dataset: TournamentDataset, mlid: number) {
  return dataset.heroes.get(mlid) ?? null;
}

function getCounterPair(dataset: TournamentDataset, candidateMlid: number, enemyMlid: number) {
  return dataset.counterPairs.get(pairKey(candidateMlid, enemyMlid)) ?? null;
}

function getSynergyPair(dataset: TournamentDataset, heroA: number, heroB: number) {
  return dataset.synergyPairs.get(synergyKey(heroA, heroB)) ?? null;
}

function roleCountsForTeam(dataset: TournamentDataset, mlids: number[]) {
  const counts: Record<string, number> = {};
  for (const mlid of mlids) {
    const aggregate = getHeroAggregate(dataset, mlid);
    const role = aggregate?.hero.rolePrimary;
    if (!role) continue;
    counts[role] = (counts[role] ?? 0) + 1;
  }
  return counts;
}

function tierNumeric(tier: Tier | undefined) {
  if (tier === "SS") return 1;
  if (tier === "S") return 0.85;
  if (tier === "A") return 0.7;
  if (tier === "B") return 0.55;
  if (tier === "C") return 0.4;
  return 0.25;
}

function teamCoverage(dataset: TournamentDataset, mlids: number[]) {
  const lanes = new Set<DraftLane>();
  for (const mlid of mlids) {
    for (const row of getRolePool(dataset, mlid)) {
      lanes.add(row.lane);
    }
  }
  const covered = DRAFT_LANES.filter((lane) => lanes.has(lane));
  const missing = DRAFT_LANES.filter((lane) => !lanes.has(lane));
  return { covered, missing };
}

function average(values: number[]) {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sampleConfidence(matches: number) {
  return clamp01(Math.log2(matches + 1) / 3.5);
}

function currentPickPhase(pickNumber: number): "meta" | "flex" | "counter" {
  if (pickNumber <= 2) return "meta";
  if (pickNumber === 3) return "flex";
  return "counter";
}

function buildEngineCapabilities(totalMaps: number): EngineCapabilities {
  return {
    meta: totalMaps > 0,
    counter: totalMaps >= MIN_MAPS_FOR_ADVANCED_SIGNALS,
    matchup: totalMaps >= MIN_MAPS_FOR_ADVANCED_SIGNALS,
    patterns: totalMaps >= MIN_MAPS_FOR_ADVANCED_SIGNALS
  };
}

function buildEngineReadiness(totalMaps: number): EngineReadiness {
  if (totalMaps <= 0) return "empty";
  if (totalMaps < MIN_MAPS_FOR_ADVANCED_SIGNALS) return "limited";
  return "ready";
}

function buildDegradedReason(totalMaps: number) {
  if (totalMaps <= 0) return "Tournament dataset is still empty.";
  if (totalMaps < MIN_MAPS_FOR_ADVANCED_SIGNALS) {
    return `Tournament dataset is still limited (${totalMaps} map${totalMaps === 1 ? "" : "s"}). Meta picks are available, but counter and matchup signals are still warming up.`;
  }
  return null;
}

function phaseWeightsForPick(pickNumber: number) {
  if (pickNumber <= 2) {
    return { meta: 0.5, counter: 0.12, synergy: 0.1, coverage: 0.16, flex: 0.12 };
  }
  if (pickNumber === 3) {
    return { meta: 0.4, counter: 0.2, synergy: 0.14, coverage: 0.16, flex: 0.1 };
  }
  return { meta: 0.27, counter: 0.35, synergy: 0.2, coverage: 0.1, flex: 0.08 };
}

function enemyCounterPriority(dataset: TournamentDataset, mlid: number) {
  const aggregate = getHeroAggregate(dataset, mlid);
  const primaryLane = getRolePool(dataset, mlid)[0]?.lane;

  if (primaryLane === "jungle") return 1;
  if (primaryLane === "gold") return 0.94;
  if (primaryLane === "mid") return 0.88;
  if (primaryLane === "exp") return 0.72;
  if (primaryLane === "roam") return 0.56;

  if (aggregate?.hero.rolePrimary === "assassin" || aggregate?.hero.rolePrimary === "marksman") return 0.92;
  if (aggregate?.hero.rolePrimary === "mage") return 0.84;
  if (aggregate?.hero.rolePrimary === "fighter") return 0.72;
  if (aggregate?.hero.rolePrimary === "support" || aggregate?.hero.rolePrimary === "tank") return 0.56;
  return 0.7;
}

function enemyThreatWeight(dataset: TournamentDataset, enemyMlid: number, enemyTeamMlids: number[]) {
  const aggregate = getHeroAggregate(dataset, enemyMlid);
  if (!aggregate) return 0.7;

  const heroPower = clamp01(
    tierNumeric(aggregate.tier) * 0.32 +
    clamp01(aggregate.winRate / 100) * 0.22 +
    clamp01(aggregate.pickRate / 100) * 0.18 +
    clamp01(aggregate.banRate / 100) * 0.12 +
    aggregate.flexValue * 0.16
  );

  const teamSynergy = enemyTeamMlids
    .filter((mlid) => mlid !== enemyMlid)
    .map((mlid) => getSynergyPair(dataset, enemyMlid, mlid))
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
  const synergyThreat = teamSynergy.length > 0
    ? average(teamSynergy.map((entry) => entry?.score ?? NEUTRAL_SIGNAL))
    : NEUTRAL_SIGNAL;
  const synergyConfidence = teamSynergy.length > 0
    ? average(teamSynergy.map((entry) => sampleConfidence(entry.matches)))
    : 0;
  const synergyAdjusted = clamp01(
    NEUTRAL_SIGNAL * (1 - synergyConfidence) + synergyThreat * synergyConfidence
  );

  const rolePriority = enemyCounterPriority(dataset, enemyMlid);
  return clamp01(heroPower * 0.48 + synergyAdjusted * 0.24 + rolePriority * 0.28);
}

function blindPickSafety(aggregate: HeroAggregate) {
  return clamp01(
    tierNumeric(aggregate.tier) * 0.45 +
    clamp01(aggregate.banRate / 100) * 0.2 +
    clamp01(aggregate.pickRate / 100) * 0.2 +
    aggregate.flexValue * 0.15
  );
}

function draftAvailability(aggregate: HeroAggregate, pickPhase: "meta" | "flex" | "counter") {
  const banExposure = clamp01(aggregate.banRate / 100);
  if (pickPhase === "meta") return clamp01(1 - banExposure * 0.35);
  if (pickPhase === "flex") return clamp01(1 - banExposure * 0.5);
  return clamp01(1 - banExposure * 0.68);
}

function sideFit(aggregate: HeroAggregate, draftSide?: "blue" | "red") {
  if (!draftSide) return NEUTRAL_SIGNAL;
  const sidePicks = draftSide === "blue" ? aggregate.bluePicks : aggregate.redPicks;
  const sideWins = draftSide === "blue" ? aggregate.blueWins : aggregate.redWins;
  const sideConfidence = sampleConfidence(sidePicks);
  const sideWinRate = sidePicks > 0 ? sideWins / sidePicks : NEUTRAL_SIGNAL;
  const sidePresence = sidePicks / Math.max(1, aggregate.picks);
  return clamp01(
    NEUTRAL_SIGNAL * (1 - sideConfidence) +
    clamp01(sideWinRate * 0.68 + sidePresence * 0.32) * sideConfidence
  );
}

function oppositeDraftSide(side?: "blue" | "red") {
  if (side === "blue") return "red" as const;
  if (side === "red") return "blue" as const;
  return undefined;
}

function compositionPatternFit(dataset: TournamentDataset, teamMlids: number[]) {
  if (teamMlids.length === 0 || dataset.winningRolePatterns.size === 0) return NEUTRAL_SIGNAL;

  const counts = roleCountsForTeam(dataset, teamMlids);
  const currentKey = rolePatternKey(counts);
  const exact = dataset.winningRolePatterns.get(currentKey);
  const total = Array.from(dataset.winningRolePatterns.values()).reduce((sum, value) => sum + value, 0);
  if (exact) {
    return clamp01(0.55 + exact / Math.max(1, total) * 2.2);
  }

  let bestSimilarity = 0;
  let bestWeight = 0;
  for (const [patternKey, weight] of dataset.winningRolePatterns.entries()) {
    const targetCounts = Object.fromEntries(
      patternKey.split("|").map((entry) => {
        const [role, count] = entry.split(":");
        return [role, Number(count)];
      })
    ) as Record<string, number>;
    const overlap = ROLE_ORDER.reduce((sum, role) => {
      return sum + Math.min(counts[role] ?? 0, targetCounts[role] ?? 0);
    }, 0);
    const similarity = clamp01(overlap / Math.max(1, teamMlids.length));
    if (similarity > bestSimilarity || (similarity === bestSimilarity && weight > bestWeight)) {
      bestSimilarity = similarity;
      bestWeight = weight;
    }
  }

  return clamp01(NEUTRAL_SIGNAL * 0.6 + bestSimilarity * 0.4);
}

function trioPatternFit(dataset: TournamentDataset, teamMlids: number[]) {
  if (teamMlids.length < 2 || dataset.winningTrioPatterns.size === 0) return NEUTRAL_SIGNAL;

  const total = Array.from(dataset.winningTrioPatterns.values()).reduce((sum, value) => sum + value, 0);
  let bestWeight = 0;

  if (teamMlids.length >= 3) {
    for (let i = 0; i < teamMlids.length; i += 1) {
      for (let j = i + 1; j < teamMlids.length; j += 1) {
        for (let k = j + 1; k < teamMlids.length; k += 1) {
          const trioKey = trioPatternKey([teamMlids[i]!, teamMlids[j]!, teamMlids[k]!]);
          bestWeight = Math.max(bestWeight, dataset.winningTrioPatterns.get(trioKey) ?? 0);
        }
      }
    }
  } else {
    const duo = new Set(teamMlids);
    for (const [patternKey, weight] of dataset.winningTrioPatterns.entries()) {
      const trio = patternKey.split(":").map(Number);
      const overlap = trio.filter((mlid) => duo.has(mlid)).length;
      if (overlap >= 2) bestWeight = Math.max(bestWeight, weight);
    }
  }

  if (bestWeight <= 0) return NEUTRAL_SIGNAL;
  return clamp01(0.55 + bestWeight / Math.max(1, total) * 2.5);
}

function committedSingleLanes(dataset: TournamentDataset, mlids: number[]) {
  const locked = new Set<DraftLane>();
  for (const mlid of mlids) {
    const rolePool = getRolePool(dataset, mlid);
    const lanes = rolePool.length > 0
      ? Array.from(new Set(rolePool.map((row) => row.lane)))
      : ((getHeroAggregate(dataset, mlid)?.hero.lanes ?? []).filter((lane): lane is DraftLane => DRAFT_LANES.includes(lane as DraftLane)));
    if (lanes.length === 1) locked.add(lanes[0]!);
  }
  return locked;
}

function passesSupplementalLaneRule(
  dataset: TournamentDataset,
  candidateMlid: number,
  actingMlids: number[],
  missingLanes: DraftLane[]
) {
  const locked = committedSingleLanes(dataset, actingMlids);
  if (locked.size === 0) return true;

  const rolePool = getRolePool(dataset, candidateMlid);
  const candidateLanes = rolePool.length > 0
    ? Array.from(new Set(rolePool.map((row) => row.lane)))
    : ((getHeroAggregate(dataset, candidateMlid)?.hero.lanes ?? []).filter((lane): lane is DraftLane => DRAFT_LANES.includes(lane as DraftLane)));

  if (candidateLanes.length === 0) return true;
  if (missingLanes.some((lane) => candidateLanes.includes(lane))) return true;
  return !candidateLanes.every((lane) => locked.has(lane));
}

function prioritizeMissingLaneCoverage(
  dataset: TournamentDataset,
  rows: RecommendationRow[],
  missingLanes: DraftLane[]
) {
  if (missingLanes.length === 0) return rows;
  const missingSet = new Set(missingLanes);
  return rows
    .slice()
    .sort((left, right) => {
      const leftLanes = getRolePool(dataset, left.mlid).map((row) => row.lane);
      const rightLanes = getRolePool(dataset, right.mlid).map((row) => row.lane);
      const leftHits = leftLanes.filter((lane) => missingSet.has(lane)).length;
      const rightHits = rightLanes.filter((lane) => missingSet.has(lane)).length;
      return rightHits - leftHits;
    });
}

function prioritizeRoleBalance(
  dataset: TournamentDataset,
  rows: RecommendationRow[],
  actingMlids: number[]
) {
  const picked = actingMlids
    .map((mlid) => getHeroAggregate(dataset, mlid))
    .filter((row): row is HeroAggregate => Boolean(row));
  const damageCount = picked.filter((row) =>
    row.hero.rolePrimary === "assassin" ||
    row.hero.rolePrimary === "mage" ||
    row.hero.rolePrimary === "marksman"
  ).length;
  const frontlineCount = picked.filter((row) =>
    row.hero.rolePrimary === "tank" ||
    row.hero.rolePrimary === "support" ||
    row.hero.rolePrimary === "fighter"
  ).length;

  if (damageCount < 2 && frontlineCount > 0) return rows;

  return rows
    .slice()
    .sort((left, right) => {
      const leftHero = getHeroAggregate(dataset, left.mlid);
      const rightHero = getHeroAggregate(dataset, right.mlid);
      const leftRole = leftHero?.hero.rolePrimary ?? "";
      const rightRole = rightHero?.hero.rolePrimary ?? "";

      const leftBalance =
        leftRole === "tank" || leftRole === "support"
          ? 1
          : leftRole === "fighter"
            ? 0.78
            : damageCount >= 2 && frontlineCount === 0
              ? 0.18
              : 0.42;
      const rightBalance =
        rightRole === "tank" || rightRole === "support"
          ? 1
          : rightRole === "fighter"
            ? 0.78
            : damageCount >= 2 && frontlineCount === 0
              ? 0.18
              : 0.42;

      return rightBalance - leftBalance;
    });
}

function selectLaneDiverse(
  dataset: TournamentDataset,
  rows: RecommendationRow[],
  count: number,
  maxPerLane: number
) {
  const out: RecommendationRow[] = [];
  const laneCounts = new Map<string, number>();

  for (const row of rows) {
    const lane = getRolePool(dataset, row.mlid)[0]?.lane ?? "unknown";
    const used = laneCounts.get(lane) ?? 0;
    if (used >= maxPerLane) continue;
    laneCounts.set(lane, used + 1);
    out.push(row);
    if (out.length >= count) break;
  }

  if (out.length >= count) return out;

  for (const row of rows) {
    if (out.find((item) => item.mlid === row.mlid)) continue;
    out.push(row);
    if (out.length >= count) break;
  }

  return out;
}

function createRecommendation(
  dataset: TournamentDataset,
  aggregate: HeroAggregate,
  score: number,
  pickPhase: "meta" | "flex" | "counter",
  summary: {
    counterImpact: number;
    synergyValue: number;
    coverageGain: number;
    flexValue: number;
    denyValue: number;
    protectionValue: number;
    laneCoverage: number;
  },
  reasons: string[]
): RecommendationRow {
  return {
    mlid: aggregate.hero.mlid,
    score: Number(score.toFixed(4)),
    tier: aggregate.tier,
    pickPhase,
    reasons,
    breakdown: {
      counterImpact: Number(summary.counterImpact.toFixed(4)),
      tierPower: Number(tierNumeric(aggregate.tier).toFixed(4)),
      laneCoverage: Number(summary.laneCoverage.toFixed(4)),
      flexValue: Number(summary.flexValue.toFixed(4)),
      feasibilityGain: Number(summary.coverageGain.toFixed(4)),
      denyValue: Number(summary.denyValue.toFixed(4)),
      synergyValue: Number(summary.synergyValue.toFixed(4)),
      protectionValue: Number(summary.protectionValue.toFixed(4))
    },
    preview: null
  };
}

function buildTierCounts(dataset: TournamentDataset, mlids: number[]) {
  const counts: Record<string, number> = { SS: 0, S: 0, A: 0, B: 0, C: 0, D: 0 };
  for (const mlid of mlids) {
    const tier = getHeroAggregate(dataset, mlid)?.tier ?? "D";
    counts[tier] = (counts[tier] ?? 0) + 1;
  }
  return counts;
}

function topCounterPairs(dataset: TournamentDataset, teamMlids: number[], enemyMlids: number[]) {
  return teamMlids
    .flatMap((counterMlid) =>
      enemyMlids.map((enemyMlid) => {
        const pair = getCounterPair(dataset, counterMlid, enemyMlid);
        return pair
          ? {
              counterMlid,
              enemyMlid,
              score: Number(pair.score.toFixed(4))
            }
          : null;
      })
    )
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
    .sort((left, right) => right.score - left.score)
    .slice(0, 4);
}

function pickConfidenceLabel(score: number) {
  if (score >= 0.62) return "High confidence";
  if (score >= 0.54) return "Medium confidence";
  return "Experimental";
}

function formatWinRateSummary(label: string, picks: number[]) {
  if (picks.length === 0) return `${label} draft has no mapped heroes yet.`;
  return `${label} locked ${picks.length} hero picks from Liquipedia map logs.`;
}

function heroRefsFromMlids(dataset: TournamentDataset, mlids: number[]) {
  return mlids.map((mlid) => ({
    mlid,
    heroName: dataset.heroes.get(mlid)?.hero.name ?? String(mlid)
  }));
}

export function createTournamentEngine(config: TournamentEngineConfig) {
  const { pages, engineId } = config;
  const lifecycleStatus: "completed" | "live" = config.status ?? "live";
  const isCompleted = lifecycleStatus === "completed";
  const persistedUpstreamStateCacheKey = `tournament:${engineId}:upstream:v1`;

  let datasetCache: { expiresAt: number; data: TournamentDataset } | null = null;
  let datasetPending: Promise<TournamentDataset> | null = null;
  let upstreamStateCache: { expiresAt: number; data: UpstreamState } | null = null;
  let syncedToPostgres = false;
  let postgresBackfillPending: Promise<void> | null = null;

  function ensurePostgresBackfill(persisted: PersistedTournamentDataset, hydrated: TournamentDataset) {
    if (syncedToPostgres || postgresBackfillPending) return;
    postgresBackfillPending = hasPostgresTournamentSnapshot(engineId)
      .then(async (exists) => {
        if (exists) {
          syncedToPostgres = true;
          return;
        }
        await savePersistedTournamentDataset({
          engineId,
          status: lifecycleStatus,
          pages,
          totalMaps: hydrated.totalMaps,
          totalMatches: hydrated.matches.length,
          generatedAt: hydrated.generatedAt,
          dataset: persisted
        });
        syncedToPostgres = true;
        console.info(`[tournament-snapshot] backfilled ${engineId} from Redis to PostgreSQL (${hydrated.totalMaps} maps)`);
      })
      .catch((error) => {
        console.warn(`[tournament-snapshot] backfill failed for ${engineId}:`, error);
      })
      .finally(() => {
        postgresBackfillPending = null;
      });
  }

  function getMemoryCachedDataset() {
    return datasetCache?.data ?? null;
  }

  async function getCachedDataset() {
    const memoryDataset = getMemoryCachedDataset();
    if (memoryDataset) {
      return memoryDataset;
    }

    try {
      const result = await loadPersistedTournamentDatasetWithSource<PersistedTournamentDataset>(engineId);
      if (!result) {
        return null;
      }

      const hydratedDataset = deserializeDataset(result.dataset);
      if (result.source === "postgres") {
        syncedToPostgres = true;
      } else {
        ensurePostgresBackfill(result.dataset, hydratedDataset);
      }
      datasetCache = {
        expiresAt: isCompleted ? Number.POSITIVE_INFINITY : Date.now() + STATUS_TTL_MS,
        data: hydratedDataset
      };
      return hydratedDataset;
    } catch {
      return null;
    }
  }

  function cacheUpstreamState(data: UpstreamState) {
    upstreamStateCache = { expiresAt: Date.now() + STATUS_TTL_MS, data };
  }

  function isRecentUpstreamState(state: UpstreamState) {
    const checkedAt = Date.parse(state.checkedAt);
    if (!Number.isFinite(checkedAt)) return false;
    return Date.now() - checkedAt <= STATUS_TTL_MS;
  }

  async function getCachedUpstreamState() {
    if (upstreamStateCache && upstreamStateCache.expiresAt > Date.now()) {
      return upstreamStateCache.data;
    }

    try {
      const persistedState = await cacheGet<UpstreamState>(persistedUpstreamStateCacheKey);
      if (!persistedState) {
        return null;
      }

      cacheUpstreamState(persistedState);
      return persistedState;
    } catch {
      return null;
    }
  }

  async function persistUpstreamState(upstreamHealthy: boolean, reason: string | null) {
    const data: UpstreamState = {
      upstreamHealthy,
      reason,
      checkedAt: new Date().toISOString()
    };
    cacheUpstreamState(data);
    const errorTtl = upstreamHealthy ? PERSISTED_DATASET_TTL_SECONDS : 5 * 60;
    await cacheSet(persistedUpstreamStateCacheKey, data, errorTtl);
    return data;
  }

  function buildStatusFromDataset(
    dataset: TournamentDataset,
    upstreamHealthy: boolean | null,
    upstreamReason: string | null
  ): EngineStatus {
    const readiness = buildEngineReadiness(dataset.totalMaps);
    const capabilities = buildEngineCapabilities(dataset.totalMaps);
    const degradedReason = buildDegradedReason(dataset.totalMaps);
    const reason = upstreamHealthy === false
      ? dataset.totalMaps > 0
        ? [degradedReason, `Upstream temporarily unavailable: ${upstreamReason ?? `${engineId} dataset is unavailable.`}`]
            .filter((value): value is string => Boolean(value))
            .join(" ")
        : upstreamReason ?? `${engineId} dataset is unavailable.`
      : degradedReason;

    return {
      available: dataset.totalMaps > 0,
      totalMaps: dataset.totalMaps,
      generatedAt: dataset.generatedAt,
      reason,
      upstreamHealthy,
      readiness,
      capabilities
    };
  }

  function triggerBackgroundRefresh() {
    if (datasetPending) {
      return datasetPending;
    }
    datasetPending = buildDataset(pages)
      .then(async (data) => {
        datasetCache = {
          expiresAt: isCompleted ? Number.POSITIVE_INFINITY : Date.now() + CACHE_TTL_MS,
          data
        };
        const serialized = serializeDataset(data);
        await Promise.all([
          savePersistedTournamentDataset({
            engineId,
            status: lifecycleStatus,
            pages,
            totalMaps: data.totalMaps,
            totalMatches: data.matches.length,
            generatedAt: data.generatedAt,
            dataset: serialized
          }),
          persistUpstreamState(true, null)
        ]);
        syncedToPostgres = true;
        return data;
      })
      .catch(async (error) => {
        await persistUpstreamState(false, error instanceof Error ? error.message : `${engineId} dataset is unavailable.`);
        const staleDataset = await getCachedDataset();
        if (staleDataset) {
          datasetCache = {
            expiresAt: isCompleted ? Number.POSITIVE_INFINITY : Date.now() + STATUS_TTL_MS,
            data: staleDataset
          };
          return staleDataset;
        }
        throw error;
      })
      .finally(() => {
        datasetPending = null;
      });
    return datasetPending;
  }

  async function forceRefresh() {
    datasetCache = null;
    return triggerBackgroundRefresh();
  }

  async function getDataset() {
    if (datasetCache && datasetCache.expiresAt > Date.now()) {
      return datasetCache.data;
    }
    const persisted = await getCachedDataset();
    if (persisted) {
      if (isCompleted) {
        // Completed tournaments are permanently frozen in PostgreSQL — never re-scrape.
        datasetCache = { expiresAt: Number.POSITIVE_INFINITY, data: persisted };
        return persisted;
      }
      datasetCache = { expiresAt: Date.now() + STATUS_TTL_MS, data: persisted };
      const ageMs = Date.now() - Date.parse(persisted.generatedAt);
      if (!Number.isFinite(ageMs) || ageMs > CACHE_TTL_MS) {
        void triggerBackgroundRefresh().catch(() => undefined);
      }
      return persisted;
    }
    return triggerBackgroundRefresh();
  }

  async function getStatus(): Promise<EngineStatus> {
    const staleDataset = await getCachedDataset();
    const upstreamState = await getCachedUpstreamState();

    if (staleDataset) {
      if (isCompleted) {
        return buildStatusFromDataset(staleDataset, true, null);
      }
      return buildStatusFromDataset(staleDataset, upstreamState?.upstreamHealthy ?? null, upstreamState?.reason ?? null);
    }

    if (upstreamState && !upstreamState.upstreamHealthy && isRecentUpstreamState(upstreamState)) {
      return {
        available: false,
        totalMaps: 0,
        generatedAt: null,
        reason: upstreamState.reason ?? `${engineId} dataset is unavailable.`,
        upstreamHealthy: false,
        readiness: "empty",
        capabilities: buildEngineCapabilities(0)
      };
    }

    try {
      const dataset = await getDataset();
      const latestUpstreamState = await getCachedUpstreamState();
      return buildStatusFromDataset(dataset, latestUpstreamState?.upstreamHealthy ?? true, latestUpstreamState?.reason ?? null);
    } catch (error) {
      await persistUpstreamState(false, error instanceof Error ? error.message : `${engineId} dataset is unavailable.`);

      return {
        available: false,
        totalMaps: 0,
        generatedAt: null,
        reason: error instanceof Error ? error.message : `${engineId} dataset is unavailable.`,
        upstreamHealthy: false,
        readiness: "empty",
        capabilities: buildEngineCapabilities(0)
      };
    }
  }

  async function getHeroList(): Promise<{ heroes: HeroAggregate[] }> {
    const dataset = await getDataset();
    return { heroes: Array.from(dataset.heroes.values()) };
  }

  async function getHeroCounters(mlid: number): Promise<{ items: Array<{ enemyMlid: number; score: number; matches: number; wins: number; sameLaneMatches: number; protectionBans: number }> }> {
    const [dataset, prior] = await Promise.all([getDataset(), loadConsensusPrior()]);
    const items = Array.from(dataset.heroes.values())
      .filter((candidate) => candidate.hero.mlid !== mlid)
      .map((candidate) => {
        const localPair = getCounterPair(dataset, candidate.hero.mlid, mlid);
        const hierarchical = resolveHierarchicalCounter(prior, localPair, candidate.hero.mlid, mlid, true);
        if (hierarchical.source === "neutral" && !localPair) return null;
        return {
          enemyMlid: candidate.hero.mlid,
          score: Number(hierarchical.score.toFixed(4)),
          matches: localPair?.matches ?? hierarchical.proMatches + hierarchical.communityVotes,
          wins: localPair?.wins ?? Math.round(hierarchical.score * Math.max(1, hierarchical.proMatches)),
          sameLaneMatches: localPair?.sameLaneMatches ?? hierarchical.sameLaneMatches,
          protectionBans: localPair?.protectionBans ?? 0
        };
      })
      .filter((row): row is NonNullable<typeof row> => Boolean(row))
      .sort((left, right) => right.score - left.score)
      .slice(0, 25);
    return { items };
  }

  async function getHeroProfile(mlid: number): Promise<HeroProfile | null> {
    const dataset = await getDataset();
    const aggregate = getHeroAggregate(dataset, mlid);
    if (!aggregate) return null;

    const counters = Array.from(dataset.counterPairs.values())
      .filter((entry) => entry.candidateMlid === mlid)
      .sort((left, right) => right.score - left.score)
      .slice(0, 8)
      .map((entry) => {
        const enemy = getHeroAggregate(dataset, entry.enemyMlid);
        return {
          enemyMlid: entry.enemyMlid,
          enemyName: enemy?.hero.name ?? String(entry.enemyMlid),
          score: Number(entry.score.toFixed(4)),
          matches: entry.matches,
          winRate: Number((entry.matches > 0 ? entry.wins / entry.matches : 0).toFixed(4)),
          sameLaneMatches: entry.sameLaneMatches,
          protectionBans: entry.protectionBans
        };
      });

    const synergies = Array.from(dataset.synergyPairs.values())
      .filter((entry) => {
        if (entry.heroA !== mlid && entry.heroB !== mlid) return false;
        if (entry.score < 0.50) return false;
        const teammateMlid = entry.heroA === mlid ? entry.heroB : entry.heroA;
        const teammate = getHeroAggregate(dataset, teammateMlid);
        if (
          teammate &&
          aggregate.hero.lanes.length === 1 &&
          teammate.hero.lanes.length === 1 &&
          aggregate.hero.lanes[0] === teammate.hero.lanes[0]
        ) {
          return false;
        }
        return true;
      })
      .sort((left, right) => right.score - left.score)
      .slice(0, 12)
      .map((entry) => {
        const teammateMlid = entry.heroA === mlid ? entry.heroB : entry.heroA;
        const teammate = getHeroAggregate(dataset, teammateMlid);
        return {
          heroMlid: teammateMlid,
          heroName: teammate?.hero.name ?? String(teammateMlid),
          score: Number(entry.score.toFixed(4)),
          matches: entry.matches,
          winRate: Number((entry.matches > 0 ? entry.wins / entry.matches : 0).toFixed(4)),
          source: `${engineId}_pair`
        };
      });

    return {
      hero: {
        mlid: aggregate.hero.mlid,
        name: aggregate.hero.name,
        rolePrimary: aggregate.hero.rolePrimary,
        lanes: aggregate.hero.lanes,
        specialities: aggregate.hero.specialities
      },
      statistic: {
        timeframe: engineId,
        rankScope: "tournament",
        winRate: aggregate.winRate,
        pickRate: aggregate.pickRate,
        banRate: aggregate.banRate,
        appearance: aggregate.picks + aggregate.bans,
        picks: aggregate.picks,
        bans: aggregate.bans,
        wins: aggregate.wins,
        totalMaps: dataset.totalMaps
      },
      tier: {
        timeframe: engineId,
        rankScope: "tournament",
        tier: aggregate.tier,
        score: aggregate.score
      },
      rolePool: aggregate.rolePool.map((row) => ({
        lane: row.lane,
        confidence: row.confidence,
        source: row.source
      })),
      counterSignals: counters,
      synergySignals: synergies
    };
  }

  function evaluateTournamentTeamWinProb(
    dataset: TournamentDataset,
    prior: ConsensusPrior,
    heroCatalog: Map<number, HeroRow>,
    allyMlids: number[],
    enemyMlids: number[],
    useObservedCounters: boolean
  ) {
    const allyHeroes = allyMlids
      .map((m) => getHeroAggregate(dataset, m)?.hero ?? heroCatalog.get(m))
      .filter((h): h is HeroRow => Boolean(h));
    const enemyHeroes = enemyMlids
      .map((m) => getHeroAggregate(dataset, m)?.hero ?? heroCatalog.get(m))
      .filter((h): h is HeroRow => Boolean(h));

    const allyTierAvg = allyMlids.length > 0
      ? average(allyMlids.map((m) => tierNumeric(getHeroAggregate(dataset, m)?.tier)))
      : NEUTRAL_SIGNAL;
    const enemyTierAvg = enemyMlids.length > 0
      ? average(enemyMlids.map((m) => tierNumeric(getHeroAggregate(dataset, m)?.tier)))
      : NEUTRAL_SIGNAL;

    const signalConfs: number[] = [];
    let allyCounterEdge = NEUTRAL_SIGNAL;
    let enemyCounterEdge = NEUTRAL_SIGNAL;

    if (useObservedCounters && allyMlids.length > 0 && enemyMlids.length > 0) {
      const allyPairs = allyMlids.flatMap((allyMlid) =>
        enemyMlids.map((enemyMlid) => {
          const h = resolveHierarchicalCounter(prior, getCounterPair(dataset, allyMlid, enemyMlid), allyMlid, enemyMlid, true);
          signalConfs.push(h.confidence);
          return h.score;
        })
      );
      const enemyPairs = enemyMlids.flatMap((enemyMlid) =>
        allyMlids.map((allyMlid) => {
          const h = resolveHierarchicalCounter(prior, getCounterPair(dataset, enemyMlid, allyMlid), enemyMlid, allyMlid, true);
          signalConfs.push(h.confidence);
          return h.score;
        })
      );
      allyCounterEdge = average(allyPairs);
      enemyCounterEdge = average(enemyPairs);
    }

    const computeTeamSynergy = (mlids: number[]) => {
      if (!useObservedCounters || mlids.length < 2) return NEUTRAL_SIGNAL;
      const scores: number[] = [];
      for (let i = 0; i < mlids.length; i += 1) {
        for (let j = i + 1; j < mlids.length; j += 1) {
          const a = mlids[i]!;
          const b = mlids[j]!;
          const h = resolveHierarchicalSynergy(prior, getSynergyPair(dataset, a, b), a, b, true);
          signalConfs.push(h.confidence);
          scores.push(h.score);
        }
      }
      return scores.length > 0 ? average(scores) : NEUTRAL_SIGNAL;
    };

    const allySynergy = computeTeamSynergy(allyMlids);
    const enemySynergy = computeTeamSynergy(enemyMlids);

    const allyCoverage = teamCoverage(dataset, allyMlids);
    const enemyCoverage = teamCoverage(dataset, enemyMlids);
    const allyLaneRatio = allyMlids.length > 0 ? clamp01(allyCoverage.covered.length / Math.min(5, allyMlids.length)) : 1;
    const enemyLaneRatio = enemyMlids.length > 0 ? clamp01(enemyCoverage.covered.length / Math.min(5, enemyMlids.length)) : 1;

    const allyDmg = analyzeDamageBalance(allyHeroes);
    const enemyDmg = analyzeDamageBalance(enemyHeroes);

    const enemyArchProfiles = detectArchetypes(enemyHeroes);
    const allyArchProfiles = detectArchetypes(allyHeroes);
    const allyArchetypeEdge = allyHeroes.length > 0 && enemyHeroes.length > 0
      ? average(allyHeroes.map((h) => counterArchetypeBonus(h, enemyArchProfiles).bonus))
      : 0;
    const enemyArchetypeEdge = allyHeroes.length > 0 && enemyHeroes.length > 0
      ? average(enemyHeroes.map((h) => counterArchetypeBonus(h, allyArchProfiles).bonus))
      : 0;

    const avgSignalConf = signalConfs.length > 0 ? average(signalConfs) : 0.35;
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
      signalConfidence: avgSignalConf
    });

    return {
      ...calibrated,
      allyCounterEdge,
      enemyCounterEdge,
      allySynergy,
      enemySynergy,
      allyCoverage,
      enemyCoverage,
      allyDmg,
      enemyDmg
    };
  }

  async function analyzeDraft(body: DraftAnalyzeBody): Promise<AnalyzeResponse> {
    const [dataset, prior, heroCatalog] = await Promise.all([getDataset(), loadConsensusPrior(), getHeroCatalogLite()]);
    const capabilities = buildEngineCapabilities(dataset.totalMaps);
    const readiness = buildEngineReadiness(dataset.totalMaps);
    const degradedReason = buildDegradedReason(dataset.totalMaps);
    const banned = new Set([
      ...body.allyMlids,
      ...body.enemyMlids,
      ...(body.allyBans ?? []),
      ...(body.enemyBans ?? []),
      ...(body.fearlessLockedMlids ?? [])
    ]);
    const actingMlids = body.turnSide === "ally" ? body.allyMlids : body.enemyMlids;
    const opposingMlids = body.turnSide === "ally" ? body.enemyMlids : body.allyMlids;
    const actingDraftSide = body.turnSide === "ally" ? body.draftSide : oppositeDraftSide(body.draftSide);
    const opposingDraftSide = oppositeDraftSide(actingDraftSide);
    const actingCoverage = teamCoverage(dataset, actingMlids);
    const opposingCoverage = teamCoverage(dataset, opposingMlids);
    const opposingMissingLanes: DraftLane[] = opposingCoverage.missing;
    const opposingMissingSet = new Set<string>(opposingMissingLanes);
    const isPhase2Ban = actingMlids.length >= 2 || opposingMlids.length >= 2;
    const pickNumber = actingMlids.length + 1;
    const pickPhase = currentPickPhase(pickNumber);
    const weights = phaseWeightsForPick(pickNumber);

    const actingHeroObjs = actingMlids
      .map((m) => getHeroAggregate(dataset, m)?.hero ?? heroCatalog.get(m))
      .filter((h): h is HeroRow => Boolean(h));
    const opposingHeroObjs = opposingMlids
      .map((m) => getHeroAggregate(dataset, m)?.hero ?? heroCatalog.get(m))
      .filter((h): h is HeroRow => Boolean(h));
    const actingArchetype = summarizeArchetype(actingHeroObjs);
    const opposingArchetypes = detectArchetypes(opposingHeroObjs);
    const actingDmgBalance = analyzeDamageBalance(actingHeroObjs);

    const scoredRows = Array.from(dataset.heroes.values())
      .filter((aggregate) => !banned.has(aggregate.hero.mlid))
      .map((aggregate) => {
        const rolePool = aggregate.rolePool;
        const lanes = rolePool.map((row) => row.lane);
        const enemyCounterWeights = capabilities.counter
          ? opposingMlids.map((enemyMlid) =>
              clamp01(enemyCounterPriority(dataset, enemyMlid) * 0.42 + enemyThreatWeight(dataset, enemyMlid, opposingMlids) * 0.58)
            )
          : opposingMlids.map(() => 0.7);
        const blindSafety = blindPickSafety(aggregate);
        const availability = draftAvailability(aggregate, pickPhase);
        const sideValue = sideFit(aggregate, actingDraftSide);
        const compositionFit = capabilities.patterns ? compositionPatternFit(dataset, [...actingMlids, aggregate.hero.mlid]) : NEUTRAL_SIGNAL;
        const trioFit = capabilities.patterns ? trioPatternFit(dataset, [...actingMlids, aggregate.hero.mlid]) : NEUTRAL_SIGNAL;
        const metaPower = clamp01(
          aggregate.score * 0.45 +
          clamp01(aggregate.pickRate / 100) * 0.25 +
          clamp01(aggregate.winRate / 100) * 0.2 +
          aggregate.flexValue * 0.1
        );

        const resolvedCounters = capabilities.counter
          ? opposingMlids.map((enemyMlid) => {
              const localPair = getCounterPair(dataset, aggregate.hero.mlid, enemyMlid);
              const hierarchical = resolveHierarchicalCounter(prior, localPair, aggregate.hero.mlid, enemyMlid, true);
              const enemyAgg = getHeroAggregate(dataset, enemyMlid);
              const enemyHero = enemyAgg?.hero ?? heroCatalog.get(enemyMlid);
              const enemyLanes = enemyAgg?.rolePool.map((r) => r.lane) ?? enemyHero?.lanes ?? [];
              return {
                enemyMlid,
                enemyName: enemyHero?.name ?? String(enemyMlid),
                relation: classifyCounterRelation(lanes, enemyLanes),
                localPair,
                ...hierarchical
              };
            })
          : [];
        const resolvedSynergies = capabilities.counter
          ? actingMlids.map((allyMlid) => {
              const localPair = getSynergyPair(dataset, aggregate.hero.mlid, allyMlid);
              const hierarchical = resolveHierarchicalSynergy(prior, localPair, aggregate.hero.mlid, allyMlid, true);
              const allyAgg = getHeroAggregate(dataset, allyMlid);
              const allyHero = allyAgg?.hero ?? heroCatalog.get(allyMlid);
              return {
                allyMlid,
                allyName: allyHero?.name ?? String(allyMlid),
                ...hierarchical
              };
            })
          : [];

        const counterConfidence = resolvedCounters.length > 0
          ? average(resolvedCounters.map((entry) => entry.confidence))
          : 0;
        const sameLaneCounterBoost = resolvedCounters.length > 0
          ? average(resolvedCounters.map((entry) => {
              const denom = Math.max(1, entry.localMatches + entry.proMatches);
              if (entry.sameLaneMatches > 0) return clamp01(entry.sameLaneMatches / denom);
              return entry.relation === "lane" && entry.score >= 0.54 ? 0.35 : 0;
            }))
          : 0;
        const synergyConfidence = resolvedSynergies.length > 0
          ? average(resolvedSynergies.map((entry) => entry.confidence))
          : 0;
        const counterImpact = capabilities.counter && opposingMlids.length > 0
          ? clamp01(
              average(resolvedCounters.map((entry, index) => {
                const weight = enemyCounterWeights[index] ?? 0.7;
                return entry.score * weight;
              })) * 0.84 +
              sameLaneCounterBoost * 0.16
            )
          : metaPower;
        const synergyValue = capabilities.counter && actingMlids.length > 0
          ? clamp01(average(resolvedSynergies.map((entry) => entry.score)))
          : NEUTRAL_SIGNAL;

        const firstMissingMatch = actingCoverage.missing.find((lane) => lanes.includes(lane)) ?? null;
        const coverageHits = actingCoverage.missing.filter((lane) => lanes.includes(lane)).length;
        const coverageGain = actingCoverage.missing.length > 0
          ? coverageHits / actingCoverage.missing.length
          : 0;
        const laneCoverage = coverageHits > 0 ? 1 : lanes.length > 0 ? 0.65 : 0;

        const protectionValue = capabilities.counter && opposingMlids.length > 0
          ? clamp01(average(resolvedCounters.map((entry) => {
              const pBans = entry.localPair?.protectionBans ?? 0;
              return pBans > 0
                ? clamp01(pBans / Math.max(1, dataset.totalMaps * 0.2))
                : 0;
            })) * counterConfidence)
          : 0;

        const denyValue = clamp01(
          aggregate.banRate / 100 * 0.55 +
          protectionValue * 0.45
        );

        const dmgBonus = damageBalanceBonus(aggregate.hero, actingHeroObjs);
        const damageFix = dmgBonus >= 0.09;
        const fixesDamageType = classifyHeroDamageType(aggregate.hero);
        const archCounter = counterArchetypeBonus(aggregate.hero, opposingArchetypes);

        const earlyBlindPenalty = pickPhase === "meta"
          ? clamp01((1 - blindSafety) * 0.18 + Math.max(0, counterImpact - metaPower) * 0.08)
          : 0;
        const lateReactiveBonus = pickPhase === "counter"
          ? clamp01(counterImpact * 0.08 + synergyValue * 0.04 + coverageGain * 0.04)
          : 0;

        const pickScore = clamp01(
          metaPower * weights.meta +
          counterImpact * weights.counter +
          synergyValue * weights.synergy +
          coverageGain * weights.coverage +
          aggregate.flexValue * weights.flex +
          compositionFit * 0.08 +
          trioFit * 0.08 +
          availability * 0.08 +
          sideValue * 0.06 +
          dmgBonus * 0.35 +
          archCounter.bonus * 0.35 +
          lateReactiveBonus -
          earlyBlindPenalty
        );

        const counterPickScore = clamp01(
          counterImpact * 0.46 +
          protectionValue * 0.18 +
          synergyValue * 0.16 +
          tierNumeric(aggregate.tier) * 0.14 +
          coverageGain * 0.06 +
          availability * 0.1 +
          sideValue * 0.08 +
          archCounter.bonus * 0.4 +
          lateReactiveBonus * 0.6 -
          earlyBlindPenalty * 0.3
        );

        const allyProtectionCandidates = actingMlids.map((allyMlid) => {
          const h = resolveHierarchicalCounter(prior, getCounterPair(dataset, aggregate.hero.mlid, allyMlid), aggregate.hero.mlid, allyMlid, true);
          return {
            allyName: (getHeroAggregate(dataset, allyMlid)?.hero ?? heroCatalog.get(allyMlid))?.name ?? String(allyMlid),
            threatScore: h.score
          };
        });
        const protectsAlly = allyProtectionCandidates.sort((a, b) => b.threatScore - a.threatScore)[0] ?? null;

        const enemySynergyCandidates = opposingMlids.map((enemyMlid) => {
          const h = resolveHierarchicalSynergy(prior, getSynergyPair(dataset, aggregate.hero.mlid, enemyMlid), aggregate.hero.mlid, enemyMlid, true);
          return {
            enemyName: (getHeroAggregate(dataset, enemyMlid)?.hero ?? heroCatalog.get(enemyMlid))?.name ?? String(enemyMlid),
            synergyScore: h.score
          };
        });
        const deniesEnemySynergy = enemySynergyCandidates.slice().sort((a, b) => b.synergyScore - a.synergyScore)[0] ?? null;

        const banThreat = capabilities.counter && opposingMlids.length > 0
          ? average(resolvedCounters.map((entry) => entry.score))
          : metaPower;
        const enemySynergyThreat = capabilities.counter && enemySynergyCandidates.length > 0
          ? average(enemySynergyCandidates.map((entry) => entry.synergyScore))
          : NEUTRAL_SIGNAL;
        const enemyFutureCompFit = body.turnType === "ban" && capabilities.patterns
          ? compositionPatternFit(dataset, [...opposingMlids, aggregate.hero.mlid])
          : NEUTRAL_SIGNAL;
        const enemyFutureTrioFit = body.turnType === "ban" && capabilities.patterns
          ? trioPatternFit(dataset, [...opposingMlids, aggregate.hero.mlid])
          : NEUTRAL_SIGNAL;
        const enemySideValue = body.turnType === "ban"
          ? sideFit(aggregate, opposingDraftSide)
          : NEUTRAL_SIGNAL;
        const earlyBanBonus = body.turnType === "ban" && pickPhase === "meta"
          ? clamp01(metaPower * 0.08 + clamp01(aggregate.banRate / 100) * 0.06 + enemySideValue * 0.04)
          : 0;
        const lateBanBonus = body.turnType === "ban" && pickPhase !== "meta"
          ? clamp01(
              banThreat * 0.1 +
              enemySynergyThreat * 0.08 +
              enemyFutureCompFit * 0.06 +
              enemyFutureTrioFit * 0.06 +
              enemySideValue * 0.06
            )
          : 0;
        const fillsEnemyMissingLane = (lanes.find((l) => opposingMissingSet.has(l)) ?? null) as DraftLane | null;
        const phase2LaneBoost =
          isPhase2Ban && opposingMissingSet.size > 0 && opposingMissingSet.size < 5
            ? fillsEnemyMissingLane !== null
              ? 0.12
              : lanes.length > 0
                ? -0.06
                : 0
            : 0;
        const banScore = clamp01(
          tierNumeric(aggregate.tier) * 0.36 +
          clamp01(aggregate.banRate / 100) * 0.24 +
          banThreat * 0.22 +
          enemySynergyThreat * 0.18 +
          earlyBanBonus +
          lateBanBonus +
          phase2LaneBoost
        );

        const bestCounter = resolvedCounters
          .slice()
          .sort((a, b) => (b.score + (b.relation === "lane" ? 0.025 : 0)) - (a.score + (a.relation === "lane" ? 0.025 : 0)))[0] ?? null;
        const bestSynergy = resolvedSynergies
          .slice()
          .sort((a, b) => b.score - a.score)[0] ?? null;

        return {
          aggregate,
          pickScore,
          metaPower,
          counterImpact,
          counterConfidence,
          sameLaneCounterBoost,
          synergyValue,
          synergyConfidence,
          blindSafety,
          availability,
          sideValue,
          compositionFit,
          trioFit,
          coverageGain,
          flexValue: aggregate.flexValue,
          laneCoverage,
          protectionValue,
          denyValue,
          earlyBlindPenalty,
          lateReactiveBonus,
          enemyFutureCompFit,
          enemyFutureTrioFit,
          enemySideValue,
          earlyBanBonus,
          lateBanBonus,
          banScore,
          counterPickScore,
          lanes,
          fillsLane: firstMissingMatch,
          fillsEnemyMissingLane,
          damageFix,
          fixesDamageType,
          counteredArchetype: archCounter.counteredArchetype,
          bestCounter: bestCounter
            ? {
                enemyName: bestCounter.enemyName,
                score: bestCounter.score,
                relation: bestCounter.relation,
                proMatches: bestCounter.localMatches + bestCounter.proMatches,
                communityVotes: bestCounter.communityVotes,
                source: bestCounter.source
              }
            : null,
          bestSynergy: bestSynergy
            ? {
                allyName: bestSynergy.allyName,
                score: bestSynergy.score,
                matches: bestSynergy.localMatches + bestSynergy.proMatches
              }
            : null,
          protectsAlly,
          deniesEnemySynergy
        };
      });

    const makePickReasons = (row: (typeof scoredRows)[number]) =>
      buildTacticalReasons({
        kind: "pick",
        tier: row.aggregate.tier,
        winRatePct: row.aggregate.winRate,
        banRatePct: row.aggregate.banRate,
        fillsLane: row.fillsLane,
        flexLanes: row.lanes,
        damageFix: row.damageFix,
        fixesDamageType: row.fixesDamageType,
        bestCounter: row.bestCounter,
        bestSynergy: row.bestSynergy,
        counteredArchetype: row.counteredArchetype,
        isEarlyBlind: pickPhase === "meta"
      });

    const sortedPicks = scoredRows
      .slice()
      .sort((left, right) => right.pickScore - left.pickScore)
      .map((row) => createRecommendation(
        dataset,
        row.aggregate,
        row.pickScore * 100,
        pickPhase,
        row,
        makePickReasons(row)
      ));

    const sortedMeta = scoredRows
      .slice()
      .sort((left, right) => right.metaPower - left.metaPower)
      .map((row) => createRecommendation(
        dataset,
        row.aggregate,
        row.metaPower * 100,
        pickPhase,
        row,
        makePickReasons(row)
      ));

    const sortedCounter = scoredRows
      .slice()
      .sort((left, right) => right.counterPickScore - left.counterPickScore)
      .map((row) => createRecommendation(
        dataset,
        row.aggregate,
        row.counterPickScore * 100,
        pickPhase,
        row,
        makePickReasons(row)
      ));

    const sortedBanRows = scoredRows
      .slice()
      .sort((left, right) => right.banScore - left.banScore);
    const sortedBans = sortedBanRows
      .map((row) => createRecommendation(
        dataset,
        row.aggregate,
        row.banScore * 100,
        pickPhase,
        row,
        buildTacticalReasons({
          kind: "ban",
          tier: row.aggregate.tier,
          banRatePct: row.aggregate.banRate,
          protectsAlly: row.protectsAlly,
          deniesEnemySynergy: row.deniesEnemySynergy
        })
      ));
    const maxTourBanScore = Math.max(0.01, sortedBanRows[0]?.banScore ?? 1);
    const banIntel: DraftBanIntel = {
      phase: isPhase2Ban ? "phase2" : "phase1",
      enemyMissingLanes: opposingMissingLanes,
      targets: sortedBanRows.slice(0, 5).map((row) => {
        let category: DraftBanIntelCategory = "meta_threat";
        if (row.protectsAlly && row.protectsAlly.threatScore >= 0.54) {
          category = "protect_ally";
        } else if (row.deniesEnemySynergy && row.deniesEnemySynergy.synergyScore >= 0.54) {
          category = "break_combo";
        } else if (isPhase2Ban && row.fillsEnemyMissingLane) {
          category = "lane_denial";
        }
        const rel = clamp01(row.banScore / maxTourBanScore);
        return {
          mlid: row.aggregate.hero.mlid,
          denialScore: Math.max(50, Math.min(98, Math.round(56 + rel * 40))),
          fillsEnemyLane: row.fillsEnemyMissingLane,
          category,
          protectsAllyName: row.protectsAlly?.allyName ?? null,
          breaksComboWithName: row.deniesEnemySynergy?.enemyName ?? null
        };
      })
    };

    const laneAwareMeta = prioritizeRoleBalance(
      dataset,
      prioritizeMissingLaneCoverage(dataset, sortedMeta.filter((row) =>
        passesSupplementalLaneRule(dataset, row.mlid, actingMlids, actingCoverage.missing)
      ), actingCoverage.missing),
      actingMlids
    );
    const laneAwareCounter = capabilities.counter
      ? prioritizeRoleBalance(
          dataset,
          prioritizeMissingLaneCoverage(dataset, sortedCounter.filter((row) =>
            passesSupplementalLaneRule(dataset, row.mlid, actingMlids, actingCoverage.missing)
          ), actingCoverage.missing),
          actingMlids
        )
      : [];
    const recommendedPicks = selectLaneDiverse(dataset, sortedPicks, PICK_REC_COUNT, 3);
    const recommendedMetaPicks = selectLaneDiverse(dataset, laneAwareMeta, PICK_REC_COUNT, 2);
    const recommendedMetaSet = new Set(recommendedMetaPicks.map((row) => row.mlid));
    const counterCandidates = laneAwareCounter.filter((row) => !recommendedMetaSet.has(row.mlid));
    const recommendedCounterPicks = capabilities.counter ? selectLaneDiverse(dataset, counterCandidates, PICK_REC_COUNT, 2) : [];
    if (capabilities.counter && recommendedCounterPicks.length < PICK_REC_COUNT) {
      const usedCounterSet = new Set(recommendedCounterPicks.map((row) => row.mlid));
      const counterBackfill = sortedPicks.filter((row) =>
        !recommendedMetaSet.has(row.mlid) &&
        !usedCounterSet.has(row.mlid) &&
        passesSupplementalLaneRule(dataset, row.mlid, actingMlids, actingCoverage.missing)
      );
      for (const row of counterBackfill) {
        recommendedCounterPicks.push(row);
        usedCounterSet.add(row.mlid);
        if (recommendedCounterPicks.length >= PICK_REC_COUNT) break;
      }
    }
    const recommendedBans = selectLaneDiverse(dataset, sortedBans, BAN_REC_COUNT, 2);

    const baseWinEval = body.allyMlids.length > 0 && body.enemyMlids.length > 0
      ? evaluateTournamentTeamWinProb(dataset, prior, heroCatalog, body.allyMlids, body.enemyMlids, capabilities.matchup)
      : null;

    const metaRowByMlid = new Map(scoredRows.map((r) => [r.aggregate.hero.mlid, r]));
    const previewCache = new Map<number, PreviewDelta | null>();
    function attachPreview(rec: RecommendationRow): RecommendationRow {
      const cached = previewCache.get(rec.mlid);
      if (cached !== undefined) return { ...rec, preview: cached };
      const rowMeta = metaRowByMlid.get(rec.mlid);
      if (!baseWinEval) {
        const p: PreviewDelta = {
          winProbDelta: 0,
          projectedWinProb: 50,
          fillsLane: rowMeta?.fillsLane ?? null,
          damageFix: rowMeta?.damageFix ?? false
        };
        previewCache.set(rec.mlid, p);
        return { ...rec, preview: p };
      }
      const nextAlly = body.turnSide === "ally" ? [...body.allyMlids, rec.mlid] : body.allyMlids;
      const nextEnemy = body.turnSide === "enemy" ? [...body.enemyMlids, rec.mlid] : body.enemyMlids;
      const sim = evaluateTournamentTeamWinProb(dataset, prior, heroCatalog, nextAlly, nextEnemy, capabilities.matchup);
      const baseProb = body.turnSide === "ally" ? baseWinEval.allyWinProb : baseWinEval.enemyWinProb;
      const projProb = body.turnSide === "ally" ? sim.allyWinProb : sim.enemyWinProb;
      const p: PreviewDelta = {
        winProbDelta: Number((projProb - baseProb).toFixed(1)),
        projectedWinProb: projProb,
        fillsLane: rowMeta?.fillsLane ?? null,
        damageFix: rowMeta?.damageFix ?? false
      };
      previewCache.set(rec.mlid, p);
      return { ...rec, preview: p };
    }

    return {
      recommendedPicks: recommendedPicks.map(attachPreview),
      recommendedBans,
      recommendedMetaPicks: recommendedMetaPicks.map(attachPreview),
      recommendedCounterPicks: recommendedCounterPicks.map(attachPreview),
      banIntel,
      notes: [
        ...(degradedReason ? [degradedReason] : []),
        ...(actingDmgBalance.warning ? [actingDmgBalance.warning] : []),
        ...(actingArchetype && actingArchetype.primary !== "balanced"
          ? [`Team identity: ${actingArchetype.primary} (${Math.round(actingArchetype.confidence * 100)}%).`]
          : []),
        `Engine: ${engineId} (${dataset.totalMaps} league maps + ${prior.totalProMaps} pro consensus maps).`,
        capabilities.counter
          ? `Turn: ${body.turnSide} ${body.turnType} — ${pickPhase.toUpperCase()} phase.`
          : `Counter and matchup signals will unlock automatically after at least ${MIN_MAPS_FOR_ADVANCED_SIGNALS} tournament maps are available.`
      ],
      archetype: actingArchetype,
      draftProbability: baseWinEval
        ? {
            allyWinProb: baseWinEval.allyWinProb,
            enemyWinProb: baseWinEval.enemyWinProb,
            confidence: baseWinEval.confidence
          }
        : null,
      dataset: {
        engine: engineId,
        totalMaps: dataset.totalMaps,
        generatedAt: dataset.generatedAt,
        unmatchedHeroes: dataset.unmatchedHeroTokens,
        readiness,
        capabilities,
        degradedReason
      }
    };
  }

  async function matchupDraft(body: Pick<DraftAnalyzeBody, "allyMlids" | "enemyMlids">): Promise<MatchupResponse> {
    const [dataset, prior, heroCatalog] = await Promise.all([getDataset(), loadConsensusPrior(), getHeroCatalogLite()]);
    const capabilities = buildEngineCapabilities(dataset.totalMaps);
    const readiness = buildEngineReadiness(dataset.totalMaps);
    const degradedReason = buildDegradedReason(dataset.totalMaps);

    const evalRes = evaluateTournamentTeamWinProb(
      dataset,
      prior,
      heroCatalog,
      body.allyMlids,
      body.enemyMlids,
      capabilities.matchup
    );

    const allyTierPower = body.allyMlids.reduce((sum, mlid) => sum + tierNumeric(getHeroAggregate(dataset, mlid)?.tier), 0);
    const enemyTierPower = body.enemyMlids.reduce((sum, mlid) => sum + tierNumeric(getHeroAggregate(dataset, mlid)?.tier), 0);
    const diff = evalRes.allyScore - evalRes.enemyScore;

    const verdict = !capabilities.matchup
      ? "Limited tournament sample"
      : Math.abs(diff) < 1.8
        ? "Balanced draft"
        : diff > 0
          ? "Ally draft advantage"
          : "Enemy draft advantage";

    const buildTopHierarchicalPairs = (src: number[], target: number[]) =>
      src
        .flatMap((counterMlid) =>
          target.map((enemyMlid) => {
            const h = resolveHierarchicalCounter(prior, getCounterPair(dataset, counterMlid, enemyMlid), counterMlid, enemyMlid, true);
            return h.score >= 0.52
              ? { counterMlid, enemyMlid, score: Number(h.score.toFixed(4)) }
              : null;
          })
        )
        .filter((row): row is NonNullable<typeof row> => Boolean(row))
        .sort((left, right) => right.score - left.score)
        .slice(0, 4);

    const allyTopPairs = buildTopHierarchicalPairs(body.allyMlids, body.enemyMlids);
    const enemyTopPairs = buildTopHierarchicalPairs(body.enemyMlids, body.allyMlids);

    const keyFactors: string[] = [];
    if (degradedReason) keyFactors.push(degradedReason);
    if (evalRes.allyDmg.warning) keyFactors.push(`Ally warning: ${evalRes.allyDmg.warning}`);
    if (evalRes.enemyDmg.warning) keyFactors.push(`Enemy note: ${evalRes.enemyDmg.warning}`);
    if (allyTopPairs[0]) {
      const cName = getHeroAggregate(dataset, allyTopPairs[0].counterMlid)?.hero.name ?? heroCatalog.get(allyTopPairs[0].counterMlid)?.name ?? allyTopPairs[0].counterMlid;
      const eName = getHeroAggregate(dataset, allyTopPairs[0].enemyMlid)?.hero.name ?? heroCatalog.get(allyTopPairs[0].enemyMlid)?.name ?? allyTopPairs[0].enemyMlid;
      keyFactors.push(`${cName} holds a ${Math.round(allyTopPairs[0].score * 100)}% counter edge vs ${eName}.`);
    }
    if (capabilities.matchup && evalRes.allyCounterEdge > evalRes.enemyCounterEdge + 0.04) {
      keyFactors.push(`Ally holds stronger ${engineId} + pro consensus counter edges.`);
    }
    if (capabilities.matchup && evalRes.enemyCounterEdge > evalRes.allyCounterEdge + 0.04) {
      keyFactors.push(`Enemy holds stronger ${engineId} + pro consensus counter edges.`);
    }
    if (capabilities.matchup && evalRes.allySynergy > evalRes.enemySynergy + 0.04) {
      keyFactors.push(`Ally pair synergy is stronger across draft cores.`);
    }
    if (capabilities.matchup && evalRes.enemySynergy > evalRes.allySynergy + 0.04) {
      keyFactors.push(`Enemy pair synergy is stronger across draft cores.`);
    }
    if (keyFactors.length === 0) keyFactors.push(`Both drafts are closely matched on ${engineId} and pro consensus.`);

    return {
      verdict,
      allyScore: evalRes.allyScore,
      enemyScore: evalRes.enemyScore,
      allyWinProb: capabilities.matchup ? evalRes.allyWinProb : 50,
      enemyWinProb: capabilities.matchup ? evalRes.enemyWinProb : 50,
      confidence: Number((capabilities.matchup ? evalRes.confidence : clamp01((body.allyMlids.length + body.enemyMlids.length) / 20)).toFixed(4)),
      components: {
        allyTierPower: Number(allyTierPower.toFixed(4)),
        enemyTierPower: Number(enemyTierPower.toFixed(4)),
        allyCounterEdge: Number(evalRes.allyCounterEdge.toFixed(4)),
        enemyCounterEdge: Number(evalRes.enemyCounterEdge.toFixed(4)),
        allySynergy: Number(evalRes.allySynergy.toFixed(4)),
        enemySynergy: Number(evalRes.enemySynergy.toFixed(4))
      },
      details: {
        ally: {
          coveredLanes: evalRes.allyCoverage.covered,
          missingLanes: evalRes.allyCoverage.missing,
          topCounterPairs: allyTopPairs,
          tierCounts: buildTierCounts(dataset, body.allyMlids)
        },
        enemy: {
          coveredLanes: evalRes.enemyCoverage.covered,
          missingLanes: evalRes.enemyCoverage.missing,
          topCounterPairs: enemyTopPairs,
          tierCounts: buildTierCounts(dataset, body.enemyMlids)
        },
        keyFactors: keyFactors.slice(0, 5)
      },
      dataset: {
        engine: engineId,
        totalMaps: dataset.totalMaps,
        readiness,
        capabilities,
        degradedReason
      }
    };
  }

  async function getPostmatchIntelligence(): Promise<{
    methodologyNote: string;
    draftLogCoverage: number;
    items: TournamentPostmatchItem[];
  }> {
    const [dataset, prior, heroCatalog] = await Promise.all([
      getDataset(),
      loadConsensusPrior(),
      getHeroCatalogLite()
    ]);
    const capabilities = buildEngineCapabilities(dataset.totalMaps);

    const source = dataset.matches.length > 0 ? dataset.matches : null;

    if (!source) {
      return {
        methodologyNote: `Source: Liquipedia ${engineId.toUpperCase()} regular season pages. No match data available yet.`,
        draftLogCoverage: 0,
        items: []
      };
    }

    const items: TournamentPostmatchItem[] = source.map((match, index) => {
      const team1Name = match.team1Name;
      const team2Name = match.team2Name;
      const winnerName = match.seriesWinner === "team1" ? team1Name : match.seriesWinner === "team2" ? team2Name : null;
      const loserName = match.seriesWinner === "team1" ? team2Name : match.seriesWinner === "team2" ? team1Name : null;
      const winnerScore = match.seriesWinner === "team2" ? match.score2 : match.score1;
      const loserScore = match.seriesWinner === "team2" ? match.score1 : match.score2;
      const scoreline = `${winnerScore}-${loserScore}`;

      const winnerPicks = match.games.flatMap((g) =>
        g.winnerTeam === "team1" ? g.team1Picks : g.team2Picks
      );
      const loserPicks = match.games.flatMap((g) =>
        g.winnerTeam === "team1" ? g.team2Picks : g.team1Picks
      );

      const winnerLabel = winnerName ?? team1Name;
      const loserLabel = loserName ?? team2Name;

      const winnerAnalysis = [
        formatWinRateSummary(winnerLabel, winnerPicks),
        `${winnerLabel} won ${match.score1 > match.score2 ? match.score1 : match.score2} game(s) in this series (${scoreline}).`
      ];
      const loserAnalysis = [
        formatWinRateSummary(loserLabel, loserPicks),
        `${loserLabel} can improve lane coverage and counter alignment against ${winnerLabel}'s composition.`
      ];

      const loserRecommendations = winnerPicks
        .flatMap((winnerMlid) =>
          Array.from(dataset.counterPairs.values())
            .filter((row) => row.enemyMlid === winnerMlid)
            .sort((left, right) => right.score - left.score)
            .slice(0, 4)
        )
        .filter((row, pos, arr) => arr.findIndex((item) => item.candidateMlid === row.candidateMlid) === pos)
        .filter((row) => !loserPicks.includes(row.candidateMlid))
        .sort((left, right) => right.score - left.score)
        .slice(0, 3)
        .map((row, recommendationIndex) => {
          const hero = dataset.heroes.get(row.candidateMlid);
          const swapOutMlid = loserPicks[recommendationIndex] ?? null;
          const swapOutHero = swapOutMlid ? dataset.heroes.get(swapOutMlid) : null;
          const primaryLane = hero?.rolePool?.[0]?.lane ?? "flex";
          const confidence = pickConfidenceLabel(row.score);
          return {
            lane: primaryLane,
            mlid: row.candidateMlid,
            heroName: hero?.hero.name ?? String(row.candidateMlid),
            confidence,
            reason: `Observed counter signal ${(row.score * 100).toFixed(0)}% across ${row.matches} mapped game(s) in ${engineId}.`,
            swapOutHeroName: swapOutHero?.hero.name ?? null
          };
        });

      const gameDetails = match.games.map((game) => {
        const blueTeamName = game.team1Side === "blue" ? team1Name : team2Name;
        const redTeamName = game.team1Side === "red" ? team1Name : team2Name;
        const winnerSide: "blue" | "red" = game.winnerTeam === "team1" ? game.team1Side : game.team1Side === "blue" ? "red" : "blue";
        const winnerTeamName = game.winnerTeam === "team1" ? team1Name : team2Name;
        const bluePickMlids = game.team1Side === "blue" ? game.team1Picks : game.team2Picks;
        const redPickMlids = game.team1Side === "red" ? game.team1Picks : game.team2Picks;
        const bluePicks = heroRefsFromMlids(dataset, bluePickMlids);
        const redPicks = heroRefsFromMlids(dataset, redPickMlids);
        const blueBans = heroRefsFromMlids(dataset, game.team1Side === "blue" ? game.team1Bans : game.team2Bans);
        const redBans = heroRefsFromMlids(dataset, game.team1Side === "red" ? game.team1Bans : game.team2Bans);

        let draftEval: GameDraftEvaluation | null = null;
        if (bluePickMlids.length === 5 && redPickMlids.length === 5) {
          const ev = evaluateTournamentTeamWinProb(
            dataset,
            prior,
            heroCatalog,
            bluePickMlids,
            redPickMlids,
            capabilities.matchup
          );
          const winnerDraftProb = Number((winnerSide === "blue" ? ev.allyWinProb : ev.enemyWinProb).toFixed(1));
          const loserDraftProb = Number((100 - winnerDraftProb).toFixed(1));
          const verdict: DraftDiffVerdict =
            winnerDraftProb >= 58 ? "draft_diff" : winnerDraftProb <= 42 ? "outplay_diff" : "as_expected";
          draftEval = { winnerDraftProb, loserDraftProb, verdict };
        }

        return {
          gameNumber: game.gameNumber,
          mapName: game.mapName ?? null,
          duration: game.duration ?? null,
          mvp: game.mvp ?? null,
          winnerSide,
          winnerTeamName,
          blueTeamName,
          redTeamName,
          bluePicks,
          redPicks,
          blueBans,
          redBans,
          draftEval
        };
      });

      const validEvals = gameDetails
        .map((g) => g.draftEval)
        .filter((e): e is GameDraftEvaluation => Boolean(e));
      const draftEvalSummary: GameDraftEvaluation | null =
        validEvals.length > 0
          ? (() => {
              const avgWin = Number(
                (validEvals.reduce((sum, e) => sum + e.winnerDraftProb, 0) / validEvals.length).toFixed(1)
              );
              const avgLose = Number((100 - avgWin).toFixed(1));
              const verdict: DraftDiffVerdict =
                avgWin >= 58 ? "draft_diff" : avgWin <= 42 ? "outplay_diff" : "as_expected";
              return { winnerDraftProb: avgWin, loserDraftProb: avgLose, verdict };
            })()
          : null;

      return {
        matchId: index + 1,
        weekNumber: match.week,
        roundNumber: match.matchIndex + 1,
        roundLabel: `Week ${match.week} · Match ${match.matchIndex + 1}`,
        scoreline,
        winnerTeam: winnerName ? { id: 1, name: winnerName } : null,
        loserTeam: loserName ? { id: 2, name: loserName } : null,
        winnerAnalysis,
        loserAnalysis,
        loserRecommendations,
        confidence: loserRecommendations[0]?.confidence ?? "Experimental",
        confidenceReason: `Generated from ${engineId} Liquipedia regular-season match dataset.`,
        dataMode: "liquipedia_regular_season",
        matchDate: match.matchDate ?? null,
        draftEvalSummary,
        gameDetails
      } satisfies TournamentPostmatchItem;
    });

    const methodologyNote =
      engineId === "mct_2026"
        ? "Source: Liquipedia MCT SEA 2026 (Group Stage, Last Chance Qualifier & Knockout Stage)."
        : engineId === "msc_2026"
          ? "Source: Liquipedia MSC 2026 (Group Stage & Knockout Stage)."
          : `Source: Liquipedia ${engineId.toUpperCase()} tournament pages. Data covers week 1 through the latest available stage.`;

    return {
      methodologyNote,
      draftLogCoverage: dataset.totalMaps > 0 ? 1 : 0,
      items
    };
  }

  async function getTeamScouting(): Promise<TournamentScoutingResponse> {
    const [dataset, heroCatalog] = await Promise.all([getDataset(), getHeroCatalogLite()]);
    if (dataset.matches.length === 0 && dataset.maps.length === 0) {
      return { engine: engineId, totalMaps: 0, teams: [] };
    }

    type TeamBucket = {
      teamName: string;
      mapsPlayed: number;
      wins: number;
      blueMaps: number;
      blueWins: number;
      redMaps: number;
      redWins: number;
      picks: Map<number, { picks: number; wins: number }>;
      respectBans: Map<number, number>;
      ownBans: Map<number, number>;
      duos: Map<string, { a: number; b: number; games: number; wins: number }>;
    };

    const buckets = new Map<string, TeamBucket>();
    const normalizeTeamKey = (raw: string): string =>
      (raw || "")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, " ")
        .trim();

    const ensureBucket = (name: string): TeamBucket | null => {
      const clean = (name || "").trim();
      const key = normalizeTeamKey(clean);
      if (!key || key === "tbd" || key === "unknown" || key === "team 1" || key === "team 2") return null;
      let b = buckets.get(key);
      if (!b) {
        b = {
          teamName: clean,
          mapsPlayed: 0,
          wins: 0,
          blueMaps: 0,
          blueWins: 0,
          redMaps: 0,
          redWins: 0,
          picks: new Map(),
          respectBans: new Map(),
          ownBans: new Map(),
          duos: new Map()
        };
        buckets.set(key, b);
      }
      return b;
    };

    const nameOf = (mlid: number): string =>
      dataset.heroes.get(mlid)?.hero.name ?? heroCatalog.get(mlid)?.name ?? String(mlid);

    const recordSide = (
      teamName: string,
      side: "blue" | "red",
      didWin: boolean,
      teamPicks: number[],
      teamOwnBans: number[],
      opponentBansAgainst: number[]
    ) => {
      const b = ensureBucket(teamName);
      if (!b) return;
      b.mapsPlayed += 1;
      if (didWin) b.wins += 1;
      if (side === "blue") {
        b.blueMaps += 1;
        if (didWin) b.blueWins += 1;
      } else {
        b.redMaps += 1;
        if (didWin) b.redWins += 1;
      }

      for (const mlid of teamPicks) {
        const cur = b.picks.get(mlid) ?? { picks: 0, wins: 0 };
        cur.picks += 1;
        if (didWin) cur.wins += 1;
        b.picks.set(mlid, cur);
      }

      for (const banMlid of opponentBansAgainst) {
        b.respectBans.set(banMlid, (b.respectBans.get(banMlid) ?? 0) + 1);
      }

      for (const banMlid of teamOwnBans) {
        b.ownBans.set(banMlid, (b.ownBans.get(banMlid) ?? 0) + 1);
      }

      const sortedPicks = [...new Set(teamPicks)].sort((x, y) => x - y);
      for (let i = 0; i < sortedPicks.length; i++) {
        for (let j = i + 1; j < sortedPicks.length; j++) {
          const a = sortedPicks[i]!;
          const c = sortedPicks[j]!;
          const key = `${a}:${c}`;
          const cur = b.duos.get(key) ?? { a, b: c, games: 0, wins: 0 };
          cur.games += 1;
          if (didWin) cur.wins += 1;
          b.duos.set(key, cur);
        }
      }
    };

    if (dataset.matches.length > 0) {
      for (const match of dataset.matches) {
        for (const game of match.games) {
          const t1Side: "blue" | "red" = game.team1Side;
          const t2Side: "blue" | "red" = game.team1Side === "blue" ? "red" : "blue";
          recordSide(match.team1Name, t1Side, game.winnerTeam === "team1", game.team1Picks, game.team1Bans, game.team2Bans);
          recordSide(match.team2Name, t2Side, game.winnerTeam === "team2", game.team2Picks, game.team2Bans, game.team1Bans);
        }
      }
    } else {
      for (const map of dataset.maps) {
        recordSide(map.teamBlueName, "blue", map.winner === "blue", map.bluePicks, map.blueBans, map.redBans);
        recordSide(map.teamRedName, "red", map.winner === "red", map.redPicks, map.redBans, map.blueBans);
      }
    }

    const teams: TeamScoutingDossier[] = Array.from(buckets.values()).map((b) => {
      const signaturePicks = Array.from(b.picks.entries())
        .map(([mlid, st]) => ({
          mlid,
          heroName: nameOf(mlid),
          picks: st.picks,
          wins: st.wins,
          winRate: st.picks > 0 ? Number(((st.wins / st.picks) * 100).toFixed(1)) : 0
        }))
        .sort((x, y) => (y.picks !== x.picks ? y.picks - x.picks : y.winRate - x.winRate))
        .slice(0, 5);

      const respectBansAgainst = Array.from(b.respectBans.entries())
        .map(([mlid, bans]) => ({
          mlid,
          heroName: nameOf(mlid),
          bans,
          banRate: b.mapsPlayed > 0 ? Number(((bans / b.mapsPlayed) * 100).toFixed(1)) : 0
        }))
        .sort((x, y) => y.bans - x.bans)
        .slice(0, 5);

      const ownPriorityBans = Array.from(b.ownBans.entries())
        .map(([mlid, bans]) => ({
          mlid,
          heroName: nameOf(mlid),
          bans,
          banRate: b.mapsPlayed > 0 ? Number(((bans / b.mapsPlayed) * 100).toFixed(1)) : 0
        }))
        .sort((x, y) => y.bans - x.bans)
        .slice(0, 4);

      const topDuos = Array.from(b.duos.values())
        .filter((d) => d.games >= 2)
        .map((d) => ({
          mlidA: d.a,
          heroNameA: nameOf(d.a),
          mlidB: d.b,
          heroNameB: nameOf(d.b),
          games: d.games,
          wins: d.wins,
          winRate: Number(((d.wins / d.games) * 100).toFixed(1))
        }))
        .sort((x, y) => (y.games !== x.games ? y.games - x.games : y.winRate - x.winRate))
        .slice(0, 3);

      const topHeroInputs = signaturePicks
        .map((p) => dataset.heroes.get(p.mlid)?.hero ?? heroCatalog.get(p.mlid))
        .filter((h): h is HeroRow => Boolean(h));
      const tempoStyle =
        topHeroInputs.length > 0
          ? analyzeTeamDraftIntelligence(topHeroInputs, []).winCondition.label.id
          : "Teamfight 5v5";

      return {
        teamName: b.teamName,
        mapsPlayed: b.mapsPlayed,
        wins: b.wins,
        losses: Math.max(0, b.mapsPlayed - b.wins),
        winRate: b.mapsPlayed > 0 ? Number(((b.wins / b.mapsPlayed) * 100).toFixed(1)) : 0,
        blueMaps: b.blueMaps,
        blueWins: b.blueWins,
        blueWinRate: b.blueMaps > 0 ? Number(((b.blueWins / b.blueMaps) * 100).toFixed(1)) : null,
        redMaps: b.redMaps,
        redWins: b.redWins,
        redWinRate: b.redMaps > 0 ? Number(((b.redWins / b.redMaps) * 100).toFixed(1)) : null,
        tempoStyle,
        signaturePicks,
        respectBansAgainst,
        ownPriorityBans,
        topDuos
      };
    });

    teams.sort((a, b) => (b.winRate !== a.winRate ? b.winRate - a.winRate : b.wins - a.wins));
    return {
      engine: engineId,
      totalMaps: dataset.totalMaps,
      teams
    };
  }

  return {
    getStatus,
    getHeroList,
    getHeroCounters,
    getHeroProfile,
    analyzeDraft,
    matchupDraft,
    getPostmatchIntelligence,
    getTeamScouting,
    forceRefresh
  };
}
