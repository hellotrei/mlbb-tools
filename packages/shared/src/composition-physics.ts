import { detectArchetypes, type Archetype, type ArchetypeProfile } from "./archetypes.js";

export type DamageType = "magic" | "physical" | "mixed";

export interface HeroPhysicsInput {
  rolePrimary: string;
  roleSecondary?: string | null;
  specialities: string[];
}

export interface DamageBalanceResult {
  physicalCount: number;
  magicCount: number;
  mixedCount: number;
  penalty: number;
  warning: string | null;
}

export interface ArchetypeSummary {
  primary: string;
  confidence: number;
  secondary: string | null;
}

export interface CalibratedWinProbInput {
  allyTierAvg: number;
  enemyTierAvg: number;
  allyCounterEdge: number;
  enemyCounterEdge: number;
  allySynergy: number;
  enemySynergy: number;
  allyLaneRatio: number;
  enemyLaneRatio: number;
  allyDamagePenalty: number;
  enemyDamagePenalty: number;
  allyArchetypeEdge: number;
  enemyArchetypeEdge: number;
  totalPicks: number;
  signalConfidence: number;
}

export interface TacticalReasonInput {
  kind: "pick" | "ban";
  tier?: string;
  winRatePct?: number;
  banRatePct?: number;
  fillsLane?: string | null;
  flexLanes?: string[];
  damageFix?: boolean;
  fixesDamageType?: DamageType;
  bestCounter?: {
    enemyName: string;
    score: number;
    relation: "lane" | "comp";
    proMatches: number;
    communityVotes: number;
    source: string;
  } | null;
  bestSynergy?: {
    allyName: string;
    score: number;
    matches: number;
  } | null;
  counteredArchetype?: Archetype | null;
  protectsAlly?: {
    allyName: string;
    threatScore: number;
  } | null;
  deniesEnemySynergy?: {
    enemyName: string;
    synergyScore: number;
  } | null;
  isEarlyBlind?: boolean;
}

const COUNTER_ARCHETYPE_RULES: Partial<
  Record<Archetype, { specs: string[]; roles: string[]; maxBonus: number }>
