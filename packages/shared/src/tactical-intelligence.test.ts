import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  analyzeMatchupItemCounters,
  analyzeTeamDraftIntelligence,
  buildFullDraftTacticalBrief,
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
});
