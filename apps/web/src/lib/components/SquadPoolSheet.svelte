<script lang="ts">
  import type { DraftLane } from "@mlbb/shared";
  import { HeroAvatar } from "@mlbb/ui";
  import { t } from "$lib/i18n";
  import {
    SQUAD_LANES,
    SQUAD_LANE_SHORT,
    clearSquadLane,
    setSquadPlayerName,
    squadPool,
    toggleSquadHero
  } from "$lib/comfort-pool";
  import { scrollLock } from "$lib/scroll-lock";

  type HeroLite = {
    mlid: number;
    name: string;
    imageKey: string;
    lanes: string[];
  };

  export let open = false;
  export let heroes: HeroLite[] = [];
  export let initialLane: DraftLane = "exp";
  export let onClose: () => void = () => {};

  const LANE_ICONS: Record<DraftLane, string> = {
    exp: "/filters/exp.webp",
    jungle: "/filters/jungle.webp",
    mid: "/filters/mid.webp",
    gold: "/filters/gold.webp",
    roam: "/filters/roam.webp"
  };

  let activeLane: DraftLane = initialLane;
  let search = "";
  let wasOpen = false;

  $: if (open && !wasOpen) {
    wasOpen = true;
    activeLane = initialLane;
    search = "";
  } else if (!open && wasOpen) {
    wasOpen = false;
  }

  $: heroMap = new Map(heroes.map((h) => [h.mlid, h]));
  $: activeSlot = $squadPool.slots[activeLane];
  $: selectedSet = new Set(activeSlot.heroMlids);

  $: filteredHeroes = (() => {
    const q = search.trim().toLowerCase();
    const list = heroes.filter((h) => !q || h.name.toLowerCase().includes(q));
    return list.sort((a, b) => {
      const aSel = selectedSet.has(a.mlid) ? 2 : 0;
      const bSel = selectedSet.has(b.mlid) ? 2 : 0;
      if (aSel !== bSel) return bSel - aSel;
      const aLane = a.lanes?.includes(activeLane) ? 1 : 0;
      const bLane = b.lanes?.includes(activeLane) ? 1 : 0;
      if (aLane !== bLane) return bLane - aLane;
      return a.name.localeCompare(b.name);
    });
  })();
