<script lang="ts">
  import type { CounterCompositionOption, Lane } from "@mlbb/shared";
  import { BadgeTier, HeroAvatar } from "@mlbb/ui";
  import { locale, t } from "$lib/i18n";
  import { buildShortCounterTips } from "$lib/i18n/matchup-tips";
  import { openHeroSheet } from "$lib/stores/hero-sheet";

  type HeroLite = {
    mlid: number;
    name: string;
    rolePrimary: string;
    roleSecondary?: string | null;
    lanes: string[];
    specialities?: string[];
    imageKey: string;
  };

  export let options: CounterCompositionOption[] = [];
  export let selectedIdx = 0;
  export let onSelect: (idx: number) => void = () => {};
  export let selectedEnemies: HeroLite[] = [];
  export let heroMap: Map<number, HeroLite>;
  export let metaRank: number | null = null;

  const LANE_ORDER: Array<{ key: Lane; short: string; icon: string }> = [
    { key: "exp", short: "EXP", icon: "/filters/exp.webp" },
    { key: "jungle", short: "JGL", icon: "/filters/jungle.webp" },
    { key: "mid", short: "MID", icon: "/filters/mid.webp" },
    { key: "gold", short: "GLD", icon: "/filters/gold.webp" },
    { key: "roam", short: "ROM", icon: "/filters/roam.webp" }
  ];

  $: activeComp = options[Math.min(selectedIdx, Math.max(0, options.length - 1))] ?? null;

  function playTone(style: string): string {
    if (style === "early_snowball") return "gold";
    if (style === "pick_off") return "crimson";
    if (style === "sustain_obj") return "emerald";
    return "cobalt";
  }

  function shortItemName(name: string): string {
    const words = name.replace(/\bof the\b/gi, "of").trim().split(/\s+/);
    if (words.length <= 2) return name;
    return words.slice(0, 2).join(" ");
  }

  function laneTip(rolePrimary: string, targetMlid: number, targetName: string, sameLane: boolean): string {
    const enemyHero = heroMap.get(targetMlid) ?? selectedEnemies.find((h) => h.mlid === targetMlid);
    const tips = buildShortCounterTips({
      counterRole: rolePrimary,
      enemyName: targetName,
      enemyRole: enemyHero?.rolePrimary ?? "",
      enemyHero,
      sameLane,
      locale: $locale
    });
    return tips[0] ?? "";
  }
</script>

