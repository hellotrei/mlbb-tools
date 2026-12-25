<script lang="ts">
  import { BadgeTier, HeroAvatar, Skeleton } from "@mlbb/ui";
  import { getHeroSpecificItemCounters } from "@mlbb/shared";
  import { apiUrl } from "$lib/api";
  import { locale, t } from "$lib/i18n";
  import {
    buildShortCounterTips,
    localizedPriority,
    localizedRisk,
    localizedSpike,
    normalizeRateToPercent
  } from "$lib/i18n/matchup-tips";
  import { comfortPool, toggleComfortHero } from "$lib/comfort-pool";
  import { engine } from "$lib/stores/engine";
  import { closeHeroSheet, heroSheet, setHeroSheetTab, type HeroSheetTab } from "$lib/stores/hero-sheet";
  import { moverByMlid } from "$lib/stores/movers";
  import { fetchCounterData, fetchHeroProfile, fetchStatsData, fetchTierData } from "$lib/tournament-engines";
  import { scrollLock } from "$lib/scroll-lock";
  import { getHeroInsight } from "$lib/hero-stats-insight";
  import HeroBuildPanel from "./HeroBuildPanel.svelte";
  import MetricMiniBar from "./MetricMiniBar.svelte";
  import Sparkline from "./Sparkline.svelte";

  type HeroMetaLite = {
    mlid: number;
    name: string;
    rolePrimary: string;
    roleSecondary?: string | null;
    lanes: string[];
    specialities?: string[];
    imageKey: string;
  };

  export let heroes: HeroMetaLite[] = [];

  type LoadedStats = {
    winRate: number;
    pickRate: number;
    banRate: number;
    tier: string | null;
  };

  type CounterItem = {
    mlid: number;
    name: string;
    imageKey: string;
    rolePrimary: string;
    lanes: string[];
    tier: string | null;
    scorePct: number;
    sameLane: boolean;
    tips: string[];
  };

  type SynergyItem = {
    mlid: number;
    name: string;
    imageKey: string;
    laneLabel: string;
    scorePct: number;
    tier: string | null;
  };

  const SHORT_LANE: Record<string, string> = {
    exp: "EXP",
    jungle: "JGL",
    mid: "MID",
    gold: "GLD",
    roam: "ROM"
  };

  let statsCache = new Map<string, Map<number, LoadedStats>>();
  let counterCache = new Map<string, CounterItem[]>();
  let synergyCache = new Map<string, { items: SynergyItem[]; fallback: boolean }>();

  let currentStats: LoadedStats | null = null;
  let statsLoading = false;
  let counters: CounterItem[] = [];
  let countersLoading = false;
  let synergies: SynergyItem[] = [];
  let synergiesLoading = false;
  let synergyFallback = false;
  let synergyReqSeq = 0;
  let lastSynergyKey = "";
  let feedbackVotes: Record<string, "up" | "down"> = {};
  let failedItemIcons: Record<string, boolean> = {};
  let selectedItemId: string | null = null;
  let lastSheetMlid: number | null = null;
  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartScrollTop = 0;
  let touchStartTime = 0;
  let touchVerticalLocked = false;
  let sheetBodyEl: HTMLDivElement | null = null;
  let counterReqSeq = 0;
  let lastCounterKey = "";

  $: heroByMlid = new Map(heroes.map((h) => [h.mlid, h]));
  $: activeHero = $heroSheet.mlid ? heroByMlid.get($heroSheet.mlid) ?? null : null;
  $: if ($heroSheet.mlid !== lastSheetMlid) {
    lastSheetMlid = $heroSheet.mlid;
    selectedItemId = null;
  }
  $: smartCounterItems = activeHero ? getHeroSpecificItemCounters(activeHero) : [];
  $: selectedItem = smartCounterItems.find((i) => i.id === selectedItemId) ?? null;
  $: trend = $heroSheet.mlid ? $moverByMlid.get($heroSheet.mlid) ?? null : null;
  $: insight = currentStats
    ? getHeroInsight({
        winRate: currentStats.winRate,
        pickRate: currentStats.pickRate,
        banRate: currentStats.banRate
      })
    : null;

  $: if ($heroSheet.open && $heroSheet.mlid) {
    void loadHeroStats($engine, $heroSheet.mlid);
    if ($heroSheet.tab === "stats") {
      void loadHeroSynergies($engine, $heroSheet.mlid);
    }
    if ($heroSheet.tab === "counter") {
      void loadHeroCounters($engine, $heroSheet.mlid, $locale);
    }
  }

  async function loadHeroStats(eng: string, mlid: number) {
    let engMap = statsCache.get(eng);
    if (engMap?.has(mlid)) {
      currentStats = engMap.get(mlid) ?? null;
      return;
    }

    statsLoading = true;
    try {
      const [statsRes, tierRes] = await Promise.all([
        fetchStatsData(eng),
        fetchTierData(eng)
      ]);
      const tierMap = new Map<number, string>();
      for (const item of tierRes?.items ?? []) {
        tierMap.set(Number(item.mlid), String(item.tier));
      }
      engMap = new Map<number, LoadedStats>();
      for (const raw of statsRes?.items ?? []) {
        const id = Number(raw.mlid);
        engMap.set(id, {
          winRate: normalizeRateToPercent(raw.winRate, eng),
          pickRate: normalizeRateToPercent(raw.pickRate, eng),
          banRate: normalizeRateToPercent(raw.banRate, eng),
          tier: tierMap.get(id) ?? null
        });
      }
      statsCache.set(eng, engMap);
      currentStats = engMap.get(mlid) ?? null;
    } finally {
      statsLoading = false;
    }
  }

  function mapSynergySignals(
    rawSignals: Array<{ heroMlid: number; score: number }> | undefined,
    mlid: number,
    eng: string
  ): SynergyItem[] {
    const baseHero = heroByMlid.get(mlid);
    const engStats = statsCache.get(eng);
    const out: SynergyItem[] = [];
    const seen = new Set<number>();

    for (const row of rawSignals ?? []) {
      if (out.length >= 3) break;
      const dMlid = Number(row.heroMlid);
      if (!Number.isInteger(dMlid) || dMlid === mlid || seen.has(dMlid)) continue;
      const score = Number(row.score ?? 0);
      if (score < 0.50) continue;
      const h = heroByMlid.get(dMlid);
      if (!h) continue;
      if (
        baseHero &&
        baseHero.lanes.length === 1 &&
        h.lanes.length === 1 &&
        baseHero.lanes[0] === h.lanes[0]
      ) {
        continue;
      }
      seen.add(dMlid);
      const firstLane = h.lanes[0] ?? "";
      out.push({
        mlid: dMlid,
        name: h.name,
        imageKey: h.imageKey,
        laneLabel: SHORT_LANE[firstLane] ?? (firstLane.toUpperCase() || "FLEX"),
        scorePct: Math.max(50, Math.min(99, Math.round(score * 100))),
        tier: engStats?.get(dMlid)?.tier ?? null
      });
    }
    return out;
  }

  async function loadHeroSynergies(eng: string, mlid: number) {
    const key = `${eng}:${mlid}`;
    const cached = synergyCache.get(key);
    if (cached) {
      lastSynergyKey = key;
      synergies = cached.items;
      synergyFallback = cached.fallback;
      synergiesLoading = false;
      return;
    }

    if (key !== lastSynergyKey) {
      lastSynergyKey = key;
      synergies = [];
      synergyFallback = false;
    }

    const reqId = ++synergyReqSeq;
    synergiesLoading = true;
    try {
      const profile = await fetchHeroProfile(eng, mlid);
      if (reqId !== synergyReqSeq) return;

      let mapped = mapSynergySignals(profile?.synergySignals, mlid, eng);
      let fallback = false;

      if (eng !== "community" && mapped.length < 2) {
        const commProfile = await fetchHeroProfile("community", mlid);
        if (reqId !== synergyReqSeq) return;
        const commMapped = mapSynergySignals(commProfile?.synergySignals, mlid, "community");
        if (commMapped.length > mapped.length) {
          mapped = commMapped;
          fallback = true;
        }
      }

      synergyCache.set(key, { items: mapped, fallback });
      synergies = mapped;
      synergyFallback = fallback;
    } finally {
      if (reqId === synergyReqSeq) {
        synergiesLoading = false;
      }
    }
  }

  async function loadHeroCounters(eng: string, mlid: number, currentLocale: "id" | "en") {
    const key = `${eng}:${mlid}:${currentLocale}`;
    const cached = counterCache.get(key);
    if (cached) {
      lastCounterKey = key;
      counters = cached;
      countersLoading = false;
      return;
    }

    if (key !== lastCounterKey) {
      lastCounterKey = key;
      counters = [];
    }

    const reqId = ++counterReqSeq;
    countersLoading = true;
    try {
      const targetHero = heroByMlid.get(mlid);
      const [, res] = await Promise.all([
        statsCache.has(eng) ? Promise.resolve() : loadHeroStats(eng, mlid),
        fetchCounterData(eng, mlid)
      ]);
      if (reqId !== counterReqSeq) return;

      const engStats = statsCache.get(eng);
      const rawItems = (res?.items ?? []) as Array<Record<string, unknown>>;
      const mapped: CounterItem[] = [];

      for (const row of rawItems) {
        if (mapped.length >= 3) break;
        const cMlid = Number(row.enemyMlid ?? row.counterMlid ?? row.mlid);
        const h = heroByMlid.get(cMlid);
        if (!h || cMlid === mlid || mapped.some((m) => m.mlid === cMlid)) continue;
        const rawScore = Number(row.score ?? row.winRate ?? 0.5);
        const pct = rawScore > 1 ? Math.min(99, Math.round(rawScore)) : Math.round(rawScore * 100);
        const sameLane = Boolean(
          targetHero?.lanes?.some((lane) => h.lanes?.includes(lane)) || Number(row.sameLaneMatches ?? 0) > 0
        );
        const tier = engStats?.get(cMlid)?.tier ?? (typeof row.tier === "string" ? row.tier : null);
        mapped.push({
          mlid: cMlid,
          name: h.name,
          imageKey: h.imageKey,
          rolePrimary: h.rolePrimary,
          lanes: h.lanes ?? [],
          tier,
          scorePct: Math.max(50, Math.min(98, pct)),
          sameLane,
          tips: buildShortCounterTips({
            counterRole: h.rolePrimary,
            enemyName: targetHero?.name ?? "lawan",
            enemyRole: targetHero?.rolePrimary ?? "",
            enemyHero: targetHero,
            sameLane,
            locale: currentLocale
          })
        });
      }
      counterCache.set(key, mapped);
      counters = mapped;
    } finally {
      if (reqId === counterReqSeq) {
        countersLoading = false;
      }
    }
  }

  function switchTab(tab: HeroSheetTab) {
    setHeroSheetTab(tab);
    if (sheetBodyEl) sheetBodyEl.scrollTop = 0;
    if (tab === "stats" && $heroSheet.mlid) {
      void loadHeroSynergies($engine, $heroSheet.mlid);
    }
    if (tab === "counter" && $heroSheet.mlid) {
      void loadHeroCounters($engine, $heroSheet.mlid, $locale);
    }
  }

  async function vote(counterMlid: number, v: "up" | "down") {
    const enemyMlid = $heroSheet.mlid;
    if (!enemyMlid || enemyMlid === counterMlid) return;
    const key = `${enemyMlid}:${counterMlid}`;
    feedbackVotes = { ...feedbackVotes, [key]: v };
    try {
      await fetch(apiUrl("/draft/feedback"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enemyMlid, counterMlid, vote: v })
      });
    } catch {
      // ignore non-critical telemetry
    }
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Escape" && $heroSheet.open) closeHeroSheet();
  }

  const TABS: HeroSheetTab[] = ["stats", "counter", "build"];

  function onTouchStart(e: TouchEvent) {
    const touch = e.touches[0];
    if (!touch) return;
    touchStartX = touch.clientX;
    touchStartY = touch.clientY;
    touchStartScrollTop = (e.currentTarget as HTMLElement)?.scrollTop ?? 0;
    touchStartTime = Date.now();
    touchVerticalLocked = false;
  }

  function onTouchMove(e: TouchEvent) {
    if (touchVerticalLocked) return;
    const touch = e.touches[0];
    if (!touch) return;
    const absX = Math.abs(touch.clientX - touchStartX);
    const absY = Math.abs(touch.clientY - touchStartY);
    if (absY > 12 || (absY > 6 && absY >= absX)) {
      touchVerticalLocked = true;
    }
  }

  function onTouchEnd(e: TouchEvent) {
    if (touchVerticalLocked) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const diffX = touch.clientX - touchStartX;
    const diffY = touch.clientY - touchStartY;
    const absX = Math.abs(diffX);
    const absY = Math.abs(diffY);
    const scrollDelta = Math.abs(((e.currentTarget as HTMLElement)?.scrollTop ?? 0) - touchStartScrollTop);
    const elapsed = Date.now() - touchStartTime;
    if (absX < 72 || absY > 36 || absX < absY * 2.2 || scrollDelta > 4 || elapsed > 450) return;
    const idx = TABS.indexOf($heroSheet.tab);
    if (diffX < 0 && idx < TABS.length - 1) switchTab(TABS[idx + 1]);
    if (diffX > 0 && idx > 0) switchTab(TABS[idx - 1]);
  }
