<script lang="ts">
  import { browser } from "$app/environment";
  import { goto, preloadData } from "$app/navigation";
  import { page } from "$app/stores";

  type TournamentEvent = {
    id: number;
    slug?: string;
    code: string;
    name: string;
    format: string;
    eventMode?: string;
    playoffFormat?: string;
    regularSeasonFormat?: string;
    totalTeams: number;
    totalRounds: number;
    eventDate: string;
    status: string;
    createdByTelegramUserId: string;
  };

  export let data: {
    events: TournamentEvent[];
  };

  let searchQuery = "";
  let statusFilter: "all" | "ongoing" | "completed" = "all";
  let modeFilter: "all" | "regular_season" | "playoffs" = "all";
  let openingEventId: number | null = null;
  const prefetchedTournamentUrls = new Set<string>();

  const rulebooks = [
    { href: "/tournaments/regular-season-round-robin-rules", label: "Round Robin", badge: "RR" },
    { href: "/tournaments/regular-season-double-round-robin-rules", label: "Double Round Robin", badge: "DRR" },
    { href: "/tournaments/regular-season-five-round-rules", label: "5-Round Season", badge: "5R" },
    { href: "/tournaments/regular-season-custom-round-rules", label: "Custom Round", badge: "CR" },
    { href: "/tournaments/regular-season-swiss-stage-rules", label: "Swiss Stage", badge: "SW" },
    { href: "/tournaments/playoffs-single-elimination-rules", label: "Single Elimination", badge: "SE" },
    { href: "/tournaments/playoffs-double-elimination-rules", label: "Double Elimination", badge: "DE" }
  ];

  $: entrySource = $page.url.searchParams.get("entry");

  function eventDetailHref(event: { id: number; slug?: string }) {
    const baseHref = `/tournaments/${event.slug || event.id}`;
    if (!entrySource) return baseHref;
    return `${baseHref}?entry=${encodeURIComponent(entrySource)}`;
  }

  function formatDate(value: string) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat("en-GB", {
      year: "numeric",
      month: "short",
      day: "2-digit"
    }).format(date);
  }

  function statusTone(status: string) {
    if (status === "ongoing") return "is-ongoing";
    if (status === "completed" || status === "complete") return "is-completed";
    if (status === "opening") return "is-opening";
    return "is-default";
  }

  function statusLabel(status: string) {
    if (status === "ongoing") return "Live";
    if (status === "completed" || status === "complete") return "Completed";
    if (status === "opening") return "Opening";
    return status.charAt(0).toUpperCase() + status.slice(1);
  }

  function formatTournamentFormat(value: string) {
    if (value === "regular_season") return "Regular Season";
    if (value === "double_round_robin") return "Double Round Robin";
    if (value === "round_robin") return "Round Robin";
    if (value === "five_round") return "5 Round";
    if (value === "custom_round") return "Custom Round";
    if (value === "playoffs") return "Playoffs";
    if (value === "single_elimination") return "Single Elimination";
    if (value === "double_elimination") return "Double Elimination";
    if (value === "swiss_stage") return "Swiss Stage";
    return value.replace(/_/g, " ");
  }

  function formatEventLabel(event: {
    eventMode?: string;
    playoffFormat?: string;
    regularSeasonFormat?: string;
    format: string;
  }) {
    const mode = event.eventMode ?? event.format;
    if (mode === "playoffs" && event.playoffFormat) {
      return `Playoffs · ${formatTournamentFormat(event.playoffFormat)}`;
    }
    if (mode === "regular_season" && event.regularSeasonFormat) {
      return `Regular Season · ${formatTournamentFormat(event.regularSeasonFormat)}`;
    }
    return formatTournamentFormat(mode);
  }

  function formatShortLabel(event: {
    eventMode?: string;
    playoffFormat?: string;
    regularSeasonFormat?: string;
    format: string;
  }) {
    const mode = event.eventMode ?? event.format;
    if (mode === "playoffs") {
      if (event.playoffFormat === "single_elimination") return "SE";
      if (event.playoffFormat === "double_elimination") return "DE";
      return "PO";
    }
    if (mode === "regular_season") {
      if (event.regularSeasonFormat === "double_round_robin") return "DRR";
      if (event.regularSeasonFormat === "round_robin") return "RR";
      if (event.regularSeasonFormat === "five_round") return "5R";
      if (event.regularSeasonFormat === "custom_round") return "CR";
      if (event.regularSeasonFormat === "swiss_stage") return "SW";
      return "RS";
    }
    if (mode === "swiss_stage") return "SW";
    if (mode === "single_elimination") return "SE";
    if (mode === "double_elimination") return "DE";
    if (mode === "round_robin") return "RR";
    if (mode === "double_round_robin") return "DRR";
    return mode.replace(/_/g, " ").slice(0, 3).toUpperCase();
  }

  function eventTimestamp(value: string) {
    const ts = new Date(value).getTime();
    return Number.isNaN(ts) ? 0 : ts;
  }

  $: ongoingCount = data.events.filter((e) => e.status === "ongoing").length;
  $: completedCount = data.events.filter((e) => e.status === "completed" || e.status === "complete").length;

  $: normalizedQuery = searchQuery.trim().toLowerCase();
  $: filteredEvents = data.events
    .filter((event) => {
      const matchesStatus =
        statusFilter === "all" ||
        (statusFilter === "completed"
          ? event.status === "completed" || event.status === "complete"
          : event.status === statusFilter);
      const matchesMode = modeFilter === "all" || (event.eventMode ?? event.format) === modeFilter;
      const haystack = `${event.name} ${event.code} ${formatEventLabel(event)}`.toLowerCase();
      const matchesQuery = !normalizedQuery || haystack.includes(normalizedQuery);
      return matchesStatus && matchesMode && matchesQuery;
    })
    .slice()
    .sort((a, b) => {
      const aLive = a.status === "ongoing" ? 0 : 1;
      const bLive = b.status === "ongoing" ? 0 : 1;
      if (aLive !== bLive) return aLive - bLive;
      return eventTimestamp(b.eventDate) - eventTimestamp(a.eventDate);
    });

  $: liveEvents = filteredEvents.filter((e) => e.status === "ongoing");
  $: finishedEvents = filteredEvents.filter((e) => e.status !== "ongoing");
  $: showStatusSections = liveEvents.length > 0 && finishedEvents.length > 0;

  function resetFilters() {
    searchQuery = "";
    statusFilter = "all";
    modeFilter = "all";
  }

  async function openTournament(event: { id: number; slug?: string }) {
    if (openingEventId !== null) return;
    openingEventId = event.id;

    try {
      await goto(eventDetailHref(event));
    } catch {
      openingEventId = null;
    }
  }

  function prefetchOnVisible(node: HTMLAnchorElement) {
    if (!browser || typeof IntersectionObserver === "undefined") {
      return {};
    }

    const href = node.getAttribute("href");
    if (!href || prefetchedTournamentUrls.has(href)) {
      return {};
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const [entry] = entries;
        if (!entry?.isIntersecting || prefetchedTournamentUrls.has(href)) {
          return;
        }

        prefetchedTournamentUrls.add(href);
        void preloadData(href);
        observer.disconnect();
      },
      {
        rootMargin: "220px 0px"
      }
    );

    observer.observe(node);

    return {
      destroy() {
        observer.disconnect();
      }
    };
  }