{#if activeComp}
  <section class="cd-section" aria-label={$t.counter.counterDraftTitle}>
    <div class="cd-head">
      <div class="cd-title-wrap">
        <div class="cd-title-row">
          <h2>{$t.counter.counterDraftTitle}</h2>
          {#if metaRank}
            <span class="rank-badge">
              {$t.counter.vsMetaRankBadge.replace("{rank}", String(metaRank))}
            </span>
          {/if}
        </div>
        <p>{$t.counter.counterDraftSub}</p>
      </div>
    </div>

    {#if options.length > 1}
      <div class="opt-track" role="tablist">
        {#each options as opt, i (opt.id)}
          <button
            type="button"
            role="tab"
            aria-selected={i === selectedIdx}
            class="opt-btn"
            class:active={i === selectedIdx}
            on:click={() => onSelect(i)}
          >
            <span class="opt-top">#{opt.rank} {$t.playStyles[opt.playStyle] ?? opt.playStyle}</span>
            <span class="opt-odds">{opt.draftWinProb}% WR</span>
          </button>
        {/each}
      </div>
    {/if}

    <!-- Selected 5-Hero Counter Draft Card -->
    <article class="cd-card">
      <div class="cd-card-head">
        <div class="cd-left">
          <span class="cd-rank" class:top={activeComp.rank === 1}>#{activeComp.rank}</span>
          <div class="cd-style-col">
            <span class="style-pill tone-{playTone(activeComp.playStyle)}">
              {$t.playStyles[activeComp.playStyle] ?? activeComp.playStyle}
            </span>
            <span class="cd-meta">
              {$t.comp.damagePhy} {activeComp.damageSplit.physical} ·
              {$t.comp.damageMag} {activeComp.damageSplit.magic}
              {#if activeComp.damageSplit.mixed > 0}
                · {$t.comp.damageMix} {activeComp.damageSplit.mixed}
              {/if}
              · {$t.counter.counterPowerLabel} {activeComp.counterScore}%
            </span>
          </div>
        </div>

        <div class="odds-box">
          <span class="odds-num">{activeComp.draftWinProb}%</span>
          <span class="odds-lbl">{$t.counter.winOddsLabel}</span>
        </div>
      </div>

      <div class="lane-grid">
        {#each LANE_ORDER as lane (lane.key)}
          {@const hero = activeComp.lanes[lane.key]}
          <button
            type="button"
            class="slot"
            on:click={() => openHeroSheet(hero.mlid, "build")}
            aria-label={`${hero.name} (${lane.short})`}
          >
            <span class="slot-lane">
              <img src={lane.icon} alt="" width="11" height="11" loading="lazy" />
              <span>{lane.short}</span>
            </span>
            <div class="slot-avatar">
              <HeroAvatar name={hero.name} imageKey={hero.imageKey} size={36} />
            </div>
            <span class="slot-name">{hero.name}</span>
            {#if hero.tier}
              <span class="slot-tier"><BadgeTier tier={hero.tier} size="xs" /></span>
            {/if}
          </button>
        {/each}
      </div>

      <div class="syn-strip">
        <span>{$t.comp.synergyScore}: <strong>{activeComp.synergyScore}</strong></span>
        <span>{$t.counter.counterPowerLabel}: <strong>{activeComp.counterScore}%</strong></span>
      </div>
    </article>

    <!-- Per-Lane Matchup & Core Build Items -->
    <div class="lane-matchups">
      <div class="lm-head">
        <h3>{$t.counter.laneMatchupsTitle}</h3>
      </div>
      <div class="lm-list">
        {#each LANE_ORDER as lane (lane.key)}
          {@const slot = activeComp.lanes[lane.key]}
          {@const tip = laneTip(slot.rolePrimary, slot.primaryTargetMlid, slot.primaryTargetName, slot.sameLaneCounter)}
          <article class="lm-row">
            <div class="lm-top">
              <button type="button" class="lm-hero" on:click={() => openHeroSheet(slot.mlid, "stats")}>
                <span class="lm-lane">{lane.short}</span>
                <HeroAvatar name={slot.name} imageKey={slot.imageKey} size={32} />
                <div class="lm-id">
                  <div class="lm-name-row">
                    <strong>{slot.name}</strong>
                    {#if slot.tier}<BadgeTier tier={slot.tier} size="xs" />{/if}
                  </div>
                </div>
              </button>

              <span class="target-pill">
                {$t.counter.countersTarget} <strong>{slot.primaryTargetName}</strong> · {slot.primaryTargetScore}%
              </span>
            </div>

            {#if tip}
              <p class="lm-tip">{tip}</p>
            {/if}

            <div class="lm-foot">
              <div class="lm-items">
                {#each slot.coreItems as it (it.name)}
                  <span class="it-chip">
                    {#if it.imageUrl}
                      <img src={it.imageUrl} alt={it.name} width="16" height="16" referrerpolicy="no-referrer" loading="lazy" />
                    {/if}
                    <span>{shortItemName(it.name)}</span>
                  </span>
                {/each}
              </div>
              <button type="button" class="build-btn" on:click={() => openHeroSheet(slot.mlid, "build")}>
                {$t.counter.viewBuildBtn} →
              </button>
            </div>
          </article>
        {/each}
      </div>
    </div>
  </section>
{/if}

<style>
  .cd-section {
    display: grid;
    gap: 11px;
  }

  .cd-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }

  .cd-title-wrap {
    display: grid;
    gap: 2px;
  }

  .cd-title-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 7px;
  }

  .cd-title-row h2 {
    margin: 0;
    font-size: 0.96rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .rank-badge {
    font-size: 0.62rem;
    font-weight: 800;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--accent-gold-bg);
    border: 1px solid rgba(245, 184, 65, 0.3);
    color: var(--accent-gold);
    white-space: nowrap;
  }

  .cd-title-wrap p {
    margin: 0;
    font-size: 0.74rem;
    color: var(--text-secondary);
  }

  .opt-track {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 5px;
    padding: 3px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .opt-btn {
    display: grid;
    gap: 2px;
    justify-items: center;
    padding: 6px 4px;
    border-radius: 9px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    min-width: 0;
  }

  .opt-btn.active {
    border-color: rgba(245, 184, 65, 0.38);
    background: var(--bg-elevated);
    color: var(--text-primary);
  }

  .opt-top {
    font-size: 0.64rem;
    font-weight: 800;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .opt-btn.active .opt-top {
    color: var(--accent-gold);
  }

  .opt-odds {
    font-family: var(--font-display);
    font-size: 0.7rem;
    font-weight: 800;
    color: var(--accent-emerald);
    font-variant-numeric: tabular-nums;
  }

  .cd-card {
    display: grid;
    gap: 11px;
    padding: 13px;
    border-radius: var(--radius-lg);
    border: 1px solid rgba(245, 184, 65, 0.32);
    background: linear-gradient(155deg, rgba(16, 185, 129, 0.06) 0%, var(--bg-surface) 55%);
  }

  .cd-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .cd-left {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }

  .cd-rank {
    font-family: var(--font-display);
    font-size: 1rem;
    font-weight: 800;
    min-width: 30px;
    height: 30px;
    padding: 0 7px;
    border-radius: 9px;
    background: var(--bg-interactive);
    color: var(--text-secondary);
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }

  .cd-rank.top {
    background: var(--accent-gold);
    color: #0b0d12;
  }

  .cd-style-col {
    display: grid;
    gap: 3px;
    min-width: 0;
  }

  .style-pill {
    width: fit-content;
    font-size: 0.62rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 2px 7px;
    border-radius: 999px;
  }

  .tone-gold { background: var(--accent-gold-bg); color: var(--accent-gold); }
  .tone-crimson { background: var(--accent-crimson-bg); color: var(--accent-crimson); }
  .tone-emerald { background: var(--accent-emerald-bg); color: var(--accent-emerald); }
  .tone-cobalt { background: var(--accent-cobalt-bg); color: #60a5fa; }

  .cd-meta {
    font-size: 0.66rem;
    color: var(--text-secondary);
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .odds-box {
    display: grid;
    justify-items: end;
    flex-shrink: 0;
  }

  .odds-num {
    font-family: var(--font-display);
    font-size: 1.35rem;
    font-weight: 800;
    line-height: 1;
    color: var(--accent-emerald);
    font-variant-numeric: tabular-nums;
  }

  .odds-lbl {
    font-size: 0.56rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
    margin-top: 2px;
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
    padding: 7px 3px 6px;
    border-radius: 11px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
    min-width: 0;
  }

  .slot:active {
    border-color: var(--border-active);
  }

  .slot-lane {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: 0.54rem;
    font-weight: 800;
    color: var(--text-muted);
  }

  .slot-avatar {
    display: grid;
    place-items: center;
  }

  .slot-name {
    font-size: 0.62rem;
    font-weight: 800;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .slot-tier {
    line-height: 1;
  }

  .syn-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 7px;
    border-top: 1px solid var(--border-subtle);
    font-size: 0.68rem;
    color: var(--text-secondary);
  }

  .syn-strip strong {
    color: var(--text-primary);
    font-weight: 800;
  }

  .lane-matchups {
    display: grid;
    gap: 8px;
  }

  .lm-head h3 {
    margin: 0;
    font-size: 0.78rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-secondary);
  }

  .lm-list {
    display: grid;
    gap: 7px;
  }

  .lm-row {
    display: grid;
    gap: 6px;
    padding: 10px 11px;
    border-radius: 12px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .lm-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .lm-hero {
    display: flex;
    align-items: center;
    gap: 7px;
    background: transparent;
    border: none;
    padding: 0;
    color: inherit;
    text-align: left;
    min-width: 0;
  }

  .lm-lane {
    font-size: 0.58rem;
    font-weight: 800;
    padding: 2px 5px;
    border-radius: 5px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    color: var(--text-secondary);
    width: 32px;
    text-align: center;
    flex-shrink: 0;
  }

  .lm-id {
    min-width: 0;
  }

  .lm-name-row {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .lm-name-row strong {
    font-size: 0.84rem;
    font-weight: 800;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .target-pill {
    flex-shrink: 0;
    font-size: 0.62rem;
    font-weight: 700;
    padding: 3px 8px;
    border-radius: 999px;
    background: var(--accent-emerald-bg);
    color: var(--accent-emerald);
    white-space: nowrap;
  }

  .target-pill strong {
    font-weight: 800;
  }

  .lm-tip {
    margin: 0;
    font-size: 0.72rem;
    line-height: 1.38;
    color: var(--text-secondary);
  }

  .lm-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 5px;
    border-top: 1px solid var(--border-subtle);
  }

  .lm-items {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    min-width: 0;
  }

  .it-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px 2px 3px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    font-size: 0.64rem;
    font-weight: 700;
    color: var(--text-primary);
  }

  .it-chip img {
    width: 16px;
    height: 16px;
    border-radius: 999px;
    object-fit: cover;
  }

  .build-btn {
    flex-shrink: 0;
    min-height: 28px;
    padding: 0 9px;
    border-radius: 7px;
    border: 1px solid var(--border-default);
    background: var(--bg-elevated);
    color: var(--accent-gold);
    font-size: 0.68rem;
    font-weight: 800;
  }
</style>
