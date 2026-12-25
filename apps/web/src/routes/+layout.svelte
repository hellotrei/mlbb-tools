<script lang="ts">
  import "../app.css";
  import { onMount } from "svelte";
  import { Sidebar } from "@mlbb/ui";
  import { page } from "$app/stores";
  import { apiUrl } from "$lib/api";
  import { hydrateComfortPool } from "$lib/comfort-pool";
  import { hydrateClientLocale, initLocale, locale, setLocale, t } from "$lib/i18n";
  import { TOURNAMENT_ENGINE_LIST, tournamentEngineConfig, type TournamentEngineId } from "$lib/tournament-engines";
  import {
    engine,
    communityStatus,
    mplIdS18Status,
    mplPhS18Status,
    mct2026Status,
    resolveTournamentEngineStatus
  } from "$lib/stores/engine";
  import { ensureMoversLoaded } from "$lib/stores/movers";
  import TopBar from "$lib/components/TopBar.svelte";
  import EnginePickerSheet from "$lib/components/EnginePickerSheet.svelte";
  import HeroIntelSheet from "$lib/components/HeroIntelSheet.svelte";

  type LayoutHero = {
    mlid: number;
    name: string;
    rolePrimary: string;
    roleSecondary?: string | null;
    lanes: string[];
    imageKey: string;
  };

  export let data: {
    locale?: "id" | "en";
    heroes?: LayoutHero[];
  };

  // Initialize locale immediately so SSR & hydration match cleanly.
  initLocale(data?.locale ?? "id");

  const STATUS_REFRESH_MS = 60_000;
  let engineSheetOpen = false;

  $: desktopItems = [
    { href: "/", label: $t.nav.home, iconKey: "home" as const },
    { href: "/hero-tier", label: $t.nav.tier, iconKey: "hero-tier" as const },
    { href: "/hero-statistics", label: $t.nav.stats, iconKey: "hero-statistics" as const },
    { href: "/meta-radar", label: $t.nav.radar, iconKey: "radar" as const },
    { href: "/counter-pick", label: $t.nav.counter, iconKey: "hero-counter" as const },
    { href: "/draft-master", label: $t.nav.draft, iconKey: "draft-master" as const, featured: true },
    {
      href: "/tournaments",
      label: $t.nav.tournaments,
      iconKey: "tournament" as const,
      matchPrefixes: ["/tournaments", "/tournament-intelligence"]
    }
  ];

  $: mobileItems = [
    { href: "/", label: $t.nav.home, iconKey: "home" as const },
    {
      href: "/hero-tier",
      label: $t.nav.meta,
      iconKey: "meta" as const,
      matchPrefixes: ["/hero-tier", "/hero-statistics", "/meta-radar"]
    },
    {
      href: "/draft-master",
      label: "Draft",
      iconKey: "draft-master" as const,
      featured: true
    },
    { href: "/counter-pick", label: "Counter", iconKey: "hero-counter" as const },
    {
      href: "/tournaments",
      label: $t.nav.tournaments,
      iconKey: "tournament" as const,
      matchPrefixes: ["/tournaments", "/tournament-intelligence"]
    }
  ];

  $: activeEngineLabel = tournamentEngineConfig($engine)?.shortLabel ?? "Ranked";

  const setStatusForEngine = (id: TournamentEngineId, payload: unknown, fallbackReason: string) => {
    const resolved = resolveTournamentEngineStatus(payload, fallbackReason);
    if (id === "community") communityStatus.set(resolved);
    else if (id === "mpl_id_s18") mplIdS18Status.set(resolved);
    else if (id === "mpl_ph_s18") mplPhS18Status.set(resolved);
    else if (id === "mct_2026") mct2026Status.set(resolved);
  };

  const fetchTournamentStatus = async (id: TournamentEngineId, statusPath: string, label: string) => {
    try {
      const res = await fetch(apiUrl(statusPath));
      if (!res.ok) throw new Error("Status request failed.");
      const json = await res.json();
      setStatusForEngine(id, json, `${label} status is unavailable.`);
    } catch {
      setStatusForEngine(id, null, `${label} status is unavailable.`);
    }
  };

  let statusRefreshPromise: Promise<void> | null = null;

  function refreshTournamentStatuses() {
    if (statusRefreshPromise) return statusRefreshPromise;
    statusRefreshPromise = Promise.all(
      TOURNAMENT_ENGINE_LIST.map((config) =>
        fetchTournamentStatus(config.id, config.statusPath, config.shortLabel)
      )
    )
      .then(() => undefined)
      .finally(() => {
        statusRefreshPromise = null;
      });
    return statusRefreshPromise;
  }

  onMount(() => {
    hydrateClientLocale(data?.locale ?? "id");
    hydrateComfortPool();
    void refreshTournamentStatuses();
    void ensureMoversLoaded();

    const handleVisibilityRefresh = () => {
      if (document.visibilityState === "hidden") return;
      void refreshTournamentStatuses();
    };

    const refreshInterval = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void refreshTournamentStatuses();
    }, STATUS_REFRESH_MS);

    window.addEventListener("focus", handleVisibilityRefresh);
    document.addEventListener("visibilitychange", handleVisibilityRefresh);

    return () => {
      window.clearInterval(refreshInterval);
      window.removeEventListener("focus", handleVisibilityRefresh);
      document.removeEventListener("visibilitychange", handleVisibilityRefresh);
    };
  });