</script>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="sq-bg" use:scrollLock on:click={onClose}>
    <div
      class="sq-sheet"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-label={$t.phase2.squadTitle}
      on:click|stopPropagation
    >
      <div class="handle" aria-hidden="true"></div>

      <div class="sq-head">
        <div>
          <h2>{$t.phase2.squadTitle}</h2>
          <p>{$t.phase2.squadSub}</p>
        </div>
        <button type="button" class="close-btn" on:click={onClose} aria-label={$t.common.close}>×</button>
      </div>

      <!-- 5 Lane Tabs -->
      <div class="lane-tabs" role="tablist">
        {#each SQUAD_LANES as lane (lane)}
          {@const count = $squadPool.slots[lane].heroMlids.length}
          <button
            type="button"
            role="tab"
            aria-selected={activeLane === lane}
            class="lt-btn"
            class:active={activeLane === lane}
            on:click={() => (activeLane = lane)}
          >
            <img src={LANE_ICONS[lane]} alt="" width="14" height="14" />
            <span>{SQUAD_LANE_SHORT[lane]}</span>
            <em class:filled={count > 0}>{count}</em>
          </button>
        {/each}
      </div>

      <!-- Active Player IGN Input -->
      <div class="ign-row">
        <input
          type="text"
          maxlength="18"
          value={activeSlot.playerName}
          placeholder={$t.phase2.playerPlaceholder}
          on:input={(e) => setSquadPlayerName(activeLane, (e.currentTarget as HTMLInputElement).value)}
        />
        {#if activeSlot.heroMlids.length > 0}
          <button type="button" class="clr-btn" on:click={() => clearSquadLane(activeLane)}>
            {$t.phase2.clearLane}
          </button>
        {/if}
      </div>

      <!-- Selected Hero Chips -->
      {#if activeSlot.heroMlids.length > 0}
        <div class="sel-strip">
          {#each activeSlot.heroMlids as id (id)}
            {@const h = heroMap.get(id)}
            {#if h}
              <button
                type="button"
                class="sel-chip"
                on:click={() => toggleSquadHero(activeLane, id)}
              >
                <HeroAvatar name={h.name} imageKey={h.imageKey} size={22} />
                <span>{h.name}</span>
                <b>×</b>
              </button>
            {/if}
          {/each}
        </div>
      {/if}

      <div class="search-row">
        <input
          type="search"
          bind:value={search}
          placeholder={$t.common.searchHero}
          autocomplete="off"
        />
        <span class="cnt-pill">{activeSlot.heroMlids.length}/10 {$t.phase2.selectedCount}</span>
      </div>

      <!-- Tap-to-Toggle Hero Grid -->
      <div class="hero-grid">
        {#each filteredHeroes as h (h.mlid)}
          {@const isPicked = selectedSet.has(h.mlid)}
          {@const matchesLane = h.lanes?.includes(activeLane)}
          <button
            type="button"
            class="h-tile"
            class:picked={isPicked}
            class:off-lane={!matchesLane && !isPicked}
            on:click={() => toggleSquadHero(activeLane, h.mlid)}
          >
            <HeroAvatar name={h.name} imageKey={h.imageKey} size={40} />
            <span>{h.name}</span>
            {#if isPicked}
              <i class="star-mark">✓</i>
            {/if}
          </button>
        {/each}
      </div>
    </div>
  </div>
{/if}

<style>
  .sq-bg {
    position: fixed;
    inset: 0;
    z-index: 140;
    background: rgba(5, 7, 12, 0.78);
    backdrop-filter: blur(5px);
    display: flex;
    align-items: flex-end;
    justify-content: center;
    touch-action: none;
    overscroll-behavior: contain;
  }

  .sq-sheet {
    width: 100%;
    max-width: 560px;
    max-height: 88dvh;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-default);
    border-bottom: none;
    border-radius: 22px 22px 0 0;
    padding: 8px 14px calc(18px + env(safe-area-inset-bottom));
    box-shadow: var(--shadow-sheet);
    overscroll-behavior: contain;
  }

  .handle {
    width: 36px;
    height: 4px;
    border-radius: 999px;
    background: rgba(235, 240, 255, 0.22);
    margin: 0 auto 2px;
    flex-shrink: 0;
  }

  .sq-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    flex-shrink: 0;
  }

  .sq-head h2 {
    font-family: var(--font-display);
    font-size: 1.25rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .sq-head p {
    margin-top: 2px;
    font-size: 0.72rem;
    color: var(--text-secondary);
  }

  .close-btn {
    width: 34px;
    height: 34px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-interactive);
    color: var(--text-secondary);
    font-size: 1.25rem;
    line-height: 1;
    flex-shrink: 0;
  }

  .lane-tabs {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 5px;
    flex-shrink: 0;
  }

  .lt-btn {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 7px 3px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-secondary);
    font-size: 0.64rem;
    font-weight: 800;
  }

  .lt-btn.active {
    border-color: var(--border-active);
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
  }

  .lt-btn em {
    font-style: normal;
    font-size: 0.56rem;
    padding: 0 5px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    color: var(--text-muted);
  }

  .lt-btn em.filled {
    background: var(--accent-gold);
    color: #0b0d12;
  }

  .ign-row {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-shrink: 0;
  }

  .ign-row input,
  .search-row input {
    flex: 1;
    min-height: 36px;
    padding: 0 11px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 0.8rem;
  }

  .clr-btn {
    min-height: 36px;
    padding: 0 10px;
    border-radius: 10px;
    border: 1px solid rgba(244, 63, 94, 0.35);
    background: var(--accent-crimson-bg);
    color: var(--accent-crimson);
    font-size: 0.68rem;
    font-weight: 800;
    white-space: nowrap;
  }

  .sel-strip {
    display: flex;
    gap: 5px;
    overflow-x: auto;
    scrollbar-width: none;
    flex-shrink: 0;
  }

  .sel-strip::-webkit-scrollbar {
    display: none;
  }

  .sel-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px 3px 4px;
    border-radius: 999px;
    border: 1px solid var(--border-active);
    background: var(--accent-gold-bg);
    color: var(--text-primary);
    font-size: 0.68rem;
    font-weight: 700;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .sel-chip b {
    color: var(--accent-gold);
    font-size: 0.85rem;
  }

  .search-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }

  .cnt-pill {
    font-size: 0.66rem;
    font-weight: 800;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .hero-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 7px;
    overflow-y: auto;
    overscroll-behavior: contain;
    touch-action: pan-y;
    padding: 2px 2px 4px;
  }

  @media (min-width: 520px) {
    .hero-grid {
      grid-template-columns: repeat(5, minmax(0, 1fr));
    }
  }

  .h-tile {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 7px 4px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 0.66rem;
    font-weight: 700;
  }

  .h-tile span {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .h-tile.picked {
    border-color: var(--border-active);
    background: rgba(245, 184, 65, 0.14);
  }

  .h-tile.off-lane {
    opacity: 0.58;
  }

  .star-mark {
    position: absolute;
    top: 3px;
    right: 5px;
    font-style: normal;
    font-size: 0.7rem;
    color: var(--accent-gold);
  }

  @media (min-width: 1024px) {
    .sq-bg {
      align-items: center;
    }
    .sq-sheet {
      border-bottom: 1px solid var(--border-default);
      border-radius: 20px;
    }
  }
</style>
