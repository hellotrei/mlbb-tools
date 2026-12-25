import { classifyHeroDamageType, analyzeDamageBalance, type DamageType } from "./composition-physics.js";

export type TacticalLocale = "id" | "en";

export interface LocalizedText {
  id: string;
  en: string;
}

export interface TacticalHeroInput {
  mlid: number;
  name: string;
  rolePrimary: string;
  roleSecondary?: string | null;
  lanes?: string[];
  specialities?: string[];
}

export type SpikePhase = "early" | "mid" | "late";

export interface PhasePowerPoint {
  phase: SpikePhase;
  allyPower: number; // 0..100
  enemyPower: number; // 0..100
  delta: number; // ally - enemy
  advantage: "ally" | "enemy" | "even";
}

export type VulnerabilitySeverity = "critical" | "warning" | "good";

export interface DraftVulnerability {
  id:
    | "damage_skew_physical"
    | "damage_skew_magic"
    | "low_cc"
    | "no_frontline"
    | "weak_wave_clear"
    | "enemy_sustain_threat"
    | "late_scaling_gap"
    | "strong_cc"
    | "balanced_damage"
    | "strong_frontline";
  severity: VulnerabilitySeverity;
  title: LocalizedText;
  summary: LocalizedText;
  action: LocalizedText;
}

export type WinConditionKey =
  | "early_snowball"
  | "teamfight_5v5"
  | "pick_off"
  | "late_scaling"
  | "sustain_objective";

export interface TeamTacticalAnalysis {
  allyCount: number;
  enemyCount: number;
  winCondition: {
    key: WinConditionKey;
    label: LocalizedText;
  };
  timeline: PhasePowerPoint[];
  gamePlan: LocalizedText;
  vulnerabilities: DraftVulnerability[];
  strengths: DraftVulnerability[];
  damageSplit: {
    ally: { physical: number; magic: number; mixed: number };
    enemy: { physical: number; magic: number; mixed: number };
  };
}

export type EnemyThreatKind =
  | "heal_shield"
  | "phys_skill_burst"
  | "phys_basic_dps"
  | "magic_burst"
  | "magic_dps"
  | "high_hp_frontline"
  | "heavy_cc"
  | "high_mobility";

export interface EnemyThreatBadge {
  kind: EnemyThreatKind;
  count: number;
  heroNames: string[];
  label: LocalizedText;
  tone: "crimson" | "gold" | "cobalt" | "emerald";
}

export interface EarlyComponentRecommendation {
  id: string;
  name: string;
  price: number;
  imageUrl: string;
  timing: LocalizedText;
  reason: LocalizedText;
  targetHeroes: string[];
}

export type ItemRoleTarget = "tank_roam" | "physical_dps" | "mage" | "all";

export interface CounterItemRecommendation {
  id: string;
  name: string;
  price: number;
  imageUrl: string;
  roleTarget: ItemRoleTarget;
  roleLabel: LocalizedText;
  timingLabel: LocalizedText;
  priority: "must" | "high" | "situational";
  targetHeroes: string[];
  tag: LocalizedText;
  reason: LocalizedText;
}

export interface MatchupItemCounterPlan {
  enemyCount: number;
  threats: EnemyThreatBadge[];
  earlyComponents: EarlyComponentRecommendation[];
  priorityItems: CounterItemRecommendation[];
  summary: LocalizedText;
}

export interface FullDraftTacticalBrief {
  team: TeamTacticalAnalysis;
  itemPlan: MatchupItemCounterPlan;
}

// ── Curated MLBB Hero Tactical Traits (lowercase hero names for resilience) ──

const HEAVY_HEAL_SHIELD_HEROES = new Set([
  "estes", "floryn", "angela", "rafaela", "mathilda", "diggie", "lolita",
  "alice", "uranus", "esmeralda", "ruby", "yu zhong", "gloo", "hylos",
  "terizla", "lapu-lapu", "alpha", "thamuz", "alucard", "cici", "lukas",
  "kalea", "khaleed", "fredrinn", "barats", "minotaur", "carmilla", "arlott",
  "dyrroth", "x.borg", "phoveus", "bane", "balmond", "hilda", "belerick"
]);

const MAGIC_DPS_HEROES = new Set([
  "chang'e", "kimmy", "yve", "gord", "alice", "zhuxin", "harley", "cyclops",
  "lunox", "zhask", "harith", "natan", "valir", "lylia", "odette", "vexana",
  "valentina", "xavier", "novaria", "gloo", "esmeralda", "julian", "guinevere",
  "aamon", "joy", "silvanna", "edith", "belerick", "gatotkaca"
]);

const MAGIC_BURST_HEROES = new Set([
  "eudora", "kadita", "kagura", "pharsa", "aurora", "vale", "cecilions",
  "cecilion", "xavier", "vexana", "lunox", "harley", "aamon", "gusion",
  "karina", "selena", "julian", "novaria", "kagura", "luo yi", "valentina",
  "nana", "faramis", "odette", "guinevere"
]);

const PHYS_BASIC_DPS_HEROES = new Set([
  "miya", "layla", "moskov", "claude", "karrie", "wanwan", "melissa",
  "irithel", "hanabi", "bruno", "beatrix", "popol and kupa", "natan",
  "obsidia", "ixia", "brody", "clint", "lesley", "roger", "sun", "zilong",
  "argus", "freya", "aulus", "masha", "thamuz", "badang", "ling"
]);

const PHYS_SKILL_BURST_HEROES = new Set([
  "fanny", "lancelot", "hayabusa", "saber", "nolan", "hirara", "ling",
  "helcurt", "natalia", "benedetta", "paquito", "chou", "dyrroth", "yu zhong",
  "lapu-lapu", "khaleed", "arlott", "yin", "suyou", "lukas", "alucard",
  "martis", "granger", "brody", "clint", "yi sun-shin", "bane", "x.borg"
]);

const HEAVY_CC_HEROES = new Set([
  "tigreal", "atlas", "khufra", "franco", "kaja", "akai", "minotaur",
  "belerick", "gatotkaca", "lolita", "edith", "fredrinn", "barats",
  "gloo", "kalea", "chip", "ruby", "terizla", "chou", "badang", "guinevere",
  "minsitthar", "arlott", "vexana", "aurora", "vale", "eudora", "selena",
  "luo yi", "zhuxin", "nana", "valir", "saber", "jawhead", "silvanna", "marcel"
]);

