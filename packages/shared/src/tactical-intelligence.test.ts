import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  analyzeMatchupItemCounters,
  analyzeTeamDraftIntelligence,
  buildFullDraftTacticalBrief,
  getHeroMechanicCounterTip,
  getHeroSpecificItemCounters,
  type TacticalHeroInput
} from "./tactical-intelligence.js";

const GLOO: TacticalHeroInput = {
  mlid: 104,
  name: "Gloo",
  rolePrimary: "tank",
  lanes: ["exp"],
  specialities: ["Regen", "Control"]
};

const ALICE: TacticalHeroInput = {
  mlid: 4,
  name: "Alice",
  rolePrimary: "mage",
  roleSecondary: "tank",
  lanes: ["exp", "jungle"],
  specialities: ["Charge", "Regen"]
};

const ESTES: TacticalHeroInput = {
  mlid: 34,
  name: "Estes",
  rolePrimary: "support",
  lanes: ["roam"],
  specialities: ["Regen", "Guard"]
};

const FANNY: TacticalHeroInput = {
  mlid: 17,
  name: "Fanny",
  rolePrimary: "assassin",
  lanes: ["jungle"],
  specialities: ["Chase", "Finisher"]
};

const LAYLA: TacticalHeroInput = {
  mlid: 18,
  name: "Layla",
  rolePrimary: "marksman",
  lanes: ["gold"],
  specialities: ["Finisher", "Damage"]
};

const EUDORA: TacticalHeroInput = {
  mlid: 15,
  name: "Eudora",
  rolePrimary: "mage",
  lanes: ["mid"],
  specialities: ["Control", "Burst"]
};

const CLINT: TacticalHeroInput = {
  mlid: 13,
  name: "Clint",
  rolePrimary: "marksman",
  lanes: ["gold"],
  specialities: ["Finisher", "Burst"]
};

const CHOU: TacticalHeroInput = {
  mlid: 26,
  name: "Chou",
  rolePrimary: "fighter",
  lanes: ["exp", "roam"],
  specialities: ["Chase", "Control"]
};

const LANCELOT: TacticalHeroInput = {
  mlid: 47,
  name: "Lancelot",
  rolePrimary: "assassin",
  lanes: ["jungle"],
  specialities: ["Chase", "Burst"]
};