> = {
  dive: { specs: ["Crowd Control", "Guard", "Control", "Initiator"], roles: ["tank", "support"], maxBonus: 0.12 },
  sustain: { specs: ["Burst", "Finisher", "Damage"], roles: ["assassin", "mage", "marksman"], maxBonus: 0.1 },
  poke: { specs: ["Charge", "Initiator", "Chase"], roles: ["assassin", "fighter", "tank"], maxBonus: 0.1 },
  teamfight: { specs: ["Push", "Chase", "Poke"], roles: ["fighter", "assassin", "marksman"], maxBonus: 0.08 },
  burst: { specs: ["Guard", "Regen", "Support"], roles: ["tank", "support", "fighter"], maxBonus: 0.1 },
  splitpush: { specs: ["Chase", "Charge", "Initiator"], roles: ["assassin", "tank", "fighter"], maxBonus: 0.08 }
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function formatLaneLabel(lane: string): string {
  const map: Record<string, string> = {
    exp: "EXP",
    jungle: "Jungle",
    mid: "Mid",
    gold: "Gold",
    roam: "Roam"
  };
  return map[lane.toLowerCase()] ?? lane.toUpperCase();
}

function formatArchetypeLabel(arch: string): string {
  if (arch === "splitpush") return "Split-Push";
  return arch.charAt(0).toUpperCase() + arch.slice(1);
}

export function classifyHeroDamageType(hero: HeroPhysicsInput): DamageType {
  const specs = hero.specialities ?? [];
  if (specs.includes("Mixed Damage")) return "mixed";
  if (specs.includes("Magic Damage") || hero.rolePrimary === "mage" || hero.roleSecondary === "mage") {
    return "magic";
  }
  if (hero.rolePrimary === "support" && hero.roleSecondary !== "fighter" && hero.roleSecondary !== "marksman") {
    return "magic";
  }
  return "physical";
}

export function analyzeDamageBalance(heroes: HeroPhysicsInput[]): DamageBalanceResult {
  let physicalCount = 0;
  let magicCount = 0;
  let mixedCount = 0;

  for (const hero of heroes) {
    const type = classifyHeroDamageType(hero);
    if (type === "mixed") mixedCount += 1;
    else if (type === "magic") magicCount += 1;
    else physicalCount += 1;
  }

  let penalty = 0;
  let warning: string | null = null;

  if (heroes.length >= 3) {
    if (magicCount + mixedCount === 0) {
      penalty = heroes.length >= 4 ? 0.12 : 0.06;
      warning = "Heavy Physical comp — enemy armor scales hard; add Magic damage.";
    } else if (physicalCount + mixedCount === 0) {
      penalty = heroes.length >= 4 ? 0.12 : 0.06;
      warning = "Heavy Magic comp — vulnerable to Magic Defense; add Physical DPS.";
    }
  }

  return { physicalCount, magicCount, mixedCount, penalty, warning };
}

export function damageBalanceBonus(candidate: HeroPhysicsInput, currentTeam: HeroPhysicsInput[]): number {
  if (currentTeam.length === 0) return 0;
  const balance = analyzeDamageBalance(currentTeam);
  const candType = classifyHeroDamageType(candidate);

  if (balance.magicCount + balance.mixedCount === 0) {
    if (candType === "magic" || candType === "mixed") {
      return currentTeam.length >= 3 ? 0.14 : 0.1;
    }
    if (currentTeam.length >= 3 && candType === "physical") {
      return -0.05;
    }
  }

  if (balance.physicalCount + balance.mixedCount === 0) {
    if (candType === "physical" || candType === "mixed") {
      return currentTeam.length >= 3 ? 0.14 : 0.1;
    }
    if (currentTeam.length >= 3 && candType === "magic") {
      return -0.05;
    }
  }

  return 0;
}

export function counterArchetypeBonus(
  candidate: HeroPhysicsInput,
  enemyArchetypes: ArchetypeProfile[]
): { bonus: number; counteredArchetype: Archetype | null } {
  const top = enemyArchetypes[0];
  if (!top || top.confidence < 0.22 || top.archetype === "balanced") {
    return { bonus: 0, counteredArchetype: null };
  }

  const rule = COUNTER_ARCHETYPE_RULES[top.archetype];
  if (!rule) return { bonus: 0, counteredArchetype: null };

  const specs = candidate.specialities ?? [];
  let hits = 0;
  for (const spec of specs) {
    if (rule.specs.includes(spec)) hits += 1;
  }
  const roleHit = rule.roles.includes(candidate.rolePrimary) ? 1 : 0;
  if (hits === 0 && roleHit === 0) {
    return { bonus: 0, counteredArchetype: null };
  }

  const strength = clamp01(top.confidence * 2);
  const raw = Math.min(rule.maxBonus, (hits * 0.045 + roleHit * 0.025) * strength);
  const rounded = Number(raw.toFixed(4));
  return {
    bonus: rounded,
    counteredArchetype: rounded >= 0.03 ? top.archetype : null
  };
}

export function summarizeArchetype(heroes: HeroPhysicsInput[]): ArchetypeSummary | null {
  if (heroes.length === 0) return null;
  const profiles = detectArchetypes(heroes);
  const top = profiles[0];
  if (!top) return null;
  const second = profiles[1];
  return {
    primary: top.archetype,
    confidence: top.confidence,
    secondary: second && second.confidence >= 0.2 ? second.archetype : null
  };
}

export function classifyCounterRelation(candidateLanes: string[], enemyLanes: string[]): "lane" | "comp" {
  if (candidateLanes.length === 0 || enemyLanes.length === 0) return "comp";
  const enemySet = new Set(enemyLanes);
  for (const lane of candidateLanes) {
    if (enemySet.has(lane)) return "lane";
  }
  return "comp";
}

function teamCompositionRating(params: {
  tierAvg: number;
  counterEdge: number;
  synergy: number;
  laneRatio: number;
  archetypeEdge: number;
  damagePenalty: number;
}): number {
  return (
    clamp01(params.tierAvg) * 28 +
    clamp01(params.counterEdge) * 34 +
    clamp01(params.synergy) * 16 +
    clamp01(params.laneRatio) * 14 +
    clamp01(params.archetypeEdge) * 12 -
    clamp01(params.damagePenalty) * 24
  );
}

export function computeCalibratedWinProb(input: CalibratedWinProbInput): {
  allyScore: number;
  enemyScore: number;
  allyWinProb: number;
  enemyWinProb: number;
  confidence: number;
} {
  const allyScore = teamCompositionRating({
    tierAvg: input.allyTierAvg,
    counterEdge: input.allyCounterEdge,
    synergy: input.allySynergy,
    laneRatio: input.allyLaneRatio,
    archetypeEdge: input.allyArchetypeEdge,
    damagePenalty: input.allyDamagePenalty
  });
  const enemyScore = teamCompositionRating({
    tierAvg: input.enemyTierAvg,
    counterEdge: input.enemyCounterEdge,
    synergy: input.enemySynergy,
    laneRatio: input.enemyLaneRatio,
    archetypeEdge: input.enemyArchetypeEdge,
    damagePenalty: input.enemyDamagePenalty
  });

  const progress = clamp01(input.totalPicks / 10);
  const divisor = 14 + (1 - progress) * 8;
  const diff = allyScore - enemyScore;
  const rawProb = 100 / (1 + Math.exp(-diff / divisor));

  const minBound = input.totalPicks < 8 ? 12 : 8;
  const maxBound = input.totalPicks < 8 ? 88 : 92;
  const allyWinProb = Number(Math.max(minBound, Math.min(maxBound, rawProb)).toFixed(1));
  const enemyWinProb = Number((100 - allyWinProb).toFixed(1));
  const confidence = Number(
    clamp01(0.25 + 0.45 * progress + 0.3 * clamp01(input.signalConfidence)).toFixed(4)
  );

  return {
    allyScore: Number(Math.max(0, allyScore).toFixed(2)),
    enemyScore: Number(Math.max(0, enemyScore).toFixed(2)),
    allyWinProb,
    enemyWinProb,
    confidence
  };
}

function formatCounterBacking(proMatches: number, communityVotes: number, source: string): string {
  if (proMatches > 0 && communityVotes > 0) {
    return `${proMatches} pro maps + ${communityVotes} votes`;
  }
  if (proMatches > 0) {
    return `${proMatches} pro map${proMatches === 1 ? "" : "s"}`;
  }
  if (communityVotes > 0) {
    return `${communityVotes} community vote${communityVotes === 1 ? "" : "s"}`;
  }
  if (source === "counter_matrix") return "ranked counter matrix";
  return "role matchup edge";
}

export function buildTacticalReasons(input: TacticalReasonInput): string[] {
  const reasons: string[] = [];

  if (input.kind === "ban") {
    if (input.protectsAlly && input.protectsAlly.threatScore >= 0.54) {
      reasons.push(
        `Protects ${input.protectsAlly.allyName} — strong counter threat (${Math.round(input.protectsAlly.threatScore * 100)}% edge)`
      );
    }
    if (input.deniesEnemySynergy && input.deniesEnemySynergy.synergyScore >= 0.54) {
      reasons.push(
        `Denies enemy combo with ${input.deniesEnemySynergy.enemyName} (${Math.round(input.deniesEnemySynergy.synergyScore * 100)}% duo fit)`
      );
    }
    if (input.tier || (input.banRatePct ?? 0) >= 15) {
      const banText = (input.banRatePct ?? 0) > 0 ? ` (${Math.round(input.banRatePct ?? 0)}% ban rate)` : "";
      reasons.push(`High-priority ${input.tier ?? "meta"} threat ban${banText}`);
    }
    if (reasons.length === 0) {
      reasons.push("Disrupts enemy flex & priority meta options.");
    }
    return reasons.slice(0, 3);
  }

  if (input.fillsLane) {
    const laneText = `Fills missing ${formatLaneLabel(input.fillsLane)} lane`;
    const dmgText = input.damageFix
      ? ` & balances ${input.fixesDamageType === "magic" ? "Magic" : "Physical"} damage`
      : input.flexLanes && input.flexLanes.length > 1
        ? ` (Flex: ${input.flexLanes.slice(0, 2).map(formatLaneLabel).join("/")})`
        : "";
    reasons.push(`${laneText}${dmgText}`);
  } else if (input.damageFix) {
    reasons.push(`Balances team damage with ${input.fixesDamageType === "magic" ? "Magic" : "Physical"} threat`);
  }

  if (input.bestCounter && input.bestCounter.score >= 0.53) {
    const scopeLabel = input.bestCounter.relation === "lane" ? "Direct lane counter" : "Teamfight counter";
    const backing = formatCounterBacking(
      input.bestCounter.proMatches,
      input.bestCounter.communityVotes,
      input.bestCounter.source
    );
    reasons.push(
      `${scopeLabel} vs ${input.bestCounter.enemyName} (${Math.round(input.bestCounter.score * 100)}% edge · ${backing})`
    );
  }

  if (input.bestSynergy && input.bestSynergy.score >= 0.54) {
    const mapText = input.bestSynergy.matches > 0 ? ` · ${input.bestSynergy.matches} pro maps` : "";
    reasons.push(
      `Strong duo with ${input.bestSynergy.allyName} (${Math.round(input.bestSynergy.score * 100)}% fit${mapText})`
    );
  }

  if (input.counteredArchetype && reasons.length < 3) {
    reasons.push(`Anti-${formatArchetypeLabel(input.counteredArchetype)} tools vs enemy comp`);
  }

  if (reasons.length < 2) {
    const tierPart = input.tier ? `${input.tier}-tier` : "Meta";
    const wrPart = (input.winRatePct ?? 0) > 0 ? `${input.winRatePct!.toFixed(1)}% WR` : "";
    const banPart = (input.banRatePct ?? 0) > 5 ? `${input.banRatePct!.toFixed(0)}% ban` : "";
    const statsParts = [wrPart, banPart].filter(Boolean).join(", ");
    if (input.isEarlyBlind) {
      reasons.push(`Safe early ${tierPart} blind pick${statsParts ? ` · ${statsParts}` : ""}`);
    } else if (statsParts) {
      reasons.push(`Priority ${tierPart} pick (${statsParts})`);
    }
  }

  if (reasons.length === 0) {
    reasons.push(`Fits ${input.tier ?? "current"} draft meta priorities.`);
  }

  return reasons.slice(0, 3);
}
