<script lang="ts">
  import type { Lane, MetaCompositionItem } from "@mlbb/shared";
  import { BadgeTier, HeroAvatar } from "@mlbb/ui";
  import { t } from "$lib/i18n";
  import { openHeroSheet } from "$lib/stores/hero-sheet";
  import { engine } from "$lib/stores/engine";
  import { tournamentEngineConfig } from "$lib/tournament-engines";

  export let comp: MetaCompositionItem;
  export let engineOverride: string | null = null;
  export let featured = false;
  export let onLoadAlly: ((comp: MetaCompositionItem) => void) | null = null;
  export let onLoadEnemy: ((comp: MetaCompositionItem) => void) | null = null;

  const LANE_ORDER: Array<{ key: Lane; short: string; icon: string }> = [
    { key: "exp", short: "EXP", icon: "/filters/exp.webp" },
    { key: "jungle", short: "JGL", icon: "/filters/jungle.webp" },
    { key: "mid", short: "MID", icon: "/filters/mid.webp" },
    { key: "gold", short: "GLD", icon: "/filters/gold.webp" },
    { key: "roam", short: "ROM", icon: "/filters/roam.webp" }
  ];

  $: engSlug = (() => {
    if (engineOverride) return engineOverride;
    return tournamentEngineConfig($engine)?.id ?? "community";
  })();

  $: draftHref = `/draft-master?eng=${encodeURIComponent(engSlug)}&side=first&a=${comp.heroMlids.join(",")}`;
  $: counterHref = `/counter-pick?hero=${comp.heroMlids.join(",")}`;
  $: styleLabel = $t.playStyles[comp.playStyle] ?? comp.playStyle;

  $: playTone =
    comp.playStyle === "early_snowball"
      ? "gold"
      : comp.playStyle === "pick_off"
        ? "crimson"
        : comp.playStyle === "sustain_obj"
          ? "emerald"
          : "cobalt";
</script>

