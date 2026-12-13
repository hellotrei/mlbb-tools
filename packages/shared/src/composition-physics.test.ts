import assert from "node:assert/strict";
import test from "node:test";
import {
  analyzeDamageBalance,
  buildTacticalReasons,
  classifyCounterRelation,
  classifyHeroDamageType,
  computeCalibratedWinProb,
  counterArchetypeBonus,
  damageBalanceBonus,
  summarizeArchetype
} from "./composition-physics.js";
import { detectArchetypes } from "./archetypes.js";

test("classifyHeroDamageType & analyzeDamageBalance catch mono-physical skew", () => {
  const saber = { rolePrimary: "assassin", roleSecondary: null, specialities: ["Burst", "Finisher"] };
  const granger = { rolePrimary: "marksman", roleSecondary: null, specialities: ["Burst", "Damage"] };
  const arlott = { rolePrimary: "fighter", roleSecondary: "assassin", specialities: ["Charge", "Burst"] };
  const gord = { rolePrimary: "mage", roleSecondary: null, specialities: ["Poke", "Burst"] };

  assert.equal(classifyHeroDamageType(saber), "physical");
  assert.equal(classifyHeroDamageType(gord), "magic");

  const skew = analyzeDamageBalance([saber, granger, arlott]);
  assert.equal(skew.physicalCount, 3);
  assert.equal(skew.magicCount, 0);
  assert.ok(skew.penalty > 0);
  assert.match(skew.warning ?? "", /Heavy Physical/);

  assert.ok(damageBalanceBonus(gord, [saber, granger, arlott]) >= 0.12);
  assert.ok(damageBalanceBonus(saber, [saber, granger, arlott]) < 0);
});

test("counterArchetypeBonus rewards anti-dive CC vs dive enemy comp", () => {
  const enemyDive = [
    { rolePrimary: "assassin", specialities: ["Finisher", "Chase"] },
    { rolePrimary: "fighter", specialities: ["Charge", "Chase"] },
    { rolePrimary: "assassin", specialities: ["Burst", "Chase"] }
  ];
  const enemyArchetypes = detectArchetypes(enemyDive);
  const kaja = { rolePrimary: "support", specialities: ["Crowd Control", "Initiator"] };
  const res = counterArchetypeBonus(kaja, enemyArchetypes);

  assert.equal(res.counteredArchetype, "dive");
  assert.ok(res.bonus > 0);
});

test("computeCalibratedWinProb avoids extreme early blowout and keeps confidence <= 1", () => {
  const early = computeCalibratedWinProb({
    allyTierAvg: 0.9,
    enemyTierAvg: 0.4,
    allyCounterEdge: 0.65,
    enemyCounterEdge: 0.45,
    allySynergy: 0.55,
    enemySynergy: 0.5,
    allyLaneRatio: 1,
    enemyLaneRatio: 1,
    allyDamagePenalty: 0,
    enemyDamagePenalty: 0,
    allyArchetypeEdge: 0.08,
    enemyArchetypeEdge: 0,
    totalPicks: 4,
    signalConfidence: 0.8
  });

  assert.ok(early.allyWinProb <= 88 && early.allyWinProb >= 55);
  assert.equal(Number((early.allyWinProb + early.enemyWinProb).toFixed(1)), 100);
  assert.ok(early.confidence > 0 && early.confidence <= 1);
});

test("summarizeArchetype & classifyCounterRelation & buildTacticalReasons produce crisp bullets", () => {
  const summary = summarizeArchetype([
    { rolePrimary: "mage", specialities: ["Poke"] },
    { rolePrimary: "marksman", specialities: ["Poke", "Damage"] }
  ]);
  assert.ok(summary && summary.primary === "poke");
  assert.equal(classifyCounterRelation(["exp", "roam"], ["exp"]), "lane");
  assert.equal(classifyCounterRelation(["mid"], ["gold"]), "comp");

  const reasons = buildTacticalReasons({
    kind: "pick",
    tier: "SS",
    winRatePct: 56.2,
    banRatePct: 35,
    fillsLane: "mid",
    flexLanes: ["mid"],
    damageFix: true,
    fixesDamageType: "magic",
    bestCounter: {
      enemyName: "Arlott",
      score: 0.77,
      relation: "lane",
      proMatches: 9,
      communityVotes: 120,
      source: "local"
    },
    bestSynergy: {
      allyName: "Nolan",
      score: 0.68,
      matches: 6
    },
    counteredArchetype: "dive"
  });

  assert.equal(reasons.length, 3);
  assert.match(reasons[0]!, /Fills missing Mid lane & balances Magic damage/);
  assert.match(reasons[1]!, /Direct lane counter vs Arlott/);
  assert.match(reasons[2]!, /Strong duo with Nolan/);
});
