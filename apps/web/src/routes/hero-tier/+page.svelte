<script lang="ts">
  import { browser } from "$app/environment";
  import { page } from "$app/stores";
  import { onMount } from "svelte";
  import { HeroAvatar, Skeleton } from "@mlbb/ui";
  import HeroBuildPanel from "$lib/components/HeroBuildPanel.svelte";
  import {
    LANES,
    ROLES,
    heroRoles,
    laneLabel,
    roleLabel
  } from "$lib/options";
  import {
    engine,
    communityStatus,
    m7Status,
    mplIdStatus,
    mplPhStatus,
    msc2026Status,
    mplIdS18Status,
    mplPhS18Status,
    mct2026Status,
    type RecommendationEngine,
    type TournamentEngineStatus
  } from "$lib/stores/engine";
  import {
    TOURNAMENT_ENGINE_LIST,
    tournamentEngineStatusTag,
    fetchTierData
  } from "$lib/tournament-engines";
  import {
    deriveHeroInsight,
    priorityChipClass
  } from "$lib/hero-tier-insight";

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
    banRate?: number;
    pickRate?: number;
    matches?: number;
  };

  type NormalizedTierRow = {
    mlid: number;
    normScore: number;
    displayScore: number;
    winRatePct: number | null;
    banRatePct: number | null;
    pickRatePct: number | null;
    matches: number | null;
  };

  type TierData = {
    segment: string;
    rankScope?: string | null;
    computedAt?: string | null;
    tiers: Record<TierKey, RawTierRow[]>;
  };

  export let data: {
    role: string;
    lane: string;
    tier: TierData;
    meta: {
      timeframe?: string;
      statsFetchedAt?: string | null;
      tierComputedAt?: string | null;
      countersComputedAt?: string | null;
    };
    heroes: Hero[];
  };

  const ROLE_ICON_PATHS: Record<string, string> = {
    tank: "/filters/tank.webp",
    fighter: "/filters/fighter.webp",
    assassin: "/filters/assassin.webp",
    mage: "/filters/mage.webp",
    marksman: "/filters/marksman.webp",
    support: "/filters/support.webp"
  };

  const LANE_ICON_PATHS: Record<string, string> = {
    gold: "/filters/gold.webp",
    exp: "/filters/exp.webp",
    mid: "/filters/mid.webp",
    roam: "/filters/roam.webp",
    jungle: "/filters/jungle.webp"
  };

  const TIER_ORDER: TierKey[] = ["SS", "S", "A", "B", "C", "D"];

  const TIER_META: Record<TierKey, { hint: string; accent: string; bg: string }> = {
    SS: { hint: "Meta-defining priority picks & frequent bans", accent: "#c084fc", bg: "rgba(168, 85, 247, 0.18)" },
    S: { hint: "Dominant picks with reliable win pressure", accent: "#fb7185", bg: "rgba(244, 63, 94, 0.18)" },
    A: { hint: "Strong consistent performers across drafts", accent: "#fbbf24", bg: "rgba(245, 158, 11, 0.18)" },
    B: { hint: "Solid balanced options for most lineups", accent: "#38bdf8", bg: "rgba(56, 189, 248, 0.16)" },
    C: { hint: "Situational picks suited to niche drafts", accent: "#60a5fa", bg: "rgba(96, 165, 250, 0.16)" },
    D: { hint: "Needs specific synergy or comfort mastery", accent: "#94a3b8", bg: "rgba(148, 163, 184, 0.15)" }
  };

  function normalizeScore(rawScore: number): number {
    if (!Number.isFinite(rawScore)) return 0;
    return rawScore > 1 ? Math.min(1, rawScore / 100) : Math.max(0, Math.min(1, rawScore));
  }

  function toPercent(value: number | undefined, eng: string): number | null {
    if (value == null || !Number.isFinite(value)) return null;
    const pct =
      eng === "community"
        ? value <= 1
          ? value * 100
          : value
        : eng === "legacy" && value > 0 && value <= 1
          ? value * 100
          : value;
    return Math.max(0, Math.min(100, pct));
  }

  function buildNormalizedMap(
    source: Record<TierKey, RawTierRow[]> | undefined,
    eng: string
  ): Record<TierKey, NormalizedTierRow[]> {
    const result: Record<TierKey, NormalizedTierRow[]> = {
      SS: [],
      S: [],
      A: [],
      B: [],
      C: [],
      D: []
    };

    for (const tier of TIER_ORDER) {
      const rows = source?.[tier] ?? [];
      result[tier] = rows
        .map((row) => {
          const normScore = normalizeScore(row.score);
          return {
            mlid: row.mlid,
            normScore,
            displayScore: Math.round(normScore * 100),
            winRatePct: toPercent(row.winRate, eng),
            banRatePct: toPercent(row.banRate, eng),
            pickRatePct: toPercent(row.pickRate, eng),
            matches: typeof row.matches === "number" && Number.isFinite(row.matches) ? row.matches : null
          };
        })
        .sort((a, b) => b.normScore - a.normScore);
    }

    return result;
  }

  let normalizedTiers: Record<TierKey, NormalizedTierRow[]> = buildNormalizedMap(data.tier?.tiers, "legacy");
  let tierLoading = false;
  let fetchError = "";
  let didMount = false;
  let filterRole = data.role;
  let filterLane = data.lane;
  let filterTier: "" | TierKey = "";
  let searchQuery = "";
  let expandedMlid: number | null = null;
  let showBackToTop = false;
  let activeAbortController: AbortController | null = null;
  let lastFetchedEngine: RecommendationEngine | null = null;
  let appliedHeroParam = "";

  const heroMap = new Map(data.heroes.map((hero) => [hero.mlid, hero]));

  $: heroParam = $page.url.searchParams.get("hero") ?? "";
  $: if (heroParam && heroParam !== appliedHeroParam) {
    appliedHeroParam = heroParam;
    const mlid = Number(heroParam);
    const targetHero = Number.isInteger(mlid) ? heroMap.get(mlid) : undefined;
    if (targetHero) {
      searchQuery = targetHero.name;
      filterRole = "";
      filterLane = "";
      filterTier = "";
      expandedMlid = targetHero.mlid;
    }
  }

  onMount(() => {
    didMount = true;
    const onScroll = () => {
      showBackToTop = window.scrollY > 420;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      activeAbortController?.abort();
    };
  });

  $: statusMap = {
    community: $communityStatus,
    m7: $m7Status,
    mpl_id: $mplIdStatus,
    mpl_ph: $mplPhStatus,
    msc_2026: $msc2026Status,
    mpl_id_s18: $mplIdS18Status,
    mpl_ph_s18: $mplPhS18Status,
    mct_2026: $mct2026Status
  } satisfies Record<RecommendationEngine, TournamentEngineStatus>;

  $: engineChoices = TOURNAMENT_ENGINE_LIST.map((cfg) => {
    const status = statusMap[cfg.id];
    const selectable =
      cfg.id === "community" ||
      status.state === "available" ||
      status.state === "limited";
    const tag = cfg.id === "community" ? "Live" : tournamentEngineStatusTag(status);
    return {
      id: cfg.id,
      shortLabel: cfg.shortLabel,
      label: `${cfg.shortLabel} · ${tag}`,
      selectable
    };
  });

  async function refetchTierForEngine(eng: RecommendationEngine) {
    activeAbortController?.abort();
    const controller = new AbortController();
    activeAbortController = controller;
    tierLoading = true;
    fetchError = "";

    try {
      const payload = await fetchTierData(eng, controller.signal);
      if (controller.signal.aborted) return;
      if (!payload?.items) throw new Error("Failed to load tier data.");

      const rawBuckets: Record<TierKey, RawTierRow[]> = {
        SS: [],
        S: [],
        A: [],
        B: [],
        C: [],
        D: []
      };

      for (const item of payload.items) {
        const tierKey = item.tier as TierKey;
        if (tierKey in rawBuckets) {
          const rawItem = item as unknown as RawTierRow;
          rawBuckets[tierKey].push({
            mlid: rawItem.mlid,
            score: rawItem.score,
            winRate: rawItem.winRate,
            banRate: rawItem.banRate,
            pickRate: rawItem.pickRate,
            matches: rawItem.matches
          });
        }
      }

      normalizedTiers = buildNormalizedMap(rawBuckets, eng);
      if (expandedMlid !== null) {
        const stillPresent = TIER_ORDER.some((tier) =>
          normalizedTiers[tier].some((row) => row.mlid === expandedMlid)
        );
        if (!stillPresent) expandedMlid = null;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      fetchError = "Could not refresh tier list for the selected engine.";
    } finally {
      if (activeAbortController === controller) {
        activeAbortController = null;
        tierLoading = false;
      }
    }
  }

  $: if (browser && didMount && $engine !== lastFetchedEngine) {
    lastFetchedEngine = $engine;
    void refetchTierForEngine($engine);
  }

  $: queryNormalized = searchQuery.trim().toLowerCase();
  $: hasActiveFilter = Boolean(filterRole || filterLane || filterTier || queryNormalized);

  $: baseFilteredByTier = TIER_ORDER.reduce(
    (acc, tier) => {
      acc[tier] = (normalizedTiers[tier] ?? [])
        .map((row) => {
          const hero = heroMap.get(row.mlid);
          if (!hero) return null;
          if (filterRole && !heroRoles(hero).includes(filterRole)) return null;
          if (filterLane && !hero.lanes.includes(filterLane)) return null;
          if (queryNormalized && !hero.name.toLowerCase().includes(queryNormalized)) return null;
          const insight = deriveHeroInsight(hero, row.normScore, tier);
          return {
            ...row,
            hero,
            tier,
            insight
          };
        })
        .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
      return acc;
    },
    {} as Record<
      TierKey,
      Array<
        NormalizedTierRow & {
          hero: Hero;
          tier: TierKey;
          insight: ReturnType<typeof deriveHeroInsight>;
        }
      >
    >
  );

  $: tierCounts = TIER_ORDER.reduce(
    (acc, tier) => {
      acc[tier] = baseFilteredByTier[tier].length;
      return acc;
    },
    {} as Record<TierKey, number>
  );

  $: totalFilteredHeroes = TIER_ORDER.reduce((sum, tier) => sum + tierCounts[tier], 0);

  $: visibleTierSections = TIER_ORDER.filter((tier) => {
    if (filterTier && filterTier !== tier) return false;
    return baseFilteredByTier[tier].length > 0;
  }).map((tier) => ({
    tier,
    meta: TIER_META[tier],
    items: baseFilteredByTier[tier]
  }));

  function syncUrlFilters() {
    if (!browser) return;
    const next = new URLSearchParams(window.location.search);
    if (filterRole) next.set("role", filterRole);
    else next.delete("role");
    if (filterLane) next.set("lane", filterLane);
    else next.delete("lane");
    if (!searchQuery.trim()) next.delete("hero");
    const qs = next.toString();
    const targetUrl = qs ? `/hero-tier?${qs}` : "/hero-tier";
    window.history.replaceState(null, "", targetUrl);
  }

  function toggleRole(role: string) {
    filterRole = filterRole === role ? "" : role;
    syncUrlFilters();
  }

  function toggleLane(lane: string) {
    filterLane = filterLane === lane ? "" : lane;
    syncUrlFilters();
  }

  function toggleTierFilter(tier: "" | TierKey) {
    filterTier = filterTier === tier ? "" : tier;
  }

  function resetAllFilters() {
    filterRole = "";
    filterLane = "";
    filterTier = "";
    searchQuery = "";
    syncUrlFilters();
  }

  function toggleCardExpand(mlid: number) {
    expandedMlid = expandedMlid === mlid ? null : mlid;
  }

  function handleEngineSelect(event: Event) {
    const next = (event.currentTarget as HTMLSelectElement).value as RecommendationEngine;
    const option = engineChoices.find((item) => item.id === next);
    if (!option?.selectable || next === $engine) return;
    engine.set(next);
  }

  function scrollToTop() {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
</script>

<section class="hero-tier-root">
  <!-- Mobile Sticky Command Dock (< 1024px) -->
  <div class="mobile-dock">
    <div class="dock-search-row">
      <div class="search-wrap">
        <input
          class="search-input"
          type="search"
          placeholder="Search hero…"
          bind:value={searchQuery}
          autocomplete="off"
          spellcheck="false"
        />
        {#if searchQuery}
          <button
            type="button"
            class="search-clear"
            on:click={() => { searchQuery = ""; syncUrlFilters(); }}
            aria-label="Clear search"
          >
            ✕
          </button>
        {/if}
      </div>

      <label class="engine-select-wrap">
        <span class="sr-only">Data engine</span>
        <select class="engine-select" value={$engine} on:change={handleEngineSelect}>
          {#each engineChoices as choice}
            <option value={choice.id} disabled={!choice.selectable}>
              {choice.label}
            </option>
          {/each}
        </select>
      </label>
    </div>

    <div class="tier-pills" role="group" aria-label="Filter by Tier">
      <button
        type="button"
        class="tier-pill"
        class:active={filterTier === ""}
        on:click={() => (filterTier = "")}
      >
        All <span>{totalFilteredHeroes}</span>
      </button>
      {#each TIER_ORDER as tier}
        {#if tierCounts[tier] > 0}
          <button
            type="button"
            class="tier-pill"
            class:active={filterTier === tier}
            style={`--tier-accent:${TIER_META[tier].accent};--tier-bg:${TIER_META[tier].bg}`}
            on:click={() => toggleTierFilter(tier)}
          >
            <strong>{tier}</strong>
            <span>{tierCounts[tier]}</span>
          </button>
        {/if}
      {/each}
    </div>

    <div class="filter-row">
      <div class="filter-strip" aria-label="Filter by lane and role">
        {#each LANES as lane}
          <button
            type="button"
            class="filter-chip"
            class:selected={filterLane === lane}
            on:click={() => toggleLane(lane)}
            aria-pressed={filterLane === lane}
          >
            <img src={LANE_ICON_PATHS[lane]} alt="" loading="lazy" />
            <span>{lane.toUpperCase()}</span>
          </button>
        {/each}
        <span class="filter-divider" aria-hidden="true"></span>
        {#each ROLES as role}
          <button
            type="button"
            class="filter-chip"
            class:selected={filterRole === role}
            on:click={() => toggleRole(role)}
            aria-pressed={filterRole === role}
          >
            <img src={ROLE_ICON_PATHS[role]} alt="" loading="lazy" />
            <span>{roleLabel(role)}</span>
          </button>
        {/each}
      </div>

      {#if hasActiveFilter}
        <button type="button" class="reset-btn" on:click={resetAllFilters}>
          Reset
        </button>
      {/if}
    </div>
  </div>

  <!-- Desktop Header & Controls (>= 1024px) -->
  <header class="desktop-head">
    <div class="desktop-title-row">
      <div>
        <h1 class="page-title hero-title">Draft Arena Tier</h1>
        <p class="head-sub">Live meta hierarchy ranked by tier score, win rate, and draft priority.</p>
      </div>
      <div class="desktop-actions">
        <div class="search-wrap desktop-search-wrap">
          <input
            class="search-input"
            type="search"
            placeholder="Search hero…"
            bind:value={searchQuery}
            autocomplete="off"
            spellcheck="false"
          />
          {#if searchQuery}
            <button
              type="button"
              class="search-clear"
              on:click={() => { searchQuery = ""; syncUrlFilters(); }}
              aria-label="Clear search"
            >
              ✕
            </button>
          {/if}
        </div>

        <label class="engine-select-wrap">
          <span class="sr-only">Data engine</span>
          <select class="engine-select" value={$engine} on:change={handleEngineSelect}>
            {#each engineChoices as choice}
              <option value={choice.id} disabled={!choice.selectable}>
                {choice.label}
              </option>
            {/each}
          </select>
        </label>

        {#if hasActiveFilter}
          <button type="button" class="reset-btn" on:click={resetAllFilters}>
            Reset
          </button>
        {/if}
      </div>
    </div>

    <div class="desktop-filter-bars">
      <div class="tier-pills" role="group" aria-label="Filter by Tier">
        <button
          type="button"
          class="tier-pill"
          class:active={filterTier === ""}
          on:click={() => (filterTier = "")}
        >
          All <span>{totalFilteredHeroes}</span>
        </button>
        {#each TIER_ORDER as tier}
          {#if tierCounts[tier] > 0}
            <button
              type="button"
              class="tier-pill"
              class:active={filterTier === tier}
              style={`--tier-accent:${TIER_META[tier].accent};--tier-bg:${TIER_META[tier].bg}`}
              on:click={() => toggleTierFilter(tier)}
            >
              <strong>{tier}</strong>
              <span>{tierCounts[tier]}</span>
            </button>
          {/if}
        {/each}
      </div>

      <div class="filter-strip" aria-label="Filter by lane and role">
        {#each LANES as lane}
          <button
            type="button"
            class="filter-chip"
            class:selected={filterLane === lane}
            on:click={() => toggleLane(lane)}
            aria-pressed={filterLane === lane}
          >
            <img src={LANE_ICON_PATHS[lane]} alt="" loading="lazy" />
            <span>{laneLabel(lane)}</span>
          </button>
        {/each}
        <span class="filter-divider" aria-hidden="true"></span>
        {#each ROLES as role}
          <button
            type="button"
            class="filter-chip"
            class:selected={filterRole === role}
            on:click={() => toggleRole(role)}
            aria-pressed={filterRole === role}
          >
            <img src={ROLE_ICON_PATHS[role]} alt="" loading="lazy" />
            <span>{roleLabel(role)}</span>
          </button>
        {/each}
      </div>
    </div>
  </header>

  {#if fetchError}
    <p class="error-banner" role="alert">{fetchError}</p>
  {/if}

  {#if tierLoading}
    <div class="skeleton-stack">
      <Skeleton height="108px" />
      <Skeleton height="108px" />
      <Skeleton height="108px" />
      <Skeleton height="108px" />
    </div>
  {:else if visibleTierSections.length === 0}
    <div class="empty-state">
      <p>No heroes match the active tier, role, or lane filter.</p>
      <button type="button" class="empty-reset-btn" on:click={resetAllFilters}>
        Reset all filters
      </button>
    </div>
  {:else}
    <div class="tier-stack">
      {#each visibleTierSections as section (section.tier)}
        <section class="tier-section" aria-label={`Tier ${section.tier}`}>
          <div class="tier-section-head">
            <div class="tier-section-title">
              <span
                class="tier-section-badge"
                style={`color:${section.meta.accent};background:${section.meta.bg};border-color:${section.meta.accent}`}
              >
                {section.tier}
              </span>
              <span class="tier-section-hint">{section.meta.hint}</span>
            </div>
            <span class="tier-section-count">{section.items.length}</span>
          </div>

          <div class="tier-cards">
            {#each section.items as item, index (item.mlid)}
              {@const isExpanded = expandedMlid === item.mlid}
              {@const priorityMod = priorityChipClass(item.insight.priority).replace("ht-badge--", "")}
              <article class="tier-card" class:expanded={isExpanded}>
                <button
                  type="button"
                  class="tier-card-trigger"
                  aria-expanded={isExpanded}
                  on:click={() => toggleCardExpand(item.mlid)}
                >
                  <div class="card-main">
                    <div class="card-identity">
                      <span class="rank-badge" class:rank-top={index === 0 && (section.tier === "SS" || section.tier === "S")}>
                        #{index + 1}
                      </span>
                      <div class="avatar-wrap">
                        <HeroAvatar name={item.hero.name} imageKey={item.hero.imageKey} size={48} />
                        <span class="role-dot" title={roleLabel(item.hero.rolePrimary)}>
                          <img src={ROLE_ICON_PATHS[item.hero.rolePrimary]} alt="" />
                        </span>
                      </div>
                      <div class="hero-meta">
                        <strong>{item.hero.name}</strong>
                        <p class="hero-sub">
                          {roleLabel(item.hero.rolePrimary)}{#if item.hero.roleSecondary}/{roleLabel(item.hero.roleSecondary)}{/if}
                          · {item.hero.lanes.map((lane) => lane.toUpperCase()).join(" / ")}
                        </p>
                      </div>
                    </div>

                    <div class="card-metrics">
                      <span class="score-pill">{item.displayScore}</span>
                      <span class={`priority-pill priority-pill--${priorityMod}`}>
                        {item.insight.priority}
                      </span>
                      <span
                        class="card-tier-pill"
                        style={`color:${section.meta.accent};background:${section.meta.bg};border-color:${section.meta.accent}`}
                      >
                        {section.tier}
                      </span>
                    </div>
                  </div>

                  <div class="power-track" aria-hidden="true">
                    <div
                      class="power-fill"
                      style={`width:${item.displayScore}%;background:${section.meta.accent}`}
                    ></div>
                  </div>

                  <div class="telemetry-row">
                    <div class="telemetry-stats">
                      {#if item.winRatePct !== null}
                        <span>WR <strong>{item.winRatePct.toFixed(1)}%</strong></span>
                      {/if}
                      {#if item.banRatePct !== null}
                        <span>Ban <strong>{item.banRatePct.toFixed(1)}%</strong></span>
                      {/if}
                      {#if item.pickRatePct !== null}
                        <span>Pick <strong>{item.pickRatePct.toFixed(1)}%</strong></span>
                      {/if}
                      {#if item.winRatePct === null && item.banRatePct === null && item.pickRatePct === null}
                        <span>Meta index <strong>{item.displayScore}/100</strong></span>
                      {/if}
                    </div>
                    <span class="chevron" aria-hidden="true">{isExpanded ? "▲" : "▼"}</span>
                  </div>
                </button>

                {#if isExpanded}
                  <div class="tier-drawer">
                    <div class="drawer-badges">
                      <span class={`priority-pill priority-pill--${priorityMod}`}>
                        {item.insight.priority}
                      </span>
                      <span class="meta-chip">Risk: {item.insight.risk}</span>
                      <span class="meta-chip">Spike: {item.insight.spike}</span>
                      {#if item.matches !== null && item.matches > 0}
                        <span class="meta-chip">{item.matches} matches</span>
                      {/if}
                    </div>

                    <ul class="drawer-reasons">
                      {#each item.insight.reasons.slice(0, 2) as reason}
                        <li>{reason}</li>
                      {/each}
                    </ul>

                    <div class="drawer-matchups">
                      <div>
                        <small>Strong vs</small>
                        <p>{item.insight.strongVs}</p>
                      </div>
                      <div>
                        <small>Weak vs</small>
                        <p>{item.insight.weakVs}</p>
                      </div>
                      <div>
                        <small>Synergy</small>
                        <p>{item.insight.synergy}</p>
                      </div>
                    </div>

                    <HeroBuildPanel mlid={item.mlid} heroName={item.hero.name} />

                    <div class="drawer-actions">
                      <a class="drawer-link" href={`/hero-statistics?hero=${item.mlid}`}>Stats</a>
                      <a class="drawer-link" href={`/counter-pick?hero=${item.mlid}`}>Counter →</a>
                      <a class="drawer-link drawer-link--accent" href={`/draft-master?hero=${item.mlid}`}>Draft Room →</a>
                    </div>
                  </div>
                {/if}
              </article>
            {/each}
          </div>
        </section>
      {/each}
    </div>
  {/if}

  {#if showBackToTop}
    <button type="button" class="back-to-top" on:click={scrollToTop} aria-label="Scroll back to top">
      ↑ Top
    </button>
  {/if}
</section>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  /* Mobile-first doom-scroll layout: single window scroll, zero horizontal overflow */
  .hero-tier-root {
    display: block;
    width: 100%;
    max-width: 100%;
    padding-bottom: 84px;
  }

  .desktop-head {
    display: none;
  }

  .mobile-dock {
    position: sticky;
    top: 57px;
    z-index: 30;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    width: 100%;
    max-width: 100%;
    padding: 8px 0 10px;
    margin: 0 0 10px;
    background: rgba(2, 7, 18, 0.94);
    backdrop-filter: blur(10px);
    border-bottom: 1px solid rgba(0, 229, 255, 0.2);
  }

  .dock-search-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    width: 100%;
  }

  .search-wrap {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  .search-input {
    width: 100%;
    min-height: 44px;
    border: 1px solid rgba(0, 229, 255, 0.26);
    border-radius: 12px;
    background: var(--p-navy);
    color: var(--p-text);
    padding: 10px 36px 10px 13px;
    font-size: 16px;
    outline: none;
  }

  .search-input::placeholder {
    color: var(--muted);
  }

  .search-input:focus {
    border-color: var(--p-cyan);
    box-shadow: 0 0 0 3px rgba(0, 229, 255, 0.14);
  }

  .search-input::-webkit-search-cancel-button {
    display: none;
  }

  .search-clear {
    position: absolute;
    right: 6px;
    top: 50%;
    transform: translateY(-50%);
    min-width: 34px;
    min-height: 34px;
    border: none;
    background: transparent;
    color: var(--muted);
    font-size: 0.85rem;
    padding: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .engine-select-wrap {
    flex-shrink: 0;
  }

  .engine-select {
    min-height: 44px;
    max-width: 112px;
    border-radius: 11px;
    border: 1px solid rgba(0, 229, 255, 0.3);
    background: var(--p-navy);
    color: var(--p-text);
    font-size: 0.74rem;
    font-weight: 600;
    padding: 6px 8px;
  }

  .tier-pills {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    min-width: 0;
    width: 100%;
    scrollbar-width: none;
  }

  .tier-pills::-webkit-scrollbar {
    display: none;
  }

  .tier-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 36px;
    padding: 5px 10px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.2);
    background: rgba(6, 23, 46, 0.82);
    color: var(--muted);
    font-size: 0.74rem;
    font-weight: 700;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .tier-pill strong {
    color: var(--tier-accent, var(--p-text));
  }

  .tier-pill.active {
    border-color: var(--tier-accent, var(--p-cyan));
    background: var(--tier-bg, rgba(0, 123, 255, 0.28));
    color: var(--p-text);
  }

  .filter-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    width: 100%;
  }

  .filter-strip {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    flex: 1;
    min-width: 0;
    scrollbar-width: none;
  }

  .filter-strip::-webkit-scrollbar {
    display: none;
  }

  .filter-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 38px;
    padding: 5px 10px;
    border-radius: 10px;
    border: 1px solid rgba(0, 229, 255, 0.18);
    background: rgba(6, 23, 46, 0.76);
    color: #c7def5;
    font-size: 0.72rem;
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .filter-chip img {
    width: 16px;
    height: 16px;
    object-fit: contain;
  }

  .filter-chip.selected {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.3);
    color: var(--p-text);
    box-shadow: inset 0 0 0 1px rgba(0, 229, 255, 0.3);
  }

  .filter-divider {
    width: 1px;
    height: 20px;
    background: rgba(0, 229, 255, 0.24);
    flex-shrink: 0;
  }

  .reset-btn {
    min-height: 38px;
    padding: 6px 11px;
    border-radius: 10px;
    border: 1px solid rgba(0, 229, 255, 0.32);
    background: rgba(6, 23, 46, 0.9);
    color: var(--p-ice);
    font-size: 0.74rem;
    font-weight: 700;
    flex-shrink: 0;
  }

  .error-banner {
    margin: 0 0 12px;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px solid rgba(255, 130, 130, 0.35);
    background: rgba(120, 32, 44, 0.35);
    color: #ffc2c2;
    font-size: 0.84rem;
  }

  .skeleton-stack {
    display: grid;
    gap: 10px;
  }

  .empty-state {
    border: 1px dashed rgba(0, 229, 255, 0.24);
    border-radius: 16px;
    padding: 28px 16px;
    color: #a9cbe8;
    text-align: center;
    display: grid;
    gap: 12px;
    justify-items: center;
    font-weight: 600;
  }

  .empty-reset-btn {
    min-height: 44px;
    padding: 8px 16px;
    border-radius: 11px;
    border: 1px solid rgba(0, 229, 255, 0.4);
    background: rgba(0, 123, 255, 0.25);
    color: var(--p-text);
    font-size: 0.82rem;
    font-weight: 700;
  }

  .tier-stack {
    display: grid;
    gap: 18px;
  }

  .tier-section {
    display: grid;
    gap: 10px;
    min-width: 0;
  }

  .tier-section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 2px 2px 0;
  }

  .tier-section-title {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .tier-section-badge {
    border: 1px solid;
    border-radius: 9px;
    padding: 3px 9px;
    font-size: 0.84rem;
    font-weight: 800;
    letter-spacing: 0.03em;
    flex-shrink: 0;
  }

  .tier-section-hint {
    font-size: 0.78rem;
    color: var(--muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tier-section-count {
    font-size: 0.74rem;
    font-weight: 700;
    color: #b7daf5;
    padding: 3px 9px;
    border-radius: 999px;
    background: rgba(6, 23, 46, 0.82);
    border: 1px solid rgba(0, 229, 255, 0.2);
    flex-shrink: 0;
  }

  .tier-cards {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 9px;
  }

  .tier-card {
    border: 1px solid rgba(0, 229, 255, 0.18);
    border-radius: 16px;
    background: rgba(6, 23, 46, 0.82);
    overflow: hidden;
    transition: border-color 160ms ease, background 160ms ease;
  }

  .tier-card.expanded {
    border-color: rgba(90, 247, 255, 0.55);
    background: rgba(6, 23, 46, 0.96);
  }

  .tier-card-trigger {
    width: 100%;
    border: none;
    background: transparent;
    color: inherit;
    padding: 12px;
    text-align: left;
    display: grid;
    gap: 8px;
    border-radius: 0;
  }

  .tier-card-trigger:focus {
    box-shadow: none;
  }

  .card-main {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .card-identity {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }

  .rank-badge {
    font-size: 0.72rem;
    font-weight: 800;
    color: var(--muted);
    min-width: 22px;
    text-align: center;
    flex-shrink: 0;
  }

  .rank-badge.rank-top {
    color: var(--p-cyan);
  }

  .avatar-wrap {
    position: relative;
    display: inline-flex;
    flex-shrink: 0;
  }

  .role-dot {
    position: absolute;
    right: -3px;
    bottom: -3px;
    width: 18px;
    height: 18px;
    border-radius: 999px;
    background: var(--p-bg);
    border: 1px solid rgba(0, 229, 255, 0.45);
    display: grid;
    place-items: center;
    padding: 2px;
  }

  .role-dot img {
    width: 11px;
    height: 11px;
    object-fit: contain;
  }

  .hero-meta {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .hero-meta strong {
    font-size: 0.98rem;
    font-weight: 700;
    color: var(--p-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .hero-sub {
    font-size: 0.74rem;
    color: #9ec8e6;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .card-metrics {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }

  .score-pill {
    border-radius: 999px;
    padding: 4px 8px;
    font-size: 0.76rem;
    font-weight: 800;
    border: 1px solid rgba(0, 229, 255, 0.32);
    background: rgba(0, 71, 199, 0.3);
    color: var(--p-ice);
    white-space: nowrap;
  }

  .priority-pill {
    font-size: 0.65rem;
    font-weight: 700;
    border-radius: 999px;
    padding: 3px 7px;
    white-space: nowrap;
    border: 1px solid transparent;
  }

  .card-main .priority-pill {
    display: none;
  }

  .priority-pill--first {
    border-color: rgba(250, 204, 21, 0.48);
    background: rgba(78, 53, 0, 0.55);
    color: #fde68a;
  }

  .priority-pill--safe {
    border-color: rgba(74, 222, 128, 0.4);
    background: rgba(6, 50, 25, 0.55);
    color: #86efac;
  }

  .priority-pill--counter {
    border-color: rgba(251, 146, 60, 0.42);
    background: rgba(60, 20, 0, 0.55);
    color: #fdba74;
  }

  .priority-pill--situational {
    border-color: rgba(148, 163, 184, 0.35);
    background: rgba(30, 41, 59, 0.6);
    color: #cbd5e1;
  }

  .card-tier-pill {
    border: 1px solid;
    border-radius: 8px;
    padding: 3px 7px;
    font-size: 0.72rem;
    font-weight: 800;
    white-space: nowrap;
  }

  .power-track {
    width: 100%;
    height: 4px;
    border-radius: 999px;
    background: rgba(2, 7, 18, 0.8);
    overflow: hidden;
  }

  .power-fill {
    height: 100%;
    border-radius: 999px;
  }

  .telemetry-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .telemetry-stats {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 10px;
    font-size: 0.74rem;
    color: var(--muted);
  }

  .telemetry-stats strong {
    color: var(--p-text);
    font-weight: 700;
  }

  .chevron {
    font-size: 0.62rem;
    color: var(--muted);
    flex-shrink: 0;
  }

  .tier-drawer {
    border-top: 1px solid rgba(0, 229, 255, 0.16);
    background: rgba(2, 7, 18, 0.58);
    padding: 12px;
    display: grid;
    gap: 10px;
  }

  .drawer-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .meta-chip {
    font-size: 0.68rem;
    font-weight: 600;
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.22);
    background: rgba(6, 23, 46, 0.85);
    color: #cbe4f9;
  }

  .drawer-reasons {
    margin: 0;
    padding-left: 16px;
    display: grid;
    gap: 4px;
    color: #d6eafc;
    font-size: 0.77rem;
    line-height: 1.38;
  }

  .drawer-matchups {
    display: grid;
    gap: 6px;
    padding: 8px 10px;
    border-radius: 10px;
    background: rgba(6, 23, 46, 0.72);
    border: 1px solid rgba(0, 229, 255, 0.14);
  }

  .drawer-matchups small {
    display: block;
    font-size: 0.66rem;
    font-weight: 700;
    color: var(--muted);
  }

  .drawer-matchups p {
    font-size: 0.75rem;
    color: var(--p-text);
    line-height: 1.3;
  }

  .drawer-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 7px;
  }

  .drawer-link {
    min-height: 36px;
    padding: 6px 11px;
    border-radius: 9px;
    border: 1px solid rgba(0, 229, 255, 0.28);
    background: rgba(6, 23, 46, 0.85);
    color: #cfe6fb;
    font-size: 0.74rem;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
  }

  .drawer-link--accent {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.26);
    color: var(--p-ice);
  }

  .back-to-top {
    position: fixed;
    right: 14px;
    bottom: calc(70px + env(safe-area-inset-bottom));
    z-index: 40;
    min-height: 40px;
    padding: 8px 13px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.45);
    background: rgba(6, 23, 46, 0.95);
    color: var(--p-ice);
    font-size: 0.76rem;
    font-weight: 700;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
  }

  @media (min-width: 560px) {
    .card-main .priority-pill {
      display: inline-flex;
    }
  }

  /* Desktop layout (>= 1024px) */
  @media (min-width: 1024px) {
    .hero-tier-root {
      border: 1px solid rgba(0, 229, 255, 0.2);
      border-radius: 24px;
      padding: 20px;
      background: rgba(6, 23, 46, 0.48);
      box-shadow: 0 18px 40px rgba(0, 0, 0, 0.3);
    }

    .mobile-dock,
    .back-to-top {
      display: none;
    }

    .desktop-head {
      display: grid;
      gap: 14px;
      margin-bottom: 18px;
      padding-bottom: 14px;
      border-bottom: 1px solid rgba(0, 229, 255, 0.16);
    }

    .desktop-title-row {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 16px;
    }

    .hero-title {
      margin-bottom: 4px;
      line-height: 1.06;
    }

    .head-sub {
      color: var(--muted);
      font-size: 0.88rem;
    }

    .desktop-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .desktop-search-wrap {
      width: 220px;
    }

    .search-input {
      font-size: 0.86rem;
      min-height: 40px;
      padding: 8px 34px 8px 12px;
    }

    .engine-select {
      max-width: none;
      min-height: 40px;
      font-size: 0.82rem;
      padding: 7px 12px;
    }

    .desktop-filter-bars {
      display: grid;
      gap: 10px;
    }

    .tier-cards {
      grid-template-columns: repeat(auto-fill, minmax(310px, 1fr));
      gap: 12px;
      align-items: start;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .tier-card {
      transition: none;
    }
  }
</style>