const HIGH_MOBILITY_HEROES = new Set([
  "fanny", "ling", "joy", "lancelot", "hayabusa", "nolan", "hirara",
  "benedetta", "harith", "wanwan", "claude", "moskov", "mathilda", "chou",
  "paquito", "khaleed", "suyou", "arlott", "gusion", "karina", "kagura",
  "kadita", "helcurt", "cici", "roger", "yi sun-shin"
]);

const EARLY_SNOWBALL_HEROES = new Set([
  "fanny", "lancelot", "nolan", "hirara", "suyou", "martis", "jawhead",
  "hilda", "khaleed", "dyrroth", "paquito", "selena", "valir", "lylia",
  "popol and kupa", "brody", "clint", "granger", "baxia", "mathilda",
  "franco", "kalea", "julian", "gusion", "harley", "helcurt", "x.borg",
  "thamuz", "balmond", "alpha", "yu zhong", "arlott", "chou", "diggie"
]);

const LATE_HYPER_HEROES = new Set([
  "layla", "miya", "moskov", "claude", "karrie", "wanwan", "melissa",
  "irithel", "lesley", "hanabi", "natan", "obsidia", "ixia", "cecilion",
  "xavier", "lunox", "alice", "aldous", "aulus", "argus", "sun", "zilong",
  "ling", "esmeralda", "gloo", "belerick", "hylos", "faramis", "floryn",
  "estes", "chang'e", "novaria", "pharsa", "yve", "zhask"
]);

// ── Verified Official MLBB Item Catalog (from Redis hero:builds cache) ──

const ITEM_CATALOG = {
  tough_boots: {
    id: "tough_boots",
    name: "Tough Boots",
    price: 720,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/8/89/Tough_Boots.png"
  },
  warrior_boots: {
    id: "warrior_boots",
    name: "Warrior Boots",
    price: 720,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/4/4b/Warrior_Boots.png"
  },
  steel_legplates: {
    id: "steel_legplates",
    name: "Steel Legplates",
    price: 630,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/3/3c/Steel_Legplates.png"
  },
  dreadnaught_armor: {
    id: "dreadnaught_armor",
    name: "Dreadnaught Armor",
    price: 730,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/0/0f/Dreadnaught_Armor.png"
  },
  dominance_ice: {
    id: "dominance_ice",
    name: "Dominance Ice",
    price: 2010,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/e/e3/Dominance_Ice.png"
  },
  sea_halberd: {
    id: "sea_halberd",
    name: "Sea Halberd",
    price: 2050,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/8/83/Sea_Halberd.png"
  },
  glowing_wand: {
    id: "glowing_wand",
    name: "Glowing Wand",
    price: 2150,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/7/7a/Glowing_Wand.png"
  },
  antique_cuirass: {
    id: "antique_cuirass",
    name: "Antique Cuirass",
    price: 2170,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/4/40/Antique_Cuirass.png"
  },
  blade_armor: {
    id: "blade_armor",
    name: "Blade Armor",
    price: 1910,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/d/d9/Blade_Armor.png"
  },
  athena_shield: {
    id: "athena_shield",
    name: "Athena's Shield",
    price: 2150,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/2/21/Valkyrie%27s_Shield.png"
  },
  radiant_armor: {
    id: "radiant_armor",
    name: "Radiant Armor",
    price: 1880,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/d/d8/Radiant_Armor.png"
  },
  demon_hunter_sword: {
    id: "demon_hunter_sword",
    name: "Demon Hunter Sword",
    price: 2180,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/1/1a/Demon_Hunter_Sword.png"
  },
  malefic_roar: {
    id: "malefic_roar",
    name: "Malefic Roar",
    price: 2060,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/1/12/Malefic_Roar.png"
  },
  wishing_lantern: {
    id: "wishing_lantern",
    name: "Wishing Lantern",
    price: 2250,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/0/07/Wishing_Lantern.png"
  },
  divine_glaive: {
    id: "divine_glaive",
    name: "Divine Glaive",
    price: 1970,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/9/9a/Divine_Glaive.png"
  },
  wind_of_nature: {
    id: "wind_of_nature",
    name: "Wind of Nature",
    price: 1910,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/e/e3/Wind_of_Nature.png"
  },
  winter_crown: {
    id: "winter_crown",
    name: "Winter Crown",
    price: 1910,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/9/9d/Winter_Crown.png"
  },
  rose_gold_meteor: {
    id: "rose_gold_meteor",
    name: "Rose Gold Meteor",
    price: 2030,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/2/2b/Rose_Gold_Meteor.png"
  },
  immortality: {
    id: "immortality",
    name: "Immortality",
    price: 2120,
    imageUrl: "https://static.wikia.nocookie.net/mobile-legends/images/8/84/Immortality.png"
  }
} as const;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function normName(name: string): string {
  return (name || "").trim().toLowerCase();
}

function heroSpecs(hero: TacticalHeroInput): string[] {
  return hero.specialities ?? [];
}

function heroRoles(hero: TacticalHeroInput): string[] {
  const out: string[] = [];
  if (hero.rolePrimary) out.push(hero.rolePrimary.toLowerCase());
  if (hero.roleSecondary) out.push(hero.roleSecondary.toLowerCase());
  return out;
}

function heroLanes(hero: TacticalHeroInput): string[] {
  return (hero.lanes ?? []).map((l) => l.toLowerCase());
}

function hasTraitHealShield(hero: TacticalHeroInput): boolean {
  const n = normName(hero.name);
  if (HEAVY_HEAL_SHIELD_HEROES.has(n)) return true;
  const specs = heroSpecs(hero);
  const roles = heroRoles(hero);
  return specs.includes("Regen") || roles.includes("support");
}

function hasTraitCC(hero: TacticalHeroInput): boolean {
  const n = normName(hero.name);
  if (HEAVY_CC_HEROES.has(n)) return true;
  const specs = heroSpecs(hero);
  return specs.includes("Crowd Control") || specs.includes("Control") || specs.includes("Initiator");
}

function hasTraitFrontline(hero: TacticalHeroInput): boolean {
  const roles = heroRoles(hero);
  const specs = heroSpecs(hero);
  if (roles.includes("tank")) return true;
  if (roles.includes("fighter") && (specs.includes("Guard") || specs.includes("Regen") || specs.includes("Initiator"))) {
    return true;
  }
  return false;
}

