<script context="module" lang="ts">
  import type { HeroBuildsPayload } from "@mlbb/shared";

  const buildCache = new Map<number, HeroBuildsPayload>();
  export function getCachedHeroBuild(mlid: number): HeroBuildsPayload | null {
    return buildCache.get(mlid) ?? null;
  }
  export function setCachedHeroBuild(mlid: number, data: HeroBuildsPayload): void {
    buildCache.set(mlid, data);
  }
</script>

<script lang="ts">
  import { onDestroy } from "svelte";
  import { Skeleton } from "@mlbb/ui";
  import type { HeroBuildVariant } from "@mlbb/shared";
  import { apiUrl } from "$lib/api";
  import { t } from "$lib/i18n";

  export let mlid: number;
  export let heroName = "";
  export let compact = false;

  let payload: HeroBuildsPayload | null = null;
  let loading = false;
  let failed = false;
  let selectedIdx = 0;
  let abortController: AbortController | null = null;
  let currentMlid = 0;

  $: if (mlid !== currentMlid) {
    currentMlid = mlid;
    selectedIdx = 0;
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
      .catch(() => {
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
    if (name.toLowerCase() === "blade of despair") return "BoD";
    const words = cleaned.split(/\s+/);
    if (words.length <= 2) return cleaned;
    if (words[1]?.toLowerCase() === "of") return words.slice(0, 3).join(" ");
    return words.slice(0, 2).join(" ");
  }

  function variantTabLabel(v: HeroBuildVariant): string {
    if (v.source !== "community") return $t.build.pro;
    return v.label === "Alt Community" ? $t.build.alt : $t.build.community;
  }

  function hideBrokenImage(event: Event) {
    const img = event.currentTarget as HTMLImageElement | null;
    if (img) img.style.display = "none";
  }
</script>

{#if loading}
  <div class="hbp-wrap">
    <Skeleton height={compact ? "104px" : "136px"} />
  </div>
{:else if variant}
  <div class="hbp-wrap" class:compact>
    <div class="hbp-top">
      <div class="hbp-title-row">
        <span class="hbp-title">{$t.build.title}</span>
        {#if variant.patchVersion}
          <span class="hbp-pill" class:old={!variant.isActivePatch}>
            {variant.isActivePatch ? variant.source === "community" ? $t.build.community : variant.badge : `${$t.build.patch} ${variant.patchVersion}`}
          </span>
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
    </div>

    <div class="hbp-grid">
      {#each variant.items as item}
        <div class="hbp-item">
          <div class="hbp-item-frame">
            {#if item.imageUrl}
              <img class="hbp-item-img" src={item.imageUrl} alt={item.name} referrerpolicy="no-referrer" loading="lazy" decoding="async" on:error={hideBrokenImage} />
            {/if}
          </div>
          <span class="hbp-item-name">{shortName(item.name)}</span>
          <span class="hbp-item-cost">{item.price > 0 ? `${item.price}g` : $t.build.starter}</span>
        </div>
      {/each}
    </div>

    {#if variant.situationalItems.length > 0}
      <div class="hbp-swap">
        <span class="hbp-swap-label">{$t.build.swap}</span>
        {#each variant.situationalItems as item}
          <span class="hbp-swap-chip">
            {#if item.imageUrl}
              <img src={item.imageUrl} alt={item.name} referrerpolicy="no-referrer" loading="lazy" decoding="async" on:error={hideBrokenImage} />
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
            <img class="hbp-meta-icon" src={variant.battleSpell.imageUrl} alt={variant.battleSpell.name} referrerpolicy="no-referrer" loading="lazy" decoding="async" on:error={hideBrokenImage} />
          {/if}
          <span class="hbp-meta-name">{variant.battleSpell.name}</span>
        </div>
        {#if variant.battleSpell.cooldown != null}
          <span class="hbp-cd">{variant.battleSpell.cooldown}s</span>
        {/if}
      </div>

      <div class="hbp-meta-card hbp-meta-card--emblem">
        <div class="hbp-meta-head">
          {#if variant.emblem.imageUrl}
            <img class="hbp-meta-icon" src={variant.emblem.imageUrl} alt={variant.emblem.name} referrerpolicy="no-referrer" loading="lazy" decoding="async" on:error={hideBrokenImage} />
          {/if}
          <span class="hbp-meta-name">{variant.emblem.name}</span>
        </div>
        {#if variant.emblem.talents.length > 0}
          <div class="hbp-talents">
            {#each variant.emblem.talents as talent}
              <span class="hbp-talent">
                {#if talent.imageUrl}
                  <img src={talent.imageUrl} alt={talent.name} referrerpolicy="no-referrer" loading="lazy" decoding="async" on:error={hideBrokenImage} />
                {/if}
                <span>{talent.name}</span>
              </span>
            {/each}
          </div>
        {/if}
      </div>
    </div>

    <div class="hbp-footer">
      {variant.sampleCount > 1
        ? `${$t.build.aggregatedPrefix} ${variant.sampleCount} ${$t.build.aggregatedSuffix}`
        : variant.label}
      {variant.likesCount > 0 ? ` · ♥ ${variant.likesCount}` : ""}
    </div>
  </div>
{:else if failed}
  <div class="hbp-empty">{heroName ? `${heroName}: ` : ""}{$t.build.syncing}</div>
{/if}

<style>
  .hbp-wrap {
    width: 100%;
    min-width: 0;
    display: grid;
    gap: 10px;
  }

  .hbp-wrap.compact {
    font-size: 0.9em;
  }

  .hbp-top {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .hbp-title-row {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }

  .hbp-title {
    font-size: 0.8rem;
    font-weight: 800;
    color: var(--text-primary);
    letter-spacing: 0.01em;
  }

  .hbp-pill {
    font-size: 0.62rem;
    font-weight: 800;
    letter-spacing: 0.05em;
    text-transform: uppercase;
    padding: 2px 7px;
    border-radius: 999px;
    color: var(--accent-gold);
    background: var(--accent-gold-bg);
    border: 1px solid rgba(245, 184, 65, 0.3);
  }

  .hbp-pill.old {
    color: var(--text-secondary);
    background: var(--bg-interactive);
    border-color: var(--border-subtle);
  }

  .hbp-tabs {
    display: inline-flex;
    gap: 3px;
    padding: 2px;
    border-radius: 999px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .hbp-tab {
    min-height: 26px;
    padding: 0 9px;
    border: none;
    border-radius: 999px;
    background: transparent;
    color: var(--text-muted);
    font-size: 0.66rem;
    font-weight: 800;
    letter-spacing: 0.04em;
  }

  .hbp-tab.active {
    background: var(--accent-gold);
    color: #0B0D12;
  }

  .hbp-grid {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 6px;
  }

  .hbp-item {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    min-width: 0;
  }

  .hbp-item-frame {
    width: 44px;
    height: 44px;
    border-radius: 10px;
    overflow: hidden;
    border: 1px solid var(--border-default);
    background: var(--bg-surface);
  }

  .hbp-item-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .hbp-item-name {
    font-size: 0.62rem;
    font-weight: 700;
    line-height: 1.15;
    color: var(--text-primary);
    text-align: center;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .hbp-item-cost {
    font-size: 0.58rem;
    font-weight: 600;
    color: var(--accent-gold);
    font-variant-numeric: tabular-nums;
  }

  .hbp-swap {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    padding: 7px 9px;
    border-radius: 10px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .hbp-swap-label {
    font-size: 0.66rem;
    font-weight: 800;
    color: var(--text-secondary);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .hbp-swap-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px 2px 3px;
    border-radius: 999px;
    background: var(--bg-interactive);
    font-size: 0.68rem;
    font-weight: 600;
    color: var(--text-primary);
  }

  .hbp-swap-chip img {
    width: 18px;
    height: 18px;
    border-radius: 999px;
    object-fit: cover;
  }

  .hbp-meta {
    display: grid;
    grid-template-columns: minmax(0, auto) minmax(0, 1fr);
    gap: 8px;
  }

  .hbp-meta-card {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 8px 10px;
    border-radius: 10px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .hbp-meta-head {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .hbp-meta-icon {
    width: 24px;
    height: 24px;
    border-radius: 999px;
    object-fit: cover;
    border: 1px solid var(--border-default);
  }

  .hbp-meta-name {
    font-size: 0.74rem;
    font-weight: 700;
    color: var(--text-primary);
  }

  .hbp-cd {
    font-size: 0.64rem;
    font-weight: 700;
    color: var(--text-secondary);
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
    padding: 2px 6px 2px 3px;
    border-radius: 999px;
    background: var(--bg-interactive);
    font-size: 0.64rem;
    color: var(--text-secondary);
    font-weight: 600;
  }

  .hbp-talent img {
    width: 15px;
    height: 15px;
    border-radius: 999px;
    object-fit: cover;
  }

  .hbp-footer {
    font-size: 0.66rem;
    color: var(--text-muted);
    font-weight: 600;
  }

  .hbp-empty {
    padding: 12px;
    border-radius: 10px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    font-size: 0.78rem;
    color: var(--text-secondary);
    text-align: center;
  }

  @media (max-width: 390px) {
    .hbp-grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 8px;
    }
    .hbp-meta {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>