describe("tactical-intelligence", () => {
  it("flags all-physical damage and low frontline vulnerabilities accurately", () => {
    const ally = [FANNY, LAYLA, CLINT, LANCELOT];
    const enemy = [GLOO, ALICE, ESTES, EUDORA];
    const analysis = analyzeTeamDraftIntelligence(ally, enemy);

    assert.ok(analysis.vulnerabilities.some((v) => v.id === "damage_skew_physical"));
    assert.ok(analysis.vulnerabilities.some((v) => v.id === "no_frontline"));
    assert.ok(analysis.vulnerabilities.some((v) => v.id === "enemy_sustain_threat"));
    assert.equal(analysis.timeline.length, 3);
  });

  it("prioritizes Anti-Heal (Dominance Ice / Glowing Wand / Sea Halberd) vs multi-sustain enemies", () => {
    const plan = analyzeMatchupItemCounters([GLOO, ALICE, ESTES]);
    assert.equal(plan.enemyCount, 3);
    assert.ok(plan.threats.some((t) => t.kind === "heal_shield" && t.count === 3));
    const topIds = plan.priorityItems.map((i) => i.id);
    assert.ok(topIds.includes("dominance_ice"));
    assert.equal(plan.priorityItems[0]?.priority, "must");
  });

  it("recommends early Dreadnaught Armor + Antique Cuirass vs physical skill burst assassins", () => {
    const plan = analyzeMatchupItemCounters([FANNY, LANCELOT]);
    assert.ok(plan.earlyComponents.some((c) => c.id === "dreadnaught_armor"));
    assert.ok(plan.priorityItems.some((i) => i.id === "antique_cuirass"));
  });

  it("recommends Athena's Shield + Tough Boots vs Magic Burst + CC", () => {
    const plan = analyzeMatchupItemCounters([EUDORA, ALICE, GLOO]);
    assert.ok(plan.earlyComponents.some((c) => c.id === "tough_boots"));
    assert.ok(plan.priorityItems.some((i) => i.id === "athena_shield" || i.id === "dominance_ice"));
  });

  it("builds full draft tactical brief cleanly", () => {
    const brief = buildFullDraftTacticalBrief([CHOU, EUDORA, CLINT, GLOO, FANNY], [ALICE, ESTES, LAYLA, LANCELOT, EUDORA]);
    assert.equal(brief.team.allyCount, 5);
    assert.equal(brief.team.enemyCount, 5);
    assert.ok(brief.team.gamePlan.id.length > 10);
    assert.ok(brief.itemPlan.priorityItems.length >= 3);
  });

  it("returns distinct hero-specific item counters within Marksmen", () => {
    const natan: TacticalHeroInput = {
      mlid: 107,
      name: "Natan",
      rolePrimary: "marksman",
      lanes: ["gold"],
      specialities: ["Burst", "Magic Damage"]
    };
    const karrie: TacticalHeroInput = {
      mlid: 40,
      name: "Karrie",
      rolePrimary: "marksman",
      lanes: ["gold"],
      specialities: ["Finisher", "Damage"]
    };
    const brody: TacticalHeroInput = {
      mlid: 100,
      name: "Brody",
      rolePrimary: "marksman",
      lanes: ["gold"],
      specialities: ["Burst", "Finisher"]
    };
    const miya: TacticalHeroInput = {
      mlid: 1,
      name: "Miya",
      rolePrimary: "marksman",
      lanes: ["gold"],
      specialities: ["Finisher", "Damage"]
    };

    const natanIds = getHeroSpecificItemCounters(natan).map((i) => i.id);
    assert.deepEqual(natanIds, ["radiant_armor", "athena_shield", "rose_gold_meteor"]);
    assert.ok(!natanIds.includes("wind_of_nature"));
    assert.ok(!natanIds.includes("blade_armor"));

    assert.deepEqual(
      getHeroSpecificItemCounters(karrie).map((i) => i.id),
      ["dominance_ice", "guardian_helmet", "wind_of_nature"]
    );
    assert.deepEqual(
      getHeroSpecificItemCounters(brody).map((i) => i.id),
      ["antique_cuirass", "wind_of_nature", "queens_wings"]
    );
    assert.deepEqual(
      getHeroSpecificItemCounters(miya).map((i) => i.id),
      ["blade_armor", "dominance_ice", "wind_of_nature"]
    );

    // Single-enemy Counter Lab plan must match HeroIntelSheet 100%
    assert.deepEqual(
      analyzeMatchupItemCounters([natan]).priorityItems.map((i) => i.id),
      natanIds
    );
  });

  it("returns distinct hero-specific item counters within Mages and Assassins", () => {
    const change: TacticalHeroInput = {
      mlid: 61,
      name: "Chang'e",
      rolePrimary: "mage",
      lanes: ["mid"],
      specialities: ["Poke", "Burst"]
    };
    const karina: TacticalHeroInput = {
      mlid: 8,
      name: "Karina",
      rolePrimary: "assassin",
      lanes: ["jungle"],
      specialities: ["Finisher", "Magic Damage"]
    };

    assert.deepEqual(
      getHeroSpecificItemCounters(EUDORA).map((i) => i.id),
      ["athena_shield", "tough_boots", "rose_gold_meteor"]
    );
    assert.deepEqual(
      getHeroSpecificItemCounters(change).map((i) => i.id),
      ["radiant_armor", "athena_shield", "winter_crown"]
    );
    assert.deepEqual(
      getHeroSpecificItemCounters(ALICE).map((i) => i.id),
      ["dominance_ice", "radiant_armor", "glowing_wand"]
    );
    assert.deepEqual(
      getHeroSpecificItemCounters(karina).map((i) => i.id),
      ["athena_shield", "winter_crown", "rose_gold_meteor"]
    );
    assert.deepEqual(
      getHeroSpecificItemCounters(FANNY).map((i) => i.id),
      ["antique_cuirass", "wind_of_nature", "immortality"]
    );
  });

  it("returns distinct hero-mechanic counter tips for signature and recipe-mapped heroes", () => {
    const natan: TacticalHeroInput = {
      mlid: 107,
      name: "Natan",
      rolePrimary: "marksman",
      lanes: ["gold"],
      specialities: ["Burst", "Magic Damage"]
    };
    const brody: TacticalHeroInput = {
      mlid: 100,
      name: "Brody",
      rolePrimary: "marksman",
      lanes: ["gold"],
      specialities: ["Burst", "Finisher"]
    };
    const miya: TacticalHeroInput = {
      mlid: 1,
      name: "Miya",
      rolePrimary: "marksman",
      lanes: ["gold"],
      specialities: ["Finisher", "Damage"]
    };
    const change: TacticalHeroInput = {
      mlid: 61,
      name: "Chang'e",
      rolePrimary: "mage",
      lanes: ["mid"],
      specialities: ["Poke", "Burst"]
    };

    const glooTip = getHeroMechanicCounterTip(GLOO);
    const natanTip = getHeroMechanicCounterTip(natan);
    const fannyTip = getHeroMechanicCounterTip(FANNY);
    const brodyTip = getHeroMechanicCounterTip(brody);
    const miyaTip = getHeroMechanicCounterTip(miya);
    const changeTip = getHeroMechanicCounterTip(change);

    assert.match(glooTip.id, /split|AoE/i);
    assert.match(natanTip.id, /Magic|Wind of Nature/i);
    assert.match(fannyTip.id, /Blue Buff|kabel/i);
    assert.ok(brodyTip.id.length > 15 && brodyTip.en.length > 15);
    assert.ok(miyaTip.id.length > 15 && miyaTip.en.length > 15);
    assert.ok(changeTip.id.length > 15 && changeTip.en.length > 15);
    assert.notEqual(brodyTip.id, miyaTip.id);
    assert.notEqual(natanTip.id, miyaTip.id);
  });

  it("recommends accurate Battle Spells and respects Suppression vs Purify rule", () => {
    const atlas: TacticalHeroInput = { mlid: 93, name: "Atlas", rolePrimary: "tank", lanes: ["roam"], specialities: ["Crowd Control"] };
    const tigreal: TacticalHeroInput = { mlid: 6, name: "Tigreal", rolePrimary: "tank", lanes: ["roam"], specialities: ["Crowd Control"] };
    const franco: TacticalHeroInput = { mlid: 10, name: "Franco", rolePrimary: "tank", lanes: ["roam"], specialities: ["Control"] };
    const kaja: TacticalHeroInput = { mlid: 62, name: "Kaja", rolePrimary: "support", lanes: ["roam"], specialities: ["Control"] };
    const moskov: TacticalHeroInput = { mlid: 31, name: "Moskov", rolePrimary: "marksman", lanes: ["gold"], specialities: ["Chase"] };
    const claude: TacticalHeroInput = { mlid: 65, name: "Claude", rolePrimary: "marksman", lanes: ["gold"], specialities: ["Burst"] };
    const yve: TacticalHeroInput = { mlid: 101, name: "Yve", rolePrimary: "mage", lanes: ["mid"], specialities: ["Poke"] };
    const valir: TacticalHeroInput = { mlid: 57, name: "Valir", rolePrimary: "mage", lanes: ["mid"], specialities: ["Guard"] };

    // Purifiable heavy CC -> Purify must be recommended
    const ccPlan = analyzeMatchupItemCounters([atlas, tigreal]);
    assert.ok(ccPlan.spellRecommendations.some((s) => s.id === "purify" && s.priority === "must"));
    assert.equal(ccPlan.talentRecommendations.length, 2);

    // Pure Suppression -> NEVER Purify, MUST recommend Flicker
    const suppPlan = analyzeMatchupItemCounters([franco, kaja]);
    assert.ok(!suppPlan.spellRecommendations.some((s) => s.id === "purify"));
    const flicker = suppPlan.spellRecommendations.find((s) => s.id === "flicker");
    assert.ok(flicker && flicker.priority === "must");
    assert.match(flicker.reason.id, /Suppression/i);

    // Heavy DPS -> Vengeance recommended
    const dpsPlan = analyzeMatchupItemCounters([LAYLA, moskov, claude]);
    assert.ok(dpsPlan.spellRecommendations.some((s) => s.id === "vengeance"));

    // Zone / Slow -> Sprint recommended
    const zonePlan = analyzeMatchupItemCounters([yve, valir]);
    assert.ok(zonePlan.spellRecommendations.some((s) => s.id === "sprint"));
  });
});