function hasTraitWaveClear(hero: TacticalHeroInput): boolean {
  const roles = heroRoles(hero);
  const specs = heroSpecs(hero);
  if (roles.includes("mage") || roles.includes("marksman")) return true;
  if (specs.includes("Poke") || specs.includes("Push") || specs.includes("Damage")) return true;
  return false;
}

function hasTraitMobility(hero: TacticalHeroInput): boolean {
  const n = normName(hero.name);
  if (HIGH_MOBILITY_HEROES.has(n)) return true;
  const roles = heroRoles(hero);
  const specs = heroSpecs(hero);
  return roles.includes("assassin") || (specs.includes("Chase") && specs.includes("Charge"));
}

function scoreHeroPhases(hero: TacticalHeroInput): { early: number; mid: number; late: number } {
  const n = normName(hero.name);
  const role = (hero.rolePrimary || "").toLowerCase();
  const lanes = heroLanes(hero);
  const specs = heroSpecs(hero);

  let early = 58;
  let mid = 64;
  let late = 60;

  if (role === "marksman") {
    early = 44;
    mid = 66;
    late = 86;
  } else if (role === "assassin") {
    early = 74;
    mid = 76;
    late = 54;
  } else if (role === "fighter") {
    early = 66;
    mid = 74;
    late = 60;
  } else if (role === "mage") {
    early = 60;
    mid = 74;
    late = 72;
  } else if (role === "tank") {
    early = 68;
    mid = 72;
    late = 64;
  } else if (role === "support") {
    early = 66;
    mid = 72;
    late = 68;
  }

  if (lanes.includes("roam")) early += 4;
  if (lanes.includes("gold")) late += 5;

  if (specs.includes("Burst") || specs.includes("Charge")) early += 5;
  if (specs.includes("Initiator") || specs.includes("Crowd Control")) mid += 5;
  if (specs.includes("Damage") || specs.includes("Push") || specs.includes("Regen")) late += 5;

  if (EARLY_SNOWBALL_HEROES.has(n)) {
    early += 11;
    mid += 4;
    late -= 6;
  }
  if (LATE_HYPER_HEROES.has(n)) {
    early -= 7;
    mid += 2;
    late += 12;
  }

  return {
    early: clamp(Math.round(early), 28, 96),
    mid: clamp(Math.round(mid), 32, 96),
    late: clamp(Math.round(late), 28, 96)
  };
}

function aggregateTeamPhases(team: TacticalHeroInput[]): { early: number; mid: number; late: number } {
  if (team.length === 0) return { early: 50, mid: 50, late: 50 };
  let e = 0;
  let m = 0;
  let l = 0;
  for (const h of team) {
    const p = scoreHeroPhases(h);
    e += p.early;
    m += p.mid;
    l += p.late;
  }
  return {
    early: Math.round(e / team.length),
    mid: Math.round(m / team.length),
    late: Math.round(l / team.length)
  };
}

function detectWinCondition(
  ally: TacticalHeroInput[],
  allyPhases: { early: number; mid: number; late: number }
): { key: WinConditionKey; label: LocalizedText } {
  if (ally.length === 0) {
    return {
      key: "teamfight_5v5",
      label: { id: "Teamfight Seimbang", en: "Balanced Teamfight" }
    };
  }

  const ccCount = ally.filter(hasTraitCC).length;
  const sustainCount = ally.filter(hasTraitHealShield).length;
  const mobCount = ally.filter(hasTraitMobility).length;

  if (allyPhases.early >= allyPhases.late + 10) {
    return {
      key: "early_snowball",
      label: { id: "Snowball Early & Turtle", en: "Early Snowball & Turtle" }
    };
  }
  if (allyPhases.late >= allyPhases.early + 10) {
    return {
      key: "late_scaling",
      label: { id: "Scaling Late Game", en: "Late-Game Scaling" }
    };
  }
  if (sustainCount >= 2 && ccCount >= 2) {
    return {
      key: "sustain_objective",
      label: { id: "Sustain & Kontrol Objektif", en: "Sustain & Objective Control" }
    };
  }
  if (mobCount >= 2 && ccCount <= 2) {
    return {
      key: "pick_off",
      label: { id: "Pick-Off & Rotasi Cepat", en: "Pick-Off & Fast Rotation" }
    };
  }
  return {
    key: "teamfight_5v5",
    label: { id: "Teamfight 5v5", en: "5v5 Teamfight" }
  };
}

function buildGamePlan(
  timeline: [PhasePowerPoint, PhasePowerPoint, PhasePowerPoint],
  enemySustainCount: number
): LocalizedText {
  const [early, mid, late] = timeline;

  if (early.delta >= 6 && late.delta <= -6) {
    return {
      id: "Timmu jauh lebih kuat di Early–Mid. Paksa fight Turtle 1, ambil plating Gold Lane, dan tutup game sebelum menit 14.",
      en: "Your comp spikes earlier. Force Turtle 1 skirmishes, take early tower plates, and close before 14 minutes."
    };
  }
  if (early.delta <= -6 && late.delta >= 6) {
    return {
      id: "Musuh lebih kuat di Early. Jangan paksa war 5v5 awal—fokus jaga wave, trade objektif, lalu balikkan di Mid–Late.",
      en: "Enemy spikes earlier. Avoid forced early 5v5s—protect waves, trade cross-map, and outscale in Mid–Late."
    };
  }
  if (early.delta >= 5 && mid.delta >= 4) {
    return {
      id: "Tempo ada di tangan timmu sejak awal. Kontrol bush sungai sebelum Turtle & Lord agar musuh tidak bebas farm.",
      en: "You control tempo from minute 2. Own river vision before Turtle & Lord to choke enemy farm."
    };
  }
  if (late.delta >= 6) {
    return {
      id: "Timmu unggul scaling Late Game. Main disiplin di sekitar Lord dan lindungi core saat fight 5v5.",
      en: "You hold the Late-Game edge. Play disciplined around Lord setups and peel for your main carry."
    };
  }
  if (enemySustainCount >= 2) {
    return {
      id: "Tempo cukup imbang, tapi musuh banyak regen/heal. Segera selesaikan Anti-Heal sebelum fight Lord pertama.",
      en: "Tempo is close, but enemy sustain is high. Finish Anti-Heal before contesting the first Lord."
    };
  }
  return {
    id: "Kekuatan kedua tim imbang di tiap fase. Pemenang ditentukan oleh kontrol visi bush dan siapa yang dapat posisi Lord duluan.",
    en: "Both drafts are evenly matched across phases. River vision control and first-move Lord setup decide the game."
  };
}

