<script lang="ts">
  import type { TeamTacticalAnalysis } from "@mlbb/shared";
  import { locale, t } from "$lib/i18n";

  export let analysis: TeamTacticalAnalysis;
  export let compact = false;

  const PHASE_META = {
    early: {
      id: { name: "Early", sub: "0–5m · Turtle 1" },
      en: { name: "Early", sub: "0–5m · Turtle 1" }
    },
    mid: {
      id: { name: "Mid", sub: "6–12m · Lord 1" },
      en: { name: "Mid", sub: "6–12m · Lord 1" }
    },
    late: {
      id: { name: "Late", sub: "13m+ · Lord Evolved" },
      en: { name: "Late", sub: "13m+ · Evolved Lord" }
    }
  } as const;

  $: lang = $locale;
  $: topAlert = analysis.vulnerabilities[0] ?? null;
  $: alertCount = analysis.vulnerabilities.length;
</script>

{#if compact}
  {#if topAlert}
    <div class="compact-alert" class:critical={topAlert.severity === "critical"}>
      <div class="ca-head">
        <span class="sev-dot" class:critical={topAlert.severity === "critical"}>
          {topAlert.severity === "critical" ? $t.tactical.sevCritical : $t.tactical.sevWarning}
        </span>
        <strong>{topAlert.title[lang]}</strong>
        {#if alertCount > 1}
          <span class="more-badge">+{alertCount - 1}</span>
        {/if}
      </div>
      <p>{topAlert.action[lang]}</p>
    </div>
  {:else if analysis.allyCount >= 3 && analysis.strengths.length > 0}
    <div class="compact-alert good">
      <div class="ca-head">
        <span class="sev-dot good">{$t.tactical.sevGood}</span>
        <strong>{analysis.strengths[0].title[lang]}</strong>
        <span class="wc-mini">{analysis.winCondition.label[lang]}</span>
      </div>
      <p>{analysis.gamePlan[lang]}</p>
    </div>
  {/if}
{:else}
  <section class="tactical-card" aria-label={$t.tactical.title}>
    <div class="t-head">
      <div>
        <h3>{$t.tactical.title}</h3>
        <p class="t-sub">{$t.tactical.subtitle}</p>
      </div>
      <span class="wc-pill">{analysis.winCondition.label[lang]}</span>
    </div>

    <!-- 3-Phase Power-Spike Timeline -->
    <div class="timeline-box">
      <div class="tl-head">
        <span class="section-lbl">{$t.tactical.timelineTitle}</span>
        <div class="tl-legend">
          <span class="leg ally"><i></i>{$t.tactical.allyShort}</span>
          <span class="leg enemy"><i></i>{$t.tactical.enemyShort}</span>
        </div>
      </div>

      <div class="phase-list">
        {#each analysis.timeline as point (point.phase)}
          {@const meta = PHASE_META[point.phase][lang]}
          <div class="phase-row">
            <div class="phase-label">
              <strong>{meta.name}</strong>
              <span>{meta.sub}</span>
            </div>

            <div class="phase-bars">
              <div class="bar-line">
                <div class="track">
                  <div class="fill ally" style={`width:${point.allyPower}%`}></div>
                </div>
                <span class="val ally">{point.allyPower}</span>
              </div>
              {#if analysis.enemyCount > 0}
                <div class="bar-line">
                  <div class="track">
                    <div class="fill enemy" style={`width:${point.enemyPower}%`}></div>
                  </div>
                  <span class="val enemy">{point.enemyPower}</span>
                </div>
              {/if}
            </div>

            <span
              class="edge-chip"
              class:ally={point.advantage === "ally"}
              class:enemy={point.advantage === "enemy"}
            >
              {#if analysis.enemyCount === 0}
                {point.allyPower >= 70 ? $t.tactical.strongShort : $t.tactical.steadyShort}
              {:else if point.advantage === "ally"}
                +{point.delta} {$t.tactical.allyEdge}
              {:else if point.advantage === "enemy"}
                {point.delta} {$t.tactical.enemyEdge}
              {:else}
                {$t.tactical.evenEdge}
              {/if}
            </span>
          </div>
        {/each}
      </div>

      <div class="gameplan-box">
        <span class="gp-tag">{$t.tactical.gamePlanLabel}</span>
        <p>{analysis.gamePlan[lang]}</p>
      </div>
    </div>

    <!-- Draft Vulnerability & Strength Checklist -->
    <div class="vuln-box">
      <div class="v-head">
        <span class="section-lbl">{$t.tactical.vulnTitle}</span>
        <span class="dmg-mini">
          Phy {analysis.damageSplit.ally.physical} · Mag {analysis.damageSplit.ally.magic}
          {#if analysis.damageSplit.ally.mixed > 0}
            · Mix {analysis.damageSplit.ally.mixed}
          {/if}
        </span>
      </div>

      {#if analysis.vulnerabilities.length > 0}
        <div class="flag-list">
          {#each analysis.vulnerabilities as v (v.id)}
            <article class="flag-item" class:critical={v.severity === "critical"}>
              <div class="flag-top">
                <span class="sev-dot" class:critical={v.severity === "critical"}>
                  {v.severity === "critical" ? $t.tactical.sevCritical : $t.tactical.sevWarning}
                </span>
                <strong>{v.title[lang]}</strong>
              </div>
              <p class="flag-desc">{v.summary[lang]}</p>
              <p class="flag-act">→ {v.action[lang]}</p>
            </article>
          {/each}
        </div>
      {/if}

      {#if analysis.strengths.length > 0}
        <div class="good-row">
          {#each analysis.strengths as s (s.id)}
            <div class="good-pill">
              <span class="g-check">✓</span>
              <div>
                <strong>{s.title[lang]}</strong>
                <span>{s.summary[lang]}</span>
              </div>
            </div>
          {/each}
        </div>
      {/if}

      {#if analysis.vulnerabilities.length === 0 && analysis.strengths.length === 0}
        <p class="empty-note">{$t.tactical.needMorePicks}</p>
      {/if}
    </div>
  </section>
{/if}

<style>
  .compact-alert {
    display: grid;
    gap: 4px;
    padding: 9px 11px;
    border-radius: var(--radius-md);
    border: 1px solid rgba(245, 184, 65, 0.34);
    background: rgba(245, 184, 65, 0.08);
  }

  .compact-alert.critical {
    border-color: rgba(244, 63, 94, 0.42);
    background: rgba(244, 63, 94, 0.09);
  }

  .compact-alert.good {
    border-color: rgba(16, 185, 129, 0.34);
    background: rgba(16, 185, 129, 0.08);
  }

  .ca-head {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .ca-head strong {
    font-size: 0.78rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .compact-alert p {
    font-size: 0.72rem;
    line-height: 1.35;
    color: var(--text-secondary);
  }

  .more-badge,
  .wc-mini {
    margin-left: auto;
    font-size: 0.62rem;
    font-weight: 800;
    padding: 2px 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    color: var(--text-secondary);
  }

  .tactical-card {
    display: grid;
    gap: 12px;
    padding: 14px;
    border-radius: var(--radius-lg);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .t-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }

  .t-head h3 {
    font-size: 0.94rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .t-sub {
    margin-top: 2px;
    font-size: 0.72rem;
    color: var(--text-secondary);
  }

  .wc-pill {
    flex-shrink: 0;
    font-size: 0.64rem;
    font-weight: 800;
    letter-spacing: 0.03em;
    padding: 4px 9px;
    border-radius: 999px;
    background: var(--accent-gold-bg);
    border: 1px solid var(--border-active);
    color: var(--accent-gold);
  }

  .timeline-box,
  .vuln-box {
    display: grid;
    gap: 9px;
    padding: 11px;
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .tl-head,
  .v-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .section-lbl {
    font-size: 0.68rem;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-muted);
  }

  .tl-legend {
    display: inline-flex;
    gap: 10px;
    font-size: 0.66rem;
    font-weight: 700;
    color: var(--text-secondary);
  }

  .leg {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .leg i {
    width: 8px;
    height: 8px;
    border-radius: 999px;
    display: inline-block;
  }

  .leg.ally i {
    background: var(--accent-emerald);
  }

  .leg.enemy i {
    background: var(--accent-crimson);
  }

  .phase-list {
    display: grid;
    gap: 8px;
  }

  .phase-row {
    display: grid;
    grid-template-columns: 92px minmax(0, 1fr) auto;
    align-items: center;
    gap: 8px;
  }

  .phase-label {
    display: grid;
    gap: 1px;
  }

  .phase-label strong {
    font-size: 0.78rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .phase-label span {
    font-size: 0.6rem;
    color: var(--text-muted);
  }

  .phase-bars {
    display: grid;
    gap: 4px;
    min-width: 0;
  }

  .bar-line {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 22px;
    align-items: center;
    gap: 6px;
  }

  .track {
    height: 6px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
  }

  .fill {
    height: 100%;
    border-radius: 999px;
  }

  .fill.ally {
    background: linear-gradient(90deg, #10b981, #34d399);
  }

  .fill.enemy {
    background: linear-gradient(90deg, #f43f5e, #fb7185);
  }

  .val {
    font-family: var(--font-display);
    font-size: 0.72rem;
    font-weight: 800;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .val.ally {
    color: var(--accent-emerald);
  }

  .val.enemy {
    color: var(--accent-crimson);
  }

  .edge-chip {
    font-size: 0.62rem;
    font-weight: 800;
    padding: 3px 7px;
    border-radius: 999px;
    white-space: nowrap;
    background: rgba(255, 255, 255, 0.06);
    color: var(--text-secondary);
  }

  .edge-chip.ally {
    background: var(--accent-emerald-bg);
    color: var(--accent-emerald);
  }

  .edge-chip.enemy {
    background: var(--accent-crimson-bg);
    color: var(--accent-crimson);
  }

  .gameplan-box {
    display: grid;
    gap: 3px;
    padding: 9px 10px;
    border-radius: 10px;
    background: rgba(245, 184, 65, 0.08);
    border: 1px solid rgba(245, 184, 65, 0.24);
  }

  .gp-tag {
    font-size: 0.6rem;
    font-weight: 800;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--accent-gold);
  }

  .gameplan-box p {
    font-size: 0.76rem;
    line-height: 1.4;
    color: var(--text-primary);
    font-weight: 600;
  }

  .dmg-mini {
    font-size: 0.66rem;
    font-weight: 700;
    color: var(--text-secondary);
  }

  .flag-list {
    display: grid;
    gap: 7px;
  }

  .flag-item {
    display: grid;
    gap: 3px;
    padding: 9px 10px;
    border-radius: 10px;
    background: rgba(245, 184, 65, 0.07);
    border: 1px solid rgba(245, 184, 65, 0.26);
  }

  .flag-item.critical {
    background: rgba(244, 63, 94, 0.08);
    border-color: rgba(244, 63, 94, 0.34);
  }

  .flag-top {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .flag-top strong {
    font-size: 0.78rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .sev-dot {
    font-size: 0.58rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
    flex-shrink: 0;
  }

  .sev-dot.critical {
    background: var(--accent-crimson-bg);
    color: var(--accent-crimson);
  }

  .sev-dot.good {
    background: var(--accent-emerald-bg);
    color: var(--accent-emerald);
  }

  .flag-desc {
    font-size: 0.72rem;
    line-height: 1.35;
    color: var(--text-secondary);
  }

  .flag-act {
    font-size: 0.72rem;
    line-height: 1.35;
    font-weight: 700;
    color: var(--text-primary);
  }

  .good-row {
    display: grid;
    gap: 6px;
  }

  .good-pill {
    display: flex;
    align-items: flex-start;
    gap: 7px;
    padding: 7px 9px;
    border-radius: 9px;
    background: rgba(16, 185, 129, 0.08);
    border: 1px solid rgba(16, 185, 129, 0.24);
  }

  .g-check {
    color: var(--accent-emerald);
    font-weight: 900;
    font-size: 0.8rem;
    line-height: 1.2;
  }

  .good-pill strong {
    display: block;
    font-size: 0.74rem;
    font-weight: 800;
    color: var(--accent-emerald);
  }

  .good-pill span {
    display: block;
    font-size: 0.69rem;
    color: var(--text-secondary);
    line-height: 1.3;
  }

  .empty-note {
    font-size: 0.74rem;
    color: var(--text-secondary);
  }
</style>
