<script lang="ts">
  import { onMount } from "svelte";
  import type { MetaDivergenceItem, MetaDivergenceResponse } from "@mlbb/shared";
  import { HeroAvatar, Skeleton } from "@mlbb/ui";
  import { apiUrl } from "$lib/api";
  import { t } from "$lib/i18n";
  import { openHeroSheet } from "$lib/stores/hero-sheet";
  import MetaSubNav from "$lib/components/MetaSubNav.svelte";

  type RadarTab = "sleepers" | "traps" | "clash";

  let activeTab: RadarTab = "sleepers";
  let loading = true;
  let errorMsg = "";
  let radar: MetaDivergenceResponse | null = null;

  $: activeItems = (() => {
    if (!radar) return [] as MetaDivergenceItem[];
    if (activeTab === "traps") return radar.rankedTraps;
    if (activeTab === "clash") return radar.regionClash;
    return radar.proSleepers;
  })();

  $: activeHint =
    activeTab === "traps"
      ? $t.phase3.trapsHint
      : activeTab === "clash"
        ? $t.phase3.clashHint
        : $t.phase3.sleepersHint;

  async function loadRadar() {
    loading = true;
    errorMsg = "";
    try {
      const res = await fetch(apiUrl("/meta/divergence"));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      radar = (await res.json()) as MetaDivergenceResponse;
    } catch {
      errorMsg = $t.common.error;
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void loadRadar();
  });

  function primaryCompare(item: MetaDivergenceItem) {
    if (activeTab === "clash") {
      return {
        leftLabel: "MPL PH S18",
        leftPct: item.mplPh.presencePct,
        leftWr: item.mplPh.winRatePct,
        rightLabel: "MPL ID S18",
        rightPct: item.mplId.presencePct,
        rightWr: item.mplId.winRatePct,
        badge: `+${item.gapPct.toFixed(0)}% ${$t.phase3.inRegionPrep} ${item.favoredRegion ?? "PH"}`
      };
    }
    if (activeTab === "traps") {
      return {
        leftLabel: $t.phase3.rankedLbl,
        leftPct: item.ranked.presencePct,
        leftWr: item.ranked.winRatePct,
        rightLabel: item.leadingLeague,
        rightPct: item.proMaxPresence,
        rightWr:
          item.leadingLeague === "MPL PH S18"
            ? item.mplPh.winRatePct
            : item.leadingLeague === "MPL ID S18"
              ? item.mplId.winRatePct
              : item.mct.winRatePct,
        badge: `+${item.gapPct.toFixed(0)}% ${$t.phase3.inRankedSuffix}`
      };
    }
    return {
      leftLabel: item.leadingLeague,
      leftPct: item.proMaxPresence,
      leftWr:
        item.leadingLeague === "MPL PH S18"
          ? item.mplPh.winRatePct
          : item.leadingLeague === "MPL ID S18"
            ? item.mplId.winRatePct
            : item.mct.winRatePct,
      rightLabel: $t.phase3.rankedLbl,
      rightPct: item.ranked.presencePct,
      rightWr: item.ranked.winRatePct,
      badge: `+${item.gapPct.toFixed(0)}% ${$t.phase3.inProSuffix}`
    };
  }
</script>

<svelte:head>
  <title>{$t.phase3.radarTitle} — DraftArenaX</title>
</svelte:head>