export function analyzeTeamDraftIntelligence(
  allyHeroes: TacticalHeroInput[],
  enemyHeroes: TacticalHeroInput[]
): TeamTacticalAnalysis {
  const allyPhases = aggregateTeamPhases(allyHeroes);
  const enemyPhases = aggregateTeamPhases(enemyHeroes);

  const mkPoint = (phase: SpikePhase, a: number, e: number): PhasePowerPoint => {
    const delta = a - e;
    return {
      phase,
      allyPower: a,
      enemyPower: e,
      delta,
      advantage: delta >= 5 ? "ally" : delta <= -5 ? "enemy" : "even"
    };
  };

  const timeline: [PhasePowerPoint, PhasePowerPoint, PhasePowerPoint] = [
    mkPoint("early", allyPhases.early, enemyPhases.early),
    mkPoint("mid", allyPhases.mid, enemyPhases.mid),
    mkPoint("late", allyPhases.late, enemyPhases.late)
  ];

  const allyDmg = analyzeDamageBalance(
    allyHeroes.map((h) => ({
      rolePrimary: h.rolePrimary,
      roleSecondary: h.roleSecondary,
      specialities: h.specialities ?? []
    }))
  );
  const enemyDmg = analyzeDamageBalance(
    enemyHeroes.map((h) => ({
      rolePrimary: h.rolePrimary,
      roleSecondary: h.roleSecondary,
      specialities: h.specialities ?? []
    }))
  );

  const vulnerabilities: DraftVulnerability[] = [];
  const strengths: DraftVulnerability[] = [];

  const allyCount = allyHeroes.length;
  const ccCount = allyHeroes.filter(hasTraitCC).length;
  const frontlineCount = allyHeroes.filter(hasTraitFrontline).length;
  const waveClearCount = allyHeroes.filter(hasTraitWaveClear).length;
  const enemySustainCount = enemyHeroes.filter(hasTraitHealShield).length;
  const enemyMobilityCount = enemyHeroes.filter(hasTraitMobility).length;

  // 1. Damage balance check
  if (allyCount >= 3 && allyDmg.magicCount + allyDmg.mixedCount === 0) {
    vulnerabilities.push({
      id: "damage_skew_physical",
      severity: allyCount >= 4 ? "critical" : "warning",
      title: { id: "Damage Terlalu Fisik", en: "All-Physical Damage" },
      summary: {
        id: "Belum ada Magic Damage—musuh cukup beli 1–2 item Armor murah untuk menahan seluruh tim.",
        en: "No Magic Damage yet—enemies can stack cheap Physical Armor to shut down your team."
      },
      action: {
        id: "Tambahkan Mage Mid atau Jungler/EXP Magic agar defense musuh terpecah.",
        en: "Add a Magic Mid or Magic Jungler/EXP to split enemy defensive itemization."
      }
    });
  } else if (allyCount >= 3 && allyDmg.physicalCount + allyDmg.mixedCount === 0) {
    vulnerabilities.push({
      id: "damage_skew_magic",
      severity: allyCount >= 4 ? "critical" : "warning",
      title: { id: "Damage Terlalu Magic", en: "All-Magic Damage" },
      summary: {
        id: "Terlalu berat Magic—Athena's Shield & Radiant Armor musuh jadi super efektif.",
        en: "Too Magic-heavy—enemy Athena's Shield & Radiant Armor gain massive value."
      },
      action: {
        id: "Tambahkan Marksman/Fighter Physical agar objektif Lord & turret cepat hancur.",
        en: "Add a Physical Marksman/Fighter for turret & Lord DPS."
      }
    });
  } else if (allyCount >= 3 && allyDmg.physicalCount >= 1 && allyDmg.magicCount >= 1) {
    strengths.push({
      id: "balanced_damage",
      severity: "good",
      title: { id: "Damage Seimbang", en: "Balanced Damage" },
      summary: {
        id: `Kombinasi ${allyDmg.physicalCount} Physical & ${allyDmg.magicCount} Magic menyulitkan build defense musuh.`,
        en: `Mix of ${allyDmg.physicalCount} Physical & ${allyDmg.magicCount} Magic forces split defenses.`
      },
      action: { id: "Pertahankan keseimbangan saat masuk late game.", en: "Maintain pressure across both damage types." }
    });
  }

  // 2. Hard CC / Anti-Dive check
  if (allyCount >= 3 && ccCount <= 1) {
    vulnerabilities.push({
      id: "low_cc",
      severity: enemyMobilityCount >= 2 || allyCount >= 4 ? "critical" : "warning",
      title: { id: "Kurang Hard CC", en: "Low Hard CC" },
      summary: {
        id:
          enemyMobilityCount >= 2
            ? "Musuh punya hero lincah, tapi timmu minim stun/lock untuk menghentikan dive mereka."
            : "Timmu minim skill stun/lock untuk memulai fight atau menghentikan hero lincah musuh.",
        en:
          enemyMobilityCount >= 2
            ? "Enemy has high-mobility divers, but your draft lacks reliable stun/lockdown."
            : "Your draft lacks reliable crowd control to initiate or stop enemy dives."
      },
      action: {
        id: "Prioritaskan Roam/Mid dengan stun keras (Khufra, Tigreal, Vexana, Franco, Ruby).",
        en: "Prioritize hard-CC Roam/Mid picks (Khufra, Tigreal, Vexana, Franco, Ruby)."
      }
    });
  } else if (allyCount >= 3 && ccCount >= 3) {
    strengths.push({
      id: "strong_cc",
      severity: "good",
      title: { id: "Kontrol CC Kuat", en: "Strong CC Lockdown" },
      summary: {
        id: `${ccCount} hero punya CC keras—mudah mengunci core musuh di teamfight objektif.`,
        en: `${ccCount} heroes bring hard CC—easy to lock enemy carries at objectives.`
      },
      action: { id: "Paksa fight di area sempit sekitar Turtle & Lord.", en: "Force fights in choke points around Turtle & Lord." }
    });
  }

  // 3. Frontline / Face-Check check
  if (allyCount >= 3 && frontlineCount === 0) {
    vulnerabilities.push({
      id: "no_frontline",
      severity: allyCount >= 4 ? "critical" : "warning",
      title: { id: "Tidak Ada Frontliner", en: "No Tanky Frontline" },
      summary: {
        id: "Semua hero tipis—berisiko tinggi saat cek bush atau contest Turtle/Lord.",
        en: "Squishy lineup—high risk when face-checking bushes or contesting Lord."
      },
      action: {
        id: "Ambil Tank Roam atau Fighter tebal di EXP/Jungle untuk badan di depan.",
        en: "Pick a Tank Roam or durable EXP/Jungle bruiser to absorb engage."
      }
    });
  } else if (allyCount >= 3 && frontlineCount >= 2) {
    strengths.push({
      id: "strong_frontline",
      severity: "good",
      title: { id: "Frontline Kokoh", en: "Solid Frontline" },
      summary: {
        id: `${frontlineCount} hero badan tebal aman membuka map & menahan engage musuh.`,
        en: `${frontlineCount} durable frontliners safely scout vision and soak engage.`
      },
      action: { id: "Buka posisi sungai lebih dulu sebelum Lord muncul.", en: "Claim river space early before Lord spawns." }
    });
  }

  // 4. Wave clear / High-ground check
  if (allyCount >= 4 && waveClearCount <= 1) {
    vulnerabilities.push({
      id: "weak_wave_clear",
      severity: "warning",
      title: { id: "Wave Clear Lemah", en: "Weak Wave Clear" },
      summary: {
        id: "Sulit membersihkan minion cepat kalau tertinggal—rawan di-siege Lord.",
        en: "Hard to clear minion waves fast from behind—vulnerable to Lord sieges."
      },
      action: {
        id: "Jaga keunggulan Early dan hindari kehilangan Outer Turret Mid terlalu cepat.",
        en: "Protect Mid outer turret and keep lane waves pushed before objectives."
      }
    });
  }

  // 5. Enemy sustain threat check
  if (enemySustainCount >= 2) {
    vulnerabilities.push({
      id: "enemy_sustain_threat",
      severity: enemySustainCount >= 3 ? "critical" : "warning",
      title: { id: `Musuh Banyak Regen (${enemySustainCount} Hero)`, en: `Heavy Enemy Sustain (${enemySustainCount} Heroes)` },
      summary: {
        id: "Heal & shield musuh bakal bikin war panjang sangat sulit kalau tanpa Anti-Heal.",
        en: "Enemy heal & shield will dominate extended fights without early Anti-Heal."
      },
      action: {
        id: "Wajib beli Dominance Ice / Glowing Wand / Sea Halberd di slot item ke-2.",
        en: "Rush Dominance Ice / Glowing Wand / Sea Halberd as your 2nd core item."
      }
    });
  }

  // 6. Late scaling gap check
  if (allyCount >= 3 && enemyHeroes.length >= 3 && timeline[2].delta <= -12) {
    vulnerabilities.push({
      id: "late_scaling_gap",
      severity: "warning",
      title: { id: "Kalah Kuat di Late Game", en: "Outscaled in Late Game" },
      summary: {
        id: "Komposisi musuh jauh lebih berbahaya setelah menit 14—jangan biarkan game berlarut.",
        en: "Enemy comp becomes much stronger past 14 minutes—do not stall the game."
      },
      action: {
        id: "Ambil Turtle & objektif cepat, paksa snowball sebelum core musuh jadi 3 item.",
        en: "Accelerate tempo, secure early Turtles, and push before enemy 3-item spike."
      }
    });
  }

  return {
    allyCount,
    enemyCount: enemyHeroes.length,
    winCondition: detectWinCondition(allyHeroes, allyPhases),
    timeline,
    gamePlan: buildGamePlan(timeline, enemySustainCount),
    vulnerabilities,
    strengths,
    damageSplit: {
      ally: {
        physical: allyDmg.physicalCount,
        magic: allyDmg.magicCount,
        mixed: allyDmg.mixedCount
      },
      enemy: {
        physical: enemyDmg.physicalCount,
        magic: enemyDmg.magicCount,
        mixed: enemyDmg.mixedCount
      }
    }
  };
}

