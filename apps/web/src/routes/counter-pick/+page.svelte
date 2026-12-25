<script lang="ts">
  import { browser } from "$app/environment";
  import { page } from "$app/stores";
  import { onMount } from "svelte";
  import { BadgeTier, HeroAvatar, Skeleton } from "@mlbb/ui";
  import {
    analyzeMatchupItemCounters,
    analyzeTeamDraftIntelligence,
    getHeroSpecificItemCounters,
    type CounterCompositionOption,
    type HeroBuildsPayload
  } from "@mlbb/shared";
  import { apiUrl } from "$lib/api";
  import { locale, t } from "$lib/i18n";
  import { buildShortCounterTips, fallbackCounterItems, normalizeRateToPercent } from "$lib/i18n/matchup-tips";
  import { engine, type RecommendationEngine } from "$lib/stores/engine";
  import { openHeroSheet } from "$lib/stores/hero-sheet";
  import {
    fetchCounterCompositions,
    fetchStatsData,
    fetchTierData,
    isTournamentEngine,
    tournamentEngineConfig
  } from "$lib/tournament-engines";
  import { getCachedHeroBuild, setCachedHeroBuild } from "$lib/components/HeroBuildPanel.svelte";
  import { scrollLock } from "$lib/scroll-lock";
  import CounterDraftPanel from "$lib/components/CounterDraftPanel.svelte";
  import DraftTacticalPanel from "$lib/components/DraftTacticalPanel.svelte";
  import LaneFilterBar from "$lib/components/LaneFilterBar.svelte";
  import MatchupItemCounterPanel from "$lib/components/MatchupItemCounterPanel.svelte";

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
    hero: Hero;
    displayScore: number;
    winDelta: number;
    tier?: string;
    matchups: Array<MatchupDetail & { enemy: Hero }>;
    sameLane: boolean;
    tips: string[];
  };

  export let data: { heroes: Hero[] };

  const TIER_WEIGHTS: Record<string, number> = { SS: 1.0, S: 0.83, A: 0.5, B: 0.17, C: 0, D: 0 };
  const heroMap = new Map(data.heroes.map((h) => [h.mlid, h]));

  let selectedEnemyMlids: number[] = [];
  let searchQuery = "";
  let pickerSheetOpen = false;
  let pickerLane = "";
  let pickerSearch = "";

  let resultLane = "";
  let loading = false;
  let errorMsg = "";
  let recommendations: Recommendation[] = [];
  let counterComps: CounterCompositionOption[] = [];
  let selectedCompIdx = 0;
  let counterDraftModeRequested = false;
  let counterDraftRank: number | null = null;
  let popularHeroes: Hero[] = [];
  let buildItemsByMlid: Record<number, Array<{ name: string; imageUrl: string }>> = {};

  let appliedHeroParam = "";
  let lastEngine: RecommendationEngine = $engine;
  let analyzeController: AbortController | null = null;
  let analyzeTimer: ReturnType<typeof setTimeout> | null = null;

  $: selectedEnemies = selectedEnemyMlids
    .map((id) => heroMap.get(id))
    .filter((h): h is Hero => Boolean(h));

  $: qNorm = searchQuery.trim().toLowerCase();
  $: dropdownMatches = qNorm
    ? data.heroes
        .filter((h) => !selectedEnemyMlids.includes(h.mlid) && h.name.toLowerCase().includes(qNorm))
        .slice(0, 6)
    : [];

  $: pickerQNorm = pickerSearch.trim().toLowerCase();
  $: pickerHeroes = data.heroes.filter((h) => {
    if (pickerLane && !h.lanes?.includes(pickerLane)) return false;
    if (pickerQNorm && !h.name.toLowerCase().includes(pickerQNorm)) return false;
    return true;
  });

  $: isCounterDraftMode = counterDraftModeRequested && selectedEnemyMlids.length === 5;
  $: activeCounterComp =
    isCounterDraftMode && counterComps.length > 0
      ? counterComps[Math.min(selectedCompIdx, counterComps.length - 1)] ?? null
      : null;
  $: activeCounterHeroObjs = activeCounterComp
    ? activeCounterComp.heroMlids
        .map((id) => heroMap.get(id))
        .filter((h): h is Hero => Boolean(h))
    : [];

  $: visibleCounters = (() => {
    if (!resultLane) return recommendations;
    return recommendations.filter((r) => r.hero.lanes?.includes(resultLane));
  })();

  $: top3 = visibleCounters.slice(0, 3);
  $: rest = isCounterDraftMode ? visibleCounters.slice(0, 15) : visibleCounters.slice(3, 18);

  $: heroParam = $page.url.searchParams.get("hero") ?? "";
  $: modeParam = $page.url.searchParams.get("mode") ?? "";
  $: rankParam = $page.url.searchParams.get("rank") ?? "";
  $: engParam = $page.url.searchParams.get("eng") ?? "";
  $: urlKey = `${heroParam}|${modeParam}|${rankParam}|${engParam}`;
  $: if (browser && heroParam && urlKey !== appliedHeroParam) {
    appliedHeroParam = urlKey;
    const normalizedEng = engParam.trim().replace(/-/g, "_");
    if (normalizedEng && isTournamentEngine(normalizedEng) && normalizedEng !== $engine) {
      engine.set(normalizedEng);
      lastEngine = normalizedEng;
    }
    counterDraftModeRequested = modeParam === "counter-draft";
    const parsedRank = Number(rankParam);
    counterDraftRank = Number.isInteger(parsedRank) && parsedRank > 0 ? parsedRank : null;
    selectedCompIdx = 0;

    const ids = Array.from(
      new Set(
        heroParam
          .split(",")
          .map((s) => Number(s.trim()))
          .filter((id) => Number.isInteger(id) && heroMap.has(id))
      )
    ).slice(0, 5);
    if (ids.length > 0) {
      selectedEnemyMlids = ids;
      scheduleAnalyze(0);
    }
  }

  $: if (browser && $engine !== lastEngine) {
    lastEngine = $engine;
    void loadPopular($engine);
    if (selectedEnemyMlids.length > 0) scheduleAnalyze(40);
  }

  async function loadPopular(eng: string) {
    const statsRes = await fetchStatsData(eng);
    if (!statsRes?.items) {
      popularHeroes = data.heroes.slice(0, 12);
      return;
    }
    const ranked = statsRes.items
      .map((s) => ({
        hero: heroMap.get(Number(s.mlid)),
        pressure: normalizeRateToPercent(s.banRate, eng) * 0.7 + normalizeRateToPercent(s.pickRate, eng) * 0.3
      }))
      .filter((x): x is { hero: Hero; pressure: number } => Boolean(x.hero))
      .sort((a, b) => b.pressure - a.pressure)
      .slice(0, 12)
      .map((x) => x.hero);
    popularHeroes = ranked.length > 0 ? ranked : data.heroes.slice(0, 12);
  }

  onMount(() => {
    void loadPopular($engine);
    return () => {
      if (analyzeTimer) clearTimeout(analyzeTimer);
      analyzeController?.abort();
    };
  });

  function scheduleAnalyze(delay = 120) {
    if (analyzeTimer) clearTimeout(analyzeTimer);
    if (selectedEnemyMlids.length === 0) {
      analyzeController?.abort();
      recommendations = [];
      counterComps = [];
      selectedCompIdx = 0;
      errorMsg = "";
      loading = false;
      return;
    }
    analyzeTimer = setTimeout(() => {
      void runAnalyze();
    }, delay);
  }

  async function fetchBuildIconsForTop(recs: Recommendation[]) {
    const topTargets = recs.slice(0, 3);
    await Promise.all(
      topTargets.map(async (rec) => {
        if (buildItemsByMlid[rec.mlid]) return;
        const cached = getCachedHeroBuild(rec.mlid);
        const pickItems = (p: HeroBuildsPayload) => {
          const v = p.variants?.[0];
          if (!v) return [];
          const combined = [...(v.situationalItems ?? []).slice(0, 2), ...(v.items ?? []).slice(0, 3)];
          return combined.slice(0, 3).map((it) => ({ name: it.name, imageUrl: it.imageUrl }));
        };
        if (cached) {
          buildItemsByMlid = { ...buildItemsByMlid, [rec.mlid]: pickItems(cached) };
          return;
        }
        try {
          const res = await fetch(apiUrl(`/heroes/${rec.mlid}/builds`));
          if (!res.ok) return;
          const payload = (await res.json()) as HeroBuildsPayload;
          setCachedHeroBuild(rec.mlid, payload);
          buildItemsByMlid = { ...buildItemsByMlid, [rec.mlid]: pickItems(payload) };
        } catch {
          // fallback chips render automatically
        }
      })
    );
  }

  async function runAnalyze() {
    analyzeController?.abort();
    const controller = new AbortController();
    analyzeController = controller;
    loading = true;
    errorMsg = "";

    const eng = $engine;
    const config = tournamentEngineConfig(eng);
    if (!config) {
      loading = false;
      return;
    }

    try {
      const shouldFetchCounterDraft = counterDraftModeRequested && selectedEnemyMlids.length === 5;
      const [tierRes, counterCompRes, counterResults] = await Promise.all([
        fetchTierData(eng, controller.signal),
        shouldFetchCounterDraft
          ? fetchCounterCompositions(eng, selectedEnemyMlids, 3, controller.signal)
          : Promise.resolve(null),
        Promise.all(
          selectedEnemyMlids.map((id) =>
            fetch(apiUrl(`${config.counterBasePath}/${id}`), { signal: controller.signal }).then((r) =>
              r.json() as Promise<{
                items?: Array<{
                  enemyMlid: number;
                  score: number;
                  matches?: number;
                  wins?: number;
                  sameLaneMatches?: number;
                }>;
              }>
            )
          )
        )
      ]);
      if (controller.signal.aborted) return;

      counterComps = shouldFetchCounterDraft ? counterCompRes?.options ?? [] : [];
      if (selectedCompIdx >= counterComps.length) selectedCompIdx = 0;

      const tierMap = new Map<number, string>();
      for (const item of tierRes?.items ?? []) {
        tierMap.set(Number(item.mlid), String(item.tier));
      }

      const scoreSum = new Map<number, number>();
      const matchMap = new Map<number, MatchupDetail[]>();

      counterResults.forEach((result, idx) => {
        const targetEnemy = selectedEnemyMlids[idx];
        for (const row of result.items ?? []) {
          const cMlid = Number(row.enemyMlid);
          const norm = row.score > 1 ? Math.min(1, row.score / 100) : Math.max(0, Math.min(1, row.score));
          scoreSum.set(cMlid, (scoreSum.get(cMlid) ?? 0) + norm);
          const list = matchMap.get(cMlid) ?? [];
          list.push({
            enemyMlid: targetEnemy,
            scorePct: Math.round(norm * 100),
            matches: row.matches ?? 0,
            wins: row.wins ?? 0,
            sameLaneMatches: row.sameLaneMatches ?? 0
          });
          matchMap.set(cMlid, list);
        }
      });

      const enemySet = new Set(selectedEnemyMlids);
      const count = Math.max(1, selectedEnemyMlids.length);

      const merged: Recommendation[] = Array.from(scoreSum.entries())
        .filter(([mlid]) => !enemySet.has(mlid) && heroMap.has(mlid))
        .map(([mlid, sum]) => {
          const hero = heroMap.get(mlid)!;
          const tier = tierMap.get(mlid);
          const avg = sum / count;
          const displayScore = Math.min(99, Math.round((avg * 0.96 + (TIER_WEIGHTS[tier ?? "D"] ?? 0.35) * 0.04) * 100));
          const matchups = (matchMap.get(mlid) ?? [])
            .map((m) => ({ ...m, enemy: heroMap.get(m.enemyMlid)! }))
            .filter((m) => Boolean(m.enemy))
            .sort((a, b) => b.scorePct - a.scorePct);
          const primaryEnemy = matchups[0]?.enemy ?? selectedEnemies[0];
          const sameLane = Boolean(
            matchups.some((m) => m.sameLaneMatches > 0) ||
              primaryEnemy?.lanes?.some((l) => hero.lanes?.includes(l))
          );
          const winDelta = Number(((avg - 0.48) * 18).toFixed(1));
          return {
            mlid,
            hero,
            displayScore,
            winDelta: Math.max(0.8, winDelta),
            tier,
            matchups,
            sameLane,
            tips: buildShortCounterTips({
              counterRole: hero.rolePrimary,
              enemyName: primaryEnemy?.name ?? "enemy",
              enemyRole: primaryEnemy?.rolePrimary ?? "",
              enemyHero: primaryEnemy,
              sameLane,
              locale: $locale
            })
          };
        })
        .sort((a, b) => b.displayScore - a.displayScore)
        .slice(0, 30);

      recommendations = merged;
      if (merged.length === 0) errorMsg = $t.counter.noCountersError;
      void fetchBuildIconsForTop(merged);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      errorMsg = $t.counter.noCountersError;
    } finally {
      if (analyzeController === controller) {
        analyzeController = null;
        loading = false;
      }
    }
  }

  function addEnemy(mlid: number) {
    if (selectedEnemyMlids.includes(mlid)) {
      removeEnemy(mlid);
      return;
    }
    if (selectedEnemyMlids.length >= 5) {
      errorMsg = $t.counter.maxEnemies;
      return;
    }
    errorMsg = "";
    selectedEnemyMlids = [...selectedEnemyMlids, mlid];
    searchQuery = "";
    scheduleAnalyze(60);
  }

  function removeEnemy(mlid: number) {
    selectedEnemyMlids = selectedEnemyMlids.filter((id) => id !== mlid);
    if (selectedEnemyMlids.length < 5) {
      counterComps = [];
      selectedCompIdx = 0;
    }
    scheduleAnalyze(60);
  }

  function clearAll() {
    selectedEnemyMlids = [];
    recommendations = [];
    counterComps = [];
    selectedCompIdx = 0;
    counterDraftModeRequested = false;
    counterDraftRank = null;
    resultLane = "";
    errorMsg = "";
    if (browser) window.history.replaceState(null, "", "/counter-pick");
  }

  function shortItemName(name: string): string {
    const words = name.replace(/\bof the\b/gi, "of").trim().split(/\s+/);
    if (words.length <= 2) return name;
    return words.slice(0, 2).join(" ");
  }
