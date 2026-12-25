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
  <div class="portrait-wrap">
    {#if imageKey && !imgFailed}
      <img src={imageKey} alt={name} loading="lazy" decoding="async" on:error={() => (imgFailed = true)} />
    {:else}
      <span class="fallback">{name.slice(0, 1)}</span>
    {/if}

    {#if tier}
      <span class="tier-corner">
        <BadgeTier {tier} size="xs" />
      </span>
    {/if}

    {#if trend}
      <span
        class="trend-corner"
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

    {#if laneIcon}
      <span class="lane-corner" aria-hidden="true">
        <img src={laneIcon} alt="" width="13" height="13" loading="lazy" />
      </span>
    {/if}
  </div>

  <div class="meta">
    <strong class="name">{name}</strong>
    {#if winRate !== null && Number.isFinite(winRate)}
      <span
        class="wr"
        class:wr-high={winRate >= 52}
        class:wr-low={winRate > 0 && winRate < 48}
      >
        {winRate.toFixed(1)}%
      </span>
    {/if}
  </div>
</button>

<style>
  .tile {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 6px;
    border-radius: 12px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    text-align: left;
    min-width: 0;
    width: 100%;
    transition: border-color 140ms ease, transform 120ms ease, background-color 140ms ease;
  }

  .tile:hover {
    border-color: var(--border-active);
    background: var(--bg-elevated);
  }

  .tile:active {
    transform: scale(0.97);
  }

  .portrait-wrap {
    position: relative;
    width: 100%;
    aspect-ratio: 1 / 1;
    border-radius: 9px;
    overflow: hidden;
    background: var(--bg-elevated);
    display: grid;
    place-items: center;
  }

  .portrait-wrap > img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .fallback {
    font-family: var(--font-display);
    font-size: 1.4rem;
    font-weight: 800;
    color: var(--text-secondary);
  }

  .tier-corner {
    position: absolute;
    top: 4px;
    left: 4px;
    line-height: 0;
    filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.7));
  }

  .trend-corner {
    position: absolute;
    top: 4px;
    right: 4px;
    font-family: var(--font-display);
    font-size: 0.65rem;
    font-weight: 800;
    line-height: 1;
    padding: 2px 4px;
    border-radius: 5px;
    background: rgba(11, 13, 18, 0.85);
    color: var(--text-secondary);
  }

  .trend-corner.up {
    color: var(--accent-emerald);
  }

  .trend-corner.down {
    color: var(--accent-crimson);
  }

  .trend-corner.ban {
    color: var(--accent-gold);
  }

  .lane-corner {
    position: absolute;
    bottom: 4px;
    right: 4px;
    width: 19px;
    height: 19px;
    border-radius: 999px;
    background: rgba(11, 13, 18, 0.88);
    border: 1px solid rgba(235, 240, 255, 0.14);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .lane-corner img {
    width: 12px;
    height: 12px;
    object-fit: contain;
  }

  .meta {
    display: grid;
    gap: 1px;
    min-width: 0;
    padding: 0 1px;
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
    font-size: 0.69rem;
  }

  .wr {
    font-family: var(--font-display);
    font-size: 0.88rem;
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
</style>
