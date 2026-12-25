<script lang="ts">
  import { t } from "$lib/i18n";

  export let active: "tier" | "stats" | "radar" = "tier";
</script>

<nav class="subnav" aria-label="Meta sections">
  <a href="/hero-tier" class="seg" class:active={active === "tier"} aria-current={active === "tier" ? "page" : undefined}>
    {$t.nav.tier}
  </a>
  <a href="/hero-statistics" class="seg" class:active={active === "stats"} aria-current={active === "stats" ? "page" : undefined}>
    {$t.nav.stats}
  </a>
  <a href="/meta-radar" class="seg" class:active={active === "radar"} aria-current={active === "radar" ? "page" : undefined}>
    {$t.nav.radar}
  </a>
</nav>

<style>
  .subnav {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
    padding: 4px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .seg {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 36px;
    border-radius: 10px;
    font-size: 0.82rem;
    font-weight: 700;
    color: var(--text-secondary);
    text-decoration: none;
    transition: background-color 140ms ease, color 140ms ease;
  }

  .seg.active {
    background: var(--accent-gold);
    color: #0B0D12;
  }
</style>
