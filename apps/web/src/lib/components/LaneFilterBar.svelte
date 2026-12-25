<script lang="ts">
  import { t } from "$lib/i18n";

  export let selected = "";
  export let onSelect: (lane: string) => void = () => {};
  export let showAll = true;

  const LANES = [
    { key: "exp", label: "EXP", icon: "/filters/exp.webp" },
    { key: "jungle", label: "Jungle", icon: "/filters/jungle.webp" },
    { key: "mid", label: "Mid", icon: "/filters/mid.webp" },
    { key: "gold", label: "Gold", icon: "/filters/gold.webp" },
    { key: "roam", label: "Roam", icon: "/filters/roam.webp" }
  ] as const;
</script>

<div class="lane-strip" role="group" aria-label="Filter by lane">
  {#if showAll}
    <button
      type="button"
      class="lane-pill"
      class:active={selected === ""}
      aria-pressed={selected === ""}
      on:click={() => onSelect("")}
    >
      {$t.common.all}
    </button>
  {/if}
  {#each LANES as lane (lane.key)}
    <button
      type="button"
      class="lane-pill"
      class:active={selected === lane.key}
      aria-pressed={selected === lane.key}
      on:click={() => onSelect(selected === lane.key ? "" : lane.key)}
    >
      <img src={lane.icon} alt="" class="lane-icon" width="15" height="15" loading="lazy" />
      <span>{lane.label}</span>
    </button>
  {/each}
</div>

<style>
  .lane-strip {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    padding: 2px 0;
  }

  .lane-strip::-webkit-scrollbar {
    display: none;
  }

  .lane-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 36px;
    padding: 0 11px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-secondary);
    font-size: 0.76rem;
    font-weight: 700;
    white-space: nowrap;
    flex-shrink: 0;
    transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease;
  }

  .lane-pill.active {
    border-color: var(--border-active);
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
  }

  .lane-icon {
    width: 15px;
    height: 15px;
    object-fit: contain;
    opacity: 0.85;
  }

  .lane-pill.active .lane-icon {
    opacity: 1;
  }
</style>
