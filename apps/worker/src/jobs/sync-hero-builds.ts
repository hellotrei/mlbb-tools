import { db, heroes } from "@mlbb/db";
import type { HeroBuildsPayload, HeroBuildVariant, ResolvedBuildItem, ResolvedEmblemTalent } from "@mlbb/shared";
import { redis } from "../lib/redis.js";

export const HERO_BUILD_KEY_PREFIX = "hero:builds:v1:";
export const HERO_BUILD_META_KEY = "hero:builds:v1:meta";
const TTL = 24 * 60 * 60;

const BUILD_SELECT =
  "id,hero_id,user_id,title,items,conditional_items,emblem_id,battle_spell_id,selected_emblem_attributes,likes_count,created_at,patch_id";

interface MolebuildConfig {
  baseUrl: string;
  apiKey: string;
  officialUid: string;
}

interface PatchRow {
  id: string;
  version: string;
  name: string | null;
  is_active: boolean;
  release_date: string | null;
}

interface HeroRow {
  id: string;
  name: string;
  roles: unknown;
  image_url: string | null;
}

interface ItemRow {
  id: string;
  name: string;
  type: string;
  price: number;
  image_url: string | null;
  stats: unknown;
}

interface EmblemRow {
  id: string;
  name: string;
  image_url: string | null;
  attributes: unknown;
}

interface EmblemAttributeRow {
  id: string;
  name: string;
  tier: number;
  image_url: string | null;
  description: string | null;
}

interface BattleSpellRow {
  id: string;
  name: string;
  image_url: string | null;
  cooldown: number | null;
  description: string | null;
}

interface BuildRow {
  id: string;
  hero_id: string;
  user_id: string;
  title: string | null;
  items: string[] | null;
  conditional_items: string[] | null;
  emblem_id: string | null;
  battle_spell_id: string | null;
  selected_emblem_attributes:
    | Record<string, string | null | undefined>
    | Array<{ id: string; tier?: number }>
    | null;
  likes_count: number | null;
  created_at: string | null;
  patch_id: string | null;
}

function getConfig(): MolebuildConfig | null {
  const apiKey = process.env.MOLEBUILD_API_KEY?.trim();
  const baseUrl = (process.env.MOLEBUILD_API_URL?.trim() || "https://api.molebuild.com/rest/v1").replace(/\/+$/, "");
  const officialUid = process.env.MOLEBUILD_OFFICIAL_USER_ID?.trim() || "27886fdc-999e-4f6b-99c8-66d40adc6756";
  if (!apiKey) return null;
  return { baseUrl, apiKey, officialUid };
}

