<script lang="ts">
  import { browser } from "$app/environment";
  import { onMount } from "svelte";
  import { HeroAvatar, Skeleton } from "@mlbb/ui";
  import { t } from "$lib/i18n";
  import { normalizeRateToPercent } from "$lib/i18n/matchup-tips";
  import { engine } from "$lib/stores/engine";
  import { openHeroSheet } from "$lib/stores/hero-sheet";
  import { compositionsByEngine, compositionsLoading, ensureMetaCompositions } from "$lib/stores/meta-compositions";
  import { ensureMoversLoaded, moverByMlid, moversData, moversLoading } from "$lib/stores/movers";
  import { fetchStatsData, fetchTierData, tournamentEngineConfig } from "$lib/tournament-engines";
  import HeroPortraitTile from "$lib/components/HeroPortraitTile.svelte";
  import MetaDraftCard from "$lib/components/MetaDraftCard.svelte";
  import Sparkline from "$lib/components/Sparkline.svelte";

  type HomeHero = {
    mlid: number;
    name: string;
    rolePrimary?: string;
    lanes?: string[];
    imageKey: string;
  };

  export let data: {
    heroCount: number;
    heroes: HomeHero[];
  };

  type OpHeroCard = {
    mlid: number;
    name: string;
    imageKey: string;
    tier: string;
    primaryLane: string;
    winRate: number;
    score: number;
  };

  type MoverTab = "rising" | "banSurge" | "falling";

  let heroQuery = "";
  let opHeroes: OpHeroCard[] = [];
  let opLoading = true;
  let activeMoverTab: MoverTab = "rising";
  let lastEngineLoaded = "";
  let didMount = false;
  let activeCompIndex = 0;

  $: heroByMlid = new Map(data.heroes.map((h) => [h.mlid, h]));
  $: normalizedQuery = heroQuery.trim().toLowerCase();
  $: matchedHeroes = normalizedQuery
    ? data.heroes.filter((h) => h.name.toLowerCase().includes(normalizedQuery)).slice(0, 5)
    : [];

  $: engSlug = tournamentEngineConfig($engine)?.pathSlug ?? "community";
  $: metaComps = $compositionsByEngine[engSlug] ?? [];
  $: compLoading = Boolean($compositionsLoading[engSlug]);
  $: if (activeCompIndex >= metaComps.length) activeCompIndex = 0;

  $: moverRows = (() => {
    if (!$moversData) return [];
    if (activeMoverTab === "banSurge") return $moversData.banSurge.slice(0, 4);
    if (activeMoverTab === "falling") return $moversData.falling.slice(0, 4);
    return $moversData.rising.slice(0, 4);
  })();

  async function loadOpHeroes(eng: string) {
    opLoading = true;
    try {
      const [tierRes, statsRes] = await Promise.all([
        fetchTierData(eng),
        fetchStatsData(eng)
      ]);

      const statsMap = new Map<number, number>();
      for (const s of statsRes?.items ?? []) {
        statsMap.set(Number(s.mlid), normalizeRateToPercent(s.winRate, eng));
      }

      const items: OpHeroCard[] = [];
      for (const raw of tierRes?.items ?? []) {
        const tier = String(raw.tier ?? "").toUpperCase();
        if (tier !== "SS" && tier !== "S") continue;
        const hero = heroByMlid.get(Number(raw.mlid));
        if (!hero) continue;
        const wr = statsMap.get(hero.mlid) ?? 0;
        items.push({
          mlid: hero.mlid,
          name: hero.name,
          imageKey: hero.imageKey,
          tier,
          primaryLane: hero.lanes?.[0] ?? "",
          winRate: wr,
          score: Number(raw.score ?? 0)
        });
      }

      items.sort((a, b) => {
        const rankA = a.tier === "SS" ? 2 : 1;
        const rankB = b.tier === "SS" ? 2 : 1;
        if (rankA !== rankB) return rankB - rankA;
        return b.score - a.score;
      });

      opHeroes = items.slice(0, 12);
    } finally {
      opLoading = false;
    }
  }

  onMount(() => {
    didMount = true;
    void ensureMoversLoaded();
  });

  $: if (browser && didMount && $engine !== lastEngineLoaded) {
    lastEngineLoaded = $engine;
    activeCompIndex = 0;
    void loadOpHeroes($engine);
    void ensureMetaCompositions(engSlug, 5);
  }

  function handleQuickPick(mlid: number) {
    heroQuery = "";
    openHeroSheet(mlid, "stats");
  }