<article class="comp-card" class:featured>
  <div class="comp-head">
    <div class="comp-left">
      <span class="rank-pill" class:top={comp.rank === 1}>#{comp.rank}</span>
      <div class="title-col">
        <span class="style-pill tone-{playTone}">{styleLabel}</span>
        <span class="proof-line">
          {comp.proSourceLabel}
          {#if comp.proWinRate !== null && comp.proMatches > 0}
            · <strong>{comp.proWinRate.toFixed(0)}% WR</strong> ({comp.proMatches})
          {:else}
            · {$t.comp.liveMetaTag}
          {/if}
        </span>
      </div>
    </div>

    <div class="synergy-box">
      <span class="syn-num">{comp.synergyScore}</span>
      <span class="syn-label">{$t.comp.synergyScore}</span>
    </div>
  </div>

  <div class="dmg-strip">
    <span class="dmg-pill">{$t.comp.damagePhy} {comp.damageSplit.physical}</span>
    <span class="dmg-pill dmg-mag">{$t.comp.damageMag} {comp.damageSplit.magic}</span>
    {#if comp.damageSplit.mixed > 0}
      <span class="dmg-pill dmg-mix">{$t.comp.damageMix} {comp.damageSplit.mixed}</span>
    {/if}
    <span class="avg-wr">AVG WR <strong>{comp.avgWinRate.toFixed(1)}%</strong></span>
  </div>

  <div class="lane-grid">
    {#each LANE_ORDER as lane (lane.key)}
      {@const hero = comp.lanes[lane.key]}
      <button
        type="button"
        class="slot"
        on:click={() => openHeroSheet(hero.mlid, "stats")}
        aria-label={`${hero.name} (${lane.short})`}
      >
        <span class="slot-lane">
          <img src={lane.icon} alt="" width="12" height="12" loading="lazy" />
          <span>{lane.short}</span>
        </span>
        <div class="slot-avatar">
          <HeroAvatar name={hero.name} imageKey={hero.imageKey} size={46} />
          {#if hero.tier}
            <span class="slot-tier"><BadgeTier tier={hero.tier} size="xs" /></span>
          {/if}
        </div>
        <span class="slot-name">{hero.name}</span>
      </button>
    {/each}
  </div>

  <div class="comp-actions">
    {#if onLoadAlly}
      <button type="button" class="btn-primary" on:click={() => onLoadAlly?.(comp)}>
        {$t.comp.loadAlly}
      </button>
    {:else}
      <a class="btn-primary" href={draftHref}>
        {$t.comp.openDraftRoom}
      </a>
    {/if}

    {#if onLoadEnemy}
      <button type="button" class="btn-secondary" on:click={() => onLoadEnemy?.(comp)}>
        {$t.comp.loadEnemy}
      </button>
    {:else}
      <a class="btn-secondary" href={counterHref}>
        {$t.comp.counterDraft}
      </a>
    {/if}
  </div>
</article>

<style>
  .comp-card {
    display: grid;
    gap: 11px;
    padding: 13px;
    border-radius: var(--radius-lg);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    min-width: 0;
  }

  .comp-card.featured {
    background: linear-gradient(155deg, rgba(245, 184, 65, 0.08) 0%, var(--bg-surface) 58%);
    border-color: rgba(245, 184, 65, 0.34);
  }

  .comp-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .comp-left {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }

  .rank-pill {
    font-family: var(--font-display);
    font-size: 1.05rem;
    font-weight: 800;
    min-width: 30px;
    height: 30px;
    padding: 0 7px;
    border-radius: 9px;
    background: var(--bg-interactive);
    color: var(--text-secondary);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .rank-pill.top {
    background: var(--accent-gold);
    color: #0B0D12;
  }

  .title-col {
    display: grid;
    gap: 3px;
    min-width: 0;
  }

  .style-pill {
    justify-self: start;
    font-size: 0.68rem;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    padding: 2px 8px;
    border-radius: 999px;
  }

  .tone-gold {
    color: var(--accent-gold);
    background: var(--accent-gold-bg);
  }
  .tone-crimson {
    color: var(--accent-crimson);
    background: var(--accent-crimson-bg);
  }
  .tone-emerald {
    color: var(--accent-emerald);
    background: var(--accent-emerald-bg);
  }
  .tone-cobalt {
    color: #60A5FA;
    background: var(--accent-cobalt-bg);
  }

  .proof-line {
    font-size: 0.7rem;
    color: var(--text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .proof-line strong {
    color: var(--accent-emerald);
    font-weight: 700;
  }

  .synergy-box {
    display: grid;
    justify-items: end;
    flex-shrink: 0;
  }

  .syn-num {
    font-family: var(--font-display);
    font-size: 1.75rem;
    font-weight: 800;
    line-height: 0.92;
    color: var(--accent-emerald);
    font-variant-numeric: tabular-nums;
  }

  .syn-label {
    font-size: 0.56rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    color: var(--text-muted);
    margin-top: 2px;
  }

  .dmg-strip {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }

  .dmg-pill {
    font-size: 0.62rem;
    font-weight: 700;
    padding: 2px 6px;
    border-radius: 6px;
    background: var(--bg-elevated);
    color: var(--text-secondary);
    border: 1px solid var(--border-subtle);
  }

  .dmg-mag {
    color: #60A5FA;
  }

  .dmg-mix {
    color: var(--accent-gold);
  }

  .avg-wr {
    margin-left: auto;
    font-size: 0.66rem;
    font-weight: 700;
    color: var(--text-muted);
    letter-spacing: 0.03em;
  }

  .avg-wr strong {
    color: var(--text-primary);
    font-family: var(--font-display);
    font-size: 0.88rem;
    font-variant-numeric: tabular-nums;
  }

  .lane-grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 6px;
  }

  .slot {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 6px 2px 5px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
    min-width: 0;
  }

  .slot:hover {
    border-color: var(--border-active);
  }

  .slot-lane {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: 0.58rem;
    font-weight: 800;
    color: var(--text-secondary);
    letter-spacing: 0.04em;
  }

  .slot-lane img {
    width: 11px;
    height: 11px;
    object-fit: contain;
  }

  .slot-avatar {
    position: relative;
    line-height: 0;
  }

  .slot-tier {
    position: absolute;
    top: -4px;
    right: -4px;
    filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.7));
  }

  .slot-name {
    font-size: 0.63rem;
    font-weight: 700;
    line-height: 1.1;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 0 2px;
    color: var(--text-primary);
  }

  .comp-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .btn-primary,
  .btn-secondary {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 40px;
    padding: 0 12px;
    border-radius: var(--radius-sm);
    font-size: 0.78rem;
    font-weight: 800;
    text-decoration: none;
    border: 1px solid transparent;
    white-space: nowrap;
  }

  .btn-primary {
    background: var(--accent-gold);
    color: #0B0D12;
  }

  .btn-secondary {
    background: var(--bg-interactive);
    color: var(--text-primary);
    border-color: var(--border-default);
  }

  .btn-secondary:hover {
    border-color: var(--accent-crimson);
    color: var(--accent-crimson);
  }
</style>