// ── 5v5 Matchup-Aware Item Counter Engine ───────────────────────────────────

function listTopNames(names: string[], max = 3): string {
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} +${names.length - max}`;
}

export function analyzeMatchupItemCounters(enemyHeroes: TacticalHeroInput[]): MatchupItemCounterPlan {
  if (enemyHeroes.length === 0) {
    return {
      enemyCount: 0,
      threats: [],
      earlyComponents: [],
      priorityItems: [],
      summary: {
        id: "Pilih minimal 1 hero musuh untuk melihat rekomendasi item counter spesifik.",
        en: "Select at least 1 enemy hero to generate matchup-specific item counters."
      }
    };
  }

  const healShield: string[] = [];
  const physSkillBurst: string[] = [];
  const physBasicDps: string[] = [];
  const magicBurst: string[] = [];
  const magicDps: string[] = [];
  const highHpFrontline: string[] = [];
  const heavyCc: string[] = [];
  const highMobility: string[] = [];

  for (const h of enemyHeroes) {
    const n = normName(h.name);
    const dmg: DamageType = classifyHeroDamageType({
      rolePrimary: h.rolePrimary,
      roleSecondary: h.roleSecondary,
      specialities: h.specialities ?? []
    });
    const roles = heroRoles(h);
    const specs = heroSpecs(h);

    if (hasTraitHealShield(h)) healShield.push(h.name);
    if (hasTraitCC(h)) heavyCc.push(h.name);
    if (hasTraitFrontline(h)) highHpFrontline.push(h.name);
    if (hasTraitMobility(h)) highMobility.push(h.name);

    if (dmg === "magic" || dmg === "mixed") {
      const isDps = MAGIC_DPS_HEROES.has(n) || specs.includes("Poke") || specs.includes("Damage");
      const isBurst = MAGIC_BURST_HEROES.has(n) || specs.includes("Burst") || specs.includes("Finisher");
      if (isBurst && !MAGIC_DPS_HEROES.has(n)) {
        magicBurst.push(h.name);
      } else if (isDps && !MAGIC_BURST_HEROES.has(n)) {
        magicDps.push(h.name);
      } else {
        // Dual profile (e.g., Lunox, Vexana, Harley): count toward primary threat
        if (MAGIC_BURST_HEROES.has(n)) magicBurst.push(h.name);
        if (MAGIC_DPS_HEROES.has(n)) magicDps.push(h.name);
        if (!MAGIC_BURST_HEROES.has(n) && !MAGIC_DPS_HEROES.has(n)) magicBurst.push(h.name);
      }
    }

    if (dmg === "physical" || dmg === "mixed") {
      if (PHYS_BASIC_DPS_HEROES.has(n) || roles.includes("marksman")) {
        physBasicDps.push(h.name);
      } else if (PHYS_SKILL_BURST_HEROES.has(n) || roles.includes("assassin") || specs.includes("Burst")) {
        physSkillBurst.push(h.name);
      } else if (roles.includes("fighter")) {
        physSkillBurst.push(h.name);
      }
    }
  }

  // 1. Build Threat Badges (sorted by count descending)
  const threats: EnemyThreatBadge[] = [];
  if (healShield.length > 0) {
    threats.push({
      kind: "heal_shield",
      count: healShield.length,
      heroNames: healShield,
      label: { id: `${healShield.length}× Regen / Heal`, en: `${healShield.length}× Heal / Sustain` },
      tone: "emerald"
    });
  }
  if (physSkillBurst.length > 0) {
    threats.push({
      kind: "phys_skill_burst",
      count: physSkillBurst.length,
      heroNames: physSkillBurst,
      label: { id: `${physSkillBurst.length}× Burst Fisik`, en: `${physSkillBurst.length}× Phys Skill Burst` },
      tone: "crimson"
    });
  }
  if (physBasicDps.length > 0) {
    threats.push({
      kind: "phys_basic_dps",
      count: physBasicDps.length,
      heroNames: physBasicDps,
      label: { id: `${physBasicDps.length}× DPS Basic Atk`, en: `${physBasicDps.length}× Basic-Atk DPS` },
      tone: "gold"
    });
  }
  if (magicBurst.length > 0) {
    threats.push({
      kind: "magic_burst",
      count: magicBurst.length,
      heroNames: magicBurst,
      label: { id: `${magicBurst.length}× Magic Burst`, en: `${magicBurst.length}× Magic Burst` },
      tone: "cobalt"
    });
  }
  if (magicDps.length > 0) {
    threats.push({
      kind: "magic_dps",
      count: magicDps.length,
      heroNames: magicDps,
      label: { id: `${magicDps.length}× Magic DPS`, en: `${magicDps.length}× Magic DPS` },
      tone: "cobalt"
    });
  }
  if (highHpFrontline.length > 0) {
    threats.push({
      kind: "high_hp_frontline",
      count: highHpFrontline.length,
      heroNames: highHpFrontline,
      label: { id: `${highHpFrontline.length}× Badan Tebal`, en: `${highHpFrontline.length}× High-HP Frontline` },
      tone: "gold"
    });
  }
  if (heavyCc.length >= 2) {
    threats.push({
      kind: "heavy_cc",
      count: heavyCc.length,
      heroNames: heavyCc,
      label: { id: `${heavyCc.length}× CC Keras`, en: `${heavyCc.length}× Heavy CC` },
      tone: "crimson"
    });
  }
  threats.sort((a, b) => b.count - a.count);

  // 2. Early-Game Cheap Component Buys (Min 3–5, < 800g)
  const earlyComponents: EarlyComponentRecommendation[] = [];
  const totalMagic = new Set([...magicBurst, ...magicDps]).size;
  if (heavyCc.length >= 2 || totalMagic >= 2 || (enemyHeroes.length === 1 && (heavyCc.length === 1 || totalMagic === 1))) {
    const targets = heavyCc.length >= totalMagic ? heavyCc : Array.from(new Set([...magicBurst, ...magicDps]));
    earlyComponents.push({
      ...ITEM_CATALOG.tough_boots,
      timing: { id: "Menit 1–3", en: "Min 1–3" },
      targetHeroes: targets.slice(0, 3),
      reason: {
        id:
          heavyCc.length >= 2
            ? `Kurangi durasi stun 30% & Magic Def cepat lawan ${listTopNames(targets)}.`
            : `Tahan damage magic awal di lane dari ${listTopNames(targets)}.`,
        en:
          heavyCc.length >= 2
            ? `Cuts CC duration by 30% + early Magic Def vs ${listTopNames(targets)}.`
            : `Absorbs early lane magic poke vs ${listTopNames(targets)}.`
      }
    });
  }

  if (physSkillBurst.length >= 1) {
    earlyComponents.push({
      ...ITEM_CATALOG.dreadnaught_armor,
      timing: { id: "Menit 3–5", en: "Min 3–5" },
      targetHeroes: physSkillBurst.slice(0, 3),
      reason: {
        id: `Beli komponen 730g ini dulu sebelum item core jadi untuk meredam burst skill ${listTopNames(physSkillBurst)}.`,
        en: `Buy this 730g component before finishing core items to blunt skill burst from ${listTopNames(physSkillBurst)}.`
      }
    });
  } else if (physBasicDps.length >= 1) {
    earlyComponents.push({
      ...ITEM_CATALOG.steel_legplates,
      timing: { id: "Menit 3–5", en: "Min 3–5" },
      targetHeroes: physBasicDps.slice(0, 3),
      reason: {
        id: `Armor murah 630g di early lane untuk menang trade lawan ${listTopNames(physBasicDps)}.`,
        en: `Cheap 630g early armor to win lane trades against ${listTopNames(physBasicDps)}.`
      }
    });
  } else if (earlyComponents.length === 0) {
    earlyComponents.push({
      ...ITEM_CATALOG.warrior_boots,
      timing: { id: "Menit 1–3", en: "Min 1–3" },
      targetHeroes: enemyHeroes.slice(0, 2).map((h) => h.name),
      reason: {
        id: "Sepatu armor awal untuk bertahan di trade lane pertama.",
        en: "Early armor boots to stabilize initial lane trades."
      }
    });
  }

  // 3. Priority Full Counter Items (scored by threat weight, deduplicated)
  type ScoredItem = CounterItemRecommendation & { weight: number };
  const scored: ScoredItem[] = [];

  // Anti-heal cluster
  if (healShield.length > 0) {
    const isMust = healShield.length >= 2 || (enemyHeroes.length === 1 && healShield.length === 1);
    const timingLabel: LocalizedText = isMust
      ? { id: "Wajib Item ke-2", en: "Must · 2nd Item" }
      : { id: "Item ke-3", en: "3rd Item" };

    scored.push({
      ...ITEM_CATALOG.dominance_ice,
      weight: healShield.length * 36 + physBasicDps.length * 14 + (isMust ? 22 : 0),
      roleTarget: "tank_roam",
      roleLabel: { id: "Tank / Roam / EXP", en: "Tank / Roam / EXP" },
      timingLabel,
      priority: isMust ? "must" : "high",
      targetHeroes: healShield.slice(0, 3),
      tag: { id: "Potong Heal & ASPD", en: "Anti-Heal & ASPD" },
      reason: {
        id: `Potong heal/shield 50% & perlambat attack speed lawan ${listTopNames(healShield)}.`,
        en: `Cuts heal/shield by 50% & slows attack speed vs ${listTopNames(healShield)}.`
      }
    });

    if (healShield.length >= 2 || enemyHeroes.length === 1) {
      scored.push({
        ...ITEM_CATALOG.glowing_wand,
        weight: healShield.length * 28 + highHpFrontline.length * 10,
        roleTarget: "mage",
        roleLabel: { id: "Mage / Mid", en: "Mage / Mid" },
        timingLabel,
        priority: isMust ? "must" : "high",
        targetHeroes: healShield.slice(0, 3),
        tag: { id: "Anti-Heal + Burn HP", en: "Anti-Heal + %Burn" },
        reason: {
          id: `Bakar HP tebal sekaligus kurangi regen ${listTopNames(healShield)} dari jarak aman.`,
          en: `Burns high HP while applying Anti-Heal safely vs ${listTopNames(healShield)}.`
        }
      });

      scored.push({
        ...ITEM_CATALOG.sea_halberd,
        weight: healShield.length * 27 + highHpFrontline.length * 8,
        roleTarget: "physical_dps",
        roleLabel: { id: "MM / Fighter / JGL", en: "MM / Fighter / JGL" },
        timingLabel,
        priority: isMust ? "must" : "high",
        targetHeroes: healShield.slice(0, 3),
        tag: { id: "Anti-Heal Fisik", en: "Phys Anti-Heal" },
        reason: {
          id: `Wajib untuk core Physical agar bisa tembus regen & shield ${listTopNames(healShield)}.`,
          en: `Essential for Physical carries to cut through regen & shields of ${listTopNames(healShield)}.`
        }
      });
    }
  }

  // Physical Skill Burst -> Antique Cuirass / Wind of Nature
  if (physSkillBurst.length > 0) {
    const isMust = physSkillBurst.length >= 2 || (enemyHeroes.length === 1 && physSkillBurst.length === 1);
    scored.push({
      ...ITEM_CATALOG.antique_cuirass,
      weight: physSkillBurst.length * 34 + (isMust ? 16 : 0),
      roleTarget: "tank_roam",
      roleLabel: { id: "Tank / Fighter", en: "Tank / Fighter" },
      timingLabel: isMust ? { id: "Wajib Item ke-2/3", en: "Priority · 2nd/3rd" } : { id: "Item ke-3", en: "3rd Item" },
      priority: isMust ? "must" : "high",
      targetHeroes: physSkillBurst.slice(0, 3),
      tag: { id: "Redam Skill Fisik", en: "Anti-Skill Burst" },
      reason: {
        id: `Turunkan Physical Attack musuh saat kena combo skill dari ${listTopNames(physSkillBurst)}.`,
        en: `Slashes enemy Physical Attack on skill hits from ${listTopNames(physSkillBurst)}.`
      }
    });

    scored.push({
      ...ITEM_CATALOG.wind_of_nature,
      weight: physSkillBurst.length * 24 + physBasicDps.length * 16,
      roleTarget: "physical_dps",
      roleLabel: { id: "Marksman", en: "Marksman" },
      timingLabel: { id: "Item ke-3/4", en: "3rd/4th Item" },
      priority: "high",
      targetHeroes: [...physSkillBurst, ...physBasicDps].slice(0, 3),
      tag: { id: "Kebal Fisik 2 Detik", en: "2s Phys Immune" },
      reason: {
        id: `Aktifkan saat di-dive untuk gagalkan 100% burst fisik ${listTopNames([...physSkillBurst, ...physBasicDps])}.`,
        en: `Pop on engage to completely negate physical burst from ${listTopNames([...physSkillBurst, ...physBasicDps])}.`
      }
    });
  }

  // Physical Basic Attack / Crit -> Blade Armor
  if (physBasicDps.length > 0) {
    scored.push({
      ...ITEM_CATALOG.blade_armor,
      weight: physBasicDps.length * 33 + (physBasicDps.length >= 2 ? 15 : 0),
      roleTarget: "tank_roam",
      roleLabel: { id: "Tank / Roam", en: "Tank / Roam" },
      timingLabel: { id: "Item ke-3", en: "3rd Item" },
      priority: physBasicDps.length >= 2 ? "must" : "high",
      targetHeroes: physBasicDps.slice(0, 3),
      tag: { id: "Pantul Crit & DPS", en: "Reflect Crit/DPS" },
      reason: {
        id: `Redam Crit & pantulkan damage basic attack dari ${listTopNames(physBasicDps)}.`,
        en: `Reduces Crit damage & reflects basic attacks from ${listTopNames(physBasicDps)}.`
      }
    });
  }

  // Magic Burst -> Athena's Shield
  if (magicBurst.length > 0) {
    const isMust = magicBurst.length >= 2 || (enemyHeroes.length === 1 && magicBurst.length === 1);
    scored.push({
      ...ITEM_CATALOG.athena_shield,
      weight: magicBurst.length * 35 + (isMust ? 16 : 0),
      roleTarget: "all",
      roleLabel: { id: "Semua Role", en: "Any Role" },
      timingLabel: isMust ? { id: "Wajib Item ke-2/3", en: "Priority · 2nd/3rd" } : { id: "Item ke-3", en: "3rd Item" },
      priority: isMust ? "must" : "high",
      targetHeroes: magicBurst.slice(0, 3),
      tag: { id: "Tahan 1-Combo Magic", en: "Anti Magic Burst" },
      reason: {
        id: `Kurangi 25% damage magic seketika agar tidak mati 1 combo dari ${listTopNames(magicBurst)}.`,
        en: `Instant 25% Magic damage reduction to survive 1-combo burst from ${listTopNames(magicBurst)}.`
      }
    });
  }

  // Continuous Magic DPS -> Radiant Armor
  if (magicDps.length > 0) {
    scored.push({
      ...ITEM_CATALOG.radiant_armor,
      weight: magicDps.length * 32 + (magicDps.length >= 2 ? 14 : 0),
      roleTarget: "tank_roam",
      roleLabel: { id: "Tank / Fighter", en: "Tank / Fighter" },
      timingLabel: { id: "Item ke-3", en: "3rd Item" },
      priority: magicDps.length >= 2 ? "must" : "high",
      targetHeroes: magicDps.slice(0, 3),
      tag: { id: "Tahan Magic Cicil", en: "Anti Magic DPS" },
      reason: {
        id: `Stack Magic Defense otomatis saat kena damage berkelanjutan dari ${listTopNames(magicDps)}.`,
        en: `Stacks Magic Defense rapidly against continuous ticks from ${listTopNames(magicDps)}.`
      }
    });
  }

  // High HP Frontline -> Wishing Lantern + Demon Hunter Sword / Malefic Roar
  if (highHpFrontline.length >= 2 || (enemyHeroes.length === 1 && highHpFrontline.length === 1)) {
    scored.push({
      ...ITEM_CATALOG.demon_hunter_sword,
      weight: highHpFrontline.length * 30 + 8,
      roleTarget: "physical_dps",
      roleLabel: { id: "MM / Fighter", en: "MM / Fighter" },
      timingLabel: { id: "Item ke-2/3", en: "2nd/3rd Item" },
      priority: highHpFrontline.length >= 2 ? "must" : "high",
      targetHeroes: highHpFrontline.slice(0, 3),
      tag: { id: "Rontokkan HP Tebal", en: "%HP Shred" },
      reason: {
        id: `Damage berbasis persen HP musuh untuk menembus badan tebal ${listTopNames(highHpFrontline)}.`,
        en: `Deals % current-HP damage to melt tanky frontliners like ${listTopNames(highHpFrontline)}.`
      }
    });

    scored.push({
      ...ITEM_CATALOG.wishing_lantern,
      weight: highHpFrontline.length * 29 + 6,
      roleTarget: "mage",
      roleLabel: { id: "Mage / Mid", en: "Mage / Mid" },
      timingLabel: { id: "Item ke-3", en: "3rd Item" },
      priority: "high",
      targetHeroes: highHpFrontline.slice(0, 3),
      tag: { id: "Magic %HP Shred", en: "Magic %HP Shred" },
      reason: {
        id: `Bantu Mage merontokkan HP tebal ${listTopNames(highHpFrontline)} di teamfight panjang.`,
        en: `Lets Mages chunk high-HP targets like ${listTopNames(highHpFrontline)} in long fights.`
      }
    });

    scored.push({
      ...ITEM_CATALOG.malefic_roar,
      weight: highHpFrontline.length * 24,
      roleTarget: "physical_dps",
      roleLabel: { id: "Physical DPS", en: "Physical DPS" },
      timingLabel: { id: "Item ke-4", en: "4th Item" },
      priority: "situational",
      targetHeroes: highHpFrontline.slice(0, 3),
      tag: { id: "Tembus Armor Tinggi", en: "Armor Penetration" },
      reason: {
        id: `Tembus stack Physical Defense milik ${listTopNames(highHpFrontline)} di mid–late game.`,
        en: `Cuts through high Physical Defense stacked by ${listTopNames(highHpFrontline)}.`
      }
    });
  }

  // Late-game survival swap for Assassin/Dive threats
  if (highMobility.length >= 2 || magicBurst.length >= 2) {
    scored.push({
      ...ITEM_CATALOG.winter_crown,
      weight: 26 + highMobility.length * 6,
      roleTarget: "all",
      roleLabel: { id: "Mage / Core", en: "Mage / Core" },
      timingLabel: { id: "Late Swap", en: "Late Swap" },
      priority: "situational",
      targetHeroes: (highMobility.length >= magicBurst.length ? highMobility : magicBurst).slice(0, 3),
      tag: { id: "Freeze Anti-Dive", en: "Stasis Anti-Dive" },
      reason: {
        id: "Beku 2 detik saat target lock untuk membuang ulti dive/burst musuh di war Lord.",
        en: "Freeze for 2s to waste enemy dive/burst ultimates during Lord fights."
      }
    });
  }

  // Fallback if somehow < 3 items
  if (scored.length < 3) {
    scored.push({
      ...ITEM_CATALOG.immortality,
      weight: 15,
      roleTarget: "all",
      roleLabel: { id: "Semua Role", en: "Any Role" },
      timingLabel: { id: "Late Game", en: "Late Game" },
      priority: "situational",
      targetHeroes: enemyHeroes.slice(0, 2).map((h) => h.name),
      tag: { id: "Nyawa Kedua", en: "Second Life" },
      reason: {
        id: "Beli di menit 14+ sebagai asuransi teamfight penentuan Lord.",
        en: "Pick up past 14 minutes as insurance for decisive Lord teamfights."
      }
    });
  }

  // Deduplicate by item id, sort by weight, pick top 4 diverse items
  const uniqueById = new Map<string, ScoredItem>();
  for (const it of scored) {
    const prev = uniqueById.get(it.id);
    if (!prev || it.weight > prev.weight) uniqueById.set(it.id, it);
  }
  const priorityItems: CounterItemRecommendation[] = Array.from(uniqueById.values())
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 4)
    .map(({ weight: _w, ...rest }) => rest);

  // Build plain-language 1-sentence summary
  const topThreatsId = threats.slice(0, 2).map((t) => t.label.id).join(" & ");
  const topThreatsEn = threats.slice(0, 2).map((t) => t.label.en).join(" & ");
  const topItem = priorityItems[0]?.name ?? "Dominance Ice";

  const summary: LocalizedText =
    threats.length > 0
      ? {
          id: `Fokus musuh: ${topThreatsId}. Prioritaskan ${topItem} lebih awal.`,
          en: `Main enemy threat: ${topThreatsEn}. Prioritize ${topItem} early.`
        }
      : {
          id: `Prioritaskan ${topItem} untuk meredam kekuatan utama musuh.`,
          en: `Prioritize ${topItem} to blunt the enemy's main threat.`
        };

  return {
    enemyCount: enemyHeroes.length,
    threats: threats.slice(0, 4),
    earlyComponents: earlyComponents.slice(0, 2),
    priorityItems,
    summary
  };
}

export function buildFullDraftTacticalBrief(
  allyHeroes: TacticalHeroInput[],
  enemyHeroes: TacticalHeroInput[]
): FullDraftTacticalBrief {
  return {
    team: analyzeTeamDraftIntelligence(allyHeroes, enemyHeroes),
    itemPlan: analyzeMatchupItemCounters(enemyHeroes)
  };
}