</script>

<svelte:head>
  <title>DraftArenaX — {$t.home.headline}</title>
</svelte:head>

<div class="home">
  <!-- 5-Second Hook Header -->
  <section class="hero-hook">
    <h1 class="headline">{$t.home.headline}</h1>

    <div class="cta-row">
      <a class="cta cta-primary" href="/counter-pick">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
        </svg>
        <span>{$t.home.ctaCounter}</span>
      </a>
      <a class="cta cta-secondary" href="/draft-master">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polygon points="12 2 2 7 12 12 22 7 12 2" />
          <polyline points="2 17 12 22 22 17" />
        </svg>
        <span>{$t.home.ctaDraft}</span>
      </a>
    </div>

    <!-- Instant Hero Jump Search -->
    <div class="search-box">
      <svg class="search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <line x1="20" y1="20" x2="16.2" y2="16.2" />
      </svg>
      <input
        type="search"
        bind:value={heroQuery}
        placeholder={$t.home.searchPlaceholder}
        autocomplete="off"
        spellcheck="false"
      />
      {#if heroQuery}
        <button type="button" class="clear-x" on:click={() => (heroQuery = "")} aria-label={$t.common.close}>×</button>
      {/if}

      {#if normalizedQuery}
        <div class="search-results">
          {#if matchedHeroes.length > 0}
            {#each matchedHeroes as hero (hero.mlid)}
              <button type="button" class="search-row" on:click={() => handleQuickPick(hero.mlid)}>
                <HeroAvatar name={hero.name} imageKey={hero.imageKey} size={30} />
                <span class="search-name">{hero.name}</span>
                <span class="search-lane">{(hero.lanes?.[0] ?? "").toUpperCase()}</span>
              </button>
            {/each}
          {:else}
            <p class="search-empty">{$t.home.jumpEmpty}</p>
          {/if}
        </div>
      {/if}
    </div>
  </section>

  <!-- Horizontal Carousel: Today's OP Heroes -->
  <section class="block">
    <div class="block-head">
      <h2>{$t.home.todayOpTitle}</h2>
      <a class="block-link" href="/hero-tier">{$t.home.seeFullTier} →</a>
    </div>

    {#if opLoading && opHeroes.length === 0}
      <div class="carousel-skeleton">
        {#each [1, 2, 3, 4] as _}
          <Skeleton height="122px" />
        {/each}
      </div>
    {:else}
      <div class="op-carousel">
        {#each opHeroes as hero (hero.mlid)}
          <div class="op-slide">
            <HeroPortraitTile
              name={hero.name}
              imageKey={hero.imageKey}
              tier={hero.tier}
              primaryLane={hero.primaryLane}
              winRate={hero.winRate > 0 ? hero.winRate : null}
              trend={$moverByMlid.get(hero.mlid) ?? null}
              onClick={() => openHeroSheet(hero.mlid, "stats")}
            />
          </div>
        {/each}
      </div>
    {/if}
  </section>

  <!-- Flagship Module: #1 Strongest 5-Hero Draft Composition -->
  <section class="block">
    <div class="block-head">
      <h2>{$t.home.topDraftTitle}</h2>
      <a class="block-link" href="/draft-master?tab=comps">{$t.home.seeTop5} →</a>
    </div>

    {#if compLoading && metaComps.length === 0}
      <Skeleton height="218px" />
    {:else if metaComps.length > 0}
      <MetaDraftCard
        comp={metaComps[activeCompIndex]}
        engineOverride={$engine}
        featured={metaComps[activeCompIndex].rank === 1}
      />

      {#if metaComps.length > 1}
        <div class="comp-switcher" role="tablist" aria-label="Top 5 Meta Drafts">
          {#each metaComps as c, idx (c.id)}
            <button
              type="button"
              role="tab"
              aria-selected={activeCompIndex === idx}
              class="comp-dot"
              class:active={activeCompIndex === idx}
              on:click={() => (activeCompIndex = idx)}
            >
              #{c.rank}
            </button>
          {/each}
        </div>
      {/if}
    {:else}
      <div class="empty-card">{$t.comp.emptyTitle}</div>
    {/if}
  </section>

  <!-- Compact 7-Day Patch Pulse Movers -->
  <section class="block">
    <div class="block-head">
      <h2>{$t.home.moversTitle}</h2>
      <div class="mover-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={activeMoverTab === "rising"}
          class="m-tab"
          class:active={activeMoverTab === "rising"}
          on:click={() => (activeMoverTab = "rising")}
        >{$t.home.moverRising}</button>
        <button
          type="button"
          role="tab"
          aria-selected={activeMoverTab === "banSurge"}
          class="m-tab"
          class:active={activeMoverTab === "banSurge"}
          on:click={() => (activeMoverTab = "banSurge")}
        >{$t.home.moverBan}</button>
        <button
          type="button"
          role="tab"
          aria-selected={activeMoverTab === "falling"}
          class="m-tab"
          class:active={activeMoverTab === "falling"}
          on:click={() => (activeMoverTab = "falling")}
        >{$t.home.moverFalling}</button>
      </div>
    </div>

    {#if $moversLoading && moverRows.length === 0}
      <Skeleton height="168px" />
    {:else if moverRows.length > 0}
      <div class="mover-list">
        {#each moverRows as row, idx (row.mlid)}
          {@const deltaVal = activeMoverTab === "banSurge" ? row.banDelta : row.winDelta}
          <button
            type="button"
            class="mover-row"
            on:click={() => openHeroSheet(row.mlid, "stats")}
          >
            <span class="m-rank" class:top={idx === 0}>#{idx + 1}</span>
            <HeroAvatar name={row.name} imageKey={row.imageKey} size={36} />
            <div class="m-info">
              <strong>{row.name}</strong>
              <span>
                {activeMoverTab === "banSurge"
                  ? `BAN ${row.banRate.toFixed(1)}%`
                  : `WR ${row.winRate.toFixed(1)}%`}
              </span>
            </div>
            <Sparkline
              mode={activeMoverTab === "rising" ? "up" : activeMoverTab === "falling" ? "down" : "ban"}
              delta={deltaVal}
              width={48}
              height={16}
            />
            <span
              class="m-delta"
              class:up={activeMoverTab === "rising"}
              class:ban={activeMoverTab === "banSurge"}
              class:down={activeMoverTab === "falling"}
            >
              {deltaVal > 0 ? "+" : ""}{deltaVal.toFixed(1)}%
            </span>
          </button>
        {/each}
      </div>
    {/if}
  </section>

  <!-- Slim Deep-Jump Pair -->
  <section class="quick-pair">
    <a class="quick-card" href="/hero-statistics">
      <div>
        <strong>{$t.home.quickStatsTitle}</strong>
        <span>{$t.home.quickStatsSub}</span>
      </div>
      <span class="q-arrow">→</span>
    </a>
    <a class="quick-card" href="/tournaments">
      <div>
        <strong>{$t.home.quickProTitle}</strong>
        <span>{$t.home.quickProSub}</span>
      </div>
      <span class="q-arrow">→</span>
    </a>
  </section>
</div>

<style>
  .home {
    display: grid;
    gap: 18px;
    padding: 14px 16px 24px;
    max-width: 960px;
    margin: 0 auto;
    width: 100%;
    min-width: 0;
  }

  .hero-hook {
    display: grid;
    gap: 11px;
  }

  .headline {
    font-family: var(--font-display);
    font-size: clamp(1.75rem, 6vw, 2.35rem);
    font-weight: 800;
    line-height: 1.03;
    letter-spacing: -0.01em;
    color: var(--text-primary);
  }

  .cta-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .cta {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    min-height: 44px;
    padding: 0 14px;
    border-radius: var(--radius-md);
    font-size: 0.84rem;
    font-weight: 800;
    text-decoration: none;
    white-space: nowrap;
  }

  .cta-primary {
    background: var(--accent-gold);
    color: #0B0D12;
  }

  .cta-secondary {
    background: var(--bg-surface);
    color: var(--text-primary);
    border: 1px solid var(--border-default);
  }

  .search-box {
    position: relative;
    display: flex;
    align-items: center;
  }

  .search-icon {
    position: absolute;
    left: 12px;
    color: var(--text-muted);
    pointer-events: none;
  }

  .search-box input {
    width: 100%;
    min-height: 42px;
    padding: 0 36px 0 36px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 0.88rem;
  }

  .search-box input::placeholder {
    color: var(--text-muted);
  }

  .clear-x {
    position: absolute;
    right: 6px;
    width: 30px;
    height: 30px;
    border: none;
    background: transparent;
    color: var(--text-secondary);
    font-size: 1.15rem;
    padding: 0;
  }

  .search-results {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    right: 0;
    z-index: 40;
    background: var(--bg-elevated);
    border: 1px solid var(--border-default);
    border-radius: var(--radius-md);
    padding: 6px;
    display: grid;
    gap: 3px;
    box-shadow: var(--shadow-soft);
  }

  .search-row {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    padding: 6px 8px;
    border: none;
    border-radius: 9px;
    background: transparent;
    color: var(--text-primary);
    text-align: left;
  }

  .search-row:hover {
    background: var(--bg-interactive);
  }

  .search-name {
    flex: 1;
    font-size: 0.86rem;
    font-weight: 700;
  }

  .search-lane {
    font-size: 0.64rem;
    font-weight: 800;
    color: var(--text-muted);
  }

  .search-empty {
    padding: 10px;
    text-align: center;
    font-size: 0.8rem;
    color: var(--text-secondary);
  }

  .block {
    display: grid;
    gap: 10px;
    min-width: 0;
  }

  .block-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .block-head h2 {
    font-size: 0.96rem;
    font-weight: 800;
    letter-spacing: -0.01em;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .block-link {
    font-size: 0.74rem;
    font-weight: 700;
    color: var(--accent-gold);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .carousel-skeleton {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }

  .op-carousel {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    scroll-snap-type: x mandatory;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    margin: 0 -16px;
    padding: 2px 16px 4px;
  }

  .op-carousel::-webkit-scrollbar {
    display: none;
  }

  .op-slide {
    flex: 0 0 100px;
    scroll-snap-align: start;
  }

  .comp-switcher {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 6px;
  }

  .comp-dot {
    min-height: 32px;
    border-radius: 9px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-secondary);
    font-family: var(--font-display);
    font-size: 0.9rem;
    font-weight: 800;
  }

  .comp-dot.active {
    background: var(--accent-gold-bg);
    border-color: var(--border-active);
    color: var(--accent-gold);
  }

  .empty-card {
    padding: 18px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    text-align: center;
    font-size: 0.82rem;
    color: var(--text-secondary);
  }

  .mover-tabs {
    display: inline-flex;
    gap: 2px;
    padding: 2px;
    border-radius: 999px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    flex-shrink: 0;
  }

  .m-tab {
    min-height: 26px;
    padding: 0 8px;
    border: none;
    border-radius: 999px;
    background: transparent;
    color: var(--text-muted);
    font-size: 0.66rem;
    font-weight: 800;
    white-space: nowrap;
  }

  .m-tab.active {
    background: var(--bg-interactive);
    color: var(--text-primary);
  }

  .mover-list {
    display: grid;
    gap: 6px;
  }

  .mover-row {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    padding: 9px 11px;
    border-radius: 12px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    text-align: left;
  }

  .mover-row:hover {
    border-color: var(--border-default);
    background: var(--bg-elevated);
  }

  .m-rank {
    font-family: var(--font-display);
    font-size: 0.92rem;
    font-weight: 800;
    color: var(--text-muted);
    width: 22px;
    flex-shrink: 0;
  }

  .m-rank.top {
    color: var(--accent-gold);
  }

  .m-info {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 1px;
  }

  .m-info strong {
    font-size: 0.84rem;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .m-info span {
    font-size: 0.68rem;
    color: var(--text-secondary);
    font-weight: 600;
  }

  .m-delta {
    font-family: var(--font-display);
    font-size: 1.05rem;
    font-weight: 800;
    min-width: 50px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .m-delta.up {
    color: var(--accent-emerald);
  }
  .m-delta.down {
    color: var(--accent-crimson);
  }
  .m-delta.ban {
    color: var(--accent-gold);
  }

  .quick-pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .quick-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    text-decoration: none;
    min-width: 0;
  }

  .quick-card:hover {
    border-color: var(--border-active);
  }

  .quick-card strong {
    display: block;
    font-size: 0.82rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .quick-card span {
    display: block;
    margin-top: 2px;
    font-size: 0.68rem;
    color: var(--text-secondary);
  }

  .q-arrow {
    color: var(--accent-gold);
    font-weight: 800;
    flex-shrink: 0;
  }

  @media (min-width: 1024px) {
    .home {
      padding: 6px 0 32px;
    }
    .op-carousel {
      margin: 0;
      padding: 2px 0 4px;
    }
    .op-slide {
      flex: 0 0 112px;
    }
  }
</style>
