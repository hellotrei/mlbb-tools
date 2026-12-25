<script lang="ts">
  import type { BattleSpellId, MatchupItemCounterPlan } from "@mlbb/shared";
  import { locale, t } from "$lib/i18n";

  export let plan: MatchupItemCounterPlan;

  let failedIcons: Record<string, boolean> = {};
  $: lang = $locale;

  function spellPriorityLabel(p: "must" | "high" | "situational"): string {
    if (p === "must") return $t.tactical.spellMust;
    if (p === "high") return $t.tactical.spellHigh;
    return $t.tactical.spellSit;
  }

  function spellToneClass(id: BattleSpellId): string {
    if (id === "purify") return "tone-purify";
    if (id === "vengeance") return "tone-vengeance";
    if (id === "flicker") return "tone-flicker";
    if (id === "sprint") return "tone-sprint";
    if (id === "aegis") return "tone-aegis";
    if (id === "petrify") return "tone-petrify";
    return "tone-flameshot";
  }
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
    <!-- Battle Spell Counter Recommendations -->
    {#if (plan.spellRecommendations?.length ?? 0) > 0}
      <div class="spell-box">
        <span class="sub-lbl">{$t.tactical.spellTitle}</span>
        <div class="spell-grid">
          {#each plan.spellRecommendations as sp (sp.id)}
            <article class="spell-card" class:must={sp.priority === "must"}>
              <div class="spell-top">
                <div class="spell-ic {spellToneClass(sp.id)}" aria-hidden="true">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    {#if sp.id === "purify"}
                      <path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z" />
                      <path d="M9 12l2 2 4-4" />
                    {:else if sp.id === "vengeance"}
                      <polygon points="12 2 15 9 22 9 16.5 13.5 18.5 21 12 16.8 5.5 21 7.5 13.5 2 9 9 9 12 2" />
                    {:else if sp.id === "flicker"}
                      <path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z" />
                    {:else if sp.id === "sprint"}
                      <path d="M4 17h10l4-6-4-4H9" />
                      <path d="M2 12h7" />
                      <path d="M17 7l3 4-3 4" />
                    {:else if sp.id === "aegis"}
                      <path d="M12 3l8 3.5v5.5c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6.5L12 3z" />
                    {:else if sp.id === "petrify"}
                      <path d="M12 2l8 5v10l-8 5-8-5V7l8-5z" />
                      <circle cx="12" cy="12" r="2.5" />
                    {:else}
                      <path d="M12 3c2 3 6 5.5 6 10a6 6 0 1 1-12 0c0-2.5 1.5-5 3-6.5.5 2 1.8 3 3 3.5 0-2.5-.5-5 0-7z" />
                    {/if}
                  </svg>
                </div>

                <div class="prio-id">
                  <div class="prio-name-row">
                    <strong>{sp.name}</strong>
                    <span class="timing-pill" class:must={sp.priority === "must"}>
                      {spellPriorityLabel(sp.priority)}
                    </span>
                  </div>
                  <div class="prio-meta-row">
                    <span class="role-pill">{sp.roleLabel[lang]}</span>
                  </div>
                </div>
              </div>

              <p class="prio-reason">{sp.reason[lang]}</p>

              {#if sp.targetHeroes.length > 0}
                <div class="target-line">
                  <span>{$t.tactical.counterFor}:</span>
                  <strong>{sp.targetHeroes.join(", ")}</strong>
                </div>
              {/if}
            </article>
          {/each}
        </div>
      </div>
    {/if}

    <!-- Emblem Talent Recommendations -->
    {#if (plan.talentRecommendations?.length ?? 0) > 0}
      <div class="talent-box">
        <span class="sub-lbl">{$t.tactical.talentTitle}</span>
        <div class="talent-list">
          {#each plan.talentRecommendations as tl (tl.id)}
            <div class="talent-row">
              <div class="talent-head">
                <strong>{tl.name}</strong>
                <span class="role-pill">{tl.tierLabel[lang]}</span>
                <span class="talent-role">{tl.roleLabel[lang]}</span>
              </div>
              <p class="prio-reason">{tl.reason[lang]}</p>
            </div>
          {/each}
        </div>
      </div>
    {/if}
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

  .spell-box,
  .talent-box {
    display: grid;
    gap: 7px;
  }

  .spell-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
  }

  @media (min-width: 640px) {
    .spell-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .spell-card {
    display: grid;
    gap: 6px;
    padding: 10px;
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .spell-card.must {
    border-color: rgba(56, 189, 248, 0.35);
  }

  .spell-top {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }

  .spell-ic {
    width: 36px;
    height: 36px;
    border-radius: 10px;
    display: grid;
    place-items: center;
    flex-shrink: 0;
    border: 1px solid transparent;
  }

  .tone-purify {
    background: rgba(16, 185, 129, 0.14);
    border-color: rgba(16, 185, 129, 0.32);
    color: var(--accent-emerald);
  }

  .tone-vengeance {
    background: rgba(244, 63, 94, 0.14);
    border-color: rgba(244, 63, 94, 0.32);
    color: var(--accent-crimson);
  }

  .tone-flicker {
    background: rgba(245, 184, 65, 0.14);
    border-color: rgba(245, 184, 65, 0.32);
    color: var(--accent-gold);
  }

  .tone-sprint {
    background: rgba(59, 130, 246, 0.14);
    border-color: rgba(59, 130, 246, 0.32);
    color: #60a5fa;
  }

  .tone-aegis {
    background: rgba(56, 189, 248, 0.14);
    border-color: rgba(56, 189, 248, 0.32);
    color: #38bdf8;
  }

  .tone-petrify {
    background: rgba(168, 85, 247, 0.14);
    border-color: rgba(168, 85, 247, 0.32);
    color: #c084fc;
  }

  .tone-flameshot {
    background: rgba(249, 115, 22, 0.14);
    border-color: rgba(249, 115, 22, 0.32);
    color: #fb923c;
  }

  .talent-list {
    display: grid;
    gap: 6px;
  }

  .talent-row {
    display: grid;
    gap: 4px;
    padding: 8px 10px;
    border-radius: 10px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .talent-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .talent-head strong {
    font-size: 0.78rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .talent-role {
    font-size: 0.62rem;
    font-weight: 700;
    color: var(--text-muted);
    margin-left: auto;
  }
</style>
