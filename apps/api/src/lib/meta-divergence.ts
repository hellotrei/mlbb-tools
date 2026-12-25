import type { MetaDivergenceItem, MetaDivergenceRegionMetric, MetaDivergenceResponse, Tier } from "@mlbb/shared";
import { cacheGet, cacheSet } from "./cache.js";
import { getCommunityHeroList } from "./community-engine-wrapper.js";
import { getMct2026HeroList } from "./mct-2026-engine.js";
import { getMplIdS18HeroList } from "./mpl-id-s18-engine.js";
import { getMplPhS18HeroList } from "./mpl-ph-s18-engine.js";

const L1_TTL_MS = 5 * 60 * 1000;
const L2_TTL_SECONDS = 900;
const CACHE_KEY = "meta:divergence:v2";

let l1Cache: { expiresAt: number; payload: MetaDivergenceResponse } | null = null;

function round1(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Number(val.toFixed(1));
}

function emptyMetric(): MetaDivergenceRegionMetric {
  return { presencePct: 0, winRatePct: 0, tier: null };
}

export async function getMetaDivergenceRadar(): Promise<MetaDivergenceResponse> {
  const now = Date.now();
  if (l1Cache && l1Cache.expiresAt > now) {
    return l1Cache.payload;
  }

  const redisHit = await cacheGet<MetaDivergenceResponse>(CACHE_KEY);
  if (redisHit && Array.isArray(redisHit.proSleepers)) {
    l1Cache = { expiresAt: now + L1_TTL_MS, payload: redisHit };
    return redisHit;
  }

  const [communityRes, idRes, phRes, mctRes] = await Promise.all([
    getCommunityHeroList().catch(() => ({ heroes: [] })),
    getMplIdS18HeroList().catch(() => ({ heroes: [] })),
    getMplPhS18HeroList().catch(() => ({ heroes: [] })),
    getMct2026HeroList().catch(() => ({ heroes: [] }))
  ]);

  type HeroBase = {
    mlid: number;
    name: string;
    imageKey: string;
    rolePrimary: string;
    lanes: string[];
  };

  const heroMap = new Map<number, HeroBase>();
  const rankedMap = new Map<number, MetaDivergenceRegionMetric>();
  const idMap = new Map<number, MetaDivergenceRegionMetric>();
  const phMap = new Map<number, MetaDivergenceRegionMetric>();
  const mctMap = new Map<number, MetaDivergenceRegionMetric>();

  const registerHero = (h: HeroBase) => {
    if (!heroMap.has(h.mlid)) {
      heroMap.set(h.mlid, {
        mlid: h.mlid,
        name: h.name,
        imageKey: h.imageKey,
        rolePrimary: h.rolePrimary,
        lanes: h.lanes ?? []
      });
    }
  };

  // Community rates are in 0..1 scale.
  for (const agg of communityRes.heroes) {
    registerHero(agg.hero);
    rankedMap.set(agg.hero.mlid, {
      presencePct: round1(Math.min(100, (agg.pickRate + agg.banRate) * 100)),
      winRatePct: round1(agg.winRate * 100),
      tier: (agg.tier ?? null) as Tier | null
    });
  }

  // Tournament rates are in 0..100 scale.
  for (const [list, target] of [
    [idRes.heroes, idMap],
    [phRes.heroes, phMap],
    [mctRes.heroes, mctMap]
  ] as const) {
    for (const agg of list) {
      registerHero(agg.hero);
      target.set(agg.hero.mlid, {
        presencePct: round1(Math.min(100, agg.pickRate + agg.banRate)),
        winRatePct: round1(agg.winRate),
        tier: (agg.tier ?? null) as Tier | null
      });
    }
  }

  const allItems: MetaDivergenceItem[] = [];
  for (const [mlid, base] of heroMap.entries()) {
    const ranked = rankedMap.get(mlid) ?? emptyMetric();
    const mplId = idMap.get(mlid) ?? emptyMetric();
    const mplPh = phMap.get(mlid) ?? emptyMetric();
    const mct = mctMap.get(mlid) ?? emptyMetric();

    const leagues: Array<{ label: "MPL PH S18" | "MPL ID S18" | "MCT SEA 2026"; p: number }> = [
      { label: "MPL PH S18", p: mplPh.presencePct },
      { label: "MPL ID S18", p: mplId.presencePct },
      { label: "MCT SEA 2026", p: mct.presencePct }
    ];
    leagues.sort((a, b) => b.p - a.p);
    const topLeague = leagues[0]!;
    const proMaxPresence = topLeague.p;

    allItems.push({
      mlid,
      name: base.name,
      imageKey: base.imageKey,
      rolePrimary: base.rolePrimary,
      lanes: base.lanes,
      ranked,
      mplId,
      mplPh,
      mct,
      proMaxPresence,
      leadingLeague: topLeague.label,
      gapPct: round1(proMaxPresence - ranked.presencePct)
    });
  }

  const proSleepers = allItems
    .filter((x) => x.proMaxPresence >= 20 && x.proMaxPresence - x.ranked.presencePct >= 10)
    .sort((a, b) => (b.proMaxPresence - b.ranked.presencePct) - (a.proMaxPresence - a.ranked.presencePct))
    .slice(0, 10)
    .map((x) => ({ ...x, gapPct: round1(x.proMaxPresence - x.ranked.presencePct) }));

  const rankedTraps = allItems
    .filter((x) => x.ranked.presencePct >= 15 && x.ranked.presencePct - x.proMaxPresence >= 8)
    .sort((a, b) => (b.ranked.presencePct - b.proMaxPresence) - (a.ranked.presencePct - a.proMaxPresence))
    .slice(0, 10)
    .map((x) => ({ ...x, gapPct: round1(x.ranked.presencePct - x.proMaxPresence) }));

  const regionClash = allItems
    .filter((x) => Math.abs(x.mplPh.presencePct - x.mplId.presencePct) >= 5)
    .sort(
      (a, b) =>
        Math.abs(b.mplPh.presencePct - b.mplId.presencePct) -
        Math.abs(a.mplPh.presencePct - a.mplId.presencePct)
    )
    .slice(0, 10)
    .map((x) => ({
      ...x,
      gapPct: round1(Math.abs(x.mplPh.presencePct - x.mplId.presencePct)),
      favoredRegion: (x.mplPh.presencePct >= x.mplId.presencePct ? "PH" : "ID") as "PH" | "ID"
    }));

  const payload: MetaDivergenceResponse = {
    generatedAt: new Date().toISOString(),
    proSleepers,
    rankedTraps,
    regionClash
  };

  l1Cache = { expiresAt: now + L1_TTL_MS, payload };
  await cacheSet(CACHE_KEY, payload, L2_TTL_SECONDS);
  return payload;
}
