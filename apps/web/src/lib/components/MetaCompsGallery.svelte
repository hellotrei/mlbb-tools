<script lang="ts">
  import { onMount } from "svelte";
  import { Skeleton } from "@mlbb/ui";
  import type { MetaCompositionItem } from "@mlbb/shared";
  import { t } from "$lib/i18n";
  import { engine } from "$lib/stores/engine";
  import { compositionsByEngine, compositionsLoading, ensureMetaCompositions } from "$lib/stores/meta-compositions";
  import { tournamentEngineConfig } from "$lib/tournament-engines";
  import MetaDraftCard from "./MetaDraftCard.svelte";

  export let onLoadAlly: ((comp: MetaCompositionItem) => void) | null = null;
  export let onLoadEnemy: ((comp: MetaCompositionItem) => void) | null = null;

  $: engSlug = tournamentEngineConfig($engine)?.pathSlug ?? "community";
  $: comps = $compositionsByEngine[engSlug] ?? [];
  $: loading = Boolean($compositionsLoading[engSlug]);

  onMount(() => {
    void ensureMetaCompositions(engSlug, 5);
  });

  $: if (engSlug) {
    void ensureMetaCompositions(engSlug, 5);
  }
</script>

<div class="gallery">
  <div class="gallery-head">
    <h2>{$t.draft.compsGalleryTitle}</h2>
    <p>{$t.draft.compsGallerySub}</p>
  </div>

  {#if loading && comps.length === 0}
    <div class="skel-list">
      <Skeleton height="210px" />
      <Skeleton height="210px" />
      <Skeleton height="210px" />
    </div>
  {:else if comps.length === 0}
    <div class="empty">{$t.comp.emptyTitle}</div>
  {:else}
    <div class="comp-list">
      {#each comps as comp (comp.id)}
        <MetaDraftCard
          {comp}
          engineOverride={$engine}
          featured={comp.rank === 1}
          {onLoadAlly}
          {onLoadEnemy}
        />
      {/each}
    </div>
  {/if}
</div>

<style>
  .gallery {
    display: grid;
    gap: 12px;
  }

  .gallery-head h2 {
    font-size: 1.02rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .gallery-head p {
    margin-top: 2px;
    font-size: 0.76rem;
    color: var(--text-secondary);
  }

  .skel-list,
  .comp-list {
    display: grid;
    gap: 10px;
  }

  .empty {
    padding: 20px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-secondary);
    text-align: center;
    font-size: 0.84rem;
  }
</style>