</script>

<section class="tournament-page">
  <header class="page-head">
    <div class="head-top">
      <div class="head-copy">
        <h1 class="page-title">Tournaments</h1>
        <p class="page-subtitle">Live brackets, standings & match schedules</p>
      </div>
      {#if ongoingCount > 0 || completedCount > 0}
        <div class="head-counts">
          {#if ongoingCount > 0}
            <span class="count-pill is-live">
              <span class="live-dot" aria-hidden="true"></span>
              {ongoingCount} Live
            </span>
          {/if}
          {#if completedCount > 0}
            <span class="count-pill">{completedCount} Completed</span>
          {/if}
        </div>
      {/if}
    </div>
  </header>

  {#if data.events.length === 0}
    <section class="empty-panel">
      <p class="empty-copy">No tournaments available yet.</p>
      <p class="empty-hint">Events will appear here once a league or bracket goes live.</p>
    </section>
  {:else}
    <div class="mobile-dock">
      <div class="search-row">
        <label class="search-wrap" aria-label="Search tournaments">
          <svg class="search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            class="search-input"
            type="search"
            bind:value={searchQuery}
            placeholder="Search tournament or code..."
          />
        </label>
        {#if searchQuery}
          <button type="button" class="clear-btn" aria-label="Clear search" on:click={() => (searchQuery = "")}>
            ✕
          </button>
        {/if}
      </div>

      <div class="filter-strip" role="group" aria-label="Filter tournaments">
        <button
          type="button"
          class="filter-pill"
          class:is-active={statusFilter === "all"}
          on:click={() => (statusFilter = "all")}
        >
          All
        </button>
        <button
          type="button"
          class="filter-pill"
          class:is-active={statusFilter === "ongoing"}
          on:click={() => (statusFilter = "ongoing")}
        >
          Ongoing
        </button>
        <button
          type="button"
          class="filter-pill"
          class:is-active={statusFilter === "completed"}
          on:click={() => (statusFilter = "completed")}
        >
          Completed
        </button>

        <span class="strip-divider" aria-hidden="true"></span>

        <button
          type="button"
          class="filter-pill"
          class:is-active={modeFilter === "all"}
          on:click={() => (modeFilter = "all")}
        >
          All Modes
        </button>
        <button
          type="button"
          class="filter-pill"
          class:is-active={modeFilter === "regular_season"}
          on:click={() => (modeFilter = "regular_season")}
        >
          Regular Season
        </button>
        <button
          type="button"
          class="filter-pill"
          class:is-active={modeFilter === "playoffs"}
          on:click={() => (modeFilter = "playoffs")}
        >
          Playoffs
        </button>
      </div>
    </div>

    {#if filteredEvents.length === 0}
      <section class="empty-panel">
        <p class="empty-copy">No matching tournaments found.</p>
        <p class="empty-hint">Try clearing your search or switching status filters.</p>
        <button type="button" class="reset-btn" on:click={resetFilters}>Reset Filters</button>
      </section>
    {:else}
      <div class="feed-sections">
        {#if showStatusSections}
          <div class="section-group">
            <div class="section-bar">
              <h2 class="section-heading">Live Now</h2>
              <span class="section-badge">{liveEvents.length}</span>
            </div>
            <div class="card-feed">
              {#each liveEvents as event (event.id)}
                <a
                  class="event-card"
                  class:is-loading={openingEventId === event.id}
                  href={eventDetailHref(event)}
                  data-sveltekit-preload-data="tap"
                  use:prefetchOnVisible
                  aria-busy={openingEventId === event.id}
                  on:click|preventDefault={() => openTournament(event)}
                >
                  <div class="card-top">
                    <div class="card-badges">
                      <span class={`status-pill ${statusTone(event.status)}`}>
                        {#if event.status === "ongoing"}
                          <span class="live-dot" aria-hidden="true"></span>
                        {/if}
                        {statusLabel(event.status)}
                      </span>
                      <span class="format-badge">{formatShortLabel(event)}</span>
                    </div>
                    <span class="event-date">{formatDate(event.eventDate)}</span>
                  </div>

                  <h3 class="event-title">{event.name}</h3>

                  <div class="event-chips">
                    <span class="meta-chip">{event.totalTeams} Teams</span>
                    <span class="meta-chip">{event.totalRounds} Rounds</span>
                    <span class="meta-chip is-muted">{formatEventLabel(event)}</span>
                  </div>

                  <div class="card-cta">
                    <span>{openingEventId === event.id ? "Opening..." : "Open Standings & Schedule"}</span>
                    <span aria-hidden="true">→</span>
                  </div>
                </a>
              {/each}
            </div>
          </div>

          <div class="section-group">
            <div class="section-bar">
              <h2 class="section-heading">Completed</h2>
              <span class="section-badge">{finishedEvents.length}</span>
            </div>
            <div class="card-feed">
              {#each finishedEvents as event (event.id)}
                <a
                  class="event-card"
                  class:is-loading={openingEventId === event.id}
                  href={eventDetailHref(event)}
                  data-sveltekit-preload-data="tap"
                  use:prefetchOnVisible
                  aria-busy={openingEventId === event.id}
                  on:click|preventDefault={() => openTournament(event)}
                >
                  <div class="card-top">
                    <div class="card-badges">
                      <span class={`status-pill ${statusTone(event.status)}`}>
                        {statusLabel(event.status)}
                      </span>
                      <span class="format-badge">{formatShortLabel(event)}</span>
                    </div>
                    <span class="event-date">{formatDate(event.eventDate)}</span>
                  </div>

                  <h3 class="event-title">{event.name}</h3>

                  <div class="event-chips">
                    <span class="meta-chip">{event.totalTeams} Teams</span>
                    <span class="meta-chip">{event.totalRounds} Rounds</span>
                    <span class="meta-chip is-muted">{formatEventLabel(event)}</span>
                  </div>

                  <div class="card-cta">
                    <span>{openingEventId === event.id ? "Opening..." : "Open Standings & Schedule"}</span>
                    <span aria-hidden="true">→</span>
                  </div>
                </a>
              {/each}
            </div>
          </div>
        {:else}
          <div class="card-feed">
            {#each filteredEvents as event (event.id)}
              <a
                class="event-card"
                class:is-loading={openingEventId === event.id}
                href={eventDetailHref(event)}
                data-sveltekit-preload-data="tap"
                use:prefetchOnVisible
                aria-busy={openingEventId === event.id}
                on:click|preventDefault={() => openTournament(event)}
              >
                <div class="card-top">
                  <div class="card-badges">
                    <span class={`status-pill ${statusTone(event.status)}`}>
                      {#if event.status === "ongoing"}
                        <span class="live-dot" aria-hidden="true"></span>
                      {/if}
                      {statusLabel(event.status)}
                    </span>
                    <span class="format-badge">{formatShortLabel(event)}</span>
                  </div>
                  <span class="event-date">{formatDate(event.eventDate)}</span>
                </div>

                <h3 class="event-title">{event.name}</h3>

                <div class="event-chips">
                  <span class="meta-chip">{event.totalTeams} Teams</span>
                  <span class="meta-chip">{event.totalRounds} Rounds</span>
                  <span class="meta-chip is-muted">{formatEventLabel(event)}</span>
                </div>

                <div class="card-cta">
                  <span>{openingEventId === event.id ? "Opening..." : "Open Standings & Schedule"}</span>
                  <span aria-hidden="true">→</span>
                </div>
              </a>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
  {/if}

  <footer class="guides-footer">
    <a class="tutorial-card" href="/tournaments/tutorial">
      <div class="tutorial-copy">
        <strong>Bot Setup Tutorial</strong>
        <span>Run your own MLBB tournament directly from Telegram</span>
      </div>
      <span class="tutorial-arrow" aria-hidden="true">→</span>
    </a>

    <details class="rules-drawer">
      <summary class="rules-summary">
        <span>Format Rulebooks ({rulebooks.length})</span>
        <span class="rules-chevron" aria-hidden="true">▾</span>
      </summary>
      <div class="rules-list">
        {#each rulebooks as rule}
          <a class="rule-link" href={rule.href}>
            <span class="rule-badge">{rule.badge}</span>
            <span class="rule-name">{rule.label}</span>
            <span class="rule-go" aria-hidden="true">→</span>
          </a>
        {/each}
      </div>
    </details>
  </footer>
</section>

<style>
  .tournament-page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
    width: 100%;
    max-width: 100%;
  }

  .page-head {
    display: grid;
    gap: 6px;
  }

  .head-top {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    justify-content: space-between;
    gap: 10px;
  }

  .head-copy {
    display: grid;
    gap: 4px;
  }

  .page-title {
    margin: 0;
    font-size: clamp(1.5rem, 4vw, 2rem);
    font-weight: 800;
    letter-spacing: -0.02em;
    color: var(--p-text, #f4f8ff);
  }

  .page-subtitle {
    margin: 0;
    color: var(--muted, #6ea8c4);
    font-size: 0.92rem;
    line-height: 1.4;
  }

  .head-counts {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .count-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
    border-radius: 999px;
    border: 1px solid rgba(90, 247, 255, 0.2);
    background: rgba(6, 23, 46, 0.85);
    color: var(--p-text, #f4f8ff);
    font-size: 0.78rem;
    font-weight: 600;
  }

  .count-pill.is-live {
    border-color: rgba(0, 229, 255, 0.35);
    color: var(--p-ice, #5af7ff);
  }

  .live-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #22d3ee;
    flex-shrink: 0;
  }

  .mobile-dock {
    position: sticky;
    top: 57px;
    z-index: 30;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
    width: 100%;
    max-width: 100%;
    padding: 10px 12px;
    border-radius: 16px;
    border: 1px solid rgba(90, 247, 255, 0.18);
    background: rgba(2, 7, 18, 0.9);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
  }

  @media (min-width: 960px) {
    .mobile-dock {
      top: 12px;
    }
  }

  .search-row {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    width: 100%;
  }

  .search-wrap {
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 0 12px;
    border-radius: 12px;
    border: 1px solid rgba(90, 247, 255, 0.2);
    background: rgba(6, 23, 46, 0.8);
    color: var(--muted, #6ea8c4);
  }

  .search-wrap:focus-within {
    border-color: var(--p-cyan, #00e5ff);
  }

  .search-icon {
    flex-shrink: 0;
    opacity: 0.85;
  }

  .search-input {
    width: 100%;
    min-width: 0;
    border: 0;
    background: transparent;
    color: var(--p-text, #f4f8ff);
    font-size: 16px;
    line-height: 1.3;
    outline: none;
  }

  .search-input::placeholder {
    color: var(--muted, #6ea8c4);
    opacity: 0.85;
  }

  .clear-btn {
    flex-shrink: 0;
    min-width: 44px;
    min-height: 44px;
    border-radius: 12px;
    border: 1px solid rgba(90, 247, 255, 0.2);
    background: rgba(6, 23, 46, 0.85);
    color: var(--p-text, #f4f8ff);
    font-size: 0.95rem;
    cursor: pointer;
  }

  .filter-strip {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    width: 100%;
    overflow-x: auto;
    scrollbar-width: none;
    padding-bottom: 2px;
  }

  .filter-strip::-webkit-scrollbar {
    display: none;
  }

  .filter-pill {
    flex-shrink: 0;
    min-height: 36px;
    padding: 0 12px;
    border-radius: 999px;
    border: 1px solid rgba(90, 247, 255, 0.16);
    background: rgba(6, 23, 46, 0.68);
    color: var(--muted, #6ea8c4);
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
  }

  .filter-pill.is-active {
    background: rgba(0, 123, 255, 0.26);
    border-color: var(--p-cyan, #00e5ff);
    color: var(--p-text, #f4f8ff);
  }

  .strip-divider {
    flex-shrink: 0;
    width: 1px;
    height: 18px;
    background: rgba(90, 247, 255, 0.2);
    margin: 0 2px;
  }

  .feed-sections {
    display: grid;
    gap: 18px;
  }

  .section-group {
    display: grid;
    gap: 10px;
  }

  .section-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 0 2px;
  }

  .section-heading {
    margin: 0;
    font-size: 0.95rem;
    font-weight: 700;
    color: var(--p-ice, #5af7ff);
  }

  .section-badge {
    font-size: 0.78rem;
    font-weight: 700;
    color: var(--muted, #6ea8c4);
    padding: 2px 9px;
    border-radius: 999px;
    border: 1px solid rgba(90, 247, 255, 0.16);
    background: rgba(6, 23, 46, 0.65);
  }

  .card-feed {
    display: grid;
    gap: 12px;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr));
  }

  .event-card {
    display: grid;
    gap: 12px;
    padding: 16px;
    border-radius: 16px;
    border: 1px solid rgba(90, 247, 255, 0.16);
    background: rgba(6, 23, 46, 0.72);
    text-decoration: none;
    color: var(--p-text, #f4f8ff);
    transition: border-color 150ms ease, background-color 150ms ease, transform 150ms ease;
  }

  .event-card:hover {
    border-color: rgba(0, 229, 255, 0.48);
    background: rgba(6, 23, 46, 0.92);
    transform: translateY(-1px);
  }

  .event-card.is-loading {
    opacity: 0.72;
  }

  .card-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .card-badges {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 0.75rem;
    font-weight: 700;
    border: 1px solid rgba(90, 247, 255, 0.22);
    background: rgba(2, 7, 18, 0.7);
    color: var(--muted, #6ea8c4);
  }

  .status-pill.is-ongoing {
    border-color: rgba(0, 229, 255, 0.45);
    background: rgba(0, 123, 255, 0.2);
    color: var(--p-ice, #5af7ff);
  }

  .status-pill.is-completed {
    color: #9dc5da;
  }

  .status-pill.is-opening {
    border-color: rgba(90, 247, 255, 0.35);
    color: var(--p-text, #f4f8ff);
  }

  .format-badge {
    padding: 4px 8px;
    border-radius: 8px;
    border: 1px solid rgba(90, 247, 255, 0.16);
    background: rgba(2, 7, 18, 0.65);
    color: var(--p-text, #f4f8ff);
    font-size: 0.74rem;
    font-weight: 700;
    letter-spacing: 0.02em;
  }

  .event-date {
    font-size: 0.8rem;
    color: var(--muted, #6ea8c4);
    white-space: nowrap;
  }

  .event-title {
    margin: 0;
    font-size: 1.15rem;
    font-weight: 700;
    line-height: 1.3;
    color: var(--p-text, #f4f8ff);
  }

  .event-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .meta-chip {
    padding: 4px 9px;
    border-radius: 8px;
    background: rgba(2, 7, 18, 0.6);
    border: 1px solid rgba(90, 247, 255, 0.12);
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--p-text, #f4f8ff);
  }

  .meta-chip.is-muted {
    color: var(--muted, #6ea8c4);
  }

  .card-cta {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 10px;
    border-top: 1px solid rgba(90, 247, 255, 0.12);
    font-size: 0.86rem;
    font-weight: 700;
    color: var(--p-ice, #5af7ff);
  }

  .empty-panel {
    display: grid;
    justify-items: start;
    gap: 8px;
    padding: 20px 16px;
    border-radius: 16px;
    border: 1px solid rgba(90, 247, 255, 0.16);
    background: rgba(6, 23, 46, 0.65);
  }

  .empty-copy {
    margin: 0;
    font-weight: 700;
    color: var(--p-text, #f4f8ff);
  }

  .empty-hint {
    margin: 0;
    font-size: 0.88rem;
    color: var(--muted, #6ea8c4);
  }

  .reset-btn {
    min-height: 44px;
    padding: 0 16px;
    border-radius: 10px;
    border: 1px solid var(--p-cyan, #00e5ff);
    background: rgba(0, 123, 255, 0.25);
    color: var(--p-text, #f4f8ff);
    font-weight: 700;
    cursor: pointer;
  }

  .guides-footer {
    display: grid;
    gap: 10px;
    margin-top: 4px;
  }

  .tutorial-card {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 56px;
    padding: 12px 16px;
    border-radius: 14px;
    border: 1px solid rgba(90, 247, 255, 0.18);
    background: rgba(6, 23, 46, 0.68);
    color: var(--p-text, #f4f8ff);
    text-decoration: none;
    transition: border-color 140ms ease, background-color 140ms ease;
  }

  .tutorial-card:hover {
    border-color: rgba(0, 229, 255, 0.45);
    background: rgba(6, 23, 46, 0.9);
  }

  .tutorial-copy {
    display: grid;
    gap: 2px;
  }

  .tutorial-copy strong {
    font-size: 0.94rem;
    color: var(--p-ice, #5af7ff);
  }

  .tutorial-copy span {
    font-size: 0.82rem;
    color: var(--muted, #6ea8c4);
  }

  .tutorial-arrow {
    font-size: 1.05rem;
    color: var(--p-ice, #5af7ff);
    flex-shrink: 0;
  }

  .rules-drawer {
    border-radius: 14px;
    border: 1px solid rgba(90, 247, 255, 0.14);
    background: rgba(6, 23, 46, 0.56);
    overflow: hidden;
  }

  .rules-summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 48px;
    padding: 0 16px;
    color: var(--p-text, #f4f8ff);
    font-size: 0.9rem;
    font-weight: 700;
    cursor: pointer;
    list-style: none;
  }

  .rules-summary::-webkit-details-marker {
    display: none;
  }

  .rules-drawer[open] .rules-chevron {
    transform: rotate(180deg);
  }

  .rules-chevron {
    color: var(--muted, #6ea8c4);
    transition: transform 150ms ease;
  }

  .rules-list {
    display: grid;
    gap: 6px;
    padding: 0 12px 12px;
  }

  .rule-link {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 44px;
    padding: 0 12px;
    border-radius: 10px;
    border: 1px solid rgba(90, 247, 255, 0.12);
    background: rgba(2, 7, 18, 0.55);
    color: var(--p-text, #f4f8ff);
    text-decoration: none;
    font-size: 0.86rem;
    font-weight: 600;
  }

  .rule-link:hover {
    border-color: rgba(0, 229, 255, 0.38);
  }

  .rule-badge {
    min-width: 34px;
    text-align: center;
    padding: 3px 6px;
    border-radius: 6px;
    background: rgba(0, 123, 255, 0.22);
    color: var(--p-ice, #5af7ff);
    font-size: 0.72rem;
    font-weight: 700;
  }

  .rule-name {
    flex: 1 1 auto;
  }

  .rule-go {
    color: var(--muted, #6ea8c4);
  }

  @media (prefers-reduced-motion: reduce) {
    .filter-pill,
    .event-card,
    .tutorial-card,
    .rules-chevron {
      transition: none;
    }

    .event-card:hover {
      transform: none;
    }
  }
</style>