</script>

<div class="shell">
  <Sidebar
    items={desktopItems}
    {mobileItems}
    currentPath={$page.url.pathname}
  >
    <div slot="footer" class="rail-footer">
      <button type="button" class="rail-engine" on:click={() => (engineSheetOpen = true)}>
        <span class="rail-dot" class:pro={$engine !== "community"}></span>
        <span class="rail-eng-label">{activeEngineLabel}</span>
        <span class="rail-caret">▾</span>
      </button>

      <div class="rail-lang" role="group" aria-label="Language toggle">
        <button
          type="button"
          class="rail-lang-btn"
          class:active={$locale === "id"}
          on:click={() => setLocale("id")}
        >ID</button>
        <button
          type="button"
          class="rail-lang-btn"
          class:active={$locale === "en"}
          on:click={() => setLocale("en")}
        >EN</button>
      </div>
    </div>
  </Sidebar>

  <div class="content-col">
    <TopBar onOpenEngineSheet={() => (engineSheetOpen = true)} />
    <main>
      <slot />
    </main>
  </div>
</div>

<EnginePickerSheet open={engineSheetOpen} onClose={() => (engineSheetOpen = false)} />
<HeroIntelSheet heroes={data?.heroes ?? []} />

<style>
  .shell {
    display: flex;
    min-height: 100vh;
    background: var(--bg-canvas);
  }

  .content-col {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  main {
    flex: 1;
    min-width: 0;
  }

  .rail-footer {
    display: grid;
    gap: 8px;
  }

  .rail-engine {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 38px;
    padding: 0 10px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-default);
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-size: 0.78rem;
    font-weight: 700;
  }

  .rail-dot {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: var(--accent-emerald);
    flex-shrink: 0;
  }

  .rail-dot.pro {
    background: var(--accent-gold);
  }

  .rail-eng-label {
    flex: 1;
    text-align: left;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .rail-caret {
    color: var(--text-muted);
    font-size: 0.72rem;
  }

  .rail-lang {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 3px;
    padding: 3px;
    border-radius: var(--radius-sm);
    border: 1px solid var(--border-subtle);
    background: var(--bg-canvas);
  }

  .rail-lang-btn {
    min-height: 30px;
    border: none;
    border-radius: 7px;
    background: transparent;
    color: var(--text-muted);
    font-size: 0.72rem;
    font-weight: 800;
  }

  .rail-lang-btn.active {
    background: var(--accent-gold);
    color: #0B0D12;
  }

  @media (max-width: 1023px) {
    .shell {
      display: block;
    }

    main {
      padding-bottom: calc(74px + env(safe-area-inset-bottom));
    }
  }
</style>
