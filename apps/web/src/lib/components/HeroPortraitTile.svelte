<script lang="ts">
  import { BadgeTier } from "@mlbb/ui";
  import type { HeroTrendBadge } from "$lib/stores/movers";

  export let name: string;
  export let imageKey = "";
  export let tier: string | null = null;
  export let primaryLane = "";
  export let winRate: number | null = null;
  export let trend: HeroTrendBadge | null = null;
  export let onClick: () => void = () => {};
  export let compact = false;

  const LANE_ICONS: Record<string, string> = {
    exp: "/filters/exp.webp",
    jungle: "/filters/jungle.webp",
    mid: "/filters/mid.webp",
    gold: "/filters/gold.webp",
    roam: "/filters/roam.webp"
  };

  let imgFailed = false;
  let lastKey = "";
  $: if (imageKey !== lastKey) {
    lastKey = imageKey;
    imgFailed = false;
  }
  $: laneIcon = LANE_ICONS[primaryLane?.toLowerCase()] ?? "";
</script>

<button type="button" class="tile" class:compact on:click={onClick} aria-label={name}>
  <div class="tile-top">
    {#if tier}
      <span class="tier-slot">
        <BadgeTier {tier} size="xs" />
      </span>
    {:else}
      <span class="tier-slot"></span>
    {/if}

    {#if trend}
      <span
        class="trend-pill"
        class:up={trend.direction === "up"}
        class:down={trend.direction === "down"}
        class:ban={trend.direction === "ban"}
      >
        {#if trend.direction === "up"}
          ↑{Math.abs(trend.delta).toFixed(0)}
        {:else if trend.direction === "down"}
          ↓{Math.abs(trend.delta).toFixed(0)}
        {:else}
          B↑
        {/if}
      </span>
    {/if}
  </div>

  <div class="portrait-wrap">
    {#if imageKey && !imgFailed}
      <img src={imageKey} alt={name} loading="lazy" decoding="async" on:error={() => (imgFailed = true)} />
    {:else}
      <span class="fallback">{name.slice(0, 1)}</span>
    {/if}
  </div>

  <div class="meta">
    <strong class="name">{name}</strong>
    <div class="meta-foot">
      {#if winRate !== null && Number.isFinite(winRate)}
        <span
          class="wr"
          class:wr-high={winRate >= 52}
          class:wr-low={winRate > 0 && winRate < 48}
        >
          {winRate.toFixed(1)}%
        </span>
      {:else}
        <span class="wr">—</span>
      {/if}

      {#if laneIcon}
        <span class="lane-chip" aria-hidden="true">
          <img src={laneIcon} alt="" width="12" height="12" loading="lazy" />
        </span>
      {/if}
    </div>
  </div>
</button>

<style>
  .tile {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 7px 7px 8px;
    border-radius: 12px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    text-align: left;
    min-width: 0;
    width: 100%;
    transition: border-color 140ms ease, transform 120ms ease, background-color 140ms ease;
  }

  .tile.compact {
    gap: 5px;
    padding: 6px 6px 7px;
  }

  .tile:hover {
    border-color: var(--border-active);
    background: var(--bg-elevated);
  }

  .tile:active {
    transform: scale(0.97);
  }

  .tile-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    min-height: 18px;
  }

  .tier-slot {
    line-height: 0;
    flex-shrink: 0;
  }

  .trend-pill {
    font-family: var(--font-display);
    font-size: 0.62rem;
    font-weight: 800;
    line-height: 1;
    padding: 2px 4px;
    border-radius: 5px;
    background: rgba(11, 13, 18, 0.78);
    border: 1px solid rgba(235, 240, 255, 0.08);
    color: var(--text-secondary);
    flex-shrink: 0;
  }

  .trend-pill.up {
    color: var(--accent-emerald);
  }

  .trend-pill.down {
    color: var(--accent-crimson);
  }

  .trend-pill.ban {
    color: var(--accent-gold);
  }

  .portrait-wrap {
    width: 52px;
    height: 52px;
    margin: 1px auto;
    border-radius: 999px;
    overflow: hidden;
    background: var(--bg-elevated);
    border: 1.5px solid rgba(235, 240, 255, 0.14);
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }

  .tile.compact .portrait-wrap {
    width: 46px;
    height: 46px;
  }

  .portrait-wrap > img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .fallback {
    font-family: var(--font-display);
    font-size: 1.25rem;
    font-weight: 800;
    color: var(--text-secondary);
  }

  .meta {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .name {
    font-size: 0.72rem;
    font-weight: 700;
    line-height: 1.2;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .tile.compact .name {
    font-size: 0.68rem;
  }

  .meta-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    min-width: 0;
  }

  .wr {
    font-family: var(--font-display);
    font-size: 0.84rem;
    font-weight: 700;
    line-height: 1.05;
    font-variant-numeric: tabular-nums;
    color: var(--text-secondary);
  }

  .wr.wr-high {
    color: var(--accent-emerald);
  }

  .wr.wr-low {
    color: var(--accent-crimson);
  }

  .lane-chip {
    width: 17px;
    height: 17px;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid rgba(235, 240, 255, 0.1);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .lane-chip img {
    width: 11px;
    height: 11px;
    object-fit: contain;
  }
</style>
