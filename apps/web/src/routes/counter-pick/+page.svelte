<script lang="ts">
  import { browser } from "$app/environment";
  import { page } from "$app/stores";
  import { onMount } from "svelte";
  import { HeroAvatar, Skeleton } from "@mlbb/ui";
  import HeroBuildPanel from "$lib/components/HeroBuildPanel.svelte";
  import { apiUrl } from "$lib/api";
  import { comfortPool, hydrateComfortPool, toggleComfortHero } from "$lib/comfort-pool";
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
    tournamentEngineConfig,
    tournamentEngineStatusTag,
    fetchTierData
  } from "$lib/tournament-engines";
  import {
    LANES,
    ROLES,
    heroRoles,
    laneLabel,
    roleLabel
  } from "$lib/options";

  type Hero = {
    mlid: number;
    name: string;
    rolePrimary: string;
    roleSecondary?: string | null;
    lanes: string[];
    specialities?: string[];
    imageKey: string;
  };

  type MatchupDetail = {
    enemyMlid: number;
    scorePct: number;
    matches: number;
    wins: number;
    sameLaneMatches: number;
  };

  type Recommendation = {
    mlid: number;
    score: number;
    displayScore: number;
    tier?: string;
    countersAgainst?: number[];
    matchups: MatchupDetail[];
    totalMatches: number;
  };

  export let data: {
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

  const TIER_RANK: Record<string, number> = {
    SS: 6,
    S: 5,
    A: 4,
    B: 3,
    C: 2,
    D: 1
  };

  const TIER_WEIGHTS: Record<string, number> = {
    SS: 1.0,
    S: 0.83,
    A: 0.5,
    B: 0.17,
    C: 0,
    D: 0
  };

  let enemyRoleFilter = "";
  let enemyLaneFilter = "";
  let enemySearchQuery = "";
  let searchInputEl: HTMLInputElement | null = null;

  let mobileTab: "pick" | "feed" = "pick";
  let resultLaneFilter = "";
  let resultComfortOnly = false;
  let resultSort: "score" | "tier" = "score";
  let expandedMlid: number | null = null;
  let showBackToTop = false;
  let feedbackVotes: Record<string, "up" | "down"> = {};

  let loading = false;
  let error = "";
  let recommendations: Recommendation[] = [];
  let selectedEnemyMlids: number[] = [];
  let analyzeTimer: ReturnType<typeof setTimeout> | null = null;
  let analyzeAbortController: AbortController | null = null;
  let lastAnalyzedEngine: RecommendationEngine = $engine;
  let appliedHeroParam = "";

  const heroMap = new Map(data.heroes.map((hero) => [hero.mlid, hero]));

  $: heroParam = $page.url.searchParams.get("hero") ?? "";
  $: if (browser && heroParam && heroParam !== appliedHeroParam) {
    appliedHeroParam = heroParam;
    const parsed = Array.from(
      new Set(
        heroParam
          .split(",")
          .map((part) => Number(part.trim()))
          .filter((mlid) => Number.isInteger(mlid) && heroMap.has(mlid))
      )
    ).slice(0, 5);
    if (parsed.length > 0) {
      selectedEnemyMlids = parsed;
      mobileTab = "feed";
      resultLaneFilter = "";
      expandedMlid = null;
      scheduleAnalyze(0);
    }
  }

  onMount(() => {
    hydrateComfortPool();
    const onScroll = () => {
      showBackToTop = window.scrollY > 420;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (analyzeTimer) clearTimeout(analyzeTimer);
      analyzeAbortController?.abort();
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

  $: if ($engine !== lastAnalyzedEngine) {
    lastAnalyzedEngine = $engine;
    if (selectedEnemyMlids.length > 0) {
      scheduleAnalyze(40);
    }
  }

  $: selectedEnemySet = new Set(selectedEnemyMlids);
  $: selectedEnemies = selectedEnemyMlids
    .map((mlid) => heroMap.get(mlid))
    .filter((hero): hero is Hero => Boolean(hero));

  $: hasPickerFilter = Boolean(enemyRoleFilter || enemyLaneFilter || enemySearchQuery.trim());

  $: filteredEnemyHeroes = data.heroes.filter((hero) => {
    if (enemyRoleFilter && !heroRoles(hero).includes(enemyRoleFilter)) return false;
    if (enemyLaneFilter && !hero.lanes.includes(enemyLaneFilter)) return false;
    if (enemySearchQuery.trim() && !hero.name.toLowerCase().includes(enemySearchQuery.trim().toLowerCase())) return false;
    return true;
  });

  $: recommendationCards = recommendations
    .map((row) => {
      const hero = heroMap.get(row.mlid);
      if (!hero) return null;
      const matchups = row.matchups
        .map((m) => {
          const enemy = heroMap.get(m.enemyMlid);
          return enemy ? { ...m, enemy } : null;
        })
        .filter((item): item is MatchupDetail & { enemy: Hero } => Boolean(item));
      return {
        row,
        hero,
        matchups
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  $: laneCounts = LANES.reduce(
    (acc, lane) => {
      acc[lane] = recommendationCards.filter((item) => item.hero.lanes.includes(lane)).length;
      return acc;
    },
    {} as Record<string, number>
  );

  $: visibleRecommendations = (() => {
    const laneFiltered = resultLaneFilter
      ? recommendationCards.filter((item) => item.hero.lanes.includes(resultLaneFilter))
      : recommendationCards;
    const filtered = resultComfortOnly
      ? laneFiltered.filter((item) => $comfortPool.has(item.hero.mlid))
      : laneFiltered;

    if (resultSort === "tier") {
      return [...filtered].sort((a, b) => {
        const tierDiff = (TIER_RANK[b.row.tier ?? ""] ?? 0) - (TIER_RANK[a.row.tier ?? ""] ?? 0);
        if (tierDiff !== 0) return tierDiff;
        return b.row.displayScore - a.row.displayScore;
      });
    }
    return filtered;
  })();

  $: topRecommendation = recommendationCards[0] ?? null;

  function scheduleAnalyze(delay = 140) {
    if (analyzeTimer) clearTimeout(analyzeTimer);
    if (selectedEnemyMlids.length === 0) {
      analyzeAbortController?.abort();
      loading = false;
      recommendations = [];
      error = "";
      return;
    }

    analyzeTimer = setTimeout(() => {
      void analyze();
    }, delay);
  }

  function clearHeroQueryParam() {
    if (!browser) return;
    const next = new URLSearchParams(window.location.search);
    if (!next.has("hero")) return;
    next.delete("hero");
    const qs = next.toString();
    window.history.replaceState(null, "", qs ? `/counter-pick?${qs}` : "/counter-pick");
  }

  function toggleEnemyHero(mlid: number) {
    error = "";
    clearHeroQueryParam();
    if (selectedEnemySet.has(mlid)) {
      selectedEnemyMlids = selectedEnemyMlids.filter((value) => value !== mlid);
      if (selectedEnemyMlids.length === 0) {
        mobileTab = "pick";
        resultLaneFilter = "";
        expandedMlid = null;
      }
      scheduleAnalyze();
      return;
    }

    if (selectedEnemyMlids.length >= 5) {
      error = "Maximum 5 enemy heroes.";
      return;
    }

    selectedEnemyMlids = [...selectedEnemyMlids, mlid];
    if (enemySearchQuery) {
      enemySearchQuery = "";
      searchInputEl?.blur();
    }
    scheduleAnalyze();
  }

  function clearSelection() {
    clearHeroQueryParam();
    selectedEnemyMlids = [];
    recommendations = [];
    error = "";
    mobileTab = "pick";
    resultLaneFilter = "";
    resultComfortOnly = false;
    expandedMlid = null;
  }

  async function sendCounterFeedback(enemyMlid: number, counterMlid: number, vote: "up" | "down") {
    if (!enemyMlid || enemyMlid === counterMlid) return;
    const key = `${enemyMlid}:${counterMlid}`;
    feedbackVotes = { ...feedbackVotes, [key]: vote };
    try {
      await fetch(`${apiUrl}/draft/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enemyMlid, counterMlid, vote })
      });
    } catch {
      // Non-critical telemetry
    }
  }

  function resetPickerFilters() {
    enemyRoleFilter = "";
    enemyLaneFilter = "";
    enemySearchQuery = "";
  }

  function openFeed() {
    mobileTab = "feed";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openPicker() {
    mobileTab = "pick";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function scrollToTop() {
    window.scrollTo({ top: 0, behavior: "smooth" });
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

  async function analyzeTournament(enemyMlids: number[], controller: AbortController, eng: string) {
    type CounterItem = {
      enemyMlid: number;
      score: number;
      matches: number;
      wins: number;
      sameLaneMatches: number;
      protectionBans: number;
    };

    const config = tournamentEngineConfig(eng);
    const counterBasePath = config?.counterBasePath ?? null;
    if (!counterBasePath) return [];

    const [tierData, counterResults] = await Promise.all([
      fetchTierData(eng, controller.signal).catch(() => null),
      Promise.all(
        enemyMlids.map((enemyMlid) =>
          fetch(apiUrl(`${counterBasePath}/${enemyMlid}`), { signal: controller.signal }).then(
            (r) => r.json() as Promise<{ items: CounterItem[] }>
          )
        )
      )
    ]);

    const tierMap = new Map<number, string>();
    if (tierData?.items) {
      for (const item of tierData.items) {
        tierMap.set(item.mlid, item.tier);
      }
    }

    const scoreSumByMlid = new Map<number, number>();
    const totalMatchesByMlid = new Map<number, number>();
    const matchupsByMlid = new Map<number, MatchupDetail[]>();

    counterResults.forEach((result, idx) => {
      const targetEnemyMlid = enemyMlids[idx];
      for (const item of result.items ?? []) {
        const itemNorm =
          item.score > 1 ? Math.min(1, item.score / 100) : Math.max(0, Math.min(1, item.score));
        scoreSumByMlid.set(item.enemyMlid, (scoreSumByMlid.get(item.enemyMlid) ?? 0) + itemNorm);
        totalMatchesByMlid.set(
          item.enemyMlid,
          (totalMatchesByMlid.get(item.enemyMlid) ?? 0) + (item.matches ?? 0)
        );
        const list = matchupsByMlid.get(item.enemyMlid) ?? [];
        list.push({
          enemyMlid: targetEnemyMlid,
          scorePct: Math.round(itemNorm * 100),
          matches: item.matches ?? 0,
          wins: item.wins ?? 0,
          sameLaneMatches: item.sameLaneMatches ?? 0
        });
        matchupsByMlid.set(item.enemyMlid, list);
      }
    });

    const selectedSet = new Set(enemyMlids);
    const enemyCount = Math.max(1, enemyMlids.length);

    const merged: Recommendation[] = Array.from(scoreSumByMlid.entries())
      .filter(([mlid]) => !selectedSet.has(mlid))
      .map(([mlid, scoreSum]) => {
        const tier = tierMap.get(mlid);
        const tierWeight = TIER_WEIGHTS[tier ?? "D"] ?? 0;
        const avgCounter = scoreSum / enemyCount;
        const displayScore = Math.min(100, Math.round((avgCounter * 0.7 + tierWeight * 0.3) * 100));
        const matchups = (matchupsByMlid.get(mlid) ?? []).sort((a, b) => b.scorePct - a.scorePct);
        return {
          mlid,
          score: Math.round(avgCounter * 100),
          displayScore,
          tier,
          countersAgainst: matchups.map((m) => m.enemyMlid),
          matchups,
          totalMatches: totalMatchesByMlid.get(mlid) ?? 0
        };
      })
      .sort((a, b) => b.displayScore - a.displayScore)
      .slice(0, 36);

    return merged;
  }

  async function analyze() {
    if (selectedEnemyMlids.length === 0) {
      analyzeAbortController?.abort();
      recommendations = [];
      error = "Select at least 1 enemy hero.";
      return;
    }

    analyzeAbortController?.abort();
    const controller = new AbortController();
    analyzeAbortController = controller;
    loading = true;
    error = "";

    try {
      const merged = await analyzeTournament(selectedEnemyMlids, controller, $engine);
      recommendations = merged;
      if (recommendations.length === 0) {
        error = `No ${tournamentEngineConfig($engine)?.shortLabel ?? "Community"} counter data for selected heroes.`;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      error = "Failed to load recommendations.";
      recommendations = [];
    } finally {
      if (analyzeAbortController === controller) {
        analyzeAbortController = null;
        loading = false;
      }
    }
  }
</script>

<section class="counter-root">
  <!-- Mobile Sticky Command Dock (visible < 1024px) -->
  <div class="mobile-dock">
    <div class="dock-top">
      <div class="mode-tabs" role="tablist" aria-label="Counter Lab View">
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === "pick"}
          class="mode-tab"
          class:active={mobileTab === "pick"}
          on:click={openPicker}
        >
          Pick Enemy <span class="tab-badge">{selectedEnemyMlids.length}/5</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mobileTab === "feed"}
          class="mode-tab"
          class:active={mobileTab === "feed"}
          disabled={selectedEnemyMlids.length === 0 && recommendationCards.length === 0}
          on:click={openFeed}
        >
          Counters
          {#if loading}
            <span class="tab-badge">…</span>
          {:else if recommendationCards.length > 0}
            <span class="tab-badge">{recommendationCards.length}</span>
          {/if}
        </button>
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

    {#if selectedEnemies.length > 0}
      <div class="dock-enemies">
        <div class="dock-enemies-scroll">
          {#each selectedEnemies as hero (hero.mlid)}
            <button
              type="button"
              class="enemy-pill"
              on:click={() => toggleEnemyHero(hero.mlid)}
              aria-label={`Remove ${hero.name}`}
            >
              <HeroAvatar imageKey={hero.imageKey} name={hero.name} size={22} />
              <span>{hero.name}</span>
              <span class="pill-x" aria-hidden="true">×</span>
            </button>
          {/each}
          {#if selectedEnemies.length < 5 && mobileTab === "feed"}
            <button type="button" class="enemy-add-pill" on:click={openPicker}>
              + Enemy
            </button>
          {/if}
        </div>
        <button type="button" class="dock-clear" on:click={clearSelection}>Clear</button>
      </div>
    {/if}

    {#if mobileTab === "feed" && recommendationCards.length > 0}
      <div class="dock-feed-filters">
        <div class="lane-pills" role="group" aria-label="Filter counter picks by lane">
          <button
            type="button"
            class="lane-pill"
            class:active={resultLaneFilter === ""}
            on:click={() => (resultLaneFilter = "")}
          >
            All <span>{recommendationCards.length}</span>
          </button>
          {#each LANES as lane}
            {#if laneCounts[lane] > 0}
              <button
                type="button"
                class="lane-pill"
                class:active={resultLaneFilter === lane}
                on:click={() => (resultLaneFilter = resultLaneFilter === lane ? "" : lane)}
              >
                <img src={LANE_ICON_PATHS[lane]} alt="" />
                <span>{lane.toUpperCase()}</span>
                <span class="lane-count">{laneCounts[lane]}</span>
              </button>
            {/if}
          {/each}
            <button
              type="button"
              class="lane-pill"
              class:active={resultComfortOnly}
              on:click={() => (resultComfortOnly = !resultComfortOnly)}
              aria-pressed={resultComfortOnly}
            >
              ★ Pool {#if $comfortPool.size > 0}<span>{$comfortPool.size}</span>{/if}
            </button>
          </div>

          <button
            type="button"
            class="sort-pill"
            on:click={() => (resultSort = resultSort === "score" ? "tier" : "score")}
            aria-label="Toggle sort order"
          >
            {resultSort === "score" ? "Best" : "Tier"}
          </button>
        </div>
      {/if}
  </div>

  <!-- Desktop Header -->
  <header class="desktop-head">
    <div>
      <h1 class="page-title title">Draft Arena Counter Lab</h1>
      <p class="head-sub">Pick 1–5 enemy heroes to get ranked counter picks with lane fit and matchup proof.</p>
    </div>
    <div class="desktop-head-actions">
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
      <button
        type="button"
        class="clear-btn"
        on:click={clearSelection}
        disabled={selectedEnemyMlids.length === 0}
      >
        Clear ({selectedEnemyMlids.length}/5)
      </button>
    </div>
  </header>

  <div class="layout">
    <!-- Left Column / Mobile "pick" tab -->
    <section class="panel left-panel" class:mobile-hidden={mobileTab !== "pick"}>
      <div class="panel-head desktop-only">
        <div>
          <h2>Select Enemy Heroes (1–5)</h2>
          <p>Tap enemy picks to update counter feed instantly.</p>
        </div>
      </div>

      <div class="search-row">
        <div class="enemy-search-wrap">
          <input
            bind:this={searchInputEl}
            class="enemy-search"
            type="search"
            placeholder="Search enemy hero…"
            bind:value={enemySearchQuery}
            autocomplete="off"
            spellcheck="false"
          />
          {#if enemySearchQuery}
            <button
              type="button"
              class="enemy-search-clear"
              on:click={() => (enemySearchQuery = "")}
              aria-label="Clear search"
            >
              ✕
            </button>
          {/if}
        </div>
        {#if hasPickerFilter}
          <button type="button" class="filter-reset-btn" on:click={resetPickerFilters}>
            Reset
          </button>
        {/if}
      </div>

      <!-- Compact horizontal swipeable Role + Lane filter strip -->
      <div class="filter-strip" aria-label="Filter enemy heroes">
        {#each ROLES as role}
          <button
            type="button"
            class="filter-chip"
            class:selected={enemyRoleFilter === role}
            on:click={() => (enemyRoleFilter = enemyRoleFilter === role ? "" : role)}
            title={roleLabel(role)}
            aria-label={`Filter role ${roleLabel(role)}`}
            aria-pressed={enemyRoleFilter === role}
          >
            <img src={ROLE_ICON_PATHS[role]} alt="" loading="lazy" />
            <span>{roleLabel(role)}</span>
          </button>
        {/each}
        <span class="filter-divider" aria-hidden="true"></span>
        {#each LANES as lane}
          <button
            type="button"
            class="filter-chip"
            class:selected={enemyLaneFilter === lane}
            on:click={() => (enemyLaneFilter = enemyLaneFilter === lane ? "" : lane)}
            title={laneLabel(lane)}
            aria-label={`Filter lane ${laneLabel(lane)}`}
            aria-pressed={enemyLaneFilter === lane}
          >
            <img src={LANE_ICON_PATHS[lane]} alt="" loading="lazy" />
            <span>{lane.toUpperCase()}</span>
          </button>
        {/each}
      </div>

      {#if selectedEnemies.length > 0}
        <div class="selected-strip desktop-only">
          {#each selectedEnemies as hero (hero.mlid)}
            <button type="button" class="selected-chip" on:click={() => toggleEnemyHero(hero.mlid)}>
              <HeroAvatar imageKey={hero.imageKey} name={hero.name} size={24} />
              <span>{hero.name}</span>
              <span class="chip-x" aria-hidden="true">×</span>
            </button>
          {/each}
        </div>
      {/if}

      {#if filteredEnemyHeroes.length > 0}
        <div class="hero-grid">
          {#each filteredEnemyHeroes as hero (hero.mlid)}
            {@const pickIndex = selectedEnemyMlids.indexOf(hero.mlid)}
            <button
              type="button"
              class="hero-card"
              class:selected={pickIndex !== -1}
              on:click={() => toggleEnemyHero(hero.mlid)}
              disabled={pickIndex === -1 && selectedEnemyMlids.length >= 5}
              aria-pressed={pickIndex !== -1}
            >
              {#if pickIndex !== -1}
                <span class="pick-slot" aria-hidden="true">{pickIndex + 1}</span>
              {/if}
              <HeroAvatar imageKey={hero.imageKey} name={hero.name} size={42} />
              <span class="hero-name">{hero.name}</span>
            </button>
          {/each}
        </div>
      {:else}
        <div class="empty">
          <p>No heroes match your filter.</p>
          <button type="button" class="empty-action" on:click={resetPickerFilters}>
            Reset filters
          </button>
        </div>
      {/if}
    </section>

    <!-- Right Column / Mobile "feed" tab (Doom-Scroll Counter Feed) -->
    <section class="panel right-panel" class:mobile-hidden={mobileTab !== "feed"}>
      <div class="feed-sticky-head desktop-only">
        <div class="panel-head rec-head">
          <div>
            <h2>Counter Feed</h2>
            <p>Ranked counter picks for your selected enemy lineup.</p>
          </div>
          {#if topRecommendation}
            <div class="score-pill">Top {topRecommendation.row.displayScore}%</div>
          {/if}
        </div>

        {#if recommendationCards.length > 0}
          <div class="desktop-feed-filters">
            <div class="lane-pills" role="group" aria-label="Filter counter picks by lane">
              <button
                type="button"
                class="lane-pill"
                class:active={resultLaneFilter === ""}
                on:click={() => (resultLaneFilter = "")}
              >
                All <span>{recommendationCards.length}</span>
              </button>
              {#each LANES as lane}
                {#if laneCounts[lane] > 0}
                  <button
                    type="button"
                    class="lane-pill"
                    class:active={resultLaneFilter === lane}
                    on:click={() => (resultLaneFilter = resultLaneFilter === lane ? "" : lane)}
                  >
                    <img src={LANE_ICON_PATHS[lane]} alt="" />
                    <span>{lane.toUpperCase()}</span>
                    <span class="lane-count">{laneCounts[lane]}</span>
                  </button>
                {/if}
              {/each}
              <button
                type="button"
                class="lane-pill"
                class:active={resultComfortOnly}
                on:click={() => (resultComfortOnly = !resultComfortOnly)}
                aria-pressed={resultComfortOnly}
              >
                ★ Pool {#if $comfortPool.size > 0}<span class="lane-count">{$comfortPool.size}</span>{/if}
              </button>
            </div>
            <button
              type="button"
              class="sort-pill"
              on:click={() => (resultSort = resultSort === "score" ? "tier" : "score")}
            >
              Sort: {resultSort === "score" ? "Best" : "Tier"}
            </button>
          </div>
        {/if}
      </div>

      {#if error}
        <p class="error" role="alert">{error}</p>
      {/if}

      {#if loading}
        <div class="skeleton-stack">
          <Skeleton height="104px" />
          <Skeleton height="104px" />
          <Skeleton height="104px" />
          <Skeleton height="104px" />
        </div>
      {:else if visibleRecommendations.length > 0}
        <div class="rec-list">
          {#each visibleRecommendations as item, index (item.hero.mlid)}
            {@const isExpanded = expandedMlid === item.hero.mlid}
            {@const isTop = index === 0}
            <article class="feed-card" class:top-pick={isTop} class:expanded={isExpanded}>
              <button
                type="button"
                class="feed-card-trigger"
                aria-expanded={isExpanded}
                on:click={() => toggleCardExpand(item.hero.mlid)}
              >
                <div class="feed-card-main">
                  <div class="feed-identity">
                    <span class="rank-badge" class:rank-top={isTop}>#{index + 1}</span>
                    <HeroAvatar imageKey={item.hero.imageKey} name={item.hero.name} size={50} />
                    <div class="hero-meta">
                      <div class="hero-name-row">
                        <strong>{item.hero.name}</strong>
                        {#if $comfortPool.has(item.hero.mlid)}
                          <span class="comfort-badge" title="In My Comfort Pool">★ Pool</span>
                        {/if}
                      </div>
                      <p class="hero-sub">
                        {roleLabel(item.hero.rolePrimary)}{#if item.hero.roleSecondary}/{roleLabel(item.hero.roleSecondary)}{/if}
                        · {item.hero.lanes.map((lane) => lane.toUpperCase()).join(" / ")}
                      </p>
                    </div>
                  </div>

                  <div class="feed-metrics">
                    <span class="score-badge" class:high={item.row.displayScore >= 75}>
                      {item.row.displayScore}%
                    </span>
                    {#if item.row.tier}
                      <span class="tier" data-tier={item.row.tier}>{item.row.tier}</span>
                    {/if}
                  </div>
                </div>

                <div class="power-track" aria-hidden="true">
                  <div class="power-fill" style={`width:${item.row.displayScore}%`}></div>
                </div>

                <div class="matchup-proof">
                  <div class="vs-chips">
                    <span class="vs-label">Counters</span>
                    {#each item.matchups.slice(0, 3) as matchup (matchup.enemyMlid)}
                      <span class="vs-chip">
                        <HeroAvatar imageKey={matchup.enemy.imageKey} name={matchup.enemy.name} size={18} />
                        <span>{matchup.enemy.name}</span>
                      </span>
                    {/each}
                    {#if item.matchups.length > 3}
                      <span class="vs-more">+{item.matchups.length - 3}</span>
                    {/if}
                  </div>
                  <span class="coverage-meta">
                    {#if selectedEnemies.length > 1}
                      {item.matchups.length}/{selectedEnemies.length} enemies
                    {:else if item.row.totalMatches > 0}
                      {item.row.totalMatches} matches
                    {/if}
                    <span class="chevron" aria-hidden="true">{isExpanded ? "▲" : "▼"}</span>
                  </span>
                </div>
              </button>

              {#if isExpanded}
                <div class="feed-drawer">
                  <div class="drawer-breakdown">
                    {#each item.matchups as matchup (matchup.enemyMlid)}
                      <div class="breakdown-row">
                        <div class="breakdown-enemy">
                          <HeroAvatar imageKey={matchup.enemy.imageKey} name={matchup.enemy.name} size={22} />
                          <span>vs {matchup.enemy.name}</span>
                        </div>
                        <div class="breakdown-stats">
                          <div class="mini-bar" aria-hidden="true">
                            <div class="mini-bar-fill" style={`width:${matchup.scorePct}%`}></div>
                          </div>
                          <span class="breakdown-pct">{matchup.scorePct}%</span>
                          {#if matchup.matches > 0}
                            <span class="breakdown-matches">
                              {matchup.matches}m{#if matchup.wins > 0} · {matchup.wins}w{/if}
                            </span>
                          {/if}
                        </div>
                      </div>
                    {/each}
                  </div>

                  <HeroBuildPanel mlid={item.hero.mlid} heroName={item.hero.name} />

                  <div class="drawer-footer">
                    {#if item.hero.specialities && item.hero.specialities.length > 0}
                      <div class="spec-tags">
                        {#each item.hero.specialities as spec}
                          <span class="spec-tag">{spec}</span>
                        {/each}
                      </div>
                    {/if}
                    <div class="drawer-actions">
                      <button
                        type="button"
                        class="draft-link"
                        class:draft-link--pool={$comfortPool.has(item.hero.mlid)}
                        on:click={() => toggleComfortHero(item.hero.mlid)}
                      >
                        {$comfortPool.has(item.hero.mlid) ? "★ In Pool" : "☆ + Pool"}
                      </button>
                      {#if item.matchups[0]?.enemyMlid}
                        {@const fbEnemy = item.matchups[0].enemyMlid}
                        {@const fbVote = feedbackVotes[`${fbEnemy}:${item.hero.mlid}`]}
                        <button
                          type="button"
                          class="draft-link"
                          class:draft-link--pool={fbVote === "up"}
                          aria-label="Counter useful"
                          on:click={() => void sendCounterFeedback(fbEnemy, item.hero.mlid, "up")}
                        >
                          👍
                        </button>
                        <button
                          type="button"
                          class="draft-link"
                          class:draft-link--down={fbVote === "down"}
                          aria-label="Counter weak"
                          on:click={() => void sendCounterFeedback(fbEnemy, item.hero.mlid, "down")}
                        >
                          👎
                        </button>
                      {/if}
                      <a class="draft-link" href={`/hero-tier?hero=${item.hero.mlid}`}>Arena Tier</a>
                      <a class="draft-link" href={`/hero-statistics?hero=${item.hero.mlid}`}>Stats</a>
                      <a class="draft-link draft-link--accent" href={`/draft-master?hero=${item.hero.mlid}`}>Draft Room →</a>
                    </div>
                  </div>
                </div>
              {/if}
            </article>
          {/each}
        </div>
      {:else if recommendationCards.length > 0 && (resultLaneFilter || resultComfortOnly)}
        <div class="empty">
          <p>
            {#if resultComfortOnly}
              {$comfortPool.size === 0
                ? "Your ★ Pool is empty — open any counter card or Draft Master to star your comfort heroes."
                : "No comfort heroes match the current counter & lane filter."}
            {:else}
              No counter picks found for {laneLabel(resultLaneFilter)}.
            {/if}
          </p>
          <button
            type="button"
            class="empty-action"
            on:click={() => { resultLaneFilter = ""; resultComfortOnly = false; }}
          >
            Show all counters
          </button>
        </div>
      {:else}
        <div class="empty">
          <p>Select 1–5 enemy heroes to start scrolling counter picks.</p>
          <button type="button" class="empty-action mobile-only-inline" on:click={openPicker}>
            Pick Enemy Heroes
          </button>
        </div>
      {/if}
    </section>
  </div>

  <!-- Floating Mobile CTA Pill on Pick Tab -->
  {#if mobileTab === "pick" && selectedEnemyMlids.length > 0}
    <button type="button" class="floating-cta" on:click={openFeed}>
      <span class="cta-left">
        {#if topRecommendation}
          <HeroAvatar imageKey={topRecommendation.hero.imageKey} name={topRecommendation.hero.name} size={28} />
        {/if}
        <span class="cta-text">
          {#if loading}
            Analyzing {selectedEnemyMlids.length} {selectedEnemyMlids.length === 1 ? "enemy" : "enemies"}…
          {:else if recommendationCards.length > 0}
            {recommendationCards.length} Counters Ready · Top {topRecommendation?.hero.name} ({topRecommendation?.row.displayScore}%)
          {:else}
            View Counter Feed
          {/if}
        </span>
      </span>
      <span class="cta-arrow" aria-hidden="true">→</span>
    </button>
  {/if}

  <!-- Floating Back-to-Top Pill on Mobile Feed Tab -->
  {#if mobileTab === "feed" && showBackToTop}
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

  /* Mobile-first base: clean edge-to-edge layout, single window scroll (no nested scroll traps) */
  .counter-root {
    display: block;
    width: 100%;
    max-width: 100%;
    padding-bottom: 84px;
  }

  .desktop-head,
  .desktop-only {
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

  .dock-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
    width: 100%;
  }

  .mode-tabs {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    flex: 1;
    min-width: 0;
    padding: 3px;
    border-radius: 12px;
    background: var(--p-navy);
    border: 1px solid rgba(0, 229, 255, 0.22);
    gap: 3px;
  }

  .mode-tab {
    border: none;
    border-radius: 9px;
    background: transparent;
    color: var(--muted);
    min-width: 0;
    min-height: 40px;
    padding: 6px 5px;
    font-size: 0.74rem;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    white-space: nowrap;
    overflow: hidden;
  }

  .mode-tab.active {
    background: rgba(0, 123, 255, 0.28);
    color: var(--p-text);
    box-shadow: inset 0 0 0 1px rgba(0, 229, 255, 0.45);
  }

  .mode-tab:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .tab-badge {
    font-size: 0.68rem;
    padding: 1px 6px;
    border-radius: 999px;
    background: rgba(0, 229, 255, 0.14);
    color: var(--p-ice);
    font-weight: 700;
  }

  .engine-select-wrap {
    flex-shrink: 0;
  }

  .engine-select {
    min-height: 44px;
    max-width: 108px;
    border-radius: 11px;
    border: 1px solid rgba(0, 229, 255, 0.3);
    background: var(--p-navy);
    color: var(--p-text);
    font-size: 0.72rem;
    font-weight: 600;
    padding: 6px 6px;
  }

  .dock-enemies {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    width: 100%;
  }

  .dock-enemies-scroll {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    flex: 1;
    min-width: 0;
    scrollbar-width: none;
    padding-bottom: 1px;
  }

  .dock-enemies-scroll::-webkit-scrollbar {
    display: none;
  }

  .enemy-pill,
  .enemy-add-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 36px;
    padding: 4px 9px 4px 5px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.34);
    background: rgba(6, 23, 46, 0.92);
    color: var(--p-text);
    font-size: 0.75rem;
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .enemy-add-pill {
    padding: 4px 10px;
    border-style: dashed;
    color: var(--p-ice);
  }

  .pill-x {
    color: var(--muted);
    font-size: 0.85rem;
    line-height: 1;
  }

  .dock-clear {
    min-height: 36px;
    padding: 4px 10px;
    border-radius: 10px;
    border: 1px solid rgba(255, 130, 130, 0.32);
    background: rgba(120, 32, 44, 0.42);
    color: #ffd7da;
    font-size: 0.74rem;
    font-weight: 700;
    flex-shrink: 0;
  }

  .dock-feed-filters {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    width: 100%;
  }

  .lane-pills {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    flex: 1;
    min-width: 0;
    scrollbar-width: none;
  }

  .lane-pills::-webkit-scrollbar {
    display: none;
  }

  .lane-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 36px;
    padding: 5px 10px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.2);
    background: rgba(6, 23, 46, 0.72);
    color: var(--muted);
    font-size: 0.72rem;
    font-weight: 700;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .lane-pill img {
    width: 15px;
    height: 15px;
    object-fit: contain;
  }

  .lane-pill.active {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.28);
    color: var(--p-text);
  }

  .lane-count {
    color: var(--p-ice);
    font-size: 0.68rem;
  }

  .sort-pill {
    min-height: 36px;
    padding: 5px 11px;
    border-radius: 10px;
    border: 1px solid rgba(0, 229, 255, 0.28);
    background: var(--p-navy);
    color: var(--p-ice);
    font-size: 0.72rem;
    font-weight: 700;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }

  .panel {
    min-width: 0;
  }

  .mobile-hidden {
    display: none;
  }

  .search-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 10px;
  }

  .enemy-search-wrap {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  .enemy-search {
    width: 100%;
    min-height: 44px;
    border: 1px solid rgba(0, 229, 255, 0.26);
    border-radius: 12px;
    background: var(--p-navy);
    color: var(--p-text);
    padding: 10px 38px 10px 14px;
    font-size: 16px;
    outline: none;
  }

  .enemy-search::placeholder {
    color: var(--muted);
  }

  .enemy-search:focus {
    border-color: var(--p-cyan);
    box-shadow: 0 0 0 3px rgba(0, 229, 255, 0.14);
  }

  .enemy-search::-webkit-search-cancel-button {
    display: none;
  }

  .enemy-search-clear {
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

  .filter-reset-btn {
    min-height: 44px;
    padding: 8px 12px;
    border-radius: 12px;
    border: 1px solid rgba(0, 229, 255, 0.3);
    background: rgba(6, 23, 46, 0.85);
    color: var(--p-ice);
    font-size: 0.78rem;
    font-weight: 700;
    flex-shrink: 0;
  }

  .filter-strip {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    padding-bottom: 4px;
    margin-bottom: 10px;
    scrollbar-width: none;
  }

  .filter-strip::-webkit-scrollbar {
    display: none;
  }

  .filter-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 40px;
    padding: 6px 10px;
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
    width: 17px;
    height: 17px;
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
    height: 22px;
    background: rgba(0, 229, 255, 0.24);
    flex-shrink: 0;
  }

  /* Natural document flow on mobile: NO max-height, NO overflow-y */
  .hero-grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 7px;
  }

  .hero-card {
    position: relative;
    border: 1px solid rgba(0, 229, 255, 0.14);
    background: rgba(6, 23, 46, 0.72);
    border-radius: 11px;
    padding: 7px 3px 6px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    text-align: center;
    min-height: 76px;
    transition: border-color 140ms ease, background 140ms ease, transform 90ms ease;
  }

  .hero-card:active:not(:disabled) {
    transform: scale(0.96);
  }

  .hero-card.selected {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.26);
    box-shadow: inset 0 0 0 1px rgba(0, 229, 255, 0.35);
  }

  .hero-card:disabled {
    opacity: 0.42;
    cursor: not-allowed;
  }

  .pick-slot {
    position: absolute;
    top: 3px;
    right: 3px;
    width: 17px;
    height: 17px;
    border-radius: 999px;
    background: var(--p-cyan);
    color: var(--p-bg);
    font-size: 0.65rem;
    font-weight: 800;
    display: grid;
    place-items: center;
    z-index: 2;
  }

  .hero-name {
    font-size: 0.62rem;
    line-height: 1.15;
    color: var(--p-text);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }

  /* Doom-scroll Counter Feed: pure vertical document flow */
  .rec-list {
    display: grid;
    gap: 10px;
  }

  .skeleton-stack {
    display: grid;
    gap: 10px;
  }

  .feed-card {
    border: 1px solid rgba(0, 229, 255, 0.18);
    border-radius: 16px;
    background: rgba(6, 23, 46, 0.8);
    overflow: hidden;
    transition: border-color 160ms ease, background 160ms ease;
  }

  .feed-card.top-pick {
    border-color: rgba(0, 229, 255, 0.5);
    background: rgba(6, 23, 46, 0.96);
    box-shadow: 0 6px 24px rgba(0, 123, 255, 0.18);
  }

  .feed-card.expanded {
    border-color: rgba(90, 247, 255, 0.55);
  }

  .feed-card-trigger {
    width: 100%;
    border: none;
    background: transparent;
    color: inherit;
    padding: 12px;
    text-align: left;
    display: grid;
    gap: 9px;
    border-radius: 0;
  }

  .feed-card-trigger:focus {
    box-shadow: none;
  }

  .feed-card-main {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
  }

  .feed-identity {
    display: flex;
    align-items: center;
    gap: 9px;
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

  .hero-meta {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .hero-name-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .hero-name-row strong {
    font-size: 1rem;
    font-weight: 700;
    color: var(--p-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .hero-sub {
    font-size: 0.76rem;
    color: #9ec8e6;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .feed-metrics {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .score-badge {
    border-radius: 999px;
    padding: 4px 9px;
    font-size: 0.8rem;
    font-weight: 800;
    border: 1px solid rgba(0, 229, 255, 0.34);
    background: rgba(0, 71, 199, 0.32);
    color: var(--p-text);
    white-space: nowrap;
  }

  .score-badge.high {
    border-color: var(--p-cyan);
    background: rgba(0, 229, 255, 0.16);
    color: var(--p-ice);
  }

  .tier {
    border-radius: 8px;
    padding: 4px 8px;
    font-size: 0.74rem;
    font-weight: 800;
    color: #020712;
    white-space: nowrap;
  }

  .tier[data-tier="SS"],
  .tier[data-tier="S"] {
    background: #8be87c;
  }

  .tier[data-tier="A"],
  .tier[data-tier="B"] {
    background: #5af7ff;
  }

  .tier[data-tier="C"],
  .tier[data-tier="D"] {
    background: #b794ff;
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
    background: linear-gradient(90deg, var(--p-blue), var(--p-cyan));
  }

  .matchup-proof {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .vs-chips {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .vs-label {
    font-size: 0.72rem;
    color: var(--muted);
    font-weight: 600;
  }

  .vs-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px 2px 3px;
    border-radius: 999px;
    background: rgba(2, 7, 18, 0.62);
    border: 1px solid rgba(0, 229, 255, 0.16);
    color: #cfe6fb;
    font-size: 0.71rem;
    font-weight: 600;
  }

  .vs-more {
    font-size: 0.7rem;
    color: var(--p-ice);
    font-weight: 700;
  }

  .coverage-meta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.72rem;
    color: #9ec8e6;
    font-weight: 600;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .chevron {
    font-size: 0.62rem;
    color: var(--muted);
  }

  .feed-drawer {
    border-top: 1px solid rgba(0, 229, 255, 0.16);
    background: rgba(2, 7, 18, 0.56);
    padding: 11px 12px;
    display: grid;
    gap: 10px;
  }

  .drawer-breakdown {
    display: grid;
    gap: 7px;
  }

  .breakdown-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .breakdown-enemy {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--p-text);
    min-width: 0;
  }

  .breakdown-stats {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .mini-bar {
    width: 64px;
    height: 5px;
    border-radius: 999px;
    background: rgba(110, 168, 196, 0.2);
    overflow: hidden;
  }

  .mini-bar-fill {
    height: 100%;
    background: var(--p-cyan);
    border-radius: 999px;
  }

  .breakdown-pct {
    font-size: 0.76rem;
    font-weight: 700;
    color: var(--p-ice);
    min-width: 34px;
    text-align: right;
  }

  .breakdown-matches {
    font-size: 0.7rem;
    color: var(--muted);
    min-width: 44px;
    text-align: right;
  }

  .drawer-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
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
    background: rgba(6, 23, 46, 0.8);
    color: #c2e3ff;
    font-size: 0.69rem;
    font-weight: 600;
  }

  .drawer-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-left: auto;
    flex-wrap: wrap;
  }

  .draft-link {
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

  .draft-link--accent {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.26);
    color: var(--p-ice);
  }

  .empty {
    border: 1px dashed rgba(0, 229, 255, 0.24);
    border-radius: 16px;
    padding: 24px 16px;
    color: #a9cbe8;
    text-align: center;
    display: grid;
    gap: 10px;
    justify-items: center;
    font-weight: 600;
  }

  .empty-action {
    min-height: 40px;
    padding: 8px 14px;
    border-radius: 10px;
    border: 1px solid rgba(0, 229, 255, 0.38);
    background: rgba(0, 123, 255, 0.24);
    color: var(--p-text);
    font-size: 0.8rem;
    font-weight: 700;
  }

  .error {
    color: #ffc2c2;
    margin: 0 0 10px;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px solid rgba(255, 130, 130, 0.35);
    background: rgba(120, 32, 44, 0.35);
    font-size: 0.84rem;
  }

  /* Floating mobile CTA above bottom nav (60px height) */
  .floating-cta {
    position: fixed;
    left: 12px;
    right: 12px;
    bottom: calc(68px + env(safe-area-inset-bottom));
    z-index: 40;
    min-height: 48px;
    padding: 8px 14px;
    border-radius: 14px;
    border: 1px solid var(--p-cyan);
    background: rgba(6, 23, 46, 0.96);
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.55), 0 0 18px rgba(0, 229, 255, 0.22);
    color: var(--p-text);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .cta-left {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }

  .cta-text {
    font-size: 0.82rem;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cta-arrow {
    font-size: 1rem;
    font-weight: 800;
    color: var(--p-cyan);
    flex-shrink: 0;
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

  @media (min-width: 560px) and (max-width: 1023px) {
    .hero-grid {
      grid-template-columns: repeat(auto-fill, minmax(66px, 1fr));
    }
  }

  /* Desktop 2-column layout (>= 1024px) */
  @media (min-width: 1024px) {
    .counter-root {
      border: 1px solid rgba(0, 229, 255, 0.2);
      border-radius: 24px;
      padding: 20px;
      background: rgba(6, 23, 46, 0.48);
      box-shadow: 0 18px 40px rgba(0, 0, 0, 0.3);
    }

    .mobile-dock,
    .floating-cta,
    .back-to-top,
    .mobile-only-inline {
      display: none;
    }

    .desktop-head {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 16px;
      margin-bottom: 16px;
    }

    .title {
      margin-bottom: 4px;
      line-height: 1.08;
    }

    .head-sub {
      color: var(--muted);
      font-size: 0.88rem;
    }

    .desktop-head-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .engine-select {
      max-width: none;
      font-size: 0.82rem;
      padding: 8px 12px;
    }

    .clear-btn {
      min-height: 44px;
      border: 1px solid rgba(255, 130, 130, 0.3);
      background: rgba(120, 32, 44, 0.44);
      color: #ffd7da;
      border-radius: 11px;
      padding: 8px 14px;
      font-weight: 700;
      font-size: 0.82rem;
      white-space: nowrap;
    }

    .clear-btn:disabled {
      opacity: 0.45;
      cursor: not-allowed;
    }

    .desktop-only {
      display: block;
    }

    .mobile-hidden {
      display: block;
    }

    .layout {
      grid-template-columns: minmax(360px, 1.05fr) minmax(0, 1fr);
      gap: 16px;
      align-items: start;
    }

    .panel {
      border: 1px solid rgba(0, 229, 255, 0.18);
      border-radius: 18px;
      background: rgba(6, 23, 46, 0.65);
      padding: 14px;
    }

    .left-panel {
      position: sticky;
      top: 18px;
      max-height: calc(100vh - 36px);
      display: flex;
      flex-direction: column;
    }

    .panel-head {
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 10px;
    }

    .panel-head h2 {
      font-size: 1.12rem;
      margin-bottom: 2px;
    }

    .panel-head p {
      color: var(--muted);
      font-size: 0.8rem;
    }

    .enemy-search {
      font-size: 0.88rem;
      min-height: 40px;
      padding: 8px 34px 8px 12px;
    }

    .selected-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      margin-bottom: 10px;
    }

    .selected-chip {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 4px 9px 4px 4px;
      border-radius: 999px;
      border: 1px solid rgba(0, 229, 255, 0.34);
      background: rgba(0, 71, 199, 0.28);
      color: var(--p-text);
      font-size: 0.76rem;
      font-weight: 600;
    }

    .chip-x {
      color: var(--muted);
    }

    .hero-grid {
      grid-template-columns: repeat(auto-fill, minmax(60px, 1fr));
      flex: 1;
      overflow-y: auto;
      padding-right: 4px;
    }

    .hero-card {
      min-height: 72px;
    }

    .feed-sticky-head {
      position: sticky;
      top: 0;
      z-index: 10;
      background: rgba(6, 23, 46, 0.96);
      padding-bottom: 10px;
      margin-bottom: 10px;
      border-bottom: 1px solid rgba(0, 229, 255, 0.14);
    }

    .desktop-feed-filters {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .score-pill {
      border: 1px solid rgba(0, 229, 255, 0.36);
      background: rgba(0, 71, 199, 0.32);
      color: var(--p-ice);
      border-radius: 999px;
      padding: 5px 11px;
      font-size: 0.78rem;
      font-weight: 700;
      white-space: nowrap;
    }
  }

  .comfort-badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 999px;
    border: 1px solid rgba(251, 191, 36, 0.45);
    background: rgba(120, 53, 15, 0.34);
    color: #fde68a;
    font-size: 0.62rem;
    font-weight: 800;
  }

  .draft-link--pool {
    border-color: rgba(251, 191, 36, 0.58) !important;
    background: rgba(120, 53, 15, 0.34) !important;
    color: #fde68a !important;
  }

  .draft-link--down {
    border-color: rgba(251, 113, 133, 0.55) !important;
    background: rgba(136, 19, 55, 0.34) !important;
    color: #fecdd3 !important;
  }

  @media (prefers-reduced-motion: reduce) {
    .hero-card,
    .feed-card {
      transition: none;
    }
  }
</style>