</script>

<svelte:window on:keydown={handleKeydown} />

{#if $heroSheet.open && activeHero}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="backdrop" use:scrollLock on:click={closeHeroSheet}>
    <div
      class="sheet"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-label={activeHero.name}
      on:click|stopPropagation
    >
      <div class="handle" aria-hidden="true"></div>

      <div class="sheet-head">
        <div class="hero-id">
          <HeroAvatar name={activeHero.name} imageKey={activeHero.imageKey} size={52} />
          <div class="hero-meta">
            <div class="hero-name-row">
              <h2>{activeHero.name}</h2>
              {#if currentStats?.tier}
                <BadgeTier tier={currentStats.tier} size="sm" />
              {/if}
            </div>
            <p class="hero-sub">
              {activeHero.rolePrimary.toUpperCase()}
              {#if activeHero.lanes.length > 0}
                · {activeHero.lanes.map((l) => l.toUpperCase()).join(" / ")}
              {/if}
            </p>
          </div>
        </div>

        <div class="head-actions">
          <button
            type="button"
            class="pool-btn"
            class:active={$comfortPool.has(activeHero.mlid)}
            aria-label={$t.common.comfortPool}
            on:click={() => toggleComfortHero(activeHero.mlid)}
          >
            {$comfortPool.has(activeHero.mlid) ? "★" : "☆"}
          </button>
          <button type="button" class="close-btn" on:click={closeHeroSheet} aria-label={$t.common.close}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      <div class="tab-bar" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={$heroSheet.tab === "stats"}
          class="tab-btn"
          class:active={$heroSheet.tab === "stats"}
          on:click={() => switchTab("stats")}
        >
          {$t.sheet.tabStats}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={$heroSheet.tab === "counter"}
          class="tab-btn"
          class:active={$heroSheet.tab === "counter"}
          on:click={() => switchTab("counter")}
        >
          {$t.sheet.tabCounter}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={$heroSheet.tab === "build"}
          class="tab-btn"
          class:active={$heroSheet.tab === "build"}
          on:click={() => switchTab("build")}
        >
          {$t.sheet.tabBuild}
        </button>
      </div>

      <div
        class="sheet-body"
        bind:this={sheetBodyEl}
        on:touchstart|passive={onTouchStart}
        on:touchmove|passive={onTouchMove}
        on:touchend={onTouchEnd}
      >
        {#if $heroSheet.tab === "stats"}
          {#if statsLoading && !currentStats}
            <Skeleton height="140px" />
          {:else if currentStats}
            {@const spikeKey = localizedSpike(activeHero.rolePrimary, activeHero.lanes[0] ?? "")}
            {@const prioKey = localizedPriority(currentStats.tier ?? "B")}
            {@const riskKey = localizedRisk(currentStats.tier ?? "B")}

            <div class="stats-grid">
              <MetricMiniBar
                label={$t.common.winRate}
                value={currentStats.winRate}
                max={65}
                tone={currentStats.winRate >= 52 ? "emerald" : currentStats.winRate < 48 ? "crimson" : "cobalt"}
              />
              <MetricMiniBar
                label={$t.common.pickRate}
                value={currentStats.pickRate}
                max={30}
                tone="cobalt"
              />
              <MetricMiniBar
                label={$t.common.banRate}
                value={currentStats.banRate}
                max={80}
                tone={currentStats.banRate >= 25 ? "crimson" : "gold"}
              />
            </div>

            <div class="tag-grid">
              <div class="tag-card">
                <span class="tag-k">{$t.sheet.powerSpike}</span>
                <strong>{$t.sheet.spikes[spikeKey]}</strong>
              </div>
              <div class="tag-card">
                <span class="tag-k">{$t.sheet.priorityLabel}</span>
                <strong>{$t.sheet.priorities[prioKey]}</strong>
              </div>
              <div class="tag-card">
                <span class="tag-k">{$t.sheet.riskLabel}</span>
                <strong>{$t.sheet.risks[riskKey]}</strong>
              </div>
            </div>

            {#if trend || insight}
              <div class="trend-strip">
                {#if insight}
                  <span class="insight-chip">{$t.stats.insights[insight.key]}</span>
                {/if}
                {#if trend}
                  <div class="trend-right">
                    <Sparkline mode={trend.direction} delta={trend.delta} width={58} height={18} />
                    <span
                      class="trend-val"
                      class:up={trend.direction === "up"}
                      class:down={trend.direction === "down"}
                      class:ban={trend.direction === "ban"}
                    >
                      {trend.direction === "up" ? "+" : trend.direction === "down" ? "" : "B+"}{trend.delta.toFixed(1)}%
                    </span>
                  </div>
                {/if}
              </div>
            {/if}

            {#if synergiesLoading && synergies.length === 0}
              <Skeleton height="92px" />
            {:else if synergies.length > 0}
              <div class="duet-strip">
                <div class="duet-head">
                  <span class="pane-label">{$t.sheet.topSynergies}</span>
                  <span class="duet-sub">
                    {synergyFallback ? $t.sheet.synergyFallbackTag : $t.sheet.synergySub}
                  </span>
                </div>
                <div class="duet-grid">
                  {#each synergies as d (d.mlid)}
                    <button
                      type="button"
                      class="duet-card"
                      on:click={() => {
                        heroSheet.set({ open: true, mlid: d.mlid, tab: "stats" });
                      }}
                    >
                      <HeroAvatar name={d.name} imageKey={d.imageKey} size={36} />
                      <strong class="duet-name">{d.name}</strong>
                      <div class="duet-meta">
                        <span class="duet-lane">{d.laneLabel}</span>
                        <span class="duet-score">{d.scorePct}%</span>
                      </div>
                    </button>
                  {/each}
                </div>
              </div>
            {/if}

            <div class="cta-pair">
              <button type="button" class="btn-crimson" on:click={() => switchTab("counter")}>
                {$t.sheet.seeCountersCta} →
              </button>
              <a
                class="btn-ghost"
                href={`/draft-master?hero=${activeHero.mlid}`}
                on:click={closeHeroSheet}
              >
                {$t.sheet.openInDraft}
              </a>
            </div>
          {:else}
            <p class="empty-msg">{$t.common.noData}</p>
          {/if}
        {:else if $heroSheet.tab === "counter"}
          <div class="counter-pane">
            <div class="pane-label">{$t.sheet.topHardCounters}</div>

            {#if countersLoading}
              <Skeleton height="190px" />
            {:else if counters.length === 0}
              <p class="empty-msg">{$t.sheet.noCounters}</p>
            {:else}
              <div class="counter-list">
                {#each counters as c, i (c.mlid)}
                  {@const voteKey = `${activeHero.mlid}:${c.mlid}`}
                  <article class="counter-card" class:top={i === 0}>
                    <div class="counter-top">
                      <button
                        type="button"
                        class="counter-hero"
                        on:click={() => {
                          heroSheet.set({ open: true, mlid: c.mlid, tab: "stats" });
                        }}
                      >
                        <span class="c-rank" class:top={i === 0}>#{i + 1}</span>
                        <HeroAvatar name={c.name} imageKey={c.imageKey} size={40} />
                        <div class="c-meta">
                          <div class="c-name-row">
                            <strong>{c.name}</strong>
                            {#if c.tier}
                              <BadgeTier tier={c.tier} size="xs" />
                            {/if}
                          </div>
                          <span>{c.sameLane ? $t.sheet.laneMatchup : $t.sheet.compMatchup}</span>
                        </div>
                      </button>

                      <div class="c-score">
                        <span>{c.scorePct}%</span>
                        <div class="vote-row">
                          <button
                            type="button"
                            class="vote-btn"
                            class:picked={feedbackVotes[voteKey] === "up"}
                            on:click={() => vote(c.mlid, "up")}
                            aria-label={$t.common.helpful}
                          >👍</button>
                          <button
                            type="button"
                            class="vote-btn"
                            class:picked={feedbackVotes[voteKey] === "down"}
                            on:click={() => vote(c.mlid, "down")}
                            aria-label={$t.common.notHelpful}
                          >👎</button>
                        </div>
                      </div>
                    </div>
                    <div class="c-bar-track" aria-hidden="true">
                      <div class="c-bar-fill" style={`width:${c.scorePct}%`}></div>
                    </div>
                    <p class="c-tip">{c.tips[0]}</p>
                  </article>
                {/each}
              </div>
            {/if}

            <div class="item-strip">
              <div class="item-strip-head">
                <div class="pane-label">{$t.sheet.keyItems}</div>
                <span class="tap-hint">{$t.sheet.tapItemHint}</span>
              </div>
              <div class="item-counter-grid">
                {#each smartCounterItems as item (item.id)}
                  <button
                    type="button"
                    class="item-counter-card"
                    class:selected={selectedItemId === item.id}
                    aria-pressed={selectedItemId === item.id}
                    title={item.reason[$locale]}
                    on:click={() => { selectedItemId = selectedItemId === item.id ? null : item.id; }}
                  >
                    <div class="item-icon-frame">
                      {#if item.imageUrl && !failedItemIcons[item.id]}
                        <img
                          src={item.imageUrl}
                          alt={item.name}
                          referrerpolicy="no-referrer"
                          loading="lazy"
                          decoding="async"
                          on:error={() => { failedItemIcons = { ...failedItemIcons, [item.id]: true }; }}
                        />
                      {:else}
                        <span class="item-fallback">{item.name.slice(0, 2).toUpperCase()}</span>
                      {/if}
                    </div>
                    <span class="item-card-name">{item.name}</span>
                    <span class="item-card-tag">{item.tag[$locale]}</span>
                  </button>
                {/each}
              </div>

              {#if selectedItem}
                <div class="item-explain-box" role="region" aria-label={selectedItem.name}>
                  <div class="ie-top">
                    <strong>{selectedItem.name}</strong>
                    <span class="ie-role">{selectedItem.roleLabel[$locale]}</span>
                    <span class="ie-price">{selectedItem.price}g</span>
                  </div>
                  <p>{selectedItem.reason[$locale]}</p>
                </div>
              {/if}
            </div>

            <a
              class="btn-gold-full"
              href={`/counter-pick?hero=${activeHero.mlid}`}
              on:click={closeHeroSheet}
            >
              {$t.sheet.openFullCounterLab} →
            </a>
          </div>
        {:else}
          <HeroBuildPanel mlid={activeHero.mlid} heroName={activeHero.name} />
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 130;
    background: rgba(5, 7, 12, 0.74);
    backdrop-filter: blur(5px);
    display: flex;
    align-items: flex-end;
    justify-content: center;
    touch-action: none;
    overscroll-behavior: contain;
  }

  .sheet {
    width: 100%;
    max-width: 520px;
    overscroll-behavior: contain;
    max-height: 88dvh;
    display: flex;
    flex-direction: column;
    background: var(--bg-elevated);
    border: 1px solid var(--border-default);
    border-bottom: none;
    border-radius: 22px 22px 0 0;
    padding: 8px 16px calc(18px + env(safe-area-inset-bottom));
    box-shadow: var(--shadow-sheet);
    animation: rise 180ms ease-out;
  }

  @keyframes rise {
    from {
      transform: translateY(28px);
      opacity: 0;
    }
    to {
      transform: translateY(0);
      opacity: 1;
    }
  }

  .handle {
    width: 36px;
    height: 4px;
    border-radius: 999px;
    background: rgba(235, 240, 255, 0.22);
    margin: 0 auto 10px;
    flex-shrink: 0;
  }

  .sheet-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 12px;
    flex-shrink: 0;
  }

  .hero-id {
    display: flex;
    align-items: center;
    gap: 11px;
    min-width: 0;
  }

  .hero-meta {
    min-width: 0;
  }

  .hero-name-row {
    display: flex;
    align-items: center;
    gap: 7px;
  }

  .hero-name-row h2 {
    font-family: var(--font-display);
    font-size: 1.5rem;
    font-weight: 800;
    line-height: 1;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .hero-sub {
    margin-top: 3px;
    font-size: 0.7rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    color: var(--text-secondary);
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }

  .pool-btn,
  .close-btn {
    width: 36px;
    height: 36px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-interactive);
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    font-size: 1.05rem;
  }

  .pool-btn.active {
    color: var(--accent-gold);
    border-color: var(--border-active);
    background: var(--accent-gold-bg);
  }

  .tab-bar {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
    padding: 3px;
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    margin-bottom: 14px;
    flex-shrink: 0;
  }

  .tab-btn {
    min-height: 36px;
    border: none;
    border-radius: 10px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 0.8rem;
    font-weight: 700;
  }

  .tab-btn.active {
    background: var(--accent-gold);
    color: #0B0D12;
  }

  .sheet-body {
    overflow-y: auto;
    overscroll-behavior: contain;
    touch-action: pan-y;
    -webkit-overflow-scrolling: touch;
    display: grid;
    gap: 12px;
    padding-right: 2px;
  }

  .stats-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 10px;
    padding: 12px;
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .tag-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .tag-card {
    padding: 9px 10px;
    border-radius: 11px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    display: grid;
    gap: 3px;
  }

  .tag-k {
    font-size: 0.6rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--text-muted);
  }

  .tag-card strong {
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--text-primary);
  }

  .trend-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 9px 12px;
    border-radius: 11px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .insight-chip {
    font-size: 0.7rem;
    font-weight: 800;
    padding: 3px 8px;
    border-radius: 999px;
    color: var(--accent-gold);
    background: var(--accent-gold-bg);
  }

  .trend-right {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .trend-val {
    font-family: var(--font-display);
    font-size: 1rem;
    font-weight: 800;
    color: var(--text-secondary);
  }
  .trend-val.up { color: var(--accent-emerald); }
  .trend-val.down { color: var(--accent-crimson); }
  .trend-val.ban { color: var(--accent-gold); }

  .cta-pair {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .duet-strip {
    display: grid;
    gap: 8px;
  }

  .duet-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .duet-sub {
    font-size: 0.62rem;
    font-weight: 700;
    color: var(--text-muted);
  }

  .duet-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .duet-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 5px;
    padding: 9px 6px 8px;
    border-radius: 12px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    color: var(--text-primary);
    min-width: 0;
    cursor: pointer;
    transition: border-color 140ms ease, transform 110ms ease;
  }

  .duet-card:active {
    transform: scale(0.97);
    border-color: rgba(16, 185, 129, 0.45);
  }

  .duet-name {
    font-size: 0.72rem;
    font-weight: 800;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .duet-meta {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .duet-lane {
    font-size: 0.56rem;
    font-weight: 800;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--bg-interactive);
    color: var(--text-secondary);
  }

  .duet-score {
    font-family: var(--font-display);
    font-size: 0.68rem;
    font-weight: 800;
    color: var(--accent-emerald);
    font-variant-numeric: tabular-nums;
  }

  .btn-crimson,
  .btn-ghost,
  .btn-gold-full {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    border-radius: var(--radius-sm);
    font-size: 0.8rem;
    font-weight: 800;
    text-decoration: none;
    border: 1px solid transparent;
    padding: 0 12px;
  }

  .btn-crimson {
    background: var(--accent-crimson);
    color: #fff;
  }

  .btn-ghost {
    background: var(--bg-interactive);
    color: var(--text-primary);
    border-color: var(--border-default);
  }

  .btn-gold-full {
    width: 100%;
    background: var(--accent-gold);
    color: #0B0D12;
  }

  .counter-pane {
    display: grid;
    gap: 10px;
  }

  .pane-label {
    font-size: 0.72rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-secondary);
  }

  .counter-list {
    display: grid;
    gap: 8px;
  }

  .counter-card {
    display: grid;
    gap: 6px;
    padding: 10px;
    border-radius: 12px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .counter-card.top {
    border-color: rgba(244, 63, 94, 0.35);
    background: linear-gradient(135deg, rgba(244, 63, 94, 0.07) 0%, var(--bg-surface) 60%);
  }

  .counter-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .counter-hero {
    display: flex;
    align-items: center;
    gap: 8px;
    background: transparent;
    border: none;
    padding: 0;
    text-align: left;
    color: var(--text-primary);
    min-width: 0;
  }

  .c-rank {
    font-family: var(--font-display);
    font-size: 0.95rem;
    font-weight: 800;
    color: var(--text-muted);
    width: 22px;
  }

  .c-rank.top {
    color: var(--accent-gold);
  }

  .c-meta {
    min-width: 0;
  }

  .c-name-row {
    display: flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }

  .c-meta strong {
    display: block;
    font-size: 0.86rem;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .c-bar-track {
    height: 4px;
    border-radius: 999px;
    background: var(--bg-interactive);
    overflow: hidden;
  }

  .c-bar-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--accent-crimson), var(--accent-gold));
  }

  .c-meta span {
    font-size: 0.68rem;
    color: var(--text-secondary);
  }

  .c-score {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 3px;
    flex-shrink: 0;
  }

  .c-score > span {
    font-family: var(--font-display);
    font-size: 1.15rem;
    font-weight: 800;
    color: var(--accent-emerald);
    line-height: 1;
  }

  .vote-row {
    display: flex;
    gap: 4px;
  }

  .vote-btn {
    min-width: 26px;
    height: 24px;
    padding: 0;
    border-radius: 6px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-interactive);
    font-size: 0.7rem;
  }

  .vote-btn.picked {
    border-color: var(--border-active);
    background: var(--accent-gold-bg);
  }

  .c-tip {
    font-size: 0.74rem;
    line-height: 1.35;
    color: var(--text-secondary);
  }

  .item-strip {
    display: grid;
    gap: 8px;
    margin-top: 2px;
  }

  .item-strip-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .tap-hint {
    font-size: 0.62rem;
    font-weight: 700;
    color: var(--accent-gold);
    opacity: 0.9;
  }

  .item-counter-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .item-counter-card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 5px;
    width: 100%;
    padding: 9px 6px 8px;
    border-radius: 12px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    color: inherit;
    font: inherit;
    text-align: center;
    min-width: 0;
    cursor: pointer;
    transition: border-color 140ms ease, background-color 140ms ease, transform 110ms ease;
  }

  .item-counter-card:active {
    transform: scale(0.97);
  }

  .item-counter-card.selected {
    border-color: var(--border-active);
    background: rgba(245, 184, 65, 0.09);
  }

  .item-explain-box {
    display: grid;
    gap: 4px;
    padding: 9px 11px;
    border-radius: 11px;
    background: rgba(245, 184, 65, 0.07);
    border: 1px solid rgba(245, 184, 65, 0.28);
  }

  .ie-top {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .ie-top strong {
    font-size: 0.78rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .ie-role {
    font-size: 0.6rem;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    color: var(--text-secondary);
  }

  .ie-price {
    margin-left: auto;
    font-family: var(--font-display);
    font-size: 0.7rem;
    font-weight: 800;
    color: var(--accent-gold);
  }

  .item-explain-box p {
    font-size: 0.73rem;
    line-height: 1.38;
    color: var(--text-secondary);
  }

  .item-icon-frame {
    width: 40px;
    height: 40px;
    border-radius: 10px;
    overflow: hidden;
    border: 1px solid var(--border-default);
    background: var(--bg-elevated);
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }

  .item-icon-frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .item-fallback {
    font-family: var(--font-display);
    font-size: 0.85rem;
    font-weight: 800;
    color: var(--text-secondary);
  }

  .item-card-name {
    font-size: 0.68rem;
    font-weight: 700;
    line-height: 1.2;
    color: var(--text-primary);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .item-card-tag {
    font-size: 0.58rem;
    font-weight: 800;
    letter-spacing: 0.03em;
    padding: 2px 6px;
    border-radius: 999px;
    color: var(--accent-gold);
    background: var(--accent-gold-bg);
    white-space: nowrap;
  }

  .empty-msg {
    font-size: 0.82rem;
    color: var(--text-secondary);
    text-align: center;
    padding: 18px 8px;
  }

  @media (min-width: 1024px) {
    .backdrop {
      align-items: center;
    }
    .sheet {
      border-bottom: 1px solid var(--border-default);
      border-radius: 20px;
      padding: 18px 20px 20px;
    }
    .handle {
      display: none;
    }
  }
</style>
