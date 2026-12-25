<script lang="ts">
  import { locale, setLocale } from "$lib/i18n";
  import { engine } from "$lib/stores/engine";
  import { tournamentEngineConfig } from "$lib/tournament-engines";

  export let onOpenEngineSheet: () => void = () => {};

  $: activeEngineLabel = (() => {
    const cfg = tournamentEngineConfig($engine);
    if (!cfg || cfg.id === "community") return "Ranked";
    return cfg.shortLabel;
  })();
</script>

<header class="topbar">
  <a href="/" class="brand" aria-label="DraftArenaX Home">
    <img src="/branding/draft-arena-mark.png" alt="" class="brand-mark" width="24" height="24" />
    <span class="brand-text">DRAFTARENA<span class="brand-x">X</span></span>
  </a>

  <div class="topbar-actions">
    <button
      type="button"
      class="engine-pill"
      on:click={onOpenEngineSheet}
      aria-label="Change meta data source"
    >
      <span class="dot" class:dot-pro={$engine !== "community"} aria-hidden="true"></span>
      <span class="engine-name">{activeEngineLabel}</span>
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polyline points="6 9 12 15 18 9" />
      </svg>
    </button>

    <div class="lang-toggle" role="group" aria-label="Language toggle">
      <button
        type="button"
        class="lang-btn"
        class:active={$locale === "id"}
        aria-pressed={$locale === "id"}
        on:click={() => setLocale("id")}
      >
        ID
      </button>
      <button
        type="button"
        class="lang-btn"
        class:active={$locale === "en"}
        aria-pressed={$locale === "en"}
        on:click={() => setLocale("en")}
      >
        EN
      </button>
    </div>
  </div>
</header>

<style>
  .topbar {
    display: none;
  }

  @media (max-width: 1023px) {
    .topbar {
      position: sticky;
      top: 0;
      z-index: 60;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      height: 50px;
      padding: 0 12px;
      background: var(--bg-glass);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border-bottom: 1px solid var(--border-subtle);
    }

    .brand {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      min-width: 0;
      flex-shrink: 0;
      text-decoration: none;
      min-height: 44px;
    }

    .brand-mark {
      width: 24px;
      height: 24px;
      object-fit: contain;
    }

    .brand-text {
      font-family: var(--font-display);
      font-size: 1.24rem;
      font-weight: 800;
      letter-spacing: 0.02em;
      line-height: 1;
      color: var(--text-primary);
    }

    .brand-x {
      color: var(--accent-gold);
    }

    .topbar-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }

    .engine-pill {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 32px;
      padding: 0 9px;
      border-radius: 999px;
      border: 1px solid var(--border-default);
      background: var(--bg-elevated);
      color: var(--text-primary);
      font-size: 0.72rem;
      font-weight: 700;
      white-space: nowrap;
      max-width: 112px;
    }

    .engine-name {
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: var(--accent-emerald);
      flex-shrink: 0;
    }

    .dot-pro {
      background: var(--accent-gold);
    }

    .lang-toggle {
      display: inline-flex;
      align-items: center;
      padding: 2px;
      height: 32px;
      border-radius: 999px;
      border: 1px solid var(--border-default);
      background: var(--bg-surface);
      flex-shrink: 0;
    }

    .lang-btn {
      min-width: 30px;
      height: 26px;
      padding: 0 7px;
      border: none;
      border-radius: 999px;
      background: transparent;
      color: var(--text-muted);
      font-size: 0.68rem;
      font-weight: 800;
      letter-spacing: 0.03em;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .lang-btn.active {
      background: var(--accent-gold);
      color: #0B0D12;
    }
  }
</style>