<section class="radar-page">
  <div class="sticky-dock">
    <MetaSubNav active="radar" />

    <div class="tab-track" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "sleepers"}
        class="tp-btn"
        class:active={activeTab === "sleepers"}
        on:click={() => (activeTab = "sleepers")}
      >
        {$t.phase3.tabSleepers}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "traps"}
        class="tp-btn"
        class:active={activeTab === "traps"}
        on:click={() => (activeTab = "traps")}
      >
        {$t.phase3.tabTraps}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "clash"}
        class="tp-btn"
        class:active={activeTab === "clash"}
        on:click={() => (activeTab = "clash")}
      >
        {$t.phase3.tabClash}
      </button>
    </div>
  </div>

  <p class="radar-caption">{activeHint}</p>

  {#if errorMsg}
    <div class="err-box" role="alert">
      <span>{errorMsg}</span>
      <button type="button" on:click={loadRadar}>{$t.common.retry}</button>
    </div>
  {/if}

  {#if loading}
    <div class="skel-list">
      {#each [1, 2, 3, 4] as _}
        <Skeleton height="132px" />
      {/each}
    </div>
  {:else if activeItems.length === 0}
    <div class="empty-box">{$t.phase3.emptyRadar}</div>
  {:else}
    <div class="radar-grid">
      {#each activeItems as item, idx (item.mlid)}
        {@const cmp = primaryCompare(item)}
        <article class="r-card" class:top={idx === 0}>
          <div class="r-top">
            <span class="rank" class:gold={idx === 0}>#{idx + 1}</span>
            <button type="button" class="hero-btn" on:click={() => openHeroSheet(item.mlid, "stats")}>
              <HeroAvatar name={item.name} imageKey={item.imageKey} size={40} />
              <div class="h-meta">
                <strong>{item.name}</strong>
                <span>{(item.lanes.map((l) => l.toUpperCase()).join(" / ") || "FLEX")} · {item.rolePrimary.toUpperCase()}</span>
              </div>
            </button>
            <span
              class="gap-pill"
              class:trap={activeTab === "traps"}
              class:clash={activeTab === "clash"}
            >
              {cmp.badge}
            </span>
          </div>

          <div class="cmp-list">
            <div class="cmp-row">
              <div class="cmp-head">
                <span class="cmp-src">{cmp.leftLabel}</span>
                <span class="cmp-metrics">
                  {$t.phase3.pickBanLbl} <strong>{cmp.leftPct.toFixed(0)}%</strong> · {$t.phase3.wrLbl} <strong>{cmp.leftWr.toFixed(1)}%</strong>
                </span>
              </div>
              <div class="b-track">
                <div
                  class="b-fill primary"
                  class:trap={activeTab === "traps"}
                  class:clash={activeTab === "clash"}
                  style={`width:${Math.min(100, cmp.leftPct)}%`}
                ></div>
              </div>
            </div>

            <div class="cmp-row muted">
              <div class="cmp-head">
                <span class="cmp-src">{cmp.rightLabel}</span>
                <span class="cmp-metrics">
                  {$t.phase3.pickBanLbl} <span>{cmp.rightPct.toFixed(0)}%</span> · {$t.phase3.wrLbl} <span>{cmp.rightWr.toFixed(1)}%</span>
                </span>
              </div>
              <div class="b-track">
                <div class="b-fill muted" style={`width:${Math.min(100, cmp.rightPct)}%`}></div>
              </div>
            </div>
          </div>

          <div class="r-foot">
            <button
              type="button"
              class="detail-link"
              on:click={() => openHeroSheet(item.mlid, "stats")}
            >
              {$t.phase3.detailHero}
            </button>
            <a class="cnt-link" href={`/counter-pick?hero=${item.mlid}`}>
              {$t.phase3.checkCounter} →
            </a>
          </div>
        </article>
      {/each}
    </div>
  {/if}
</section>

<style>
  .radar-page {
    display: grid;
    gap: 12px;
    max-width: 1040px;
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

  .tab-track {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
    padding: 3px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .tp-btn {
    min-height: 32px;
    padding: 0 6px;
    border-radius: 9px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    font-size: 0.72rem;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tp-btn.active {
    border-color: rgba(245, 184, 65, 0.35);
    background: var(--bg-elevated);
    color: var(--accent-gold);
    font-weight: 800;
  }

  .radar-caption {
    margin: 0;
    padding: 0 2px;
    font-size: 0.74rem;
    line-height: 1.4;
    color: var(--text-secondary);
  }

  .skel-list,
  .radar-grid {
    display: grid;
    gap: 10px;
  }

  @media (min-width: 720px) {
    .radar-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .r-card {
    display: grid;
    gap: 10px;
    padding: 12px;
    border-radius: var(--radius-lg);
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .r-card.top {
    border-color: rgba(245, 184, 65, 0.3);
  }

  .r-top {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .rank {
    font-family: var(--font-display);
    font-size: 0.88rem;
    font-weight: 800;
    color: var(--text-muted);
    width: 22px;
    flex-shrink: 0;
  }

  .rank.gold {
    color: var(--accent-gold);
  }

  .hero-btn {
    display: flex;
    align-items: center;
    gap: 8px;
    background: transparent;
    border: none;
    padding: 0;
    color: inherit;
    text-align: left;
    flex: 1;
    min-width: 0;
  }

  .h-meta {
    display: grid;
    gap: 1px;
    min-width: 0;
  }

  .h-meta strong {
    font-size: 0.88rem;
    font-weight: 800;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .h-meta span {
    font-size: 0.62rem;
    font-weight: 700;
    color: var(--text-muted);
  }

  .gap-pill {
    flex-shrink: 0;
    font-family: var(--font-display);
    font-size: 0.68rem;
    font-weight: 800;
    padding: 3px 8px;
    border-radius: 999px;
    background: var(--accent-emerald-bg);
    color: var(--accent-emerald);
    white-space: nowrap;
  }

  .gap-pill.trap {
    background: var(--accent-crimson-bg);
    color: var(--accent-crimson);
  }

  .gap-pill.clash {
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
  }

  .cmp-list {
    display: grid;
    gap: 8px;
  }

  .cmp-row {
    display: grid;
    gap: 4px;
  }

  .cmp-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .cmp-src {
    font-size: 0.68rem;
    font-weight: 700;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cmp-row.muted .cmp-src {
    color: var(--text-secondary);
    font-weight: 600;
  }

  .cmp-metrics {
    flex-shrink: 0;
    font-size: 0.66rem;
    color: var(--text-secondary);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .cmp-metrics strong {
    color: var(--text-primary);
    font-weight: 800;
  }

  .cmp-row.muted .cmp-metrics span {
    color: var(--text-secondary);
    font-weight: 700;
  }

  .b-track {
    height: 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
  }

  .b-fill {
    height: 100%;
    border-radius: 999px;
  }

  .b-fill.primary {
    background: linear-gradient(90deg, #10b981, #34d399);
  }

  .b-fill.primary.trap {
    background: linear-gradient(90deg, #f43f5e, #fb7185);
  }

  .b-fill.primary.clash {
    background: linear-gradient(90deg, #d97706, #f5b841);
  }

  .b-fill.muted {
    background: rgba(148, 163, 184, 0.45);
  }

  .r-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--border-subtle);
  }

  .detail-link {
    background: transparent;
    border: none;
    padding: 0;
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--text-secondary);
  }

  .cnt-link {
    font-size: 0.72rem;
    font-weight: 800;
    color: var(--accent-gold);
    text-decoration: none;
  }

  .err-box,
  .empty-box {
    display: grid;
    justify-items: center;
    gap: 8px;
    padding: 20px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    font-size: 0.82rem;
    color: var(--text-secondary);
  }

  .err-box button {
    min-height: 34px;
    padding: 0 14px;
    border-radius: 9px;
    border: none;
    background: var(--accent-gold);
    color: #0b0d12;
    font-weight: 800;
  }

  @media (min-width: 1024px) {
    .radar-page {
      padding: 0 0 32px;
    }
    .sticky-dock {
      top: 0;
      margin: 0;
      padding: 0 0 12px;
      background: var(--bg-canvas);
    }
  }
</style>