async function fetchJson<T>(url: string, config: MolebuildConfig): Promise<T | null> {
  const res = await fetch(url, {
    headers: {
      apikey: config.apiKey,
      Accept: "application/json",
      "accept-profile": "public"
    },
    signal: AbortSignal.timeout(20_000)
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    console.warn(`[sync-hero-builds] fetch failed (HTTP ${res.status}): ${url} — ${body.slice(0, 300)}`);
    return null;
  }
  return (await res.json()) as T;
}

function normalizeItemId(id: unknown): string {
  return String(id).trim();
}

function normalizeItemDisplayName(name: string): string {
  return name.replace(/\bTought Boots\b/gi, "Tough Boots");
}

function isMovementItem(item: ResolvedBuildItem): boolean {
  return item.type.toLowerCase().includes("movement");
}

function isCompleteMovementBoot(item: ResolvedBuildItem): boolean {
  return isMovementItem(item) && item.price >= 500;
}

function isCompleteCoreItem(item: ResolvedBuildItem): boolean {
  return !isMovementItem(item) && item.price >= 1400;
}

function countCompleteItems(items: ResolvedBuildItem[]): number {
  return items.filter((item) => isCompleteMovementBoot(item) || isCompleteCoreItem(item)).length;
}

function resolveItems(
  ids: unknown[] | null,
  itemById: Map<string, ItemRow>
): ResolvedBuildItem[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const out: ResolvedBuildItem[] = [];
  for (const raw of ids) {
    const key = normalizeItemId(raw);
    if (!key || seen.has(key)) continue;
    const item = itemById.get(key);
    if (!item) continue;
    seen.add(key);
    out.push({
      id: item.id,
      name: normalizeItemDisplayName(item.name),
      type: item.type,
      price: Number(item.price) || 0,
      imageUrl: item.image_url ?? ""
    });
  }
  return out;
}

function resolveTalents(
  raw: BuildRow["selected_emblem_attributes"],
  emblemAttrById: Map<string, EmblemAttributeRow>
): ResolvedEmblemTalent[] {
  const talents: ResolvedEmblemTalent[] = [];
  if (!raw) return talents;

  if (Array.isArray(raw)) {
    for (const attr of raw) {
      const id =
        typeof attr === "object" && attr !== null ? String((attr as { id?: unknown }).id ?? "") : String(attr);
      const key = id.trim();
      if (!key) continue;
      const a = emblemAttrById.get(key);
      if (!a) continue;
      const tier = (
        typeof attr === "object" && attr !== null && typeof (attr as { tier?: unknown }).tier === "number"
          ? (attr as { tier: number }).tier
          : Number(a.tier)
      ) as 1 | 2 | 3;
      if (tier !== 1 && tier !== 2 && tier !== 3) continue;
      if (talents.some((t) => t.tier === tier)) continue;
      talents.push({ tier, name: a.name, imageUrl: a.image_url ?? "", description: a.description ?? undefined });
    }
  } else if (typeof raw === "object") {
    for (const t of [1, 2, 3] as const) {
      const attrId = raw[`tier${t}`];
      if (!attrId) continue;
      const a = emblemAttrById.get(normalizeItemId(attrId));
      if (!a) continue;
      talents.push({
        tier: t,
        name: a.name,
        imageUrl: a.image_url ?? "",
        description: a.description ?? undefined
      });
    }
  }

  talents.sort((a, b) => a.tier - b.tier);
  return talents;
}

function modal<T>(values: T[]): T | null {
  if (values.length === 0) return null;
  const counts = new Map<string, { value: T; count: number }>();
  for (const v of values) {
    const key = JSON.stringify(v);
    const entry = counts.get(key);
    if (entry) entry.count++;
    else counts.set(key, { value: v, count: 1 });
  }
  let best: { value: T; count: number } | null = null;
  for (const entry of counts.values()) {
    if (!best || entry.count > best.count) best = entry;
  }
  return best ? best.value : null;
}

function detectLeagueBadge(title: string | null): string {
  const t = (title ?? "").toUpperCase();
  if (t.includes("MPL")) return "PRO META · MPL";
  if (t.includes("M7")) return "PRO · M7";
  return "PRO META";
}

interface ValidatedBuild {
  row: BuildRow;
  items: ResolvedBuildItem[];
  conditionalItems: ResolvedBuildItem[];
  spell: BattleSpellRow;
  emblem: EmblemRow;
  talents: ResolvedEmblemTalent[];
  likesCount: number;
  createdAt: string;
  patchId: string | null;
  isOfficial: boolean;
}

function validateBuilds(
  rows: BuildRow[],
  dicts: {
    itemById: Map<string, ItemRow>;
    emblemById: Map<string, EmblemRow>;
    spellById: Map<string, BattleSpellRow>;
    emblemAttrById: Map<string, EmblemAttributeRow>;
  },
  officialUid: string
): ValidatedBuild[] {
  const out: ValidatedBuild[] = [];
  for (const row of rows) {
    const items = resolveItems(row.items, dicts.itemById);
    if (items.length < 4) continue;
    const emblem = row.emblem_id ? dicts.emblemById.get(normalizeItemId(row.emblem_id)) : undefined;
    const spell = row.battle_spell_id ? dicts.spellById.get(normalizeItemId(row.battle_spell_id)) : undefined;
    if (!emblem || !spell) continue;

    const talents = resolveTalents(row.selected_emblem_attributes, dicts.emblemAttrById);

    out.push({
      row,
      items,
      conditionalItems: resolveItems(row.conditional_items, dicts.itemById),
      spell,
      emblem,
      talents,
      likesCount: Number(row.likes_count) || 0,
      createdAt: row.created_at ?? "",
      patchId: row.patch_id,
      isOfficial: row.user_id === officialUid
    });
  }
  return out;
}

function pickConsensusItems(pool: ValidatedBuild[], activePatchId: string | null): {
  items: ResolvedBuildItem[];
  situationalItems: ResolvedBuildItem[];
} {
  const weighted = new Map<string, { item: ResolvedBuildItem; weight: number }>();
  for (const build of pool) {
    const isActive = activePatchId !== null && build.patchId === activePatchId;
    const buildWeight = (isActive ? 1.2 : 1.0) + (build.items.length === 6 ? 0.2 : 0);
    for (const item of build.items) {
      const existing = weighted.get(item.id);
      if (existing) existing.weight += buildWeight;
      else weighted.set(item.id, { item, weight: buildWeight });
    }
  }
  const ranked = Array.from(weighted.values()).sort((a, b) => b.weight - a.weight || a.item.name.localeCompare(b.item.name));

  const movement =
    ranked.find((r) => isCompleteMovementBoot(r.item)) ??
    ranked.find((r) => isMovementItem(r.item));
  const core: ResolvedBuildItem[] = [];
  if (movement) core.push(movement.item);

  // Fill remaining slots with complete Tier-3 non-movement items first.
  for (const r of ranked) {
    if (core.length >= 6) break;
    if (!isCompleteCoreItem(r.item)) continue;
    if (core.some((c) => c.id === r.item.id)) continue;
    core.push(r.item);
  }

  // Fallback only if fewer than 6 items after Tier-3 selection.
  if (core.length < 6) {
    for (const r of ranked) {
      if (core.length >= 6) break;
      if (isMovementItem(r.item)) continue;
      if (core.some((c) => c.id === r.item.id)) continue;
      core.push(r.item);
    }
  }

  const situational: ResolvedBuildItem[] = [];
  for (const r of ranked) {
    if (situational.length >= 3) break;
    if (!isCompleteCoreItem(r.item)) continue;
    if (core.some((c) => c.id === r.item.id)) continue;
    situational.push(r.item);
  }

  return { items: core.slice(0, 6), situationalItems: situational };
}

function buildProConsensus(
  id: string,
  pool: ValidatedBuild[],
  activePatchId: string | null,
  patchVersion: string,
  isActivePatch: boolean
): HeroBuildVariant {
  const { items, situationalItems } = pickConsensusItems(pool, activePatchId);

  const spells = pool.map((b) => b.spell);
  const spell = modal(spells) ?? spells[0]!;
  const emblems = pool.map((b) => b.emblem);
  const emblem = modal(emblems) ?? emblems[0]!;

  let matchingTalents = pool.filter((b) => b.emblem.id === emblem.id).map((b) => b.talents);
  if (matchingTalents.length === 0) matchingTalents = pool.map((b) => b.talents);
  const tier1 = modal(matchingTalents.map((t) => t.find((x) => x.tier === 1) ?? null).filter((x): x is ResolvedEmblemTalent => x !== null));
  const tier2 = modal(matchingTalents.map((t) => t.find((x) => x.tier === 2) ?? null).filter((x): x is ResolvedEmblemTalent => x !== null));
  const tier3 = modal(matchingTalents.map((t) => t.find((x) => x.tier === 3) ?? null).filter((x): x is ResolvedEmblemTalent => x !== null));
  const talents: ResolvedEmblemTalent[] = [tier1, tier2, tier3].filter((x): x is ResolvedEmblemTalent => x !== null);

  const latestTitle = pool
    .slice()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.row.title ?? null;

  const updatedAt = pool
    .map((b) => b.createdAt)
    .sort()
    .at(-1) ?? "";

  return {
    id,
    source: "pro_consensus",
    badge: detectLeagueBadge(latestTitle),
    label: `Pro Consensus (${pool.length} games)`,
    patchVersion,
    isActivePatch,
    sampleCount: pool.length,
    likesCount: 0,
    items,
    situationalItems,
    battleSpell: { name: spell.name, imageUrl: spell.image_url ?? "", cooldown: Number(spell.cooldown) || null },
    emblem: { name: emblem.name, imageUrl: emblem.image_url ?? "", talents },
    updatedAt
  };
}

function parseProMatchLabel(title: string | null): string {
  const t = (title ?? "").trim();
  if (!t) return "Pro Match";
  const cleaned = t.replace(/\s+/g, " ");
  return cleaned.length > 36 ? `${cleaned.slice(0, 36)}…` : cleaned;
}

function buildProMatch(
  id: string,
  build: ValidatedBuild,
  patchVersion: string,
  isActivePatch: boolean
): HeroBuildVariant {
  const situationalItems = build.conditionalItems.slice(0, 3);
  return {
    id,
    source: "pro_match",
    badge: detectLeagueBadge(build.row.title),
    label: parseProMatchLabel(build.row.title),
    patchVersion,
    isActivePatch,
    sampleCount: 1,
    likesCount: build.likesCount,
    items: build.items,
    situationalItems,
    battleSpell: { name: build.spell.name, imageUrl: build.spell.image_url ?? "", cooldown: Number(build.spell.cooldown) || null },
    emblem: {
      name: build.emblem.name,
      imageUrl: build.emblem.image_url ?? "",
      talents: build.talents
    },
    updatedAt: build.createdAt
  };
}

function communityScore(build: ValidatedBuild, isActivePatch: boolean): number {
  const complete = countCompleteItems(build.items);
  return (
    (isActivePatch ? 100 : 0) +
    (complete >= 6 ? 60 : complete >= 5 ? 30 : complete * 4) +
    Math.min(50, build.likesCount * 5) +
    (build.conditionalItems.length > 0 ? 10 : 0) +
    (build.talents.length === 3 ? 10 : 0)
  );
}

function itemsDiffer(a: ResolvedBuildItem[], b: ResolvedBuildItem[]): number {
  const aIds = new Set(a.map((i) => i.id));
  const bIds = new Set(b.map((i) => i.id));
  let diff = 0;
  for (const id of aIds) if (!bIds.has(id)) diff++;
  for (const id of bIds) if (!aIds.has(id)) diff++;
  return diff;
}

function buildCommunity(
  id: string,
  build: ValidatedBuild,
  patchVersion: string,
  isActivePatch: boolean,
  alt: boolean
): HeroBuildVariant {
  return {
    id,
    source: "community",
    badge: "COMMUNITY",
    label: alt ? "Alt Community" : isActivePatch ? "Top Community" : `Community · Patch ${patchVersion}`,
    patchVersion,
    isActivePatch,
    sampleCount: 1,
    likesCount: build.likesCount,
    items: build.items,
    situationalItems: build.conditionalItems.slice(0, 3),
    battleSpell: { name: build.spell.name, imageUrl: build.spell.image_url ?? "", cooldown: Number(build.spell.cooldown) || null },
    emblem: {
      name: build.emblem.name,
      imageUrl: build.emblem.image_url ?? "",
      talents: build.talents
    },
    updatedAt: build.createdAt
  };
}

export async function syncHeroBuilds(): Promise<void> {
  const config = getConfig();
  if (!config) {
    console.warn("[sync-hero-builds] MOLEBUILD_API_KEY not set, skipping");
    return;
  }

  const startedAt = Date.now();
  const { baseUrl } = config;

  const [patches, moleHeroes, items, emblems, emblemAttributes, battleSpells] = await Promise.all([
    fetchJson<PatchRow[]>(`${baseUrl}/patches?select=id,version,name,is_active,release_date&order=release_date.desc`, config),
    fetchJson<HeroRow[]>(`${baseUrl}/heroes?select=id,name,roles,image_url&limit=200`, config),
    fetchJson<ItemRow[]>(`${baseUrl}/items?select=id,name,type,price,image_url,stats&limit=200`, config),
    fetchJson<EmblemRow[]>(`${baseUrl}/emblems?select=id,name,image_url,attributes&limit=50`, config),
    fetchJson<EmblemAttributeRow[]>(`${baseUrl}/emblem_attributes?select=id,name,tier,image_url,description&limit=100`, config),
    fetchJson<BattleSpellRow[]>(`${baseUrl}/battle_spells?select=id,name,image_url,cooldown,description&limit=50`, config)
  ]);

  if (!patches || !moleHeroes || !items || !emblems || !emblemAttributes || !battleSpells) {
    console.warn("[sync-hero-builds] one or more dictionaries failed to fetch, aborting");
    return;
  }

  const activePatch =
    patches.find((p) => p.is_active === true) ??
    patches.slice().sort((a, b) => (b.release_date ?? "").localeCompare(a.release_date ?? ""))[0] ??
    null;

  const itemById = new Map(items.map((i) => [i.id, i]));
  const emblemById = new Map(emblems.map((e) => [e.id, e]));
  const spellById = new Map(battleSpells.map((s) => [s.id, s]));
  const emblemAttrById = new Map(emblemAttributes.map((a) => [a.id, a]));
  const patchById = new Map(patches.map((p) => [p.id, p]));

  const dbHeroes = await db.select({ mlid: heroes.mlid, name: heroes.name }).from(heroes);
  const nameToUuid = new Map(moleHeroes.map((h) => [h.name.toLowerCase().trim(), h.id]));
  const uuidToMlid = new Map<string, number>();
  for (const hero of dbHeroes) {
    const uuid = nameToUuid.get(hero.name.toLowerCase().trim());
    if (uuid) uuidToMlid.set(uuid, hero.mlid);
  }

  const mlbbHeroes = dbHeroes.map((h) => ({ mlid: h.mlid, name: h.name }));
  const heroUuidByMlid = new Map<number, string>();
  for (const [uuid, mlid] of uuidToMlid) heroUuidByMlid.set(mlid, uuid);

  console.info(`[sync-hero-builds] dictionaries loaded (patches=${patches.length}, heroes=${moleHeroes.length}, items=${items.length}, emblems=${emblems.length}, spells=${battleSpells.length})`);

  // Step 2B — active patch public builds (paginated)
  const activeRows: BuildRow[] = [];
  if (activePatch) {
    let offset = 0;
    while (true) {
      const batch = await fetchJson<BuildRow[]>(
        `${baseUrl}/builds?select=${BUILD_SELECT}&is_public=eq.true&patch_id=eq.${activePatch.id}&order=created_at.desc&limit=1000&offset=${offset}`,
        config
      );
      if (!batch) break;
      activeRows.push(...batch);
      console.info(`[sync-hero-builds] active patch builds: +${batch.length} at offset ${offset} (total ${activeRows.length})`);
      if (batch.length < 1000) break;
      offset += 1000;
    }
  }

  // Group active rows by hero UUID
  const activeByHero = new Map<string, BuildRow[]>();
  for (const row of activeRows) {
    const list = activeByHero.get(row.hero_id);
    if (list) list.push(row);
    else activeByHero.set(row.hero_id, [row]);
  }

  // Official pro fallback: heroes with 0 official builds in active patch
  const missingProHeroIds: string[] = [];
  for (const [uuid, mlid] of uuidToMlid) {
    const heroRows = activeByHero.get(uuid) ?? [];
    const hasOfficial = heroRows.some((r) => r.user_id === config.officialUid);
    if (!hasOfficial) missingProHeroIds.push(uuid);
  }

  const proFallbackRows: BuildRow[] = [];
  for (let i = 0; i < missingProHeroIds.length; i += 60) {
    const chunk = missingProHeroIds.slice(i, i + 60);
    const batch = await fetchJson<BuildRow[]>(
      `${baseUrl}/builds?select=${BUILD_SELECT}&is_public=eq.true&user_id=eq.${config.officialUid}&hero_id=in.(${chunk.join(",")})&order=created_at.desc&limit=1000`,
      config
    );
    if (batch) proFallbackRows.push(...batch);
  }

  // Community fallback: heroes that still have 0 builds total
  const officialByHero = new Map<string, BuildRow[]>();
  for (const row of proFallbackRows) {
    const list = officialByHero.get(row.hero_id);
    if (list) list.push(row);
    else officialByHero.set(row.hero_id, [row]);
  }

  const stillEmptyHeroIds: string[] = [];
  for (const [uuid] of uuidToMlid) {
    const activeCount = (activeByHero.get(uuid) ?? []).length;
    const proCount = (officialByHero.get(uuid) ?? []).length;
    if (activeCount === 0 && proCount === 0) stillEmptyHeroIds.push(uuid);
  }

  const communityFallbackRows: BuildRow[] = [];
  for (let i = 0; i < stillEmptyHeroIds.length; i += 60) {
    const chunk = stillEmptyHeroIds.slice(i, i + 60);
    const batch = await fetchJson<BuildRow[]>(
      `${baseUrl}/builds?select=${BUILD_SELECT}&is_public=eq.true&hero_id=in.(${chunk.join(",")})&order=likes_count.desc,created_at.desc&limit=500`,
      config
    );
    if (batch) communityFallbackRows.push(...batch);
  }

  // Merge all rows into a per-hero pool
  const allRows = [...activeRows, ...proFallbackRows, ...communityFallbackRows];
  const rowsByHero = new Map<string, BuildRow[]>();
  for (const row of allRows) {
    const list = rowsByHero.get(row.hero_id);
    if (list) list.push(row);
    else rowsByHero.set(row.hero_id, [row]);
  }

  const dicts = { itemById, emblemById, spellById, emblemAttrById };

  let covered = 0;
  let proCovered = 0;
  const pipeline = redis.pipeline();

  for (const hero of mlbbHeroes) {
    const uuid = heroUuidByMlid.get(hero.mlid);
    if (!uuid) continue;

    const rawRows = rowsByHero.get(uuid) ?? [];
    const validated = validateBuilds(rawRows, dicts, config.officialUid);

    const variants: HeroBuildVariant[] = [];

    // Official pool: active patch first, else most recent patch present
    const officialPoolAll = validated.filter((b) => b.isOfficial);
    let officialPool: ValidatedBuild[] = [];
    if (activePatch) {
      const activeOfficial = officialPoolAll.filter((b) => b.patchId === activePatch.id);
      officialPool = activeOfficial.length >= 1 ? activeOfficial : officialPoolAll;
    } else {
      officialPool = officialPoolAll;
    }

    let variant1: HeroBuildVariant | null = null;
    if (officialPool.length >= 3) {
      const isActivePatch = officialPool.some((b) => b.patchId === activePatch?.id);
      const patchId = officialPool[0]!.patchId;
      const patch = patchId ? patchById.get(patchId) : undefined;
      const patchVersion = patch?.version ?? (patchId ?? "unknown");
      variant1 = buildProConsensus(
        `${HERO_BUILD_KEY_PREFIX}${hero.mlid}:consensus`,
        officialPool,
        activePatch?.id ?? null,
        patchVersion,
        isActivePatch
      );
      variants.push(variant1);
      proCovered++;
    } else if (officialPool.length >= 1) {
      const best = officialPool.slice().sort(
        (a, b) =>
          countCompleteItems(b.items) - countCompleteItems(a.items) ||
          b.items.length - a.items.length ||
          b.createdAt.localeCompare(a.createdAt)
      )[0]!;
      const patch = best.patchId ? patchById.get(best.patchId) : undefined;
      const patchVersion = patch?.version ?? (best.patchId ?? "unknown");
      const isActivePatch = activePatch !== null && best.patchId === activePatch.id;
      variant1 = buildProMatch(`${HERO_BUILD_KEY_PREFIX}${hero.mlid}:pro`, best, patchVersion, isActivePatch);
      variants.push(variant1);
      proCovered++;
    }

    // Community pool
    const communityPool = validated
      .filter((b) => !b.isOfficial)
      .map((b) => ({ build: b, score: communityScore(b, activePatch !== null && b.patchId === activePatch.id) }))
      .sort((a, b) => b.score - a.score || b.build.likesCount - a.build.likesCount);

    if (communityPool.length > 0) {
      let top: ValidatedBuild | null = null;
      if (variant1) {
        top =
          communityPool.find(
            (c) =>
              itemsDiffer(c.build.items, variant1!.items) >= 2 ||
              c.build.spell.name !== variant1!.battleSpell.name
          )?.build ?? null;
      } else {
        top = communityPool[0]!.build;
      }

      if (top) {
        const topPatch = top.patchId ? patchById.get(top.patchId) : undefined;
        const topPatchVersion = topPatch?.version ?? (top.patchId ?? "unknown");
        const topIsActive = activePatch !== null && top.patchId === activePatch.id;
        const commVariant = buildCommunity(
          `${HERO_BUILD_KEY_PREFIX}${hero.mlid}:community`,
          top,
          topPatchVersion,
          topIsActive,
          false
        );

        // If the lone pro_match ended early (< 4 completed Tier-2/3 items) while community has a finished 6-item build, show full build first.
        if (
          variant1 &&
          variant1.source === "pro_match" &&
          countCompleteItems(variant1.items) < 4 &&
          countCompleteItems(commVariant.items) >= 5
        ) {
          variants.unshift(commVariant);
        } else {
          variants.push(commVariant);
        }

        if (!variant1) {
          const alt = communityPool.find(
            (c) => c.build.row.id !== top!.row.id && (c.build.spell.id !== top!.spell.id || c.build.emblem.id !== top!.emblem.id)
          );
          if (alt && variants.length < 3) {
            const altPatch = alt.build.patchId ? patchById.get(alt.build.patchId) : undefined;
            const altPatchVersion = altPatch?.version ?? (alt.build.patchId ?? "unknown");
            const altIsActive = activePatch !== null && alt.build.patchId === activePatch.id;
            variants.push(
              buildCommunity(`${HERO_BUILD_KEY_PREFIX}${hero.mlid}:community:alt`, alt.build, altPatchVersion, altIsActive, true)
            );
          }
        }
      }
    }

    variants.splice(3);

    const payload: HeroBuildsPayload = {
      mlid: hero.mlid,
      heroName: hero.name,
      activePatch: activePatch?.version ?? null,
      syncedAt: new Date().toISOString(),
      variants
    };

    if (variants.length > 0) covered++;

    pipeline.set(`${HERO_BUILD_KEY_PREFIX}${hero.mlid}`, JSON.stringify(payload), "EX", TTL);
  }

  const meta = {
    syncedAt: new Date().toISOString(),
    coveredHeroes: covered,
    totalHeroes: mlbbHeroes.length,
    activePatch: activePatch?.version ?? null,
    proCovered
  };
  pipeline.set(HERO_BUILD_META_KEY, JSON.stringify(meta), "EX", TTL);

  await pipeline.exec();

  console.info(
    `[sync-hero-builds] synced ${covered}/${mlbbHeroes.length} heroes (pro=${proCovered}, activePatch=${activePatch?.version ?? "none"}) in ${Date.now() - startedAt}ms`
  );
}
