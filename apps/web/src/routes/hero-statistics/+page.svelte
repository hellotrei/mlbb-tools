<script lang="ts">
  import { browser } from "$app/environment";
  import { page } from "$app/stores";
  import { onMount } from "svelte";
  import { BadgeTier, HeroAvatar, Skeleton } from "@mlbb/ui";
  import { t } from "$lib/i18n";
  import { normalizeRateToPercent } from "$lib/i18n/matchup-tips";
  import { getHeroInsight, type InsightKey } from "$lib/hero-stats-insight";
  import { engine, type RecommendationEngine } from "$lib/stores/engine";
  import { openHeroSheet } from "$lib/stores/hero-sheet";
  import { moverByMlid } from "$lib/stores/movers";
  import { fetchStatsData, fetchTierData } from "$lib/tournament-engines";
  import MetaSubNav from "$lib/components/MetaSubNav.svelte";
  import LaneFilterBar from "$lib/components/LaneFilterBar.svelte";
  import MetricMiniBar from "$lib/components/MetricMiniBar.svelte";
  import Sparkline from "$lib/components/Sparkline.svelte";

  type HeroLite = {
    mlid: number;
    name: string;
    rolePrimary: string;
    roleSecondary?: string | null;
    lanes: string[];
    imageKey: string;
  };

  type StatRow = {
    mlid: number;
    name: string;
    imageKey: string;
    rolePrimary: string;
    lanes: string[];
    winRate: number;
    pickRate: number;
    banRate: number;
    presencePct: number;
    bluePicks: number;
    redPicks: number;
    blueWinRate: number | null;
    redWinRate: number | null;
    hasSideStats: boolean;
    flexLanes: number;
    tier: string | null;
  };

  type SortKey = "win_rate" | "pick_rate" | "ban_rate" | "presence";

  export let data: {
    filters: { lane: string; sort: string; order: string; search: string };
    stats: { items: StatRow[] };
    heroes: HeroLite[];
  };

  const INSIGHT_KEYS: InsightKey[] = ["hidden_op", "meta_priority", "safe_pick", "risky_meta", "niche_pick"];
  const heroLookup = new Map(data.heroes.map((h) => [h.mlid, h]));

  let rows: StatRow[] = (data.stats?.items ?? []).map((r) => {
    const winRate = Number(r.winRate ?? 0);
    const pickRate = Number(r.pickRate ?? 0);
    const banRate = Number(r.banRate ?? 0);
    return {
      ...r,
      winRate,
      pickRate,
      banRate,
      presencePct: Number(r.presencePct ?? Math.min(100, pickRate + banRate)),
      bluePicks: Number(r.bluePicks ?? 0),
      redPicks: Number(r.redPicks ?? 0),
      blueWinRate: r.blueWinRate != null ? Number(r.blueWinRate) : null,
      redWinRate: r.redWinRate != null ? Number(r.redWinRate) : null,
      hasSideStats: Boolean(r.hasSideStats),
      flexLanes: Number(r.flexLanes ?? (r.lanes?.length || 1)),
      tier: r.tier ?? null
    };
  });

  let filterLane = data.filters?.lane ?? "";
  let filterInsight: "" | InsightKey = "";
  let sortKey: SortKey =
    data.filters?.sort === "pick_rate" || data.filters?.sort === "ban_rate"
      ? data.filters.sort
      : "win_rate";
  let sortDesc = data.filters?.order !== "asc";
  let searchQuery = data.filters?.search ?? "";
  let loading = false;
  let errorMsg = "";
  let didMount = false;
  let lastEngine: RecommendationEngine | null = null;
  let appliedHeroParam = "";

  $: heroParam = $page.url.searchParams.get("hero") ?? "";
  $: if (browser && heroParam && heroParam !== appliedHeroParam) {
    appliedHeroParam = heroParam;
    const mlid = Number(heroParam);
    if (Number.isInteger(mlid) && heroLookup.has(mlid)) {
      openHeroSheet(mlid, "stats");
    }
  }

  async function refetch(eng: RecommendationEngine) {
    loading = true;
    errorMsg = "";
    try {
      const [statsRes, tierRes] = await Promise.all([fetchStatsData(eng), fetchTierData(eng)]);
      if (!statsRes?.items) {
        errorMsg = $t.stats.error;
        return;
      }
      const tierMap = new Map<number, string>();
      for (const item of tierRes?.items ?? []) {
        tierMap.set(Number(item.mlid), String(item.tier));
      }
      rows = statsRes.items.map((raw) => {
        const mlid = Number(raw.mlid);
        const h = heroLookup.get(mlid);
        const winRate = normalizeRateToPercent(raw.winRate, eng);
        const pickRate = normalizeRateToPercent(raw.pickRate, eng);
        const banRate = normalizeRateToPercent(raw.banRate, eng);
        const presencePct =
          raw.presencePct != null && Number.isFinite(Number(raw.presencePct))
            ? Number(raw.presencePct)
            : Math.min(100, Number((pickRate + banRate).toFixed(1)));
        return {
          mlid,
          name: h?.name ?? String(mlid),
          imageKey: h?.imageKey ?? "",
          rolePrimary: h?.rolePrimary ?? "",
          lanes: h?.lanes ?? [],
          winRate,
          pickRate,
          banRate,
          presencePct,
          bluePicks: Number(raw.bluePicks ?? 0),
          redPicks: Number(raw.redPicks ?? 0),
          blueWinRate: raw.blueWinRate != null ? Number(raw.blueWinRate) : null,
          redWinRate: raw.redWinRate != null ? Number(raw.redWinRate) : null,
          hasSideStats: Boolean(raw.hasSideStats),
          flexLanes: Number(raw.flexLanes ?? (h?.lanes?.length || 1)),
          tier: tierMap.get(mlid) ?? null
        };
      });
    } catch {
      errorMsg = $t.stats.error;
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

  $: enriched = rows.map((r) => ({
    ...r,
    insight: getHeroInsight({ winRate: r.winRate, pickRate: r.pickRate, banRate: r.banRate })
  }));

  $: filtered = enriched
    .filter((r) => {
      if (filterLane && !r.lanes.includes(filterLane)) return false;
      if (filterInsight && r.insight.key !== filterInsight) return false;
      if (qNorm && !r.name.toLowerCase().includes(qNorm)) return false;
      return true;
    })
    .sort((a, b) => {
      const valA =
        sortKey === "presence"
          ? a.presencePct
          : sortKey === "pick_rate"
            ? a.pickRate
            : sortKey === "ban_rate"
              ? a.banRate
              : a.winRate;
      const valB =
        sortKey === "presence"
          ? b.presencePct
          : sortKey === "pick_rate"
            ? b.pickRate
            : sortKey === "ban_rate"
              ? b.banRate
              : b.winRate;
      return sortDesc ? valB - valA : valA - valB;
    });

  function setSort(key: SortKey) {
    if (sortKey === key) sortDesc = !sortDesc;
    else {
      sortKey = key;
      sortDesc = true;
    }
  }

  function reset() {
    filterLane = "";
    filterInsight = "";
    searchQuery = "";
  }
</script>

<svelte:head>
  <title>{$t.stats.title} — DraftArenaX</title>
</svelte:head>

<section class="stats-page">
  <div class="sticky-dock">
    <MetaSubNav active="stats" />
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

      <div class="pill-scroll">
        {#each [
          { key: "win_rate", label: $t.common.wrShort },
          { key: "presence", label: $t.tactical.presenceShort },
          { key: "pick_rate", label: $t.common.pickShort },
          { key: "ban_rate", label: $t.common.banShort }
        ] as s}
          <button
            type="button"
            class="sort-pill"
            class:active={sortKey === s.key}
            on:click={() => setSort(s.key as SortKey)}
          >
            {s.label} {sortKey === s.key ? (sortDesc ? "↓" : "↑") : ""}
          </button>
        {/each}

        <span class="divider" aria-hidden="true"></span>

        {#each INSIGHT_KEYS as key}
          <button
            type="button"
            class="ins-pill"
            class:active={filterInsight === key}
            on:click={() => (filterInsight = filterInsight === key ? "" : key)}
          >
            {$t.stats.insights[key]}
          </button>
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
    <div class="cards-grid">
      {#each [1, 2, 3, 4, 5, 6] as _}
        <Skeleton height="118px" />
      {/each}
    </div>
  {:else if filtered.length === 0}
    <div class="empty-box">
      <p>{$t.stats.empty}</p>
      <button type="button" class="reset-btn" on:click={reset}>{$t.common.reset}</button>
    </div>
  {:else}
    <div class="cards-grid">
      {#each filtered as row, idx (row.mlid)}
        {@const trend = $moverByMlid.get(row.mlid) ?? null}
        <button
          type="button"
          class="stat-card"
          on:click={() => openHeroSheet(row.mlid, "stats")}
        >
          <div class="card-head">
            <span class="rank" class:top={idx < 3}>#{idx + 1}</span>
            <HeroAvatar name={row.name} imageKey={row.imageKey} size={42} />
            <div class="id-col">
              <div class="name-row">
                <strong>{row.name}</strong>
                {#if row.tier}
                  <BadgeTier tier={row.tier} size="xs" />
                {/if}
              </div>
              <span class="sub">
                {(row.lanes.map((l) => l.toUpperCase()).join(" / ") || "FLEX")} · {row.rolePrimary.toUpperCase()}
              </span>
            </div>

            <div class="right-col">
              <span class="insight-tag tag-{row.insight.key}">{$t.stats.insights[row.insight.key]}</span>
              {#if trend}
                <div class="trend-mini">
                  <Sparkline mode={trend.direction} delta={trend.delta} width={40} height={13} />
                  <span
                    class:up={trend.direction === "up"}
                    class:down={trend.direction === "down"}
                    class:ban={trend.direction === "ban"}
                  >
                    {trend.direction === "up" ? "+" : ""}{trend.delta.toFixed(1)}%
                  </span>
                </div>
              {/if}
            </div>
          </div>

          <div class="bars-row">
            <MetricMiniBar
              label={$t.common.winRate}
              value={row.winRate}
              max={65}
              tone={row.winRate >= 52 ? "emerald" : row.winRate < 48 ? "crimson" : "cobalt"}
            />
            <MetricMiniBar
              label={$t.common.pickRate}
              value={row.pickRate}
              max={30}
              tone="cobalt"
            />
            <MetricMiniBar
              label={$t.common.banRate}
              value={row.banRate}
              max={80}
              tone={row.banRate >= 25 ? "crimson" : "gold"}
            />
          </div>

          <div class="analyst-foot">
            <span class="af-pill">
              {$t.tactical.presenceShort} <strong>{row.presencePct.toFixed(1)}%</strong>
            </span>
            {#if row.flexLanes >= 2}
              <span class="af-pill flex">{$t.tactical.flexTag} {row.flexLanes}L</span>
            {/if}
            {#if row.hasSideStats}
              <span class="af-pill side">
                <em class="b">Blue {row.blueWinRate !== null ? `${row.blueWinRate.toFixed(0)}%` : "—"}</em>
                ·
                <em class="r">Red {row.redWinRate !== null ? `${row.redWinRate.toFixed(0)}%` : "—"}</em>
              </span>
            {/if}
          </div>
        </button>
      {/each}
    </div>
  {/if}
</section>

<style>
  .stats-page {
    display: grid;
    gap: 12px;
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

  .pill-scroll {
    display: flex;
    align-items: center;
    gap: 5px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .pill-scroll::-webkit-scrollbar {
    display: none;
  }

  .sort-pill,
  .ins-pill {
    min-height: 30px;
    padding: 0 10px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-secondary);
    font-size: 0.72rem;
    font-weight: 700;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .sort-pill.active {
    background: var(--accent-gold);
    border-color: var(--accent-gold);
    color: #0B0D12;
  }

  .ins-pill.active {
    background: var(--accent-emerald-bg);
    border-color: var(--accent-emerald);
    color: var(--accent-emerald);
  }

  .divider {
    width: 1px;
    height: 18px;
    background: var(--border-default);
    flex-shrink: 0;
  }

  .cards-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
  }

  .stat-card {
    display: grid;
    gap: 11px;
    width: 100%;
    padding: 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    text-align: left;
    transition: border-color 140ms ease, background-color 140ms ease;
  }

  .stat-card:hover {
    border-color: var(--border-active);
    background: var(--bg-elevated);
  }

  .card-head {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }

  .rank {
    font-family: var(--font-display);
    font-size: 0.96rem;
    font-weight: 800;
    color: var(--text-muted);
    min-width: 22px;
    flex-shrink: 0;
  }

  .rank.top {
    color: var(--accent-gold);
  }

  .id-col {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 2px;
  }

  .name-row {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .name-row strong {
    font-size: 0.88rem;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .sub {
    font-size: 0.64rem;
    font-weight: 700;
    color: var(--text-muted);
    letter-spacing: 0.03em;
  }

  .right-col {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
    flex-shrink: 0;
  }

  .insight-tag {
    font-size: 0.6rem;
    font-weight: 800;
    letter-spacing: 0.03em;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--bg-interactive);
    color: var(--text-secondary);
  }

  .tag-hidden_op { color: var(--accent-gold); background: var(--accent-gold-bg); }
  .tag-meta_priority { color: var(--accent-crimson); background: var(--accent-crimson-bg); }
  .tag-safe_pick { color: var(--accent-emerald); background: var(--accent-emerald-bg); }
  .tag-risky_meta { color: #FB923C; background: rgba(251, 146, 60, 0.14); }

  .trend-mini {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-family: var(--font-display);
    font-size: 0.78rem;
    font-weight: 800;
  }

  .trend-mini .up { color: var(--accent-emerald); }
  .trend-mini .down { color: var(--accent-crimson); }
  .trend-mini .ban { color: var(--accent-gold); }

  .bars-row {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 12px;
  }

  .analyst-foot {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    padding-top: 2px;
  }

  .af-pill {
    font-size: 0.62rem;
    font-weight: 700;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .af-pill strong {
    color: var(--text-primary);
    font-weight: 800;
  }

  .af-pill.flex {
    background: var(--accent-gold-bg);
    border-color: rgba(245, 184, 65, 0.25);
    color: var(--accent-gold);
  }

  .af-pill.side {
    margin-left: auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .af-pill.side em {
    font-style: normal;
    font-weight: 800;
  }

  .af-pill.side .b {
    color: #60a5fa;
  }

  .af-pill.side .r {
    color: #fb7185;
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

  @media (min-width: 720px) {
    .cards-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 10px;
    }
  }

  @media (min-width: 1024px) {
    .stats-page {
      padding: 0 0 32px;
    }
    .sticky-dock {
      top: 0;
      margin: 0;
      padding: 0 0 12px;
      background: var(--bg-canvas);
    }
    .control-row {
      grid-template-columns: 260px 1fr;
      align-items: center;
    }
  }
</style>
