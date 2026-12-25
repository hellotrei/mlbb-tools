import type { Locale } from "./index";

export type KeyItemFallback = {
  id: string;
  name: string;
  tag: Record<Locale, string>;
};

const ROLE_COUNTER_ITEMS: Record<string, KeyItemFallback[]> = {
  assassin: [
    { id: "antique", name: "Antique Cuirass", tag: { id: "Tahan Skill", en: "Anti-Burst" } },
    { id: "won", name: "Wind of Nature", tag: { id: "Kebal Fisik", en: "Phys Immune" } },
    { id: "immo", name: "Immortality", tag: { id: "Nyawa 2", en: "Revive" } }
  ],
  marksman: [
    { id: "blade_armor", name: "Blade Armor", tag: { id: "Pantul Crit", en: "Anti-Crit" } },
    { id: "dom_ice", name: "Dominance Ice", tag: { id: "Potong ASPD", en: "Anti-ASPD" } },
    { id: "won", name: "Wind of Nature", tag: { id: "Duel MM", en: "MM Duel" } }
  ],
  mage: [
    { id: "athena", name: "Athena's Shield", tag: { id: "Tahan Burst", en: "Anti-Burst" } },
    { id: "radiant", name: "Radiant Armor", tag: { id: "Tahan DPS", en: "Anti-Poke" } },
    { id: "rose", name: "Rose Gold Meteor", tag: { id: "Shield", en: "Shield" } }
  ],
  fighter: [
    { id: "dom_ice", name: "Dominance Ice", tag: { id: "Anti-Heal", en: "Anti-Heal" } },
    { id: "halberd", name: "Sea Halberd", tag: { id: "Potong Regen", en: "Anti-Regen" } },
    { id: "antique", name: "Antique Cuirass", tag: { id: "Tahan Fisik", en: "Phys Def" } }
  ],
  tank: [
    { id: "dhs", name: "Demon Hunter Sword", tag: { id: "Tembus HP", en: "HP Shred" } },
    { id: "malefic", name: "Malefic Roar", tag: { id: "Pen Fisik", en: "Phys Pen" } },
    { id: "glaive", name: "Divine Glaive", tag: { id: "Pen Magic", en: "Magic Pen" } }
  ],
  support: [
    { id: "dom_ice", name: "Dominance Ice", tag: { id: "Anti-Heal", en: "Anti-Heal" } },
    { id: "glowing", name: "Glowing Wand", tag: { id: "Burn + AH", en: "Burn + AH" } },
    { id: "halberd", name: "Sea Halberd", tag: { id: "Anti-Heal", en: "Anti-Heal" } }
  ]
};

export function fallbackCounterItems(enemyRolePrimary: string): KeyItemFallback[] {
  const role = (enemyRolePrimary || "").toLowerCase();
  return ROLE_COUNTER_ITEMS[role] ?? ROLE_COUNTER_ITEMS.fighter;
}

export function buildShortCounterTips(params: {
  counterRole: string;
  enemyName: string;
  enemyRole: string;
  sameLane: boolean;
  locale: Locale;
}): string[] {
  const { counterRole, enemyName, enemyRole, sameLane, locale } = params;
  const tips: string[] = [];

  if (locale === "id") {
    if (sameLane) {
      tips.push(`Menang trade lane langsung lawan ${enemyName} — tahan wave & paksa zoning early.`);
    } else if (counterRole === "tank" || counterRole === "support") {
      tips.push(`Simpan skill CC untuk mengunci ${enemyName} saat mencoba masuk teamfight.`);
    } else if (counterRole === "assassin") {
      tips.push(`Flank dari bush saat ${enemyName} sudah keluar skill escape.`);
    } else {
      tips.push(`Jaga jarak & aktifkan spike item sebelum fight objektif melawan ${enemyName}.`);
    }

    if (enemyRole === "support" || enemyRole === "fighter") {
      tips.push("Prioritaskan item anti-heal sejak mid game.");
    } else if (enemyRole === "assassin") {
      tips.push("Ambil spell defensif atau Wind of Nature / Winter Crown saat target lock.");
    } else if (enemyRole === "mage") {
      tips.push("Buka Athena's Shield lebih awal bila burst mage musuh sudah unggul gold.");
    } else if (enemyRole === "marksman") {
      tips.push("Hentikan farm early & kunci posisi backline dengan Dominance Ice / Blade Armor.");
    } else {
      tips.push("Jangan berkumpul rapat — pakai penetrasi persen HP di slot ke-3.");
    }
  } else {
    if (sameLane) {
      tips.push(`Wins direct lane trades vs ${enemyName} — freeze wave and zone early.`);
    } else if (counterRole === "tank" || counterRole === "support") {
      tips.push(`Hold CC cooldowns to lock down ${enemyName} on engage.`);
    } else if (counterRole === "assassin") {
      tips.push(`Flank from vision once ${enemyName} burns mobility.`);
    } else {
      tips.push(`Space safely and hit core item spike before contesting objectives vs ${enemyName}.`);
    }

    if (enemyRole === "support" || enemyRole === "fighter") {
      tips.push("Rush anti-heal before the mid-game teamfights.");
    } else if (enemyRole === "assassin") {
      tips.push("Grab Wind of Nature / Winter Crown or defensive spell for burst denial.");
    } else if (enemyRole === "mage") {
      tips.push("Build Athena's Shield early if enemy mid pulls ahead.");
    } else if (enemyRole === "marksman") {
      tips.push("Deny early gold plates and answer DPS with Dominance Ice / Blade Armor.");
    } else {
      tips.push("Avoid clumping and slot %HP / penetration by item 3.");
    }
  }

  return tips.slice(0, 2);
}

export function localizedSpike(rolePrimary: string, lane: string): "early" | "mid" | "late" {
  const r = (rolePrimary || "").toLowerCase();
  const l = (lane || "").toLowerCase();
  if (r === "marksman") return "late";
  if (r === "support" || l === "roam" || r === "assassin" || l === "jungle") return "early";
  return "mid";
}

export function localizedPriority(tier: string): "first" | "safe" | "counter" | "situational" {
  const t = (tier || "").toUpperCase();
  if (t === "SS") return "first";
  if (t === "S" || t === "A") return "safe";
  if (t === "B") return "situational";
  return "counter";
}

export function localizedRisk(tier: string): "low" | "med" | "high" {
  const t = (tier || "").toUpperCase();
  if (t === "SS" || t === "S") return "low";
  if (t === "A" || t === "B") return "med";
  return "high";
}

export function normalizeRateToPercent(value: unknown, engineId: string): number {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const pct = engineId === "community" ? num * 100 : num;
  return Math.max(0, Math.min(100, pct));
}
