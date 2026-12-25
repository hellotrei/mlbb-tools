<script lang="ts">
  import { browser } from "$app/environment";
  import { page } from "$app/stores";
  import { onMount } from "svelte";
  import { Skeleton } from "@mlbb/ui";
  import { t } from "$lib/i18n";
  import { normalizeRateToPercent } from "$lib/i18n/matchup-tips";
  import { engine, type RecommendationEngine } from "$lib/stores/engine";
  import { openHeroSheet } from "$lib/stores/hero-sheet";
  import { moverByMlid } from "$lib/stores/movers";
  import { fetchStatsData, fetchTierData } from "$lib/tournament-engines";
  import MetaSubNav from "$lib/components/MetaSubNav.svelte";
  import LaneFilterBar from "$lib/components/LaneFilterBar.svelte";
  import HeroPortraitTile from "$lib/components/HeroPortraitTile.svelte";

  type Hero = {
    mlid: number;
    name: string;
    rolePrimary: string;
    roleSecondary?: string | null;
    lanes: string[];
    imageKey: string;
  };

  type TierKey = "SS" | "S" | "A" | "B" | "C" | "D";

  type RawTierRow = {
    mlid: number;
    score: number;
    winRate?: number;
  };

  type TierEntry = {
    mlid: number;
    score: number;
    winRate: number | null;
    hero: Hero;
  };

  export let data: {
    role: string;
    lane: string;
    tier: {
      tiers: Record<TierKey, RawTierRow[]>;
    };
    heroes: Hero[];
  };

  const TIER_ORDER: TierKey[] = ["SS", "S", "A", "B", "C", "D"];
  const TIER_COLOR: Record<TierKey, string> = {
    SS: "var(--tier-ss)",
    S: "var(--tier-s)",
    A: "var(--tier-a)",
    B: "var(--tier-b)",
    C: "var(--tier-c)",
    D: "var(--tier-d)"
  };

  const heroMap = new Map(data.heroes.map((h) => [h.mlid, h]));

  let filterLane = data.lane ?? "";
  let filterTier: "" | TierKey = "";
  let searchQuery = "";
  let loading = false;
  let errorMsg = "";
  let didMount = false;
  let lastEngine: RecommendationEngine | null = null;
  let appliedHeroParam = "";

  function buildBucketsFromSsr(tiers: Record<TierKey, RawTierRow[]> | undefined): Record<TierKey, TierEntry[]> {
    const out: Record<TierKey, TierEntry[]> = { SS: [], S: [], A: [], B: [], C: [], D: [] };
    for (const tier of TIER_ORDER) {
      out[tier] = (tiers?.[tier] ?? [])
        .map((row) => {
          const hero = heroMap.get(Number(row.mlid));
          if (!hero) return null;
          const wr =
            row.winRate != null && Number.isFinite(Number(row.winRate))
              ? Number(row.winRate) <= 1 && Number(row.winRate) > 0
                ? Number(row.winRate) * 100
                : Number(row.winRate)
              : null;
          return { mlid: hero.mlid, score: Number(row.score ?? 0), winRate: wr, hero };
        })
        .filter((x): x is TierEntry => Boolean(x))
        .sort((a, b) => b.score - a.score);
    }
    return out;
  }

  let tierBuckets: Record<TierKey, TierEntry[]> = buildBucketsFromSsr(data.tier?.tiers);

  $: heroParam = $page.url.searchParams.get("hero") ?? "";
  $: if (browser && heroParam && heroParam !== appliedHeroParam) {
    appliedHeroParam = heroParam;
    const mlid = Number(heroParam);
    if (Number.isInteger(mlid) && heroMap.has(mlid)) {
      openHeroSheet(mlid, "stats");
    }
  }

  async function refetch(eng: RecommendationEngine) {
    loading = true;
    errorMsg = "";
    try {
      const [tierRes, statsRes] = await Promise.all([fetchTierData(eng), fetchStatsData(eng)]);
      if (!tierRes?.items) {
        errorMsg = $t.tier.error;
        return;
      }
      const wrMap = new Map<number, number>();
      for (const s of statsRes?.items ?? []) {
        wrMap.set(Number(s.mlid), normalizeRateToPercent(s.winRate, eng));
      }

      const next: Record<TierKey, TierEntry[]> = { SS: [], S: [], A: [], B: [], C: [], D: [] };
      for (const raw of tierRes.items) {
        const tierKey = String(raw.tier).toUpperCase() as TierKey;
        const hero = heroMap.get(Number(raw.mlid));
        if (!(tierKey in next) || !hero) continue;
        next[tierKey].push({
          mlid: hero.mlid,
          score: Number(raw.score ?? 0),
          winRate: wrMap.get(hero.mlid) ?? null,
          hero
        });
      }
      for (const k of TIER_ORDER) {
        next[k].sort((a, b) => b.score - a.score);
      }
      tierBuckets = next;
    } catch {
      errorMsg = $t.tier.error;
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    didMount = true;
  });

  $: if (browser && didMount && $engine !== lastEngine) {
    lastEngine = $engine;
    void refetch($engine);
  }

  $: qNorm = searchQuery.trim().toLowerCase();

  $: filteredByTier = TIER_ORDER.reduce(
    (acc, tier) => {
      acc[tier] = (tierBuckets[tier] ?? []).filter((entry) => {
        if (filterLane && !entry.hero.lanes?.includes(filterLane)) return false;
        if (qNorm && !entry.hero.name.toLowerCase().includes(qNorm)) return false;
        return true;
      });
      return acc;
    },
    {} as Record<TierKey, TierEntry[]>
  );

  $: visibleSections = TIER_ORDER.filter((tier) => {
    if (filterTier && filterTier !== tier) return false;
    return filteredByTier[tier].length > 0;
  }).map((tier) => ({
    tier,
    color: TIER_COLOR[tier],
    items: filteredByTier[tier]
  }));

  $: hasFilter = Boolean(filterLane || filterTier || qNorm);

  function reset() {
    filterLane = "";
    filterTier = "";
    searchQuery = "";
  }
