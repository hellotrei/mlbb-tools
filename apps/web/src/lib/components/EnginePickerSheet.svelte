<script lang="ts">
  import { t } from "$lib/i18n";
  import { scrollLock } from "$lib/scroll-lock";
  import { TOURNAMENT_ENGINE_LIST, tournamentEngineStatusTag } from "$lib/tournament-engines";
  import {
    engine,
    communityStatus,
    mplIdS18Status,
    mplPhS18Status,
    mct2026Status,
    type RecommendationEngine,
    type TournamentEngineStatus
  } from "$lib/stores/engine";

  export let open = false;
  export let onClose: () => void = () => {};

  $: statusMap = {
    community: $communityStatus,
    mct_2026: $mct2026Status,
    mpl_id_s18: $mplIdS18Status,
    mpl_ph_s18: $mplPhS18Status
  } satisfies Record<RecommendationEngine, TournamentEngineStatus>;

  $: options = TOURNAMENT_ENGINE_LIST.map((cfg) => {
    const status = statusMap[cfg.id];
    const selectable =
      cfg.id === "community" || status.state === "available" || status.state === "limited";
    const tag = cfg.id === "community" ? "Live" : tournamentEngineStatusTag(status);
    return {
      ...cfg,
      selectable,
      tag,
      isPro: cfg.id !== "community"
    };
  });

  function choose(id: RecommendationEngine, selectable: boolean) {
    if (!selectable) return;
    engine.set(id);
    onClose();
  }
</script>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="sheet-backdrop" use:scrollLock on:click={onClose}>
    <div
      class="sheet-panel"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-label={$t.common.engineSheetTitle}
      on:click|stopPropagation
    >
      <div class="sheet-handle" aria-hidden="true"></div>
      <div class="sheet-head">
        <div>
          <h2>{$t.common.engineSheetTitle}</h2>
          <p>{$t.common.engineSheetSub}</p>
        </div>
        <button type="button" class="close-btn" on:click={onClose} aria-label={$t.common.close}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <div class="engine-list">
        {#each options as opt (opt.id)}
          <button
            type="button"
            class="engine-item"
            class:active={$engine === opt.id}
            disabled={!opt.selectable}
            on:click={() => choose(opt.id, opt.selectable)}
          >
            <div class="engine-item-left">
              <span class="engine-dot" class:pro={opt.isPro}></span>
              <div>
                <strong>{opt.label}</strong>
                <span class="engine-sub">{opt.isPro ? "Pro League Draft Data" : "Live Mythic Glory+ Telemetry"}</span>
              </div>
            </div>
            <div class="engine-item-right">
              <span class="status-tag" class:tag-live={!opt.isPro || opt.tag === "Ready"}>{opt.tag}</span>
              {#if $engine === opt.id}
                <svg class="check" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              {/if}
            </div>
          </button>
        {/each}
      </div>
    </div>
  </div>
{/if}

<style>
  .sheet-backdrop {
    position: fixed;
    inset: 0;
    z-index: 120;
    background: rgba(5, 7, 12, 0.72);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: flex-end;
    justify-content: center;
    touch-action: none;
    overscroll-behavior: contain;
  }

  .sheet-panel {
    width: 100%;
    max-width: 480px;
    overscroll-behavior: contain;
    background: var(--bg-elevated);
    border: 1px solid var(--border-default);
    border-bottom: none;
    border-radius: 22px 22px 0 0;
    padding: 10px 16px calc(20px + env(safe-area-inset-bottom));
    box-shadow: var(--shadow-sheet);
    animation: slideUp 180ms ease-out;
  }

  @keyframes slideUp {
    from {
      transform: translateY(24px);
      opacity: 0;
    }
    to {
      transform: translateY(0);
      opacity: 1;
    }
  }

  .sheet-handle {
    width: 36px;
    height: 4px;
    border-radius: 999px;
    background: rgba(235, 240, 255, 0.22);
    margin: 0 auto 12px;
  }

  .sheet-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 14px;
  }

  .sheet-head h2 {
    font-size: 1rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .sheet-head p {
    margin-top: 3px;
    font-size: 0.78rem;
    color: var(--text-secondary);
  }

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
    flex-shrink: 0;
  }

  .engine-list {
    display: grid;
    gap: 8px;
  }

  .engine-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: 100%;
    min-height: 58px;
    padding: 10px 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    text-align: left;
  }

  .engine-item.active {
    border-color: var(--border-active);
    background: var(--accent-gold-bg);
  }

  .engine-item:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  .engine-item-left {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  .engine-dot {
    width: 9px;
    height: 9px;
    border-radius: 999px;
    background: var(--accent-emerald);
    flex-shrink: 0;
  }

  .engine-dot.pro {
    background: var(--accent-gold);
  }

  .engine-item-left strong {
    display: block;
    font-size: 0.88rem;
    font-weight: 700;
  }

  .engine-sub {
    display: block;
    font-size: 0.72rem;
    color: var(--text-secondary);
    margin-top: 2px;
  }

  .engine-item-right {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .status-tag {
    font-size: 0.65rem;
    font-weight: 800;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    padding: 3px 7px;
    border-radius: 999px;
    background: var(--bg-interactive);
    color: var(--text-secondary);
  }

  .status-tag.tag-live {
    background: var(--accent-emerald-bg);
    color: var(--accent-emerald);
  }

  .check {
    color: var(--accent-gold);
  }

  @media (min-width: 1024px) {
    .sheet-backdrop {
      align-items: center;
    }
    .sheet-panel {
      border-bottom: 1px solid var(--border-default);
      border-radius: 20px;
      padding: 18px 20px 20px;
    }
    .sheet-handle {
      display: none;
    }
  }
</style>
