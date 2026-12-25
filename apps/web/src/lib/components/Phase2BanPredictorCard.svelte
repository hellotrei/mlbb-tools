<script lang="ts">
  import type { DraftBanIntel, DraftBanIntelTarget } from "@mlbb/shared";
  import { HeroAvatar } from "@mlbb/ui";
  import { t } from "$lib/i18n";

  type HeroLite = {
    mlid: number;
    name: string;
    imageKey: string;
    lanes: string[];
  };

  export let banIntel: DraftBanIntel;
  export let heroMap: Map<number, HeroLite>;
  export let takenSet: Set<number>;
  export let onBan: (mlid: number) => void;

  const SHORT_LANE: Record<string, string> = {
    exp: "EXP",
    jungle: "JGL",
    mid: "MID",
    gold: "GLD",
    roam: "ROM"
  };

  $: visibleTargets = banIntel.targets
    .filter((item) => heroMap.has(item.mlid) && !takenSet.has(item.mlid))
    .slice(0, 3);

  function categoryLabel(target: DraftBanIntelTarget): string {
    if (target.category === "protect_ally" && target.protectsAllyName) {
      return `🛡️ ${$t.phase2.catProtect} ${target.protectsAllyName}`;
    }
    if (target.category === "break_combo" && target.breaksComboWithName) {
      return `🔗 ${$t.phase2.catCombo} ${target.breaksComboWithName}`;
    }
    if (target.category === "lane_denial" && target.fillsEnemyLane) {
      return `🎯 ${$t.phase2.catLane} ${SHORT_LANE[target.fillsEnemyLane] ?? target.fillsEnemyLane.toUpperCase()}`;
    }
    return `🔥 ${$t.phase2.catMeta}`;
  }
</script>

{#if visibleTargets.length > 0}
  <section class="ban-intel-card" class:phase2={banIntel.phase === "phase2"}>
    <div class="bi-head">
      <div class="bi-title-row">
        <span class="phase-badge" class:phase2={banIntel.phase === "phase2"}>
          {banIntel.phase === "phase2" ? $t.phase2.banIntelPhase2 : $t.phase2.banIntelPhase1}
        </span>
      </div>

      {#if banIntel.phase === "phase2" && banIntel.enemyMissingLanes.length > 0}
        <div class="open-lanes">
          <span class="ol-lbl">{$t.phase2.enemyOpenLanes}:</span>
          {#each banIntel.enemyMissingLanes as lane (lane)}
            <span class="ol-chip">{SHORT_LANE[lane] ?? lane.toUpperCase()}</span>
          {/each}
        </div>
      {/if}
    </div>

    <div class="bi-list">
      {#each visibleTargets as target (target.mlid)}
        {@const h = heroMap.get(target.mlid)}
        {#if h}
          <div class="bi-row">
            <HeroAvatar name={h.name} imageKey={h.imageKey} size={36} />
            <div class="bi-info">
              <div class="bi-top">
                <strong>{h.name}</strong>
                <span class="cat-pill cat-{target.category}">{categoryLabel(target)}</span>
              </div>
              <div class="denial-line">
                <div class="d-track" aria-hidden="true">
                  <div class="d-fill" style={`width:${target.denialScore}%`}></div>
                </div>
                <span class="d-val">{target.denialScore}% {$t.phase2.denialLabel}</span>
              </div>
            </div>
            <button type="button" class="bi-ban-btn" on:click={() => onBan(target.mlid)}>
              {$t.phase2.quickBan}
            </button>
          </div>
        {/if}
      {/each}
    </div>
  </section>
{/if}

<style>
  .ban-intel-card {
    display: grid;
    gap: 9px;
    padding: 11px 12px;
    border-radius: var(--radius-md);
    border: 1px solid rgba(244, 63, 94, 0.28);
    background: linear-gradient(145deg, rgba(244, 63, 94, 0.08) 0%, var(--bg-surface) 60%);
  }

  .ban-intel-card.phase2 {
    border-color: rgba(245, 184, 65, 0.42);
    background: linear-gradient(145deg, rgba(245, 184, 65, 0.1) 0%, rgba(244, 63, 94, 0.06) 55%, var(--bg-surface) 100%);
  }

  .bi-head {
    display: grid;
    gap: 6px;
  }

  .phase-badge {
    display: inline-flex;
    align-items: center;
    font-size: 0.68rem;
    font-weight: 800;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    color: var(--accent-crimson);
  }

  .phase-badge.phase2 {
    color: var(--accent-gold);
  }

  .open-lanes {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
  }

  .ol-lbl {
    font-size: 0.64rem;
    font-weight: 700;
    color: var(--text-secondary);
  }

  .ol-chip {
    font-size: 0.58rem;
    font-weight: 800;
    padding: 2px 6px;
    border-radius: 5px;
    background: rgba(245, 184, 65, 0.14);
    border: 1px solid rgba(245, 184, 65, 0.3);
    color: var(--accent-gold);
  }

  .bi-list {
    display: grid;
    gap: 6px;
  }

  .bi-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 8px;
    border-radius: 10px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .bi-info {
    flex: 1;
    min-width: 0;
    display: grid;
    gap: 4px;
  }

  .bi-top {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .bi-top strong {
    font-size: 0.8rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .cat-pill {
    font-size: 0.58rem;
    font-weight: 800;
    padding: 2px 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .cat-protect_ally {
    background: var(--accent-emerald-bg);
    color: var(--accent-emerald);
  }

  .cat-break_combo {
    background: var(--accent-cobalt-bg);
    color: #60a5fa;
  }

  .cat-lane_denial {
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
  }

  .cat-meta_threat {
    background: var(--accent-crimson-bg);
    color: var(--accent-crimson);
  }

  .denial-line {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 7px;
  }

  .d-track {
    height: 4px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
  }

  .d-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--accent-crimson), var(--accent-gold));
  }

  .d-val {
    font-family: var(--font-display);
    font-size: 0.64rem;
    font-weight: 800;
    color: var(--text-secondary);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .bi-ban-btn {
    flex-shrink: 0;
    min-height: 30px;
    padding: 0 11px;
    border-radius: 8px;
    border: 1px solid rgba(244, 63, 94, 0.45);
    background: var(--accent-crimson-bg);
    color: var(--accent-crimson);
    font-size: 0.72rem;
    font-weight: 800;
  }

  .bi-ban-btn:active {
    transform: scale(0.96);
  }
</style>
