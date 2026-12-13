<script context="module" lang="ts">
  import type { HeroBuildsPayload } from "@mlbb/shared";

  const buildCache = new Map<number, HeroBuildsPayload>();
</script>

<script lang="ts">
  import { onDestroy } from "svelte";
  import { Skeleton } from "@mlbb/ui";
  import type { HeroBuildVariant } from "@mlbb/shared";
  import { apiUrl } from "$lib/api";

  export let mlid: number;
  export let heroName = "";
  export let compact = false;

  let payload: HeroBuildsPayload | null = null;
  let loading = false;
  let failed = false;
  let selectedIdx = 0;
  let abortController: AbortController | null = null;

  let currentMlid = 0;
  $: {
    // Reset selection when switching heroes.
    if (mlid !== currentMlid) {
      currentMlid = mlid;
      selectedIdx = 0;
    }
  }

  function load() {
    if (!mlid || !Number.isInteger(mlid) || mlid <= 0) {
      payload = null;
      loading = false;
      failed = true;
      return;
    }

    const cached = buildCache.get(mlid);
    if (cached) {
      payload = cached;
      loading = false;
      failed = false;
      return;
    }

    abortController?.abort();
    const controller = new AbortController();
    abortController = controller;
    loading = true;
    failed = false;
    payload = null;

    fetch(apiUrl(`/heroes/${mlid}/builds`), { signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<HeroBuildsPayload>;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        buildCache.set(mlid, data);
        if (data.variants.length > 0) {
          payload = data;
        } else {
          payload = null;
          failed = true;
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        failed = true;
        payload = null;
      })
      .finally(() => {
        if (!controller.signal.aborted) loading = false;
      });
  }

  $: if (mlid) load();

  onDestroy(() => abortController?.abort());

  $: variants = payload?.variants ?? [];
  $: variant = variants.length > 0 ? variants[Math.min(selectedIdx, variants.length - 1)] : null;

  function shortName(name: string): string {
    const cleaned = name
      .replace(/^Blade of (?:the )?/i, "")
      .replace(/\bof the\b/gi, "of")
      .trim();
    if (name.toLowerCase() === "blade of despair") return "Blade of Despair";
    const words = cleaned.split(/\s+/);
    if (words.length <= 2) return cleaned;
    // Keep 3 words when the 2nd word is a connector like "of" (e.g. "Wind of Nature", "Clock of Destiny")
    if (words[1]?.toLowerCase() === "of") return words.slice(0, 3).join(" ");
    return words.slice(0, 2).join(" ");
  }

  function variantBadge(v: HeroBuildVariant): string {
    if (v.source === "community") return "COMMUNITY";
    return v.badge;
  }

  function variantTabLabel(v: HeroBuildVariant): string {
    if (v.source !== "community") return "PRO";
    return v.label === "Alt Community" ? "ALT" : "COMMUNITY";
  }

  function hideBrokenImage(event: Event) {
    const img = event.currentTarget as HTMLImageElement | null;
    if (img) img.style.display = "none";
  }
</script>

{#if loading}
  <div class="hbp-wrap">
    <Skeleton height={compact ? "104px" : "126px"} />
  </div>
{:else if variant}
  <div class="hbp-wrap" class:compact>
    <div class="hbp-top">
      <div class="hbp-title-row">
        <span class="hbp-title">Recommended Build</span>
        {#if variant.isActivePatch && variant.patchVersion}
          <span class="hbp-pill hbp-pill--patch">{variantBadge(variant)}</span>
        {/if}
      </div>

      {#if variants.length > 1}
        <div class="hbp-tabs" role="tablist">
          {#each variants as v, i}
            <button
              type="button"
              class="hbp-tab"
              class:active={i === selectedIdx}
              role="tab"
              aria-selected={i === selectedIdx}
              on:click={() => (selectedIdx = i)}
            >
              {variantTabLabel(v)}
            </button>
          {/each}
        </div>
      {/if}

      {#if !variant.isActivePatch && variant.patchVersion}
        <span class="hbp-pill hbp-pill--old">Patch {variant.patchVersion}</span>
      {/if}
    </div>

    <div class="hbp-grid">
      {#each variant.items as item}
        <div class="hbp-item">
          {#if item.imageUrl}
            <img class="hbp-item-img" src={item.imageUrl} alt={item.name} loading="lazy" decoding="async" on:error={hideBrokenImage} />
          {:else}
            <div class="hbp-item-img hbp-item-img--placeholder"></div>
          {/if}
          <span class="hbp-item-name">{shortName(item.name)}</span>
          <span class="hbp-item-cost">{item.price > 0 ? `${item.price}g` : "Starter"}</span>
        </div>
      {/each}
    </div>

    {#if variant.situationalItems.length > 0}
      <div class="hbp-swap">
        <span class="hbp-swap-label">Swap:</span>
        {#each variant.situationalItems as item}
          <span class="hbp-swap-chip">
            {#if item.imageUrl}
              <img src={item.imageUrl} alt={item.name} loading="lazy" decoding="async" on:error={hideBrokenImage} />
            {/if}
            <span>{shortName(item.name)}</span>
          </span>
        {/each}
      </div>
    {/if}

    <div class="hbp-meta">
      <div class="hbp-meta-card">
        <div class="hbp-meta-head">
          {#if variant.battleSpell.imageUrl}
            <img class="hbp-meta-icon hbp-meta-icon--round" src={variant.battleSpell.imageUrl} alt={variant.battleSpell.name} loading="lazy" decoding="async" on:error={hideBrokenImage} />
          {/if}
          <span class="hbp-meta-name">{variant.battleSpell.name}</span>
        </div>
        {#if variant.battleSpell.cooldown !== null && variant.battleSpell.cooldown !== undefined}
          <span class="hbp-cd">{variant.battleSpell.cooldown}s</span>
        {/if}
      </div>

      <div class="hbp-meta-card hbp-meta-card--emblem">
        <div class="hbp-meta-head">
          {#if variant.emblem.imageUrl}
            <img class="hbp-meta-icon hbp-meta-icon--round" src={variant.emblem.imageUrl} alt={variant.emblem.name} loading="lazy" decoding="async" on:error={hideBrokenImage} />
          {/if}
          <span class="hbp-meta-name">{variant.emblem.name}</span>
        </div>
        {#if variant.emblem.talents.length > 0}
          <div class="hbp-talents">
            {#each variant.emblem.talents as talent}
              <span class="hbp-talent">
                {#if talent.imageUrl}
                  <img src={talent.imageUrl} alt={talent.name} loading="lazy" decoding="async" on:error={hideBrokenImage} />
                {/if}
                <span>{talent.name}</span>
              </span>
            {/each}
          </div>
        {/if}
      </div>
    </div>

    <div class="hbp-footer">
      {variant.sampleCount > 1 ? `Aggregated from ${variant.sampleCount} pro matches` : variant.label}
      {variant.likesCount > 0 ? ` · ♥ ${variant.likesCount}` : ""}
    </div>
  </div>
{:else if failed}
  <div class="hbp-empty">Build data for {heroName || "this hero"} is syncing soon.</div>
{/if}

<style>
  .hbp-wrap {
    width: 100%;
    min-width: 0;
  }

  .hbp-wrap.compact {
    font-size: 0.86em;
  }

  .hbp-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-bottom: 10px;
  }

  .hbp-title-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1 1 auto;
    min-width: 0;
  }

  .hbp-title {
    font-size: 0.8rem;
    font-weight: 700;
    letter-spacing: 0.02em;
    color: var(--p-text);
  }

  .hbp-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 0.6rem;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    padding: 2px 8px;
    border-radius: 999px;
    white-space: nowrap;
  }

  .hbp-pill--patch {
    color: var(--p-ice);
    background: rgba(0, 229, 255, 0.1);
    border: 1px solid rgba(0, 229, 255, 0.28);
  }

  .hbp-pill--old {
    color: #fbbf24;
    background: rgba(251, 191, 36, 0.1);
    border: 1px solid rgba(251, 191, 36, 0.3);
  }

  .hbp-tabs {
    display: flex;
    gap: 4px;
  }

  .hbp-tab {
    font-size: 0.58rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.22);
    background: transparent;
    color: var(--muted);
    cursor: pointer;
    min-height: 0;
    line-height: 1;
  }

  .hbp-tab.active {
    color: var(--p-bg);
    background: var(--p-cyan);
    border-color: var(--p-cyan);
  }

  .hbp-grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .hbp-wrap.compact .hbp-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  @media (min-width: 560px) {
    .hbp-grid {
      grid-template-columns: repeat(6, minmax(0, 1fr));
    }
  }

  @media (min-width: 420px) {
    .hbp-wrap.compact .hbp-grid {
      grid-template-columns: repeat(6, minmax(0, 1fr));
    }
  }

  .hbp-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    min-width: 0;
    text-align: center;
  }

  .hbp-item-img {
    width: 36px;
    height: 36px;
    padding: 2px;
    border-radius: 10px;
    background: rgba(2, 7, 18, 0.9);
    object-fit: contain;
    border: 1px solid rgba(0, 229, 255, 0.18);
  }

  .compact .hbp-item-img {
    width: 30px;
    height: 30px;
    border-radius: 8px;
  }

  .hbp-item-img--placeholder {
    background: rgba(6, 23, 46, 0.8);
  }

  .hbp-item-name {
    font-size: 0.58rem;
    line-height: 1.15;
    color: var(--muted);
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    word-break: break-word;
  }

  .hbp-item-cost {
    font-size: 0.56rem;
    font-weight: 700;
    color: #fbbf24;
  }

  .hbp-swap {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    margin-top: 10px;
  }

  .hbp-swap-label {
    font-size: 0.62rem;
    font-weight: 700;
    color: var(--p-ice);
    letter-spacing: 0.04em;
  }

  .hbp-swap-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 0.6rem;
    color: var(--p-text);
    background: rgba(6, 23, 46, 0.8);
    border: 1px solid rgba(0, 229, 255, 0.16);
    border-radius: 999px;
    padding: 2px 8px 2px 3px;
    white-space: nowrap;
  }

  .hbp-swap-chip img {
    width: 18px;
    height: 18px;
    border-radius: 5px;
    object-fit: cover;
  }

  .hbp-meta {
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
    margin-top: 10px;
  }

  @media (min-width: 480px) {
    .hbp-meta {
      grid-template-columns: 1fr 1fr;
    }
  }

  .hbp-meta-card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border-radius: 10px;
    background: rgba(2, 7, 18, 0.6);
    border: 1px solid rgba(0, 229, 255, 0.14);
    min-width: 0;
  }

  .hbp-meta-head {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }

  .hbp-meta-icon--round {
    width: 28px;
    height: 28px;
    padding: 2px;
    border-radius: 50%;
    object-fit: contain;
    flex-shrink: 0;
    background: rgba(6, 23, 46, 0.9);
    border: 1px solid rgba(0, 229, 255, 0.18);
  }

  .hbp-meta-name {
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--p-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .hbp-cd {
    align-self: flex-start;
    font-size: 0.6rem;
    font-weight: 700;
    color: var(--p-ice);
    background: rgba(0, 229, 255, 0.1);
    border-radius: 999px;
    padding: 1px 7px;
  }

  .hbp-talents {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .hbp-talent {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 0.58rem;
    color: var(--muted);
    background: rgba(6, 23, 46, 0.7);
    border-radius: 999px;
    padding: 2px 7px 2px 3px;
    white-space: nowrap;
  }

  .hbp-talent img {
    width: 16px;
    height: 16px;
    border-radius: 4px;
    object-fit: cover;
  }

  .hbp-footer {
    margin-top: 9px;
    font-size: 0.6rem;
    color: var(--muted);
    opacity: 0.85;
  }

  .hbp-empty {
    font-size: 0.7rem;
    color: var(--muted);
    opacity: 0.8;
    padding: 8px 0;
  }
</style>
