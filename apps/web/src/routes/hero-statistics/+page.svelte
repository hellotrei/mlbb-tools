<script lang="ts">
  import { browser } from "$app/environment";
  import { page } from "$app/stores";
  import { onMount } from "svelte";
  import { HeroAvatar, Skeleton } from "@mlbb/ui";
  import HeroBuildPanel from "$lib/components/HeroBuildPanel.svelte";
  import { LANES, ROLES, heroRoles, laneLabel, roleLabel, type HeroLite } from "$lib/options";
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
    fetchStatsData
  } from "$lib/tournament-engines";
  import {
    getHeroInsight,
    getDraftUsage,
    getInsightReason,
    type InsightKey,
    type InsightLabel,
    type DraftUsageLabel
  } from "$lib/hero-stats-insight";

  type StatRow = {
    mlid: number;
    name: string;
    imageKey: string;
    rolePrimary: string;
    roleSecondary?: string | null;
    lanes: string[];
    specialities?: string[];
    winRate: number;
    pickRate: number;
    banRate: number;
    appearance: number | null;
  };

  type EnrichedRow = StatRow & {
    readonly insight: InsightLabel;
    readonly usage: DraftUsageLabel;
    readonly reason: string;
  };

  type StatsPayload = {
    items: StatRow[];
    page: number;
    limit: number;
    total: number;
    lastUpdated: string | null;
  };

  type SortKey = "win_rate" | "pick_rate" | "ban_rate";

  export let data: {
    filters: {
      timeframe: string;
      role: string;
      lane: string;
      speciality: string;
      sort: string;
      order: string;
      page: string;
      limit: string;
      search: string;
    };
    stats: StatsPayload;
    heroes: HeroLite[];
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

  const INSIGHT_ORDER: InsightKey[] = [
    "hidden_op",
    "meta_priority",
    "safe_pick",
    "risky_meta",
    "niche_pick",
    "avoid"
  ];

  const SORT_OPTIONS: Array<{ key: SortKey; label: string }> = [
    { key: "win_rate", label: "WR" },
    { key: "pick_rate", label: "Pick" },
    { key: "ban_rate", label: "Ban" }
  ];

  function toPercent(value: unknown, eng: string): number {
    const num = Number(value ?? 0);
    if (!Number.isFinite(num)) return 0;
    if (eng === "community") {
      return Math.max(0, Math.min(100, num <= 1 ? num * 100 : num));
    }
    return Math.max(0, Math.min(100, num));
  }

  function normalizeSsrRows(items: StatRow[]): StatRow[] {
    return (items ?? []).map((row) => ({
      ...row,
      winRate: toPercent(row.winRate, "legacy"),
      pickRate: toPercent(row.pickRate, "legacy"),
      banRate: toPercent(row.banRate, "legacy"),
      appearance: typeof row.appearance === "number" && Number.isFinite(row.appearance) ? row.appearance : null
    }));
  }

  let statsItems: StatRow[] = normalizeSsrRows(data.stats?.items ?? []);
  let statsLoading = false;
  let fetchError = "";
  let didMount = false;
  let filterRole = data.filters.role;
  let filterLane = data.filters.lane;
  let filterInsight: "" | InsightKey = "";
  let filterSort: SortKey =
    data.filters.sort === "pick_rate" || data.filters.sort === "ban_rate"
      ? data.filters.sort
      : "win_rate";
  let filterOrder: "desc" | "asc" = data.filters.order === "asc" ? "asc" : "desc";
  let searchQuery = data.filters.search ?? "";
  let expandedMlid: number | null = null;
  let showBackToTop = false;
  let activeAbortController: AbortController | null = null;
  let lastFetchedEngine: RecommendationEngine | null = null;
  let appliedHeroParam = "";

  const heroLookup = new Map(data.heroes.map((h) => [h.mlid, h]));

  $: heroParam = $page.url.searchParams.get("hero") ?? "";
  $: if (heroParam && heroParam !== appliedHeroParam) {
    appliedHeroParam = heroParam;
    const mlid = Number(heroParam);
    const targetHero = Number.isInteger(mlid) ? heroLookup.get(mlid) : undefined;
    if (targetHero) {
      searchQuery = targetHero.name;
      filterRole = "";
      filterLane = "";
      filterInsight = "";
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

  async function refetchStatsForEngine(eng: RecommendationEngine) {
    activeAbortController?.abort();
    const controller = new AbortController();
    activeAbortController = controller;
    statsLoading = true;
    fetchError = "";

    try {
      const payload = await fetchStatsData(eng, controller.signal);
      if (controller.signal.aborted) return;
      if (!payload?.items) throw new Error("Failed to load stats data.");

      statsItems = payload.items.map((item) => {
        const mlid = Number(item.mlid);
        const hero = heroLookup.get(mlid);
        const matchCount = Number(item.matchCount ?? 0);
        const picks = Number(item.picks ?? 0);
        const bans = Number(item.bans ?? 0);
        const appearance = matchCount > 0 ? matchCount : picks + bans > 0 ? picks + bans : null;

        return {
          mlid,
          name: hero?.name ?? String(mlid),
          imageKey: hero?.imageKey ?? "",
          rolePrimary: hero?.rolePrimary ?? "",
          roleSecondary: hero?.roleSecondary ?? null,
          lanes: hero?.lanes ?? [],
          specialities: hero?.specialities ?? [],
          winRate: toPercent(item.winRate, eng),
          pickRate: toPercent(item.pickRate, eng),
          banRate: toPercent(item.banRate, eng),
          appearance
        };
      });
      if (expandedMlid !== null && !statsItems.some((item) => item.mlid === expandedMlid)) {
        expandedMlid = null;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      fetchError = "Could not refresh statistics for the selected engine.";
    } finally {
      if (activeAbortController === controller) {
        activeAbortController = null;
        statsLoading = false;
      }
    }
  }

  $: if (browser && didMount && $engine !== lastFetchedEngine) {
    lastFetchedEngine = $engine;
    void refetchStatsForEngine($engine);
  }

  $: queryNormalized = searchQuery.trim().toLowerCase();
  $: hasActiveFilter = Boolean(filterRole || filterLane || filterInsight || queryNormalized);

  $: allEnriched = statsItems.map((row) => ({
    ...row,
    insight: getHeroInsight(row),
    usage: getDraftUsage(row),
    reason: getInsightReason(row)
  })) satisfies EnrichedRow[];

  $: baseFiltered = allEnriched.filter((row) => {
    if (filterRole) {
      const roles = heroRoles({
        mlid: row.mlid,
        name: row.name,
        rolePrimary: row.rolePrimary,
        roleSecondary: row.roleSecondary,
        lanes: row.lanes,
        specialities: row.specialities,
        imageKey: row.imageKey
      });
      if (!roles.includes(filterRole)) return false;
    }
    if (filterLane && !row.lanes.includes(filterLane)) return false;
    if (queryNormalized && !row.name.toLowerCase().includes(queryNormalized)) return false;
    return true;
  });

  $: insightOptions = INSIGHT_ORDER.map((key) => {
    const matches = baseFiltered.filter((row) => row.insight.key === key);
    if (matches.length === 0) return null;
    return {
      ...matches[0].insight,
      count: matches.length
    };
  }).filter((entry): entry is InsightLabel & { count: number } => Boolean(entry));

  $: visibleRows = (() => {
    const filtered = filterInsight
      ? baseFiltered.filter((row) => row.insight.key === filterInsight)
      : baseFiltered;
    const dir = filterOrder === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (filterSort === "pick_rate") return dir * (a.pickRate - b.pickRate);
      if (filterSort === "ban_rate") return dir * (a.banRate - b.banRate);
      return dir * (a.winRate - b.winRate);
    });
  })();

  function syncUrlFilters() {
    if (!browser) return;
    const next = new URLSearchParams(window.location.search);
    if (filterRole) next.set("role", filterRole);
    else next.delete("role");
    if (filterLane) next.set("lane", filterLane);
    else next.delete("lane");
    next.set("sort", filterSort);
    next.set("order", filterOrder);
    if (!searchQuery.trim()) next.delete("hero");
    const qs = next.toString();
    window.history.replaceState(null, "", qs ? `/hero-statistics?${qs}` : "/hero-statistics");
  }

  function toggleRole(role: string) {
    filterRole = filterRole === role ? "" : role;
    syncUrlFilters();
  }

  function toggleLane(lane: string) {
    filterLane = filterLane === lane ? "" : lane;
    syncUrlFilters();
  }

  function toggleInsight(key: "" | InsightKey) {
    filterInsight = filterInsight === key ? "" : key;
  }

  function setSort(sort: SortKey) {
    if (filterSort === sort) {
      filterOrder = filterOrder === "desc" ? "asc" : "desc";
    } else {
      filterSort = sort;
      filterOrder = "desc";
    }
    syncUrlFilters();
  }

  function resetAllFilters() {
    filterRole = "";
    filterLane = "";
    filterInsight = "";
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

  function metricHint(type: "win" | "pick" | "ban", value: number) {
    if (type === "win") return value >= 53 ? "High" : value >= 49 ? "Stable" : "Low";
    if (type === "pick") return value >= 9 ? "Popular" : value >= 3 ? "Steady" : "Rare";
    return value >= 8 ? "High Ban" : value >= 3 ? "Moderate" : "Low Ban";
  }
</script>

<section class="stats-root">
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

    <div class="dock-sort-insight-row">
      <div class="sort-insight-strip" role="group" aria-label="Sort and filter by insight">
        {#each SORT_OPTIONS as opt}
          <button
            type="button"
            class="sort-chip"
            class:active={filterSort === opt.key}
            on:click={() => setSort(opt.key)}
          >
            <span>{opt.label}</span>
            <span class="sort-dir">{filterSort === opt.key ? (filterOrder === "desc" ? "↓" : "↑") : "↓"}</span>
          </button>
        {/each}

        <span class="filter-divider" aria-hidden="true"></span>

        <button
          type="button"
          class="insight-pill"
          class:active={filterInsight === ""}
          on:click={() => (filterInsight = "")}
        >
          All <span>{baseFiltered.length}</span>
        </button>

        {#each insightOptions as opt (opt.key)}
          <button
            type="button"
            class="insight-pill {opt.cssClass}"
            class:active={filterInsight === opt.key}
            on:click={() => toggleInsight(opt.key)}
          >
            <img src={opt.emoji} alt="" class="ins-icon" loading="lazy" />
            <span>{opt.label}</span>
            <span class="ins-count">{opt.count}</span>
          </button>
        {/each}
      </div>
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
        <h1 class="page-title stats-title">Draft Arena Stats</h1>
        <p class="head-sub">Win rate, pick rate, and ban pressure decoded into actionable draft insights.</p>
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
      <div class="sort-insight-strip" role="group" aria-label="Sort and filter by insight">
        {#each SORT_OPTIONS as opt}
          <button
            type="button"
            class="sort-chip"
            class:active={filterSort === opt.key}
            on:click={() => setSort(opt.key)}
          >
            <span>{opt.label}</span>
            <span class="sort-dir">{filterSort === opt.key ? (filterOrder === "desc" ? "↓" : "↑") : "↓"}</span>
          </button>
        {/each}

        <span class="filter-divider" aria-hidden="true"></span>

        <button
          type="button"
          class="insight-pill"
          class:active={filterInsight === ""}
          on:click={() => (filterInsight = "")}
        >
          All <span>{baseFiltered.length}</span>
        </button>

        {#each insightOptions as opt (opt.key)}
          <button
            type="button"
            class="insight-pill {opt.cssClass}"
            class:active={filterInsight === opt.key}
            on:click={() => toggleInsight(opt.key)}
          >
            <img src={opt.emoji} alt="" class="ins-icon" loading="lazy" />
            <span>{opt.label}</span>
            <span class="ins-count">{opt.count}</span>
          </button>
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

  {#if statsLoading}
    <div class="skeleton-stack">
      <Skeleton height="124px" />
      <Skeleton height="124px" />
      <Skeleton height="124px" />
      <Skeleton height="124px" />
    </div>
  {:else if visibleRows.length === 0}
    <div class="empty-state">
      <p>No hero statistics match the active filters.</p>
      <button type="button" class="empty-reset-btn" on:click={resetAllFilters}>
        Reset all filters
      </button>
    </div>
  {:else}
    <div class="stats-feed">
      {#each visibleRows as row, index (row.mlid)}
        {@const isExpanded = expandedMlid === row.mlid}
        {@const isTopThree = index < 3}
        <article class="stat-card" class:expanded={isExpanded}>
          <button
            type="button"
            class="stat-card-trigger"
            aria-expanded={isExpanded}
            on:click={() => toggleCardExpand(row.mlid)}
          >
            <div class="card-main">
              <div class="card-identity">
                <span class="rank-badge" class:rank-top={isTopThree}>#{index + 1}</span>
                <div class="avatar-wrap">
                  <HeroAvatar name={row.name} imageKey={row.imageKey} size={48} />
                  {#if row.rolePrimary && ROLE_ICON_PATHS[row.rolePrimary]}
                    <span class="role-dot" title={roleLabel(row.rolePrimary)}>
                      <img src={ROLE_ICON_PATHS[row.rolePrimary]} alt="" />
                    </span>
                  {/if}
                </div>
                <div class="hero-meta">
                  <strong>{row.name}</strong>
                  <p class="hero-sub">
                    {roleLabel(row.rolePrimary)}{#if row.roleSecondary}/{roleLabel(row.roleSecondary)}{/if}
                    · {row.lanes.map((lane) => lane.toUpperCase()).join(" / ") || "FLEX"}
                  </p>
                </div>
              </div>

              <span class="ins-badge {row.insight.cssClass}">
                <img src={row.insight.emoji} alt="" class="ins-icon" loading="lazy" />
                <span>{row.insight.label}</span>
              </span>
            </div>

            <div class="metric-grid">
              <div class="metric-box" class:active-sort={filterSort === "win_rate"}>
                <div class="metric-head">
                  <span class="metric-label">Win Rate</span>
                  <span class="metric-status">{metricHint("win", row.winRate)}</span>
                </div>
                <strong class="metric-val metric-win">{row.winRate.toFixed(1)}%</strong>
                <div class="metric-bar" aria-hidden="true">
                  <div class="metric-bar-fill fill-win" style={`width:${Math.min(100, row.winRate)}%`}></div>
                </div>
              </div>

              <div class="metric-box" class:active-sort={filterSort === "pick_rate"}>
                <div class="metric-head">
                  <span class="metric-label">Pick Rate</span>
                  <span class="metric-status">{metricHint("pick", row.pickRate)}</span>
                </div>
                <strong class="metric-val metric-pick">{row.pickRate.toFixed(1)}%</strong>
                <div class="metric-bar" aria-hidden="true">
                  <div class="metric-bar-fill fill-pick" style={`width:${Math.min(100, row.pickRate)}%`}></div>
                </div>
              </div>

              <div class="metric-box" class:active-sort={filterSort === "ban_rate"}>
                <div class="metric-head">
                  <span class="metric-label">Ban Rate</span>
                  <span class="metric-status">{metricHint("ban", row.banRate)}</span>
                </div>
                <strong class="metric-val metric-ban">{row.banRate.toFixed(1)}%</strong>
                <div class="metric-bar" aria-hidden="true">
                  <div class="metric-bar-fill fill-ban" style={`width:${Math.min(100, row.banRate)}%`}></div>
                </div>
              </div>
            </div>

            <div class="card-footer-strip">
              <div class="footer-tags">
                <span class="du-badge {row.usage.cssClass}">{row.usage.label}</span>
                {#if row.appearance !== null && row.appearance > 0}
                  <span class="sample-pill">{row.appearance} matches</span>
                {/if}
              </div>
              <span class="chevron" aria-hidden="true">{isExpanded ? "▲" : "▼"}</span>
            </div>
          </button>

          {#if isExpanded}
            <div class="stat-drawer">
              <p class="drawer-reason">{row.reason}</p>

              {#if row.specialities && row.specialities.length > 0}
                <div class="spec-tags">
                  {#each row.specialities as spec}
                    <span class="spec-tag">{spec}</span>
                  {/each}
                </div>
              {/if}

              <HeroBuildPanel mlid={row.mlid} heroName={row.name} />

              <div class="drawer-actions">
                <a class="drawer-link" href={`/hero-tier?hero=${row.mlid}`}>Arena Tier</a>
                <a class="drawer-link" href={`/counter-pick?hero=${row.mlid}`}>Counter →</a>
                <a class="drawer-link drawer-link--accent" href={`/draft-master?hero=${row.mlid}`}>Draft Room →</a>
              </div>
            </div>
          {/if}
        </article>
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
  .stats-root {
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

  .dock-sort-insight-row,
  .filter-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    width: 100%;
  }

  .sort-insight-strip,
  .filter-strip {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    flex: 1;
    min-width: 0;
    scrollbar-width: none;
  }

  .sort-insight-strip::-webkit-scrollbar,
  .filter-strip::-webkit-scrollbar {
    display: none;
  }

  .sort-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-height: 36px;
    padding: 5px 10px;
    border-radius: 10px;
    border: 1px solid rgba(0, 229, 255, 0.2);
    background: rgba(6, 23, 46, 0.85);
    color: var(--muted);
    font-size: 0.74rem;
    font-weight: 700;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .sort-chip.active {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.28);
    color: var(--p-text);
  }

  .sort-dir {
    color: var(--p-ice);
  }

  .insight-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 36px;
    padding: 5px 10px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.2);
    background: rgba(6, 23, 46, 0.8);
    color: var(--muted);
    font-size: 0.72rem;
    font-weight: 700;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .insight-pill.active {
    border-color: var(--p-cyan);
    box-shadow: inset 0 0 0 1px rgba(0, 229, 255, 0.35);
    color: var(--p-text);
  }

  .ins-count {
    opacity: 0.85;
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

  .stats-feed {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }

  .stat-card {
    border: 1px solid rgba(0, 229, 255, 0.18);
    border-radius: 16px;
    background: rgba(6, 23, 46, 0.82);
    overflow: hidden;
    transition: border-color 160ms ease, background 160ms ease;
  }

  .stat-card.expanded {
    border-color: rgba(90, 247, 255, 0.55);
    background: rgba(6, 23, 46, 0.96);
  }

  .stat-card-trigger {
    width: 100%;
    border: none;
    background: transparent;
    color: inherit;
    padding: 12px;
    text-align: left;
    display: grid;
    gap: 10px;
    border-radius: 0;
  }

  .stat-card-trigger:focus {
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
    min-width: 24px;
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

  .ins-badge {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 0.68rem;
    font-weight: 700;
    padding: 4px 8px;
    border-radius: 999px;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .ins-icon {
    width: 13px;
    height: 13px;
    object-fit: contain;
    flex: 0 0 13px;
  }

  .ins-hidden-op {
    background: rgba(102, 215, 255, 0.14);
    border: 1px solid rgba(102, 215, 255, 0.35);
    color: #66d7ff;
  }

  .ins-safe-pick {
    background: rgba(88, 207, 174, 0.14);
    border: 1px solid rgba(88, 207, 174, 0.35);
    color: #58cfae;
  }

  .ins-meta-priority {
    background: rgba(255, 145, 60, 0.14);
    border: 1px solid rgba(255, 145, 60, 0.38);
    color: #ff9c4e;
  }

  .ins-risky-meta {
    background: rgba(255, 190, 50, 0.13);
    border: 1px solid rgba(255, 190, 50, 0.34);
    color: #ffc94e;
  }

  .ins-niche-pick {
    background: rgba(176, 131, 255, 0.13);
    border: 1px solid rgba(176, 131, 255, 0.3);
    color: #c4a0f5;
  }

  .ins-avoid {
    background: rgba(255, 80, 80, 0.13);
    border: 1px solid rgba(255, 80, 80, 0.3);
    color: #ff8e8e;
  }

  .metric-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }

  .metric-box {
    border: 1px solid rgba(0, 229, 255, 0.12);
    border-radius: 10px;
    background: rgba(2, 7, 18, 0.52);
    padding: 7px 8px;
    display: grid;
    gap: 4px;
    min-width: 0;
  }

  .metric-box.active-sort {
    border-color: rgba(0, 229, 255, 0.45);
    background: rgba(0, 71, 199, 0.18);
  }

  .metric-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
  }

  .metric-label {
    font-size: 0.64rem;
    color: var(--muted);
    font-weight: 600;
    white-space: nowrap;
  }

  .metric-status {
    font-size: 0.6rem;
    color: #a9cbe8;
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .metric-val {
    font-size: 0.9rem;
    font-weight: 800;
    line-height: 1.1;
  }

  .metric-win {
    color: #6ee7b7;
  }

  .metric-pick {
    color: #7dd3fc;
  }

  .metric-ban {
    color: #fda4af;
  }

  .metric-bar {
    width: 100%;
    height: 3px;
    border-radius: 999px;
    background: rgba(110, 168, 196, 0.18);
    overflow: hidden;
  }

  .metric-bar-fill {
    height: 100%;
    border-radius: 999px;
  }

  .fill-win {
    background: #34d399;
  }

  .fill-pick {
    background: #38bdf8;
  }

  .fill-ban {
    background: #fb7185;
  }

  .card-footer-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .footer-tags {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .du-badge {
    font-size: 0.66rem;
    font-weight: 700;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid transparent;
  }

  .du-deny {
    background: rgba(255, 100, 100, 0.12);
    border-color: rgba(255, 100, 100, 0.28);
    color: #ff9898;
  }

  .du-safe {
    background: rgba(88, 207, 174, 0.12);
    border-color: rgba(88, 207, 174, 0.28);
    color: #5cd6b1;
  }

  .du-surprise {
    background: rgba(102, 215, 255, 0.12);
    border-color: rgba(102, 215, 255, 0.28);
    color: #72d2ff;
  }

  .du-risky {
    background: rgba(255, 190, 50, 0.12);
    border-color: rgba(255, 190, 50, 0.28);
    color: #f4c65d;
  }

  .du-situational {
    background: rgba(160, 160, 180, 0.12);
    border-color: rgba(160, 160, 180, 0.24);
    color: #bcc8dc;
  }

  .sample-pill {
    font-size: 0.68rem;
    color: var(--muted);
    font-weight: 600;
  }

  .chevron {
    font-size: 0.62rem;
    color: var(--muted);
    flex-shrink: 0;
  }

  .stat-drawer {
    border-top: 1px solid rgba(0, 229, 255, 0.16);
    background: rgba(2, 7, 18, 0.58);
    padding: 12px;
    display: grid;
    gap: 10px;
  }

  .drawer-reason {
    font-size: 0.78rem;
    line-height: 1.42;
    color: #d6eafc;
  }

  .spec-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .spec-tag {
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.22);
    background: rgba(6, 23, 46, 0.85);
    color: #c2e3ff;
    font-size: 0.68rem;
    font-weight: 600;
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

  /* Desktop layout (>= 1024px) */
  @media (min-width: 1024px) {
    .stats-root {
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

    .stats-title {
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

    .stats-feed {
      grid-template-columns: repeat(auto-fill, minmax(330px, 1fr));
      gap: 12px;
      align-items: start;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .stat-card {
      transition: none;
    }
  }
</style>