</script>

<svelte:head>
  <title>{$t.tier.title} — DraftArenaX</title>
</svelte:head>

<section class="tier-page">
  <div class="sticky-dock">
    <MetaSubNav active="tier" />
    <LaneFilterBar selected={filterLane} onSelect={(lane) => (filterLane = lane)} />

    <div class="control-row">
      <div class="search-wrap">
        <svg class="s-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <line x1="20" y1="20" x2="16.2" y2="16.2" />
        </svg>
        <input
          type="search"
          bind:value={searchQuery}
          placeholder={$t.common.searchHero}
          autocomplete="off"
          spellcheck="false"
        />
      </div>

      <div class="tier-pills" role="group" aria-label="Tier filter">
        <button
          type="button"
          class="t-pill"
          class:active={filterTier === ""}
          on:click={() => (filterTier = "")}
        >
          {$t.tier.allTiers}
        </button>
        {#each TIER_ORDER as tier}
          {#if filteredByTier[tier].length > 0}
            <button
              type="button"
              class="t-pill"
              class:active={filterTier === tier}
              style={`--tc:${TIER_COLOR[tier]}`}
              on:click={() => (filterTier = filterTier === tier ? "" : tier)}
            >
              {tier}
            </button>
          {/if}
        {/each}
      </div>
    </div>
  </div>

  {#if errorMsg}
    <div class="err-box" role="alert">
      <span>{errorMsg}</span>
      <button type="button" on:click={() => refetch($engine)}>{$t.common.retry}</button>
    </div>
  {/if}

  {#if loading}
    <div class="skel-grid">
      {#each [1, 2, 3, 4, 5, 6, 7, 8] as _}
        <Skeleton height="122px" />
      {/each}
    </div>
  {:else if visibleSections.length === 0}
    <div class="empty-box">
      <p>{$t.tier.empty}</p>
      {#if hasFilter}
        <button type="button" class="reset-btn" on:click={reset}>{$t.common.reset}</button>
      {/if}
    </div>
  {:else}
    <div class="tier-stack">
      {#each visibleSections as section (section.tier)}
        <section class="tier-group" aria-label={`Tier ${section.tier}`}>
          <div class="group-head" style={`--tc:${section.color}`}>
            <span class="group-badge">{section.tier}</span>
            <span class="group-hint">{$t.tier.hints[section.tier]}</span>
            <span class="group-count">{section.items.length}</span>
          </div>

          <div class="hero-grid">
            {#each section.items as item (item.mlid)}
              <HeroPortraitTile
                name={item.hero.name}
                imageKey={item.hero.imageKey}
                tier={section.tier}
                primaryLane={item.hero.lanes?.[0] ?? ""}
                winRate={item.winRate}
                trend={$moverByMlid.get(item.mlid) ?? null}
                onClick={() => openHeroSheet(item.mlid, "stats")}
                compact
              />
            {/each}
          </div>
        </section>
      {/each}
    </div>
  {/if}
</section>

<style>
  .tier-page {
    display: grid;
    gap: 14px;
    max-width: 1080px;
    margin: 0 auto;
    padding: 0 12px 24px;
    min-width: 0;
  }

  .sticky-dock {
    position: sticky;
    top: 50px;
    z-index: 35;
    display: grid;
    gap: 8px;
    margin: 0 -12px;
    padding: 10px 12px 8px;
    background: var(--bg-glass);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--border-subtle);
  }

  .control-row {
    display: grid;
    gap: 7px;
  }

  .search-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .s-icon {
    position: absolute;
    left: 11px;
    color: var(--text-muted);
    pointer-events: none;
  }

  .search-wrap input {
    width: 100%;
    min-height: 38px;
    padding: 0 12px 0 34px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 0.84rem;
  }

  .tier-pills {
    display: flex;
    gap: 5px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .tier-pills::-webkit-scrollbar {
    display: none;
  }

  .t-pill {
    min-height: 30px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-secondary);
    font-family: var(--font-display);
    font-size: 0.86rem;
    font-weight: 800;
    flex-shrink: 0;
  }

  .t-pill.active {
    background: color-mix(in srgb, var(--tc, var(--accent-gold)), transparent 82%);
    border-color: var(--tc, var(--accent-gold));
    color: var(--tc, var(--accent-gold));
  }

  .tier-stack {
    display: grid;
    gap: 18px;
  }

  .tier-group {
    display: grid;
    gap: 9px;
  }

  .group-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-left: 10px;
    border-left: 3px solid var(--tc);
  }

  .group-badge {
    font-family: var(--font-display);
    font-size: 1.25rem;
    font-weight: 800;
    line-height: 1;
    color: var(--tc);
  }

  .group-hint {
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--text-secondary);
    flex: 1;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .group-count {
    font-family: var(--font-display);
    font-size: 0.9rem;
    font-weight: 700;
    color: var(--text-muted);
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--bg-surface);
  }

  .hero-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 7px;
  }

  .skel-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 7px;
  }

  .err-box,
  .empty-box {
    display: grid;
    justify-items: center;
    gap: 10px;
    padding: 20px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    font-size: 0.84rem;
    color: var(--text-secondary);
    text-align: center;
  }

  .reset-btn,
  .err-box button {
    min-height: 36px;
    padding: 0 14px;
    border-radius: 9px;
    background: var(--accent-gold);
    color: #0B0D12;
    font-weight: 800;
    border: none;
  }

  @media (min-width: 640px) {
    .hero-grid,
    .skel-grid {
      grid-template-columns: repeat(6, minmax(0, 1fr));
      gap: 9px;
    }
  }

  @media (min-width: 1024px) {
    .tier-page {
      padding: 0 0 32px;
    }
    .sticky-dock {
      top: 0;
      margin: 0;
      padding: 0 0 12px;
      background: var(--bg-canvas);
      border-bottom: 1px solid var(--border-subtle);
    }
    .control-row {
      grid-template-columns: 260px 1fr;
      align-items: center;
    }
    .hero-grid,
    .skel-grid {
      grid-template-columns: repeat(8, minmax(0, 1fr));
      gap: 10px;
    }
  }
</style>
