<script lang="ts">
  export let label: string;
  export let value: number;
  export let max = 100;
  export let tone: "emerald" | "gold" | "crimson" | "cobalt" = "emerald";
  export let suffix = "%";
  export let decimals = 1;

  $: pct = Math.max(4, Math.min(100, (value / Math.max(1, max)) * 100));
  $: display = Number.isFinite(value) ? value.toFixed(decimals) : "0.0";
</script>

<div class="metric-box tone-{tone}">
  <span class="metric-val">{display}{suffix}</span>
  <div class="track" aria-hidden="true">
    <div class="fill" style={`width:${pct}%`}></div>
  </div>
  <span class="metric-label">{label}</span>
</div>

<style>
  .metric-box {
    display: grid;
    gap: 4px;
    min-width: 0;
  }

  .metric-val {
    font-family: var(--font-display);
    font-size: 1.28rem;
    font-weight: 800;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    color: var(--text-primary);
  }

  .tone-emerald .metric-val {
    color: var(--accent-emerald);
  }
  .tone-gold .metric-val {
    color: var(--accent-gold);
  }
  .tone-crimson .metric-val {
    color: var(--accent-crimson);
  }
  .tone-cobalt .metric-val {
    color: #60A5FA;
  }

  .track {
    height: 4px;
    border-radius: 999px;
    background: var(--bg-interactive);
    overflow: hidden;
  }

  .fill {
    height: 100%;
    border-radius: 999px;
    transition: width 220ms ease;
  }

  .tone-emerald .fill {
    background: var(--accent-emerald);
  }
  .tone-gold .fill {
    background: var(--accent-gold);
  }
  .tone-crimson .fill {
    background: var(--accent-crimson);
  }
  .tone-cobalt .fill {
    background: var(--accent-cobalt);
  }

  .metric-label {
    font-size: 0.63rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
</style>
