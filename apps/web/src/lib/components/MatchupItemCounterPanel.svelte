<script lang="ts">
  import type { MatchupItemCounterPlan } from "@mlbb/shared";
  import { locale, t } from "$lib/i18n";

  export let plan: MatchupItemCounterPlan;

  let failedIcons: Record<string, boolean> = {};
  $: lang = $locale;
</script>

{#if plan.enemyCount > 0}
  <section class="item-engine-card" aria-label={$t.tactical.itemEngineTitle}>
    <div class="ie-head">
      <div>
        <h3>{$t.tactical.itemEngineTitle}</h3>
        <p class="ie-summary">{plan.summary[lang]}</p>
      </div>
      <span class="enemy-count-pill">
        {plan.enemyCount} {$t.tactical.enemyUnit}
      </span>
    </div>

    {#if plan.threats.length > 0}
      <div class="threat-strip">
        {#each plan.threats as th (th.kind)}
          <span class="threat-pill tone-{th.tone}" title={th.heroNames.join(", ")}>
            {th.label[lang]}
          </span>
        {/each}
      </div>
    {/if}

    <!-- Cheap Early-Game Component Buys (Min 3–5) -->
    {#if plan.earlyComponents.length > 0}
      <div class="early-box">
        <div class="sub-head">
          <span class="sub-lbl">{$t.tactical.earlyBuyTitle}</span>
          <span class="sub-hint">{$t.tactical.earlyBuyHint}</span>
        </div>
        <div class="early-list">
          {#each plan.earlyComponents as comp (comp.id)}
            <div class="early-row">
              <div class="ic-frame sm">
                {#if comp.imageUrl && !failedIcons[comp.id]}
                  <img
                    src={comp.imageUrl}
                    alt={comp.name}
                    referrerpolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    on:error={() => { failedIcons = { ...failedIcons, [comp.id]: true }; }}
                  />
                {:else}
                  <span>{comp.name.slice(0, 2).toUpperCase()}</span>
                {/if}
              </div>
              <div class="early-copy">
                <div class="early-top">
                  <strong>{comp.name}</strong>
                  <span class="gold-tag">{comp.price}g</span>
                  <span class="time-tag">{comp.timing[lang]}</span>
                </div>
                <p>{comp.reason[lang]}</p>
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/if}

    <!-- Priority Full Counter Items -->
    <div class="prio-box">
      <span class="sub-lbl">{$t.tactical.priorityItemsTitle}</span>
      <div class="prio-grid">
        {#each plan.priorityItems as item (item.id)}
          <article class="prio-card" class:must={item.priority === "must"}>
            <div class="prio-top">
              <div class="ic-frame">
                {#if item.imageUrl && !failedIcons[item.id]}
                  <img
                    src={item.imageUrl}
                    alt={item.name}
                    referrerpolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                    on:error={() => { failedIcons = { ...failedIcons, [item.id]: true }; }}
                  />
                {:else}
                  <span>{item.name.slice(0, 2).toUpperCase()}</span>
                {/if}
              </div>

              <div class="prio-id">
                <div class="prio-name-row">
                  <strong>{item.name}</strong>
                  <span class="timing-pill" class:must={item.priority === "must"}>
                    {item.timingLabel[lang]}
                  </span>
                </div>
                <div class="prio-meta-row">
                  <span class="role-pill">{item.roleLabel[lang]}</span>
                  <span class="price-txt">{item.price}g</span>
                </div>
              </div>
            </div>

            <p class="prio-reason">{item.reason[lang]}</p>

            {#if item.targetHeroes.length > 0}
              <div class="target-line">
                <span>{$t.tactical.counterFor}:</span>
                <strong>{item.targetHeroes.join(", ")}</strong>
              </div>
            {/if}
          </article>
        {/each}
      </div>
    </div>
  </section>
{/if}

<style>
  .item-engine-card {
    display: grid;
    gap: 11px;
    padding: 13px;
    border-radius: var(--radius-lg);
    border: 1px solid rgba(245, 184, 65, 0.28);
    background: linear-gradient(160deg, rgba(245, 184, 65, 0.06) 0%, var(--bg-surface) 45%);
  }

  .ie-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }

  .ie-head h3 {
    font-size: 0.92rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .ie-summary {
    margin-top: 2px;
    font-size: 0.74rem;
    line-height: 1.35;
    color: var(--text-secondary);
  }

  .enemy-count-pill {
    flex-shrink: 0;
    font-size: 0.62rem;
    font-weight: 800;
    padding: 3px 8px;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
    color: var(--text-secondary);
  }

  .threat-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .threat-pill {
    font-size: 0.64rem;
    font-weight: 800;
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid transparent;
  }

  .tone-emerald {
    background: var(--accent-emerald-bg);
    border-color: rgba(16, 185, 129, 0.28);
    color: var(--accent-emerald);
  }

  .tone-crimson {
    background: var(--accent-crimson-bg);
    border-color: rgba(244, 63, 94, 0.28);
    color: var(--accent-crimson);
  }

  .tone-gold {
    background: var(--accent-gold-bg);
    border-color: rgba(245, 184, 65, 0.28);
    color: var(--accent-gold);
  }

  .tone-cobalt {
    background: var(--accent-cobalt-bg);
    border-color: rgba(59, 130, 246, 0.28);
    color: #60a5fa;
  }

  .early-box {
    display: grid;
    gap: 7px;
    padding: 10px;
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .sub-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .sub-lbl {
    font-size: 0.64rem;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-muted);
  }

  .sub-hint {
    font-size: 0.62rem;
    font-weight: 700;
    color: var(--accent-gold);
  }

  .early-list {
    display: grid;
    gap: 7px;
  }

  .early-row {
    display: flex;
    align-items: flex-start;
    gap: 9px;
  }

  .early-copy {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .early-top {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }

  .early-top strong {
    font-size: 0.78rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .gold-tag {
    font-family: var(--font-display);
    font-size: 0.66rem;
    font-weight: 800;
    color: var(--accent-gold);
  }

  .time-tag {
    font-size: 0.58rem;
    font-weight: 800;
    padding: 1px 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.06);
    color: var(--text-secondary);
  }

  .early-copy p {
    font-size: 0.7rem;
    line-height: 1.35;
    color: var(--text-secondary);
  }

  .prio-box {
    display: grid;
    gap: 7px;
  }

  .prio-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
  }

  @media (min-width: 640px) {
    .prio-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .prio-card {
    display: grid;
    gap: 6px;
    padding: 10px;
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .prio-card.must {
    border-color: rgba(245, 184, 65, 0.36);
  }

  .prio-top {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }

  .ic-frame {
    width: 38px;
    height: 38px;
    border-radius: 10px;
    overflow: hidden;
    background: var(--bg-surface);
    border: 1px solid var(--border-default);
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }

  .ic-frame.sm {
    width: 34px;
    height: 34px;
    border-radius: 9px;
  }

  .ic-frame img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .ic-frame span {
    font-size: 0.72rem;
    font-weight: 800;
    color: var(--accent-gold);
  }

  .prio-id {
    display: grid;
    gap: 3px;
    min-width: 0;
    flex: 1;
  }

  .prio-name-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .prio-name-row strong {
    font-size: 0.8rem;
    font-weight: 800;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .timing-pill {
    flex-shrink: 0;
    font-size: 0.58rem;
    font-weight: 800;
    padding: 2px 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    color: var(--text-secondary);
  }

  .timing-pill.must {
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
  }

  .prio-meta-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .role-pill {
    font-size: 0.6rem;
    font-weight: 700;
    padding: 1px 6px;
    border-radius: 5px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    color: var(--text-secondary);
  }

  .price-txt {
    font-family: var(--font-display);
    font-size: 0.66rem;
    font-weight: 700;
    color: var(--text-muted);
  }

  .prio-reason {
    font-size: 0.72rem;
    line-height: 1.38;
    color: var(--text-secondary);
  }

  .target-line {
    display: flex;
    align-items: baseline;
    gap: 4px;
    font-size: 0.66rem;
    color: var(--text-muted);
  }

  .target-line strong {
    color: var(--text-primary);
    font-weight: 700;
  }
</style>
