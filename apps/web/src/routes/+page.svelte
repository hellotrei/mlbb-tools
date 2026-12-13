<script lang="ts">
  import { browser } from "$app/environment";
  import { onMount } from "svelte";
  import { HeroAvatar, Skeleton } from "@mlbb/ui";
  import { apiUrl } from "$lib/api";
  import {
    engine,
    communityStatus,
    m7Status,
    mplIdStatus,
    mplPhStatus,
    msc2026Status,
    mplIdS18Status,
    mplPhS18Status,
    mct2026Status,
    type RecommendationEngine,
    type TournamentEngineStatus
  } from "$lib/stores/engine";
  import {
    TOURNAMENT_ENGINE_LIST,
    tournamentEngineConfig,
    tournamentEngineStatusTag,
    fetchStatsData
  } from "$lib/tournament-engines";

  type HomeHero = {
    mlid: number;
    name: string;
    rolePrimary?: string;
    lanes?: string[];
    imageKey: string;
  };

  type TournamentEvent = {
    id: number;
    slug?: string;
    name: string;
    format: string;
    totalTeams: number;
    eventDate: string;
    status: string;
    adminWhatsapp?: string | null;
    registrationDeadline?: string | null;
  };

  export let data: {
    events: TournamentEvent[];
    heroCount: number;
    stats: {
      totalEvents: number;
      liveEvents: number;
      upcomingEvents: number;
      totalTeamSlots: number;
    };
    heroes: HomeHero[];
  };

  type MetaMetricTab = "win_rate" | "pick_rate" | "ban_rate" | "momentum";
  type MoverTab = "rising" | "banSurge" | "falling";

  type MoverRow = {
    mlid: number;
    name: string;
    imageKey: string;
    rolePrimary: string;
    lanes: string[];
    tier: string | null;
    winRate: number;
    pickRate: number;
    banRate: number;
    winDelta: number;
    pickDelta: number;
    banDelta: number;
  };

  type MetaMoversPayload = {
    timeframe: string;
    rankScope: string;
    rising: MoverRow[];
    banSurge: MoverRow[];
    falling: MoverRow[];
  };

  type NormalizedMetaRow = {
    mlid: number;
    name: string;
    imageKey: string;
    winRate: number;
    pickRate: number;
    banRate: number;
    pressureScore: number;
    matches: number;
  };

  type MetaSnapshot = {
    sourceLabel: string;
    totalMatches: number;
    topWinRate: NormalizedMetaRow[];
    topPickRate: NormalizedMetaRow[];
    topBanRate: NormalizedMetaRow[];
    topMomentum: NormalizedMetaRow[];
    risingLeader: NormalizedMetaRow | null;
  };

  const tools = [
    {
      href: "/counter-pick",
      iconSrc: "/branding/counter-lab-menu.png",
      label: "Counter Lab",
      tag: "Draft Counter",
      desc: "Pick 1–5 enemies to get ranked counter picks with lane fit and matchup proof.",
      featured: true
    },
    {
      href: "/hero-tier",
      iconSrc: "/branding/arena-tier-menu.png",
      label: "Arena Tier",
      tag: "Meta Tier",
      desc: "SS–D meta hierarchy ranked by score, WR, and ban rate.",
      featured: false
    },
    {
      href: "/hero-statistics",
      iconSrc: "/branding/arena-stats-menu.png",
      label: "Arena Stats",
      tag: "WR Insights",
      desc: "Win, pick, and ban rates decoded into draft insights.",
      featured: false
    },
    {
      href: "/draft-master",
      iconSrc: "/branding/draft-room-menu.png",
      label: "Draft Room",
      tag: "5v5 Simulator",
      desc: "Full tournament & ranked pick-ban draft simulator.",
      featured: false
    },
    {
      href: "/tournaments",
      iconSrc: "/branding/tournaments-menu.png",
      label: "Tournaments",
      tag: "Event Hub",
      desc: "Brackets, schedules, rules, and community events.",
      featured: false
    }
  ] as const;

  const tournamentIntelCards = [
    {
      status: "LIVE",
      title: "MPL ID Meta Tracker",
      dataSource: "MPL ID Regular Season",
      topInsight: "High-control mages and durable jungle cores shape early draft priority.",
      engineSlug: "mpl-id"
    },
    {
      status: "LIVE",
      title: "MPL PH Meta Tracker",
      dataSource: "MPL PH Regular Season",
      topInsight: "Scaling marksmen and disciplined objective setups drive cross-region meta shifts.",
      engineSlug: "mpl-ph"
    },
    {
      status: "LIVE",
      title: "MSC 2026 Meta Tracker",
      dataSource: "MSC 2026 Group & Knockout",
      topInsight: "International championship draft patterns reveal global counter-strategies.",
      engineSlug: "msc-2026"
    },
    {
      status: "LIVE",
      title: "MCT SEA 2026 Meta Tracker",
      dataSource: "MCT SEA 2026 Group & Knockout",
      topInsight: "Southeast Asian championship drafts expose regional pick priorities and ban targets.",
      engineSlug: "mct-2026"
    }
  ] as const;

  const QUICK_JUMPS = [
    { href: "#tools", label: "Tools" },
    { href: "#meta", label: "Live Meta" },
    { href: "#intel", label: "Pro Intel" },
    { href: "#events", label: "Tournaments" },
    { href: "#contact", label: "Admin WA" }
  ] as const;

  const META_TABS: Array<{ key: MetaMetricTab; label: string }> = [
    { key: "win_rate", label: "Win Rate" },
    { key: "pick_rate", label: "Pick Rate" },
    { key: "ban_rate", label: "Ban Rate" },
    { key: "momentum", label: "Momentum" }
  ];

  const ADMIN_WA_RAW = ((import.meta.env.PUBLIC_ADMIN_WA as string) ?? "").trim();
  const ADMIN_WA_DIGITS = ADMIN_WA_RAW.replace(/\D/g, "");

  let heroQuery = "";
  let activeMetaTab: MetaMetricTab = "win_rate";
  let didMount = false;
  let metaLoading = false;
  let metaError = "";
  let snapshot: MetaSnapshot | null = null;
  let moversLoading = false;
  let moversPayload: MetaMoversPayload | null = null;
  let activeMoverTab: MoverTab = "rising";
  let showBackToTop = false;
  let activeAbortController: AbortController | null = null;
  let lastFetchedEngine: RecommendationEngine | null = null;

  let waTeamNames: Record<number, string> = {};
  let waRegisterOpen: Record<number, boolean> = {};
  let waRegisterErrors: Record<number, string> = {};
  let waContactName = "";
  let waContactError = "";

  const heroByMlid = new Map(data.heroes.map((h) => [h.mlid, h]));

  async function fetchMetaMovers(signal?: AbortSignal) {
    moversLoading = true;
    try {
      const res = await fetch(`${apiUrl}/meta/movers?timeframe=7d&rank=mythic_glory`, { signal });
      if (!res.ok) return;
      const body = (await res.json()) as MetaMoversPayload;
      if (body && Array.isArray(body.rising)) {
        moversPayload = body;
      }
    } catch {
      // Non-critical optional widget
    } finally {
      moversLoading = false;
    }
  }

  onMount(() => {
    didMount = true;
    const moversController = new AbortController();
    void fetchMetaMovers(moversController.signal);
    const onScroll = () => {
      showBackToTop = window.scrollY > 420;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      activeAbortController?.abort();
      moversController.abort();
    };
  });

  $: statusMap = {
    community: $communityStatus,
    m7: $m7Status,
    mpl_id: $mplIdStatus,
    mpl_ph: $mplPhStatus,
    msc_2026: $msc2026Status,
    mpl_id_s18: $mplIdS18Status,
    mpl_ph_s18: $mplPhS18Status,
    mct_2026: $mct2026Status
  } satisfies Record<RecommendationEngine, TournamentEngineStatus>;

  $: engineChoices = TOURNAMENT_ENGINE_LIST.map((cfg) => {
    const status = statusMap[cfg.id];
    const selectable =
      cfg.id === "community" ||
      status.state === "available" ||
      status.state === "limited";
    const tag = cfg.id === "community" ? "Live" : tournamentEngineStatusTag(status);
    return {
      id: cfg.id,
      shortLabel: cfg.shortLabel,
      label: `${cfg.shortLabel} · ${tag}`,
      selectable
    };
  });

  $: normalizedHeroQuery = heroQuery.trim().toLowerCase();
  $: quickMatchedHeroes = normalizedHeroQuery
    ? data.heroes
        .filter((h) => h.name.toLowerCase().includes(normalizedHeroQuery))
        .slice(0, 6)
    : [];

  function toPercent(value: unknown, eng: string): number {
    const num = Number(value ?? 0);
    if (!Number.isFinite(num)) return 0;
    if (eng === "community") {
      return Math.max(0, Math.min(100, num <= 1 ? num * 100 : num));
    }
    return Math.max(0, Math.min(100, num));
  }

  function sourceLabelForEngine(eng: string): string {
    return tournamentEngineConfig(eng)?.label ?? "Community Ranked";
  }

  async function fetchMetaSnapshot(eng: RecommendationEngine) {
    activeAbortController?.abort();
    const controller = new AbortController();
    activeAbortController = controller;
    metaLoading = true;
    metaError = "";

    try {
      const payload = await fetchStatsData(eng, controller.signal);
      if (controller.signal.aborted) return;
      if (!payload?.items) throw new Error("Failed to load live meta snapshot.");

      let totalMatches = 0;
      const rows: NormalizedMetaRow[] = [];

      for (const raw of payload.items) {
        const mlid = Number(raw.mlid);
        const hero = heroByMlid.get(mlid);
        if (!hero) continue;

        const winRate = toPercent(raw.winRate, eng);
        const pickRate = toPercent(raw.pickRate, eng);
        const banRate = toPercent(raw.banRate, eng);
        const matchCount = Number(raw.matchCount ?? 0);
        const picks = Number(raw.picks ?? 0);
        const bans = Number(raw.bans ?? 0);
        const matches = matchCount > 0 ? matchCount : picks + bans > 0 ? picks + bans : 0;
        totalMatches += matches;

        const pressureScore = Math.min(100, pickRate * 0.55 + winRate * 0.35 + banRate * 0.1);

        rows.push({
          mlid,
          name: hero.name,
          imageKey: hero.imageKey,
          winRate,
          pickRate,
          banRate,
          pressureScore,
          matches
        });
      }

      const byWin = [...rows].sort((a, b) => b.winRate - a.winRate).slice(0, 5);
      const byPick = [...rows].sort((a, b) => b.pickRate - a.pickRate).slice(0, 5);
      const byBan = [...rows].sort((a, b) => b.banRate - a.banRate).slice(0, 5);
      const byMomentum = [...rows].sort((a, b) => b.pressureScore - a.pressureScore).slice(0, 5);

      snapshot = {
        sourceLabel: sourceLabelForEngine(eng),
        totalMatches,
        topWinRate: byWin,
        topPickRate: byPick,
        topBanRate: byBan,
        topMomentum: byMomentum,
        risingLeader: byMomentum[0] ?? null
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      metaError = "Unable to load live meta snapshot for this engine.";
      snapshot = null;
    } finally {
      if (activeAbortController === controller) {
        activeAbortController = null;
        metaLoading = false;
      }
    }
  }

  $: if (browser && didMount && $engine !== lastFetchedEngine) {
    lastFetchedEngine = $engine;
    void fetchMetaSnapshot($engine);
  }

  $: activeMoverRows = (() => {
    if (!moversPayload) return [];
    if (activeMoverTab === "banSurge") return moversPayload.banSurge.slice(0, 5);
    if (activeMoverTab === "falling") return moversPayload.falling.slice(0, 5);
    return moversPayload.rising.slice(0, 5);
  })();

  function moverDeltaText(row: MoverRow, tab: MoverTab): string {
    const val = tab === "banSurge" ? row.banDelta : row.winDelta;
    return `${val > 0 ? "+" : ""}${val.toFixed(1)}%`;
  }

  $: activeMobileRows = (() => {
    if (!snapshot) return [];
    if (activeMetaTab === "pick_rate") return snapshot.topPickRate;
    if (activeMetaTab === "ban_rate") return snapshot.topBanRate;
    if (activeMetaTab === "momentum") return snapshot.topMomentum;
    return snapshot.topWinRate;
  })();

  function activeMetricValue(row: NormalizedMetaRow, tab: MetaMetricTab): number {
    if (tab === "pick_rate") return row.pickRate;
    if (tab === "ban_rate") return row.banRate;
    if (tab === "momentum") return row.pressureScore;
    return row.winRate;
  }

  function handleEngineSelect(event: Event) {
    const next = (event.currentTarget as HTMLSelectElement).value as RecommendationEngine;
    const option = engineChoices.find((item) => item.id === next);
    if (!option?.selectable || next === $engine) return;
    engine.set(next);
  }

  function formatEventDate(dateStr: string): string {
    if (!dateStr) return "TBA";
    try {
      return new Date(dateStr).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric"
      });
    } catch {
      return dateStr;
    }
  }

  function toEpoch(value?: string | null): number {
    if (!value) return Number.NaN;
    const ts = Date.parse(value);
    return Number.isNaN(ts) ? Number.NaN : ts;
  }

  function formatDeadline(value?: string | null): string {
    const ts = toEpoch(value);
    if (Number.isNaN(ts)) return "TBA";
    try {
      return new Date(ts).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric"
      });
    } catch {
      return "TBA";
    }
  }

  function registrationCountdown(event: {
    status: string;
    registrationDeadline?: string | null;
    eventDate?: string | null;
  }): string {
    if (event.status === "ongoing") return "Registration closed";
    if (event.status === "completed") return "Event completed";
    const targetTs = toEpoch(event.registrationDeadline ?? event.eventDate ?? null);
    if (Number.isNaN(targetTs)) return "Deadline: TBA";
    const diffMs = targetTs - Date.now();
    if (diffMs <= 0) return "Closes today";
    const diffDays = Math.ceil(diffMs / 86_400_000);
    return diffDays === 1 ? "1 day left" : `${diffDays} days left`;
  }

  function quotaLabel(totalTeams: number): string {
    if (!Number.isFinite(totalTeams) || totalTeams <= 0) return "Open quota";
    return `${totalTeams} teams`;
  }

  function eventDetailHref(event: { id: number; slug?: string }): string {
    return `/tournaments/${event.slug ?? event.id}`;
  }

  function toggleWaRegister(id: number) {
    if (waRegisterErrors[id]) {
      waRegisterErrors = { ...waRegisterErrors, [id]: "" };
    }
    waRegisterOpen = { ...waRegisterOpen, [id]: !waRegisterOpen[id] };
  }

  function openWaRegister(
    event: { id: number; slug?: string; name: string },
    teamName: string
  ) {
    const trimmedName = teamName.trim();
    if (!trimmedName) {
      waRegisterErrors = { ...waRegisterErrors, [event.id]: "Nama tim wajib diisi." };
      return;
    }
    waRegisterErrors = { ...waRegisterErrors, [event.id]: "" };
    if (!ADMIN_WA_DIGITS) {
      window.open(eventDetailHref(event), "_blank");
      return;
    }
    const text = `Halo Admin Draft Arena X, saya ingin mendaftar ke *${event.name}*.\nNama Tim: *${trimmedName}*`;
    window.open(`https://wa.me/${ADMIN_WA_DIGITS}?text=${encodeURIComponent(text)}`, "_blank");
    waRegisterOpen = { ...waRegisterOpen, [event.id]: false };
  }

  function openWaContact(teamName: string) {
    waContactError = "";
    if (!ADMIN_WA_DIGITS) {
      waContactError = "Admin contact unavailable. Please check back later.";
      return;
    }
    const text = `Hi Draft Arena X Admin, I'm interested in joining a Draft Arena X event.\nTeam / Player: *${teamName.trim() || "—"}*`;
    window.open(`https://wa.me/${ADMIN_WA_DIGITS}?text=${encodeURIComponent(text)}`, "_blank");
  }

  function scrollToTop() {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
</script>

<svelte:head>
  <title>Draft Arena X — MLBB Draft & Tournament Intelligence</title>
  <meta
    name="description"
    content="MLBB hero tier rankings, win-rate insights, counter picks, 5v5 draft simulator, and tournament intelligence."
  />
  <link rel="preload" as="image" href="/branding/draft-arena-title.png" />
</svelte:head>

<div class="home-root">
  <!-- Sticky Mobile Command Dock (< 1024px) -->
  <div class="mobile-dock">
    <div class="dock-search-row">
      <div class="search-wrap">
        <input
          class="search-input"
          type="search"
          placeholder="Quick hero jump (Counter / Stats / Tier)…"
          bind:value={heroQuery}
          autocomplete="off"
          spellcheck="false"
        />
        {#if heroQuery}
          <button
            type="button"
            class="search-clear"
            on:click={() => (heroQuery = "")}
            aria-label="Clear search"
          >
            ✕
          </button>
        {/if}
      </div>

      <label class="engine-select-wrap">
        <span class="sr-only">Meta source engine</span>
        <select class="engine-select" value={$engine} on:change={handleEngineSelect}>
          {#each engineChoices as choice}
            <option value={choice.id} disabled={!choice.selectable}>
              {choice.label}
            </option>
          {/each}
        </select>
      </label>
    </div>

    {#if normalizedHeroQuery}
      <div class="quick-jump-results" role="region" aria-label="Quick hero jump results">
        {#if quickMatchedHeroes.length > 0}
          {#each quickMatchedHeroes as hero (hero.mlid)}
            <div class="quick-hero-row">
              <div class="quick-hero-id">
                <HeroAvatar name={hero.name} imageKey={hero.imageKey} size={28} />
                <span>{hero.name}</span>
              </div>
              <div class="quick-hero-links">
                <a class="qlink qlink--accent" href={`/counter-pick?hero=${hero.mlid}`}>Counter</a>
                <a class="qlink" href={`/hero-statistics?hero=${hero.mlid}`}>Stats</a>
                <a class="qlink" href={`/hero-tier?hero=${hero.mlid}`}>Tier</a>
              </div>
            </div>
          {/each}
        {:else}
          <p class="quick-empty">No hero matches "{heroQuery.trim()}".</p>
        {/if}
      </div>
    {/if}

    <nav class="jump-pills" aria-label="Section shortcuts">
      {#each QUICK_JUMPS as jump}
        <a class="jump-pill" href={jump.href}>{jump.label}</a>
      {/each}
    </nav>
  </div>

  <!-- Compact Command Header -->
  <header class="cmd-header">
    <div class="cmd-copy">
      <h1 class="cmd-title">Draft Smarter. Win Faster.</h1>
      <p class="cmd-sub">
        Hero tier, win-rate analytics, counter lab, 5v5 draft simulator, and tournament intelligence in one mobile-first hub.
      </p>
      <div class="cmd-metrics">
        <span class="metric-chip">{data.heroCount > 0 ? data.heroCount : 133} Heroes</span>
        <span class="metric-chip">{TOURNAMENT_ENGINE_LIST.length} Engines</span>
        <span class="metric-chip">{data.stats.totalEvents} Events</span>
        {#if data.stats.liveEvents > 0}
          <span class="metric-chip metric-chip--live">{data.stats.liveEvents} Live</span>
        {/if}
      </div>
      <div class="cmd-cta-row">
        <a class="btn btn--primary" href="/counter-pick">Open Counter Lab →</a>
        <a class="btn btn--secondary" href="/draft-master">Draft Room</a>
      </div>
    </div>

    <!-- Desktop Quick Search & Engine Switcher (>= 1024px) -->
    <div class="cmd-desktop-controls">
      <div class="desktop-control-bar">
        <div class="search-wrap">
          <input
            class="search-input"
            type="search"
            placeholder="Quick hero jump (Counter / Stats / Tier)…"
            bind:value={heroQuery}
            autocomplete="off"
            spellcheck="false"
          />
          {#if heroQuery}
            <button
              type="button"
              class="search-clear"
              on:click={() => (heroQuery = "")}
              aria-label="Clear search"
            >
              ✕
            </button>
          {/if}
        </div>
        <label class="engine-select-wrap">
          <span class="sr-only">Meta source engine</span>
          <select class="engine-select" value={$engine} on:change={handleEngineSelect}>
            {#each engineChoices as choice}
              <option value={choice.id} disabled={!choice.selectable}>
                {choice.label}
              </option>
            {/each}
          </select>
        </label>
      </div>

      {#if normalizedHeroQuery}
        <div class="quick-jump-results" role="region" aria-label="Quick hero jump results">
          {#if quickMatchedHeroes.length > 0}
            {#each quickMatchedHeroes as hero (hero.mlid)}
              <div class="quick-hero-row">
                <div class="quick-hero-id">
                  <HeroAvatar name={hero.name} imageKey={hero.imageKey} size={28} />
                  <span>{hero.name}</span>
                </div>
                <div class="quick-hero-links">
                  <a class="qlink qlink--accent" href={`/counter-pick?hero=${hero.mlid}`}>Counter</a>
                  <a class="qlink" href={`/hero-statistics?hero=${hero.mlid}`}>Stats</a>
                  <a class="qlink" href={`/hero-tier?hero=${hero.mlid}`}>Tier</a>
                </div>
              </div>
            {/each}
          {:else}
            <p class="quick-empty">No hero matches "{heroQuery.trim()}".</p>
          {/if}
        </div>
      {/if}
    </div>
  </header>

  <!-- Section 1: Quick Tools Launcher -->
  <section id="tools" class="feed-section">
    <div class="section-head">
      <h2>Core Arena Tools</h2>
      <span class="section-meta">5 modules</span>
    </div>

    <div class="tools-grid">
      {#each tools as tool}
        <a class="tool-card" class:tool-card--featured={tool.featured} href={tool.href}>
          <div class="tool-top">
            <img src={tool.iconSrc} alt="" class="tool-icon" loading="lazy" decoding="async" />
            <span class="tool-tag">{tool.tag}</span>
          </div>
          <strong class="tool-name">{tool.label}</strong>
          <p class="tool-desc">{tool.desc}</p>
          <span class="tool-cta">Open →</span>
        </a>
      {/each}
    </div>
  </section>

  <!-- Section 2: Live Meta Snapshot -->
  <section id="meta" class="feed-section">
    <div class="section-head">
      <div>
        <h2>Live Meta Snapshot</h2>
        <p class="section-sub">
          {snapshot ? snapshot.sourceLabel : sourceLabelForEngine($engine)}
          {#if snapshot && snapshot.totalMatches > 0}
            · {snapshot.totalMatches.toLocaleString("en-US")} matches
          {/if}
        </p>
      </div>
      <a class="section-link" href="/hero-statistics">Full Stats →</a>
    </div>

    {#if metaError}
      <div class="error-banner" role="alert">
        <span>{metaError}</span>
        <button type="button" class="retry-btn" on:click={() => void fetchMetaSnapshot($engine)}>
          Retry
        </button>
      </div>
    {/if}

    {#if metaLoading || !snapshot}
      <div class="skeleton-stack">
        <Skeleton height="64px" />
        <Skeleton height="220px" />
      </div>
    {:else}
      {#if snapshot.risingLeader}
        <div class="rising-banner">
          <a class="rising-hero-link" href={`/hero-statistics?hero=${snapshot.risingLeader.mlid}`}>
            <HeroAvatar
              name={snapshot.risingLeader.name}
              imageKey={snapshot.risingLeader.imageKey}
              size={40}
            />
            <div class="rising-copy">
              <span class="rising-tag">Rising Signal · Pressure {snapshot.risingLeader.pressureScore.toFixed(1)}</span>
              <strong>{snapshot.risingLeader.name}</strong>
              <small>
                WR {snapshot.risingLeader.winRate.toFixed(1)}% · Pick {snapshot.risingLeader.pickRate.toFixed(1)}% · Ban {snapshot.risingLeader.banRate.toFixed(1)}%
              </small>
            </div>
          </a>
          <a class="qlink qlink--accent" href={`/counter-pick?hero=${snapshot.risingLeader.mlid}`}>
            Counter →
          </a>
        </div>
      {/if}

      <!-- Mobile Tabbed Meta Feed (< 1024px) -->
      <div class="meta-mobile-panel">
        <div class="meta-tabs" role="tablist" aria-label="Meta snapshot metrics">
          {#each META_TABS as tab}
            <button
              type="button"
              role="tab"
              aria-selected={activeMetaTab === tab.key}
              class="meta-tab"
              class:active={activeMetaTab === tab.key}
              on:click={() => (activeMetaTab = tab.key)}
            >
              {tab.label}
            </button>
          {/each}
        </div>

        <div class="meta-rows">
          {#each activeMobileRows as row, idx (row.mlid)}
            {@const metricVal = activeMetricValue(row, activeMetaTab)}
            <div class="meta-row">
              <a class="meta-row-main" href={`/hero-statistics?hero=${row.mlid}`}>
                <span class="rank-badge" class:rank-top={idx === 0}>#{idx + 1}</span>
                <HeroAvatar name={row.name} imageKey={row.imageKey} size={36} />
                <div class="meta-row-info">
                  <strong>{row.name}</strong>
                  <div class="mini-track" aria-hidden="true">
                    <div class="mini-fill" style={`width:${Math.min(100, metricVal)}%`}></div>
                  </div>
                </div>
                <span class="meta-row-val">{metricVal.toFixed(1)}%</span>
              </a>
              <a
                class="qlink"
                href={`/counter-pick?hero=${row.mlid}`}
                aria-label={`Counter ${row.name}`}
              >
                Counter
              </a>
            </div>
          {/each}
        </div>
      </div>

      <!-- Desktop 3-Column Meta Cards (>= 1024px) -->
      <div class="meta-desktop-grid">
        {#each [
          { title: "Top Win Rate", rows: snapshot.topWinRate, key: "winRate" as const },
          { title: "Top Pick Rate", rows: snapshot.topPickRate, key: "pickRate" as const },
          { title: "Top Ban Rate", rows: snapshot.topBanRate, key: "banRate" as const }
        ] as group}
          <div class="meta-card">
            <h3>{group.title}</h3>
            <div class="meta-rows">
              {#each group.rows as row, idx (row.mlid)}
                {@const val = row[group.key]}
                <div class="meta-row">
                  <a class="meta-row-main" href={`/hero-statistics?hero=${row.mlid}`}>
                    <span class="rank-badge" class:rank-top={idx === 0}>#{idx + 1}</span>
                    <HeroAvatar name={row.name} imageKey={row.imageKey} size={34} />
                    <div class="meta-row-info">
                      <strong>{row.name}</strong>
                      <div class="mini-track" aria-hidden="true">
                        <div class="mini-fill" style={`width:${Math.min(100, val)}%`}></div>
                      </div>
                    </div>
                    <span class="meta-row-val">{val.toFixed(1)}%</span>
                  </a>
                  <a
                    class="qlink"
                    href={`/counter-pick?hero=${row.mlid}`}
                    aria-label={`Counter ${row.name}`}
                  >
                    Counter
                  </a>
                </div>
              {/each}
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </section>

  <!-- Section 2B: Patch Pulse · 7D Meta Movers -->
  {#if moversLoading || (moversPayload && (moversPayload.rising.length > 0 || moversPayload.banSurge.length > 0 || moversPayload.falling.length > 0))}
    <section id="movers" class="feed-section">
      <div class="section-head">
        <div>
          <h2>Patch Pulse · 7D Movers</h2>
          <p class="section-sub">7-day win rate &amp; ban surges in Mythic Glory+</p>
        </div>
        <a class="section-link" href="/hero-tier">Tier List →</a>
      </div>

      {#if moversLoading && !moversPayload}
        <div class="skeleton-stack">
          <Skeleton height="190px" />
        </div>
      {:else if moversPayload}
        <div class="meta-mobile-panel">
          <div class="meta-tabs" role="tablist" aria-label="7-day meta movers">
            <button
              type="button"
              role="tab"
              aria-selected={activeMoverTab === "rising"}
              class="meta-tab"
              class:active={activeMoverTab === "rising"}
              on:click={() => (activeMoverTab = "rising")}
            >
              Rising ↑
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeMoverTab === "banSurge"}
              class="meta-tab"
              class:active={activeMoverTab === "banSurge"}
              on:click={() => (activeMoverTab = "banSurge")}
            >
              Ban Surge
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeMoverTab === "falling"}
              class="meta-tab"
              class:active={activeMoverTab === "falling"}
              on:click={() => (activeMoverTab = "falling")}
            >
              Falling ↓
            </button>
          </div>

          <div class="meta-rows">
            {#each activeMoverRows as row, idx (row.mlid)}
              <div class="meta-row">
                <a class="meta-row-main" href={`/hero-statistics?hero=${row.mlid}`}>
                  <span class="rank-badge" class:rank-top={idx === 0}>#{idx + 1}</span>
                  <HeroAvatar name={row.name} imageKey={row.imageKey} size={34} />
                  <div class="meta-row-info">
                    <strong>{row.name}</strong>
                    <small class="mover-sub">
                      {#if row.tier}<span class="mover-tier">{row.tier}</span> · {/if}
                      {activeMoverTab === "banSurge" ? `Ban ${row.banRate.toFixed(1)}%` : `WR ${row.winRate.toFixed(1)}%`}
                    </small>
                  </div>
                  <span
                    class="mover-delta"
                    class:is-up={activeMoverTab === "rising"}
                    class:is-ban={activeMoverTab === "banSurge"}
                    class:is-down={activeMoverTab === "falling"}
                  >
                    {moverDeltaText(row, activeMoverTab)}
                  </span>
                </a>
                <a
                  class="qlink"
                  href={`/counter-pick?hero=${row.mlid}`}
                  aria-label={`Counter ${row.name}`}
                >
                  Counter
                </a>
              </div>
            {/each}
          </div>
        </div>

        <div class="meta-desktop-grid">
          {#each [
            { key: "rising" as const, title: "Rising WR (7D)", rows: moversPayload.rising.slice(0, 5) },
            { key: "banSurge" as const, title: "Ban Surge (7D)", rows: moversPayload.banSurge.slice(0, 5) },
            { key: "falling" as const, title: "Falling WR (7D)", rows: moversPayload.falling.slice(0, 5) }
          ] as group}
            <div class="meta-card">
              <h3>{group.title}</h3>
              <div class="meta-rows">
                {#each group.rows as row, idx (row.mlid)}
                  <div class="meta-row">
                    <a class="meta-row-main" href={`/hero-statistics?hero=${row.mlid}`}>
                      <span class="rank-badge" class:rank-top={idx === 0}>#{idx + 1}</span>
                      <HeroAvatar name={row.name} imageKey={row.imageKey} size={32} />
                      <div class="meta-row-info">
                        <strong>{row.name}</strong>
                        <small class="mover-sub">
                          {#if row.tier}<span class="mover-tier">{row.tier}</span> · {/if}
                          {group.key === "banSurge" ? `Ban ${row.banRate.toFixed(1)}%` : `WR ${row.winRate.toFixed(1)}%`}
                        </small>
                      </div>
                      <span
                        class="mover-delta"
                        class:is-up={group.key === "rising"}
                        class:is-ban={group.key === "banSurge"}
                        class:is-down={group.key === "falling"}
                      >
                        {moverDeltaText(row, group.key)}
                      </span>
                    </a>
                    <a
                      class="qlink"
                      href={`/counter-pick?hero=${row.mlid}`}
                      aria-label={`Counter ${row.name}`}
                    >
                      Counter
                    </a>
                  </div>
                {/each}
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </section>
  {/if}

  <!-- Section 3: Pro Match Breakdown Engine -->
  <section id="intel" class="feed-section">
    <div class="section-head">
      <div>
        <h2>Pro Match Breakdown</h2>
        <p class="section-sub">Tournament draft patterns & post-match swap recommendations.</p>
      </div>
    </div>

    <div class="intel-grid">
      {#each tournamentIntelCards as card (card.engineSlug)}
        <article class="intel-card">
          <div class="intel-head">
            <span class="intel-live-pill">{card.status}</span>
            <span class="intel-source">{card.dataSource}</span>
          </div>
          <h3>{card.title}</h3>
          <p class="intel-insight">{card.topInsight}</p>
          <a class="intel-link" href={`/tournament-intelligence/${card.engineSlug}`}>
            Open Breakdown →
          </a>
        </article>
      {/each}
    </div>
  </section>

  <!-- Section 4: Upcoming Tournaments -->
  <section id="events" class="feed-section">
    <div class="section-head">
      <div>
        <h2>Upcoming Tournaments</h2>
        <p class="section-sub">Community & competitive events open for team registration.</p>
      </div>
      <a class="section-link" href="/tournaments">All Events →</a>
    </div>

    {#if data.events.length > 0}
      <div class="events-grid">
        {#each data.events as t (t.id)}
          <article class="event-card">
            <div class="event-top">
              <span class="event-badge">{t.status === "ongoing" ? "Live" : "Upcoming"}</span>
              <span class="event-quota">{quotaLabel(t.totalTeams)}</span>
            </div>
            <h3>{t.name}</h3>
            <p class="event-meta">
              {formatEventDate(t.eventDate)} · {t.format} · {registrationCountdown(t)} (Deadline {formatDeadline(t.registrationDeadline ?? t.eventDate)})
            </p>

            <div class="event-actions">
              {#if t.status !== "ongoing" && t.status !== "completed"}
                {#if waRegisterOpen[t.id]}
                  <div class="wa-register-form">
                    <input
                      class="wa-input"
                      type="text"
                      placeholder="Nama Tim kamu"
                      bind:value={waTeamNames[t.id]}
                      aria-label="Nama Tim"
                      maxlength="60"
                    />
                    <div class="wa-register-btns">
                      <button
                        class="btn btn--primary btn--sm"
                        type="button"
                        disabled={!waTeamNames[t.id]?.trim()}
                        on:click={() => openWaRegister(t, waTeamNames[t.id] ?? "")}
                      >
                        Kirim WhatsApp
                      </button>
                      <button
                        class="btn btn--ghost btn--sm"
                        type="button"
                        on:click={() => toggleWaRegister(t.id)}
                      >
                        Batal
                      </button>
                    </div>
                    {#if waRegisterErrors[t.id]}
                      <p class="wa-error">{waRegisterErrors[t.id]}</p>
                    {/if}
                  </div>
                {:else}
                  <button
                    class="btn btn--primary btn--sm"
                    type="button"
                    on:click={() => toggleWaRegister(t.id)}
                  >
                    Register Now
                  </button>
                {/if}
              {/if}
              <a href={eventDetailHref(t)} class="btn btn--ghost btn--sm">View Details</a>
            </div>
          </article>
        {/each}
      </div>
    {:else}
      <div class="events-empty">
        <img src="/branding/tournaments-menu.png" alt="" class="empty-icon" loading="lazy" />
        <div class="empty-copy">
          <strong>No upcoming registration queue</strong>
          <p>
            {data.stats.totalEvents} tracked events · {data.stats.liveEvents} live now · {data.stats.totalTeamSlots} team slots published.
          </p>
        </div>
        <div class="empty-actions">
          <a href="/tournaments" class="btn btn--primary btn--sm">View Tournaments →</a>
          <a href="#contact" class="btn btn--ghost btn--sm">Contact Admin</a>
        </div>
      </div>
    {/if}
  </section>

  <!-- Section 5: Talk to Tournament Admin -->
  <section id="contact" class="feed-section contact-section">
    <div class="contact-card">
      <div>
        <h2>Talk to Tournament Admin</h2>
        <p class="section-sub">
          Register your squad, ask tournament format questions, or request event setup directly on WhatsApp.
        </p>
      </div>
      <div class="contact-form">
        <input
          class="contact-input"
          type="text"
          placeholder="Your team name or username"
          bind:value={waContactName}
          on:input={() => { waContactError = ""; }}
          maxlength="60"
          aria-label="Team name or username"
        />
        <button
          class="btn btn--primary contact-btn"
          type="button"
          on:click={() => openWaContact(waContactName)}
          disabled={!waContactName.trim()}
        >
          Chat Admin on WhatsApp
        </button>
      </div>
      {#if waContactError}
        <p class="wa-error">{waContactError}</p>
      {/if}
    </div>
  </section>

  {#if showBackToTop}
    <button type="button" class="back-to-top" on:click={scrollToTop} aria-label="Scroll back to top">
      ↑ Top
    </button>
  {/if}
</div>

<style>
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0, 0, 0, 0);
    white-space: nowrap;
    border: 0;
  }

  .home-root {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 18px;
    width: 100%;
    max-width: 100%;
    padding-bottom: 84px;
  }

  /* Sticky Mobile Dock (< 1024px) */
  .mobile-dock {
    position: sticky;
    top: 57px;
    z-index: 30;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    width: 100%;
    max-width: 100%;
    padding: 8px 0 10px;
    background: rgba(2, 7, 18, 0.94);
    backdrop-filter: blur(10px);
    border-bottom: 1px solid rgba(0, 229, 255, 0.2);
  }

  .dock-search-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    width: 100%;
  }

  .search-wrap {
    position: relative;
    flex: 1;
    min-width: 0;
  }

  .search-input {
    width: 100%;
    min-height: 44px;
    border: 1px solid rgba(0, 229, 255, 0.28);
    border-radius: 12px;
    background: var(--p-navy);
    color: var(--p-text);
    padding: 10px 36px 10px 13px;
    font-size: 16px;
    outline: none;
  }

  .search-input::placeholder {
    color: var(--muted);
  }

  .search-input:focus {
    border-color: var(--p-cyan);
    box-shadow: 0 0 0 3px rgba(0, 229, 255, 0.14);
  }

  .search-input::-webkit-search-cancel-button {
    display: none;
  }

  .search-clear {
    position: absolute;
    right: 6px;
    top: 50%;
    transform: translateY(-50%);
    min-width: 34px;
    min-height: 34px;
    border: none;
    background: transparent;
    color: var(--muted);
    font-size: 0.85rem;
    padding: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .engine-select-wrap {
    flex-shrink: 0;
  }

  .engine-select {
    min-height: 44px;
    max-width: 112px;
    border-radius: 11px;
    border: 1px solid rgba(0, 229, 255, 0.3);
    background: var(--p-navy);
    color: var(--p-text);
    font-size: 0.74rem;
    font-weight: 600;
    padding: 6px 8px;
  }

  .quick-jump-results {
    display: grid;
    gap: 6px;
    padding: 8px;
    border-radius: 12px;
    border: 1px solid rgba(0, 229, 255, 0.28);
    background: rgba(6, 23, 46, 0.96);
  }

  .quick-hero-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .quick-hero-id {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    font-size: 0.84rem;
    font-weight: 700;
    color: var(--p-text);
  }

  .quick-hero-id span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .quick-hero-links {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }

  .qlink {
    min-height: 32px;
    padding: 4px 9px;
    border-radius: 8px;
    border: 1px solid rgba(0, 229, 255, 0.26);
    background: rgba(2, 7, 18, 0.72);
    color: #cfe6fb;
    font-size: 0.71rem;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    white-space: nowrap;
  }

  .qlink--accent {
    border-color: var(--p-cyan);
    background: rgba(0, 123, 255, 0.28);
    color: var(--p-ice);
  }

  .quick-empty {
    font-size: 0.78rem;
    color: var(--muted);
    padding: 4px;
  }

  .jump-pills {
    display: flex;
    align-items: center;
    gap: 6px;
    overflow-x: auto;
    min-width: 0;
    width: 100%;
    scrollbar-width: none;
  }

  .jump-pills::-webkit-scrollbar {
    display: none;
  }

  .jump-pill {
    min-height: 36px;
    padding: 5px 11px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.22);
    background: rgba(6, 23, 46, 0.8);
    color: #cde4fa;
    font-size: 0.73rem;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    white-space: nowrap;
    flex-shrink: 0;
  }

  /* Command Header */
  .cmd-header {
    display: grid;
    gap: 14px;
    padding: 14px;
    border-radius: 18px;
    border: 1px solid rgba(0, 229, 255, 0.22);
    background: linear-gradient(155deg, rgba(0, 71, 199, 0.22), rgba(6, 23, 46, 0.88));
  }

  .cmd-desktop-controls {
    display: none;
  }

  .cmd-title {
    font-size: clamp(1.5rem, 4.5vw, 2.25rem);
    font-weight: 800;
    line-height: 1.08;
    color: var(--p-text);
    text-wrap: balance;
    margin-bottom: 6px;
  }

  .cmd-sub {
    font-size: 0.86rem;
    line-height: 1.45;
    color: #b7d7f2;
    max-width: 62ch;
    margin-bottom: 10px;
  }

  .cmd-metrics {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 12px;
  }

  .metric-chip {
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.24);
    background: rgba(2, 7, 18, 0.58);
    color: var(--p-ice);
    font-size: 0.74rem;
    font-weight: 700;
  }

  .metric-chip--live {
    border-color: rgba(74, 222, 128, 0.48);
    background: rgba(6, 50, 25, 0.65);
    color: #86efac;
  }

  .cmd-cta-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* Shared Buttons */
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 44px;
    padding: 9px 16px;
    border-radius: 11px;
    font-size: 0.84rem;
    font-weight: 700;
    white-space: nowrap;
  }

  .btn--sm {
    min-height: 38px;
    padding: 7px 12px;
    font-size: 0.78rem;
  }

  .btn--primary {
    border: 1px solid var(--p-cyan);
    background: linear-gradient(135deg, var(--p-blue), var(--p-royal));
    color: var(--p-text);
  }

  .btn--secondary {
    border: 1px solid rgba(0, 229, 255, 0.34);
    background: rgba(6, 23, 46, 0.9);
    color: var(--p-ice);
  }

  .btn--ghost {
    border: 1px solid rgba(110, 168, 196, 0.34);
    background: rgba(2, 7, 18, 0.6);
    color: #cbe3f8;
  }

  .btn:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  /* Feed Sections */
  .feed-section {
    display: grid;
    gap: 10px;
    min-width: 0;
    scroll-margin-top: 175px;
  }

  .section-head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 10px;
  }

  .section-head h2 {
    font-size: 1.12rem;
    font-weight: 800;
    color: var(--p-text);
    line-height: 1.2;
  }

  .section-sub {
    font-size: 0.78rem;
    color: var(--muted);
    margin-top: 2px;
  }

  .section-meta,
  .section-link {
    font-size: 0.76rem;
    font-weight: 700;
    color: var(--p-ice);
    white-space: nowrap;
    flex-shrink: 0;
  }

  /* Section 1: Tools Launcher */
  .tools-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 9px;
  }

  .tool-card {
    border: 1px solid rgba(0, 229, 255, 0.18);
    border-radius: 15px;
    background: rgba(6, 23, 46, 0.8);
    padding: 12px;
    display: grid;
    gap: 6px;
    align-content: start;
    transition: border-color 150ms ease, background 150ms ease;
  }

  .tool-card--featured {
    grid-column: 1 / -1;
    border-color: rgba(0, 229, 255, 0.42);
    background: rgba(6, 23, 46, 0.94);
  }

  .tool-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .tool-icon {
    width: 26px;
    height: 26px;
    object-fit: contain;
  }

  .tool-tag {
    font-size: 0.66rem;
    font-weight: 700;
    color: var(--p-ice);
    padding: 2px 7px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.24);
    background: rgba(2, 7, 18, 0.6);
    white-space: nowrap;
  }

  .tool-name {
    font-size: 0.94rem;
    color: var(--p-text);
  }

  .tool-desc {
    font-size: 0.75rem;
    line-height: 1.35;
    color: #a9cbe8;
  }

  .tool-cta {
    font-size: 0.74rem;
    font-weight: 700;
    color: var(--p-cyan);
    margin-top: 2px;
  }

  /* Section 2: Live Meta Snapshot */
  .error-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px solid rgba(255, 130, 130, 0.35);
    background: rgba(120, 32, 44, 0.35);
    color: #ffc2c2;
    font-size: 0.8rem;
  }

  .retry-btn {
    min-height: 34px;
    padding: 4px 10px;
    border-radius: 8px;
    border: 1px solid rgba(255, 180, 180, 0.4);
    background: rgba(2, 7, 18, 0.5);
    color: var(--p-text);
    font-size: 0.74rem;
    font-weight: 700;
  }

  .skeleton-stack {
    display: grid;
    gap: 10px;
  }

  .rising-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 14px;
    border: 1px solid rgba(0, 229, 255, 0.34);
    background: rgba(6, 23, 46, 0.9);
    min-width: 0;
  }

  .rising-hero-link {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
    flex: 1;
  }

  .rising-copy {
    display: grid;
    gap: 1px;
    min-width: 0;
  }

  .rising-tag {
    font-size: 0.66rem;
    font-weight: 700;
    color: var(--p-cyan);
  }

  .rising-copy strong {
    font-size: 0.92rem;
    color: var(--p-text);
  }

  .rising-copy small {
    font-size: 0.71rem;
    color: #a7cae8;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .meta-mobile-panel {
    display: grid;
    gap: 9px;
    border: 1px solid rgba(0, 229, 255, 0.18);
    border-radius: 16px;
    background: rgba(6, 23, 46, 0.8);
    padding: 10px;
  }

  .meta-tabs {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 4px;
    padding: 3px;
    border-radius: 11px;
    background: rgba(2, 7, 18, 0.72);
    border: 1px solid rgba(0, 229, 255, 0.18);
  }

  .meta-tab {
    border: none;
    border-radius: 8px;
    background: transparent;
    color: var(--muted);
    min-height: 36px;
    padding: 4px 4px;
    font-size: 0.7rem;
    font-weight: 700;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .meta-tab.active {
    background: rgba(0, 123, 255, 0.28);
    color: var(--p-text);
    box-shadow: inset 0 0 0 1px rgba(0, 229, 255, 0.4);
  }

  .meta-rows {
    display: grid;
    gap: 6px;
  }

  .meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 11px;
    border: 1px solid rgba(0, 229, 255, 0.12);
    background: rgba(2, 7, 18, 0.52);
    min-width: 0;
  }

  .meta-row-main {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }

  .rank-badge {
    font-size: 0.7rem;
    font-weight: 800;
    color: var(--muted);
    min-width: 20px;
    text-align: center;
    flex-shrink: 0;
  }

  .rank-badge.rank-top {
    color: var(--p-cyan);
  }

  .meta-row-info {
    display: grid;
    gap: 4px;
    min-width: 0;
    flex: 1;
  }

  .meta-row-info strong {
    font-size: 0.84rem;
    color: var(--p-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .mini-track {
    width: 100%;
    height: 3px;
    border-radius: 999px;
    background: rgba(110, 168, 196, 0.18);
    overflow: hidden;
  }

  .mini-fill {
    height: 100%;
    border-radius: 999px;
    background: linear-gradient(90deg, var(--p-blue), var(--p-cyan));
  }

  .meta-row-val {
    font-size: 0.8rem;
    font-weight: 800;
    color: var(--p-ice);
    white-space: nowrap;
    flex-shrink: 0;
  }

  .meta-desktop-grid {
    display: none;
  }

  /* Section 3: Pro Match Breakdown */
  .intel-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 9px;
  }

  .intel-card {
    border: 1px solid rgba(0, 229, 255, 0.18);
    border-radius: 15px;
    background: rgba(6, 23, 46, 0.8);
    padding: 12px;
    display: grid;
    gap: 7px;
  }

  .intel-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .intel-live-pill {
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid rgba(74, 222, 128, 0.45);
    background: rgba(6, 50, 25, 0.65);
    color: #86efac;
    font-size: 0.66rem;
    font-weight: 800;
  }

  .intel-source {
    font-size: 0.72rem;
    color: var(--muted);
    font-weight: 600;
  }

  .intel-card h3 {
    font-size: 0.96rem;
    color: var(--p-text);
  }

  .intel-insight {
    font-size: 0.78rem;
    line-height: 1.4;
    color: #b7d7f2;
  }

  .intel-link {
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--p-ice);
    justify-self: start;
    padding-top: 2px;
  }

  /* Section 4: Upcoming Tournaments */
  .events-grid {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 9px;
  }

  .event-card {
    border: 1px solid rgba(0, 229, 255, 0.2);
    border-radius: 15px;
    background: rgba(6, 23, 46, 0.84);
    padding: 13px;
    display: grid;
    gap: 7px;
  }

  .event-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .event-badge {
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.35);
    background: rgba(0, 123, 255, 0.22);
    color: var(--p-ice);
    font-size: 0.68rem;
    font-weight: 700;
  }

  .event-quota {
    font-size: 0.74rem;
    color: var(--muted);
    font-weight: 600;
  }

  .event-card h3 {
    font-size: 0.96rem;
    color: var(--p-text);
  }

  .event-meta {
    font-size: 0.76rem;
    color: #a9cbe8;
    line-height: 1.35;
  }

  .event-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 2px;
  }

  .wa-register-form {
    display: grid;
    gap: 8px;
    width: 100%;
  }

  .wa-input,
  .contact-input {
    width: 100%;
    min-height: 44px;
    border: 1px solid rgba(0, 229, 255, 0.28);
    border-radius: 11px;
    background: rgba(2, 7, 18, 0.78);
    color: var(--p-text);
    padding: 9px 12px;
    font-size: 16px;
    outline: none;
  }

  .wa-input::placeholder,
  .contact-input::placeholder {
    color: var(--muted);
  }

  .wa-register-btns {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  .wa-error {
    color: #ffc2c2;
    font-size: 0.76rem;
  }

  .events-empty {
    border: 1px dashed rgba(0, 229, 255, 0.24);
    border-radius: 15px;
    background: rgba(6, 23, 46, 0.56);
    padding: 16px;
    display: grid;
    gap: 10px;
    justify-items: start;
  }

  .empty-icon {
    width: 28px;
    height: 28px;
    object-fit: contain;
  }

  .empty-copy strong {
    display: block;
    font-size: 0.9rem;
    color: var(--p-text);
    margin-bottom: 2px;
  }

  .empty-copy p {
    font-size: 0.78rem;
    color: #a9cbe8;
  }

  .empty-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* Section 5: Admin WhatsApp Contact */
  .contact-card {
    border: 1px solid rgba(0, 229, 255, 0.22);
    border-radius: 16px;
    background: rgba(6, 23, 46, 0.82);
    padding: 14px;
    display: grid;
    gap: 12px;
  }

  .contact-card h2 {
    font-size: 1.08rem;
    color: var(--p-text);
    margin-bottom: 3px;
  }

  .contact-form {
    display: grid;
    gap: 8px;
  }

  .contact-btn {
    width: 100%;
  }

  .back-to-top {
    position: fixed;
    right: 14px;
    bottom: calc(70px + env(safe-area-inset-bottom));
    z-index: 40;
    min-height: 40px;
    padding: 8px 13px;
    border-radius: 999px;
    border: 1px solid rgba(0, 229, 255, 0.45);
    background: rgba(6, 23, 46, 0.95);
    color: var(--p-ice);
    font-size: 0.76rem;
    font-weight: 700;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
  }

  .mover-sub {
    font-size: 0.67rem;
    color: #9ec8e6;
    display: block;
  }

  .mover-tier {
    color: var(--p-ice);
    font-weight: 800;
  }

  .mover-delta {
    font-size: 0.76rem;
    font-weight: 800;
    padding: 2px 7px;
    border-radius: 999px;
    white-space: nowrap;
  }

  .mover-delta.is-up {
    background: rgba(16, 185, 129, 0.16);
    border: 1px solid rgba(94, 242, 184, 0.35);
    color: #5ef2b8;
  }

  .mover-delta.is-ban {
    background: rgba(245, 158, 11, 0.16);
    border: 1px solid rgba(251, 191, 36, 0.38);
    color: #fde68a;
  }

  .mover-delta.is-down {
    background: rgba(244, 63, 94, 0.16);
    border: 1px solid rgba(251, 113, 133, 0.38);
    color: #fda4af;
  }

  /* Desktop layout (>= 1024px) */
  @media (min-width: 1024px) {
    .home-root {
      gap: 24px;
      padding-bottom: 24px;
    }

    .mobile-dock,
    .back-to-top,
    .meta-mobile-panel {
      display: none;
    }

    .cmd-header {
      grid-template-columns: 1.15fr 0.95fr;
      align-items: start;
      padding: 22px;
      border-radius: 22px;
      gap: 20px;
    }

    .cmd-desktop-controls {
      display: grid;
      gap: 10px;
    }

    .desktop-control-bar {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .search-input {
      font-size: 0.86rem;
      min-height: 42px;
      padding: 8px 34px 8px 12px;
    }

    .engine-select {
      max-width: none;
      min-height: 42px;
      font-size: 0.82rem;
      padding: 7px 12px;
    }

    .feed-section {
      scroll-margin-top: 24px;
    }

    .tools-grid {
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 12px;
    }

    .tool-card--featured {
      grid-column: auto;
    }

    .meta-desktop-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }

    .meta-card {
      border: 1px solid rgba(0, 229, 255, 0.18);
      border-radius: 16px;
      background: rgba(6, 23, 46, 0.8);
      padding: 13px;
      display: grid;
      gap: 10px;
      align-content: start;
    }

    .meta-card h3 {
      font-size: 0.95rem;
      color: var(--p-text);
    }

    .intel-grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }

    .events-grid {
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
    }

    .contact-form {
      grid-template-columns: 1fr auto;
      align-items: center;
    }

    .contact-input {
      font-size: 0.88rem;
      min-height: 42px;
    }

    .contact-btn {
      width: auto;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .tool-card {
      transition: none;
    }
  }
</style>