</script>

<svelte:head>
  <title>{$t.counter.title} — DraftArenaX</title>
</svelte:head>

<section class="counter-page">
  <!-- Sticky Enemy Picker Header -->
  <div class="sticky-dock">
    <div class="dock-head">
      <span class="dock-label">{$t.counter.enemyLabel} ({selectedEnemyMlids.length}/5)</span>
      <div class="dock-btns">
        <button type="button" class="mini-btn" on:click={() => (pickerSheetOpen = true)}>
          {$t.counter.addEnemy}
        </button>
        {#if selectedEnemyMlids.length > 0}
          <button type="button" class="mini-btn danger" on:click={clearAll}>
            {$t.counter.clearAll}
          </button>
        {/if}
      </div>
    </div>

    <div class="search-wrap">
      <svg class="s-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <line x1="20" y1="20" x2="16.2" y2="16.2" />
      </svg>
      <input
        type="search"
        bind:value={searchQuery}
        placeholder={$t.counter.searchPlaceholder}
        autocomplete="off"
        spellcheck="false"
      />
      {#if dropdownMatches.length > 0}
        <div class="dropdown">
          {#each dropdownMatches as h (h.mlid)}
            <button type="button" class="drop-row" on:click={() => addEnemy(h.mlid)}>
              <HeroAvatar name={h.name} imageKey={h.imageKey} size={28} />
              <strong>{h.name}</strong>
              <span class="drop-lane">{(h.lanes?.[0] ?? "").toUpperCase()}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>

    {#if selectedEnemies.length > 0}
      <div class="chip-rail">
        {#each selectedEnemies as enemy (enemy.mlid)}
          <button type="button" class="enemy-chip" on:click={() => removeEnemy(enemy.mlid)}>
            <HeroAvatar name={enemy.name} imageKey={enemy.imageKey} size={22} />
            <span>{enemy.name}</span>
            <span class="chip-x">×</span>
          </button>
        {/each}
      </div>

      {#if !isCounterDraftMode}
        <div class="filter-bar">
          <div class="lane-inline">
            <LaneFilterBar selected={resultLane} onSelect={(lane) => (resultLane = lane)} />
          </div>
        </div>
      {/if}
    {/if}
  </div>

  {#if errorMsg}
    <p class="err-banner" role="alert">{errorMsg}</p>
  {/if}

  <!-- Empty State: 1-Tap Popular Enemy Grid -->
  {#if selectedEnemyMlids.length === 0}
    <div class="popular-box">
      <div class="pop-head">
        <h2>{$t.counter.popularTitle}</h2>
        <p>{$t.counter.popularSub}</p>
      </div>
      <div class="pop-grid">
        {#each popularHeroes as hero (hero.mlid)}
          <button type="button" class="pop-tile" on:click={() => addEnemy(hero.mlid)}>
            <HeroAvatar name={hero.name} imageKey={hero.imageKey} size={48} />
            <span>{hero.name}</span>
          </button>
        {/each}
      </div>
    </div>
  {:else if loading}
    <div class="skel-stack">
      <Skeleton height="156px" />
      <Skeleton height="156px" />
      <Skeleton height="156px" />
    </div>
  {:else if isCounterDraftMode && activeCounterComp}
    <!-- Seamless 5v5 Counter Draft Blueprint Mode (from Home #1-#5 Draft 5 Hero Terkuat) -->
    <CounterDraftPanel
      options={counterComps}
      selectedIdx={selectedCompIdx}
      onSelect={(i) => (selectedCompIdx = i)}
      {selectedEnemies}
      {heroMap}
      metaRank={counterDraftRank}
    />

    <!-- Live Power Spike, Game Plan & Vulnerabilities for Selected Counter Draft -->
    <DraftTacticalPanel analysis={analyzeTeamDraftIntelligence(activeCounterHeroObjs, selectedEnemies)} />

    <!-- 5v5 Matchup-Aware Item Counter Engine + Battle Spell & Emblem Talents -->
    <MatchupItemCounterPanel plan={analyzeMatchupItemCounters(selectedEnemies)} />

    <!-- Alternative Counters (lane-filterable for quick 1-2 hero swaps) -->
    {#if recommendations.length > 0}
      <section class="section">
        <div class="sec-head">
          <h2>{$t.counter.moreCountersTitle}</h2>
        </div>
        <LaneFilterBar selected={resultLane} onSelect={(lane) => (resultLane = lane)} />
        {#if rest.length === 0}
          <div class="empty-box">
            <p>{$t.counter.emptyFiltered}</p>
            <button type="button" class="reset-btn" on:click={() => (resultLane = "")}>
              {$t.common.reset}
            </button>
          </div>
        {:else}
          <div class="alt-list">
            {#each rest as rec, idx (rec.mlid)}
              <button
                type="button"
                class="alt-row"
                on:click={() => openHeroSheet(rec.mlid, "stats")}
              >
                <span class="alt-rank">#{idx + 1}</span>
                <HeroAvatar name={rec.hero.name} imageKey={rec.hero.imageKey} size={36} />
                <div class="alt-meta">
                  <strong>{rec.hero.name}</strong>
                  <span>{rec.hero.lanes.map((l) => l.toUpperCase()).join(" / ")}</span>
                </div>
                {#if rec.tier}<BadgeTier tier={rec.tier} size="xs" />{/if}
                <span class="alt-score">{rec.displayScore}%</span>
              </button>
            {/each}
          </div>
        {/if}
      </section>
    {/if}
  {:else if visibleCounters.length === 0}
    <div class="empty-box">
      <p>{$t.counter.emptyFiltered}</p>
      <button type="button" class="reset-btn" on:click={() => (resultLane = "")}>
        {$t.common.reset}
      </button>
    </div>
  {:else}
    <!-- Top 3 Hard Counters -->
    <section class="section">
      <div class="sec-head">
        <h2>{$t.counter.top3Title}</h2>
      </div>

      <div class="top-cards">
        {#each top3 as rec, idx (rec.mlid)}
          {@const primaryEnemy = rec.matchups[0]?.enemy ?? selectedEnemies[0]}
          {@const fetchedItems = buildItemsByMlid[rec.mlid] ?? []}
          {@const heroCounterItems = primaryEnemy ? getHeroSpecificItemCounters(primaryEnemy) : fallbackCounterItems(primaryEnemy?.rolePrimary ?? "")}

          <article class="hard-card" class:first={idx === 0}>
            <div class="hard-head">
              <span class="rank" class:gold={idx === 0}>#{idx + 1}</span>
              <button
                type="button"
                class="hero-btn"
                on:click={() => openHeroSheet(rec.mlid, "stats")}
              >
                <HeroAvatar name={rec.hero.name} imageKey={rec.hero.imageKey} size={48} />
                <div class="hero-id">
                  <div class="name-line">
                    <strong>{rec.hero.name}</strong>
                    {#if rec.tier}<BadgeTier tier={rec.tier} size="xs" />{/if}
                  </div>
                  <span class="lane-line">
                    {rec.hero.lanes.map((l) => l.toUpperCase()).join(" / ")}
                    · {rec.sameLane ? $t.sheet.laneMatchup : $t.sheet.compMatchup}
                  </span>
                </div>
              </button>

              <div class="delta-col">
                <span class="delta-num">+{rec.winDelta.toFixed(1)}%</span>
                <span class="delta-lbl">WR EDGE</span>
              </div>
            </div>

            <div class="score-bar-row">
              <div class="bar-track" aria-hidden="true">
                <div class="bar-fill" style={`width:${rec.displayScore}%`}></div>
              </div>
              <span class="score-txt">{rec.displayScore}% {$t.counter.scoreLabel}</span>
            </div>

            <div class="items-row">
              <span class="items-lbl">{fetchedItems.length > 0 ? $t.counter.coreBuildLabel : $t.counter.keyItems}</span>
              <div class="items-chips">
                {#if fetchedItems.length > 0}
                  {#each fetchedItems as it}
                    <span class="it-chip">
                      {#if it.imageUrl}
                        <img src={it.imageUrl} alt={it.name} width="18" height="18" referrerpolicy="no-referrer" loading="lazy" />
                      {/if}
                      <span>{shortItemName(it.name)}</span>
                    </span>
                  {/each}
                {:else}
                  {#each heroCounterItems as fi}
                    <span class="it-chip">
                      {#if fi.imageUrl}
                        <img src={fi.imageUrl} alt={fi.name} width="18" height="18" referrerpolicy="no-referrer" loading="lazy" />
                      {/if}
                      <span>{fi.name}</span>
                    </span>
                  {/each}
                {/if}
              </div>
            </div>

            <ul class="tips-list">
              {#each rec.tips as tip}
                <li>{tip}</li>
              {/each}
            </ul>

            <div class="card-foot">
              <button
                type="button"
                class="foot-pill primary"
                on:click={() => openHeroSheet(rec.mlid, "build")}
              >
                {$t.counter.statsBuildBtn} →
              </button>
            </div>
          </article>
        {/each}
      </div>
    </section>

    <!-- 5v5 Matchup-Aware Item Counter Engine -->
    <MatchupItemCounterPanel plan={analyzeMatchupItemCounters(selectedEnemies)} />

    <!-- Alternative Counters -->
    {#if rest.length > 0}
      <section class="section">
        <div class="sec-head">
          <h2>{$t.counter.moreCountersTitle}</h2>
        </div>
        <div class="alt-list">
          {#each rest as rec, idx (rec.mlid)}
            <button
              type="button"
              class="alt-row"
              on:click={() => openHeroSheet(rec.mlid, "stats")}
            >
              <span class="alt-rank">#{idx + 4}</span>
              <HeroAvatar name={rec.hero.name} imageKey={rec.hero.imageKey} size={36} />
              <div class="alt-meta">
                <strong>{rec.hero.name}</strong>
                <span>{rec.hero.lanes.map((l) => l.toUpperCase()).join(" / ")}</span>
              </div>
              {#if rec.tier}<BadgeTier tier={rec.tier} size="xs" />{/if}
              <span class="alt-score">{rec.displayScore}%</span>
            </button>
          {/each}
        </div>
      </section>
    {/if}
  {/if}
</section>

<!-- Full Enemy Grid Bottom Sheet -->
{#if pickerSheetOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="sheet-bg" use:scrollLock on:click={() => (pickerSheetOpen = false)}>
    <div class="picker-sheet" role="dialog" tabindex="-1" aria-modal="true" aria-label={$t.counter.pickerTitle} on:click|stopPropagation>
      <div class="handle"></div>
      <div class="picker-head">
        <h2>{$t.counter.pickerTitle} ({selectedEnemyMlids.length}/5)</h2>
        <button type="button" class="close-btn" on:click={() => (pickerSheetOpen = false)}>×</button>
      </div>
      <input
        class="picker-search"
        type="search"
        bind:value={pickerSearch}
        placeholder={$t.counter.searchPlaceholder}
      />
      <LaneFilterBar selected={pickerLane} onSelect={(l) => (pickerLane = l)} />
      <div class="picker-grid">
        {#each pickerHeroes as h (h.mlid)}
          {@const active = selectedEnemyMlids.includes(h.mlid)}
          <button
            type="button"
            class="picker-tile"
            class:active
            disabled={!active && selectedEnemyMlids.length >= 5}
            on:click={() => addEnemy(h.mlid)}
          >
            <HeroAvatar name={h.name} imageKey={h.imageKey} size={42} />
            <span>{h.name}</span>
          </button>
        {/each}
      </div>
    </div>
  </div>
{/if}

<style>
  .counter-page {
    display: grid;
    gap: 14px;
    max-width: 960px;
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

  .dock-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .dock-label {
    font-size: 0.72rem;
    font-weight: 800;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--text-secondary);
  }

  .dock-btns {
    display: flex;
    gap: 6px;
  }

  .mini-btn {
    min-height: 28px;
    padding: 0 10px;
    border-radius: 999px;
    border: 1px solid var(--border-default);
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-size: 0.7rem;
    font-weight: 800;
  }

  .mini-btn.danger {
    color: var(--accent-crimson);
    border-color: rgba(244, 63, 94, 0.35);
    background: var(--accent-crimson-bg);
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
    min-height: 40px;
    padding: 0 12px 0 34px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 0.86rem;
  }

  .dropdown {
    position: absolute;
    top: calc(100% + 5px);
    left: 0;
    right: 0;
    z-index: 45;
    padding: 5px;
    border-radius: 12px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-default);
    box-shadow: var(--shadow-soft);
    display: grid;
    gap: 3px;
  }

  .drop-row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 8px;
    border: none;
    border-radius: 8px;
    background: transparent;
    color: var(--text-primary);
    text-align: left;
  }

  .drop-row:hover {
    background: var(--bg-interactive);
  }

  .drop-row strong {
    flex: 1;
    font-size: 0.84rem;
  }

  .drop-lane {
    font-size: 0.62rem;
    font-weight: 800;
    color: var(--text-muted);
  }

  .chip-rail {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .chip-rail::-webkit-scrollbar {
    display: none;
  }

  .enemy-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 3px 9px 3px 4px;
    border-radius: 999px;
    border: 1px solid rgba(244, 63, 94, 0.4);
    background: var(--accent-crimson-bg);
    color: var(--text-primary);
    font-size: 0.74rem;
    font-weight: 700;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .chip-x {
    color: var(--accent-crimson);
    font-weight: 800;
    font-size: 0.92rem;
  }

  .filter-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .lane-inline {
    flex: 1;
    min-width: 0;
  }

  .popular-box {
    display: grid;
    gap: 12px;
  }

  .pop-head h2 {
    font-size: 0.96rem;
    font-weight: 800;
  }

  .pop-head p {
    margin-top: 2px;
    font-size: 0.76rem;
    color: var(--text-secondary);
  }

  .pop-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 8px;
  }

  .pop-tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    padding: 10px 6px;
    border-radius: 12px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    min-width: 0;
  }

  .pop-tile:hover {
    border-color: var(--accent-crimson);
    background: var(--bg-elevated);
  }

  .pop-tile span {
    font-size: 0.7rem;
    font-weight: 700;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .section {
    display: grid;
    gap: 10px;
  }

  .sec-head h2 {
    font-size: 0.86rem;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--text-secondary);
  }

  .top-cards {
    display: grid;
    gap: 10px;
  }

  .hard-card {
    display: grid;
    gap: 10px;
    padding: 13px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .hard-card.first {
    border-color: rgba(245, 184, 65, 0.36);
    background: linear-gradient(160deg, rgba(245, 184, 65, 0.08) 0%, var(--bg-surface) 58%);
  }

  .hard-head {
    display: flex;
    align-items: center;
    gap: 9px;
  }

  .rank {
    font-family: var(--font-display);
    font-size: 1.05rem;
    font-weight: 800;
    color: var(--text-muted);
    min-width: 24px;
  }

  .rank.gold {
    color: var(--accent-gold);
  }

  .hero-btn {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 9px;
    background: transparent;
    border: none;
    padding: 0;
    text-align: left;
    color: var(--text-primary);
    min-width: 0;
  }

  .hero-id {
    min-width: 0;
    display: grid;
    gap: 2px;
  }

  .name-line {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .name-line strong {
    font-size: 0.94rem;
    font-weight: 800;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .lane-line {
    font-size: 0.66rem;
    font-weight: 700;
    color: var(--text-secondary);
  }

  .delta-col {
    display: grid;
    justify-items: end;
    flex-shrink: 0;
  }

  .delta-num {
    font-family: var(--font-display);
    font-size: 1.35rem;
    font-weight: 800;
    line-height: 0.95;
    color: var(--accent-emerald);
  }

  .delta-lbl {
    font-size: 0.56rem;
    font-weight: 800;
    letter-spacing: 0.05em;
    color: var(--text-muted);
    margin-top: 2px;
  }

  .score-bar-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .bar-track {
    flex: 1;
    height: 5px;
    border-radius: 999px;
    background: var(--bg-interactive);
    overflow: hidden;
  }

  .bar-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--accent-emerald), var(--accent-gold));
  }

  .score-txt {
    font-size: 0.66rem;
    font-weight: 700;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .items-row {
    display: grid;
    gap: 5px;
  }

  .items-lbl {
    font-size: 0.62rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
  }

  .items-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .it-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px 3px 4px;
    border-radius: 999px;
    border: 1px solid var(--border-default);
    background: var(--bg-elevated);
    font-size: 0.68rem;
    font-weight: 700;
    color: var(--text-primary);
  }

  .it-chip img {
    width: 18px;
    height: 18px;
    border-radius: 999px;
    object-fit: cover;
  }

  .tips-list {
    margin: 0;
    padding-left: 16px;
    display: grid;
    gap: 3px;
    font-size: 0.74rem;
    line-height: 1.38;
    color: var(--text-secondary);
  }

  .card-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding-top: 4px;
    border-top: 1px solid var(--border-subtle);
  }

  .foot-pill {
    min-height: 32px;
    padding: 0 9px;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: 0.7rem;
    font-weight: 700;
  }

  .foot-pill.primary {
    margin-left: auto;
    color: var(--text-primary);
    border-color: var(--border-default);
  }

  .alt-list {
    display: grid;
    gap: 6px;
  }

  .alt-row {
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

  .alt-rank {
    font-family: var(--font-display);
    font-size: 0.9rem;
    font-weight: 800;
    color: var(--text-muted);
    width: 24px;
  }

  .alt-meta {
    flex: 1;
    min-width: 0;
  }

  .alt-meta strong {
    display: block;
    font-size: 0.84rem;
    font-weight: 700;
  }

  .alt-meta span {
    font-size: 0.64rem;
    color: var(--text-muted);
    font-weight: 700;
  }

  .alt-score {
    font-family: var(--font-display);
    font-size: 1.05rem;
    font-weight: 800;
    color: var(--accent-emerald);
  }

  .skel-stack,
  .err-banner,
  .empty-box {
    display: grid;
    gap: 8px;
  }

  .err-banner {
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--accent-crimson-bg);
    border: 1px solid rgba(244, 63, 94, 0.35);
    color: var(--accent-crimson);
    font-size: 0.8rem;
    font-weight: 600;
  }

  .empty-box {
    justify-items: center;
    padding: 20px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-secondary);
  }

  .reset-btn {
    min-height: 36px;
    padding: 0 14px;
    border-radius: 9px;
    background: var(--accent-gold);
    color: #0B0D12;
    font-weight: 800;
    border: none;
  }

  /* Picker Bottom Sheet */
  .sheet-bg {
    position: fixed;
    inset: 0;
    z-index: 120;
    background: rgba(5, 7, 12, 0.75);
    display: flex;
    align-items: flex-end;
    justify-content: center;
    touch-action: none;
    overscroll-behavior: contain;
  }

  .picker-sheet {
    width: 100%;
    max-width: 560px;
    max-height: 85dvh;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-default);
    border-bottom: none;
    border-radius: 22px 22px 0 0;
    padding: 8px 14px calc(18px + env(safe-area-inset-bottom));
  }

  .handle {
    width: 36px;
    height: 4px;
    border-radius: 999px;
    background: rgba(235, 240, 255, 0.22);
    margin: 0 auto;
  }

  .picker-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .picker-head h2 {
    font-size: 0.95rem;
    font-weight: 800;
  }

  .close-btn {
    width: 34px;
    height: 34px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-interactive);
    color: var(--text-primary);
    font-size: 1.2rem;
    padding: 0;
  }

  .picker-search {
    min-height: 40px;
    padding: 0 12px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 0.86rem;
  }

  .picker-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 7px;
    overflow-y: auto;
    overscroll-behavior: contain;
    -webkit-overflow-scrolling: touch;
    padding-bottom: 6px;
  }

  .picker-tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 8px 4px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
  }

  .picker-tile.active {
    border-color: var(--accent-crimson);
    background: var(--accent-crimson-bg);
  }

  .picker-tile:disabled {
    opacity: 0.4;
  }

  .picker-tile span {
    font-size: 0.66rem;
    font-weight: 700;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (min-width: 720px) {
    .pop-grid {
      grid-template-columns: repeat(6, minmax(0, 1fr));
    }
    .picker-grid {
      grid-template-columns: repeat(6, minmax(0, 1fr));
    }
  }

  @media (min-width: 1024px) {
    .counter-page {
      padding: 0 0 32px;
    }
    .sticky-dock {
      top: 0;
      margin: 0;
      padding: 0 0 12px;
      background: var(--bg-canvas);
    }
    .sheet-bg {
      align-items: center;
    }
    .picker-sheet {
      border-bottom: 1px solid var(--border-default);
      border-radius: 20px;
    }
    .handle {
      display: none;
    }
  }
</style>
