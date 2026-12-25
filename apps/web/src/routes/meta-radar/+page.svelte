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
        badge: `${item.favoredRegion ?? "PH"} +${item.gapPct.toFixed(0)}%`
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
        badge: `+${item.gapPct.toFixed(0)}% ${$t.phase3.gapLbl}`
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
      badge: `+${item.gapPct.toFixed(0)}% ${$t.phase3.gapLbl}`
    };
  }
</script>

<svelte:head>
  <title>{$t.phase3.radarTitle} — DraftArenaX</title>
</svelte:head>

<section class="radar-page">
  <div class="sticky-dock">
    <MetaSubNav active="radar" />

    <div class="radar-head">
      <h1>{$t.phase3.radarTitle}</h1>
      <p>{$t.phase3.radarSub}</p>
    </div>

    <div class="tab-pills" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "sleepers"}
        class="tp-btn"
        class:active={activeTab === "sleepers"}
        on:click={() => (activeTab = "sleepers")}
      >
        🔥 {$t.phase3.tabSleepers}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "traps"}
        class="tp-btn"
        class:active={activeTab === "traps"}
        on:click={() => (activeTab = "traps")}
      >
        ⚠️ {$t.phase3.tabTraps}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "clash"}
        class="tp-btn"
        class:active={activeTab === "clash"}
        on:click={() => (activeTab = "clash")}
      >
        ⚔️ {$t.phase3.tabClash}
      </button>
    </div>
  </div>

  <p class="hint-bar">{activeHint}</p>

  {#if errorMsg}
    <div class="err-box" role="alert">
      <span>{errorMsg}</span>
      <button type="button" on:click={loadRadar}>{$t.common.retry}</button>
    </div>
  {/if}

  {#if loading}
    <div class="skel-list">
      {#each [1, 2, 3, 4] as _}
        <Skeleton height="118px" />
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
              <HeroAvatar name={item.name} imageKey={item.imageKey} size={42} />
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

          <div class="bars">
            <div class="b-row">
              <span class="b-lbl">{cmp.leftLabel}</span>
              <div class="b-track">
                <div class="b-fill primary" class:trap={activeTab === "traps"} style={`width:${Math.min(100, cmp.leftPct)}%`}></div>
              </div>
              <span class="b-val">{cmp.leftPct.toFixed(0)}%</span>
            </div>
            <div class="b-row">
              <span class="b-lbl">{cmp.rightLabel}</span>
              <div class="b-track">
                <div class="b-fill muted" style={`width:${Math.min(100, cmp.rightPct)}%`}></div>
              </div>
              <span class="b-val muted">{cmp.rightPct.toFixed(0)}%</span>
            </div>
          </div>

          <div class="r-foot">
            <span class="wr-mini">
              P+B WR: <strong>{cmp.leftWr.toFixed(1)}%</strong> vs {cmp.rightWr.toFixed(1)}%
            </span>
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
    gap: 9px;
    margin: 0 -12px;
    padding: 10px 12px 8px;
    background: var(--bg-glass);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--border-subtle);
  }

  .radar-head h1 {
    font-family: var(--font-display);
    font-size: 1.35rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .radar-head p {
    margin-top: 2px;
    font-size: 0.74rem;
    color: var(--text-secondary);
    line-height: 1.35;
  }

  .tab-pills {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 5px;
  }

  .tp-btn {
    min-height: 34px;
    padding: 0 6px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-secondary);
    font-size: 0.68rem;
    font-weight: 800;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tp-btn.active {
    border-color: var(--border-active);
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
  }

  .hint-bar {
    padding: 9px 11px;
    border-radius: var(--radius-md);
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    font-size: 0.74rem;
    line-height: 1.38;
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
    border-color: rgba(245, 184, 65, 0.34);
    background: linear-gradient(155deg, rgba(245, 184, 65, 0.08) 0%, var(--bg-surface) 55%);
  }

  .r-top {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .rank {
    font-family: var(--font-display);
    font-size: 0.9rem;
    font-weight: 800;
    color: var(--text-muted);
    width: 24px;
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
    font-size: 0.72rem;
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

  .bars {
    display: grid;
    gap: 6px;
  }

  .b-row {
    display: grid;
    grid-template-columns: 82px minmax(0, 1fr) 34px;
    align-items: center;
    gap: 7px;
  }

  .b-lbl {
    font-size: 0.64rem;
    font-weight: 700;
    color: var(--text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .b-track {
    height: 7px;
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

  .b-fill.muted {
    background: rgba(148, 163, 184, 0.45);
  }

  .b-val {
    font-family: var(--font-display);
    font-size: 0.72rem;
    font-weight: 800;
    text-align: right;
    color: var(--text-primary);
    font-variant-numeric: tabular-nums;
  }

  .b-val.muted {
    color: var(--text-secondary);
  }

  .r-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 2px;
  }

  .wr-mini {
    font-size: 0.68rem;
    color: var(--text-secondary);
  }

  .wr-mini strong {
    color: var(--text-primary);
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
