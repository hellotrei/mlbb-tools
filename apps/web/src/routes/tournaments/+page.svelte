<script lang="ts">
  import { onMount } from "svelte";
  import type { GameDraftEvaluation, TeamScoutingDossier } from "@mlbb/shared";
  import { HeroAvatar, Skeleton } from "@mlbb/ui";
  import { apiUrl } from "$lib/api";
  import { t } from "$lib/i18n";
  import { normalizeRateToPercent } from "$lib/i18n/matchup-tips";
  import { openHeroSheet } from "$lib/stores/hero-sheet";
  import { compositionsByEngine, ensureMetaCompositions } from "$lib/stores/meta-compositions";
  import { fetchStatsData } from "$lib/tournament-engines";
  import MetaDraftCard from "$lib/components/MetaDraftCard.svelte";
  import TeamScoutingDossierPanel from "$lib/components/TeamScoutingDossier.svelte";

  type HeroLite = {
    mlid: number;
    name: string;
    imageKey: string;
  };

  type TournamentEvent = {
    id: number;
    slug?: string;
    code: string;
    name: string;
    format: string;
    eventMode?: string;
    totalTeams: number;
    eventDate: string;
    status: string;
  };

  type ProMatchItem = {
    matchId: number;
    scoreline: string;
    roundLabel?: string | null;
    winnerTeam: { name: string } | null;
    loserTeam: { name: string } | null;
    draftEvalSummary?: GameDraftEvaluation | null;
    gameDetails?: Array<{
      gameNumber: number;
      mvp?: string | null;
      winnerSide: "blue" | "red";
      winnerTeamName: string;
      bluePicks: Array<{ mlid: number; heroName: string }>;
      redPicks: Array<{ mlid: number; heroName: string }>;
      draftEval?: GameDraftEvaluation | null;
    }>;
  };

  type ContestedHero = {
    mlid: number;
    name: string;
    imageKey: string;
    presence: number;
    banRate: number;
    pickRate: number;
  };

  export let data: {
    events: TournamentEvent[];
    heroes?: HeroLite[];
  };

  const PRO_LEAGUES = [
    { slug: "mct-2026", engineKey: "mct_2026", label: "MCT SEA 2026" },
    { slug: "mpl-id-s18", engineKey: "mpl_id_s18", label: "MPL ID S18" },
    { slug: "mpl-ph-s18", engineKey: "mpl_ph_s18", label: "MPL PH S18" }
  ] as const;

  const TEAM_LOCAL_KEY: Record<string, string> = {
    onic: "onic_esports",
    "onic esports": "onic_esports",
    "onic ph": "onic_esports",
    "team liquid id": "team_liquid_id",
    "team liquid ph": "team_liquid_ph",
    evos: "evos",
    "evos legends": "evos",
    rrq: "rex_regum_qeon",
    "rrq hoshi": "rex_regum_qeon",
    bigetron: "bigetron",
    "alter ego": "alter_ego",
    "geek fam": "geek_fam",
    "geek fam id": "geek_fam",
    "dewa united": "dewa_united",
    "natus vincere": "natus_vincere",
    navi: "natus_vincere",
    "team falcons ph": "team_falcons_ph",
    "aurora gaming": "aurora_gaming",
    "aurora gaming ph": "aurora_gaming",
    "twisted minds ph": "twisted_minds",
    "ap bren": "ap_bren",
    "omega esports": "omega_esports_ph",
    "tnc pro team": "tnc_pro_team",
    "falcon esports": "falcon_esports",
    "saigon phantom": "saigon_phantom",
    "bacon time": "bacon_time",
    "bigetron academy": "bigetron_academy",
    "srg academy": "srg_academy"
  };

  const RULEBOOKS = [
    { href: "/tournaments/regular-season-round-robin-rules", label: "Round Robin", badge: "RR" },
    { href: "/tournaments/regular-season-double-round-robin-rules", label: "Double Round Robin", badge: "DRR" },
    { href: "/tournaments/regular-season-swiss-stage-rules", label: "Swiss Stage", badge: "SW" },
    { href: "/tournaments/playoffs-single-elimination-rules", label: "Single Elimination", badge: "SE" },
    { href: "/tournaments/playoffs-double-elimination-rules", label: "Double Elimination", badge: "DE" }
  ];

  const ADMIN_WA_DIGITS = ((import.meta.env.PUBLIC_ADMIN_WA as string) ?? "").replace(/\D/g, "");

  let activeTab: "pro" | "events" = "pro";
  let selectedLeague: (typeof PRO_LEAGUES)[number] = PRO_LEAGUES[1]; // Default MPL ID S18
  let proLoading = false;
  let proMatches: ProMatchItem[] = [];
  let contested: ContestedHero[] = [];
  let scoutingTeams: TeamScoutingDossier[] = [];
  let eventSearch = "";
  let rulesOpen = false;
  let waTeamName = "";
  let waError = "";

  const leagueCache = new Map<string, { matches: ProMatchItem[]; contested: ContestedHero[]; scouting: TeamScoutingDossier[] }>();

  $: heroByMlid = new Map((data.heroes ?? []).map((h) => [h.mlid, h]));
  $: leagueComps = ($compositionsByEngine[selectedLeague.slug] ?? []).slice(0, 2);

  $: filteredEvents = data.events.filter((e) => {
    const q = eventSearch.trim().toLowerCase();
    if (!q) return true;
    return `${e.name} ${e.code} ${e.format}`.toLowerCase().includes(q);
  });

  function logoOf(name: string): string {
    const key = TEAM_LOCAL_KEY[name.trim().toLowerCase()];
    return key ? `/teams/${key}.png` : "/branding/draft-arena-mark.png";
  }

  function handleLogoErr(e: Event) {
    const img = e.currentTarget as HTMLImageElement;
    if (!img.src.includes("draft-arena-mark.png")) img.src = "/branding/draft-arena-mark.png";
  }

  async function loadLeague(league: (typeof PRO_LEAGUES)[number]) {
    void ensureMetaCompositions(league.slug, 5);
    const cached = leagueCache.get(league.slug);
    if (cached) {
      proMatches = cached.matches;
      contested = cached.contested;
      scoutingTeams = cached.scouting;
      return;
    }

    proLoading = true;
    try {
      const [pmRes, statsRes, scoutRes] = await Promise.all([
        fetch(apiUrl(`/draft/${league.slug}/postmatch-intelligence`)).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetchStatsData(league.engineKey),
        fetch(apiUrl(`/draft/${league.slug}/scouting`)).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      ]);

      const matches = ((pmRes?.items ?? []) as ProMatchItem[]).slice(0, 8);
      const scouting = ((scoutRes?.teams ?? []) as TeamScoutingDossier[]).slice(0, 12);
      const topContested: ContestedHero[] = (statsRes?.items ?? [])
        .map((raw) => {
          const mlid = Number(raw.mlid);
          const hero = heroByMlid.get(mlid);
          if (!hero) return null;
          const banRate = normalizeRateToPercent(raw.banRate, league.engineKey);
          const pickRate = normalizeRateToPercent(raw.pickRate, league.engineKey);
          return {
            mlid,
            name: hero.name,
            imageKey: hero.imageKey,
            banRate,
            pickRate,
            presence: Math.min(100, banRate + pickRate)
          };
        })
        .filter((x): x is ContestedHero => Boolean(x))
        .sort((a, b) => b.presence - a.presence)
        .slice(0, 8);

      leagueCache.set(league.slug, { matches, contested: topContested, scouting });
      proMatches = matches;
      contested = topContested;
      scoutingTeams = scouting;
    } finally {
      proLoading = false;
    }
  }

  onMount(() => {
    void loadLeague(selectedLeague);
  });

  function selectLeague(l: (typeof PRO_LEAGUES)[number]) {
    selectedLeague = l;
    void loadLeague(l);
  }

  function simulateDraftHref(m: ProMatchItem): string {
    const g = m.gameDetails?.[0];
    if (!g) return `/draft-master?eng=${selectedLeague.engineKey}`;
    const ally = (g.winnerSide === "blue" ? g.bluePicks : g.redPicks).map((p) => p.mlid).join(",");
    const enemy = (g.winnerSide === "blue" ? g.redPicks : g.bluePicks).map((p) => p.mlid).join(",");
    return `/draft-master?eng=${selectedLeague.engineKey}&side=first&a=${ally}&e=${enemy}`;
  }

  function openWa() {
    waError = "";
    if (!ADMIN_WA_DIGITS) {
      waError = $t.tournaments.waUnavailable;
      return;
    }
    const text = `Halo Admin DraftArenaX, saya ingin info/daftar turnamen.\nTim / Player: *${waTeamName.trim() || "-"}*`;
    window.open(`https://wa.me/${ADMIN_WA_DIGITS}?text=${encodeURIComponent(text)}`, "_blank");
  }
</script>

<svelte:head>
  <title>{$t.tournaments.title} — DraftArenaX</title>
</svelte:head>

<section class="tourn-page">
  <div class="sticky-dock">
    <div class="tab-bar" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "pro"}
        class="seg"
        class:active={activeTab === "pro"}
        on:click={() => (activeTab = "pro")}
      >
        {$t.tournaments.tabPro}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "events"}
        class="seg"
        class:active={activeTab === "events"}
        on:click={() => (activeTab = "events")}
      >
        {$t.tournaments.tabEvents}
      </button>
    </div>

    {#if activeTab === "pro"}
      <div class="league-pills">
        {#each PRO_LEAGUES as l (l.slug)}
          <button
            type="button"
            class="l-pill"
            class:active={selectedLeague.slug === l.slug}
            on:click={() => selectLeague(l)}
          >
            {l.label}
          </button>
        {/each}
      </div>
    {/if}
  </div>

  {#if activeTab === "pro"}
    {#if proLoading && proMatches.length === 0 && contested.length === 0}
      <div class="skel-stack">
        <Skeleton height="120px" />
        <Skeleton height="168px" />
        <Skeleton height="168px" />
      </div>
    {:else}
      <!-- Most Contested Carousel -->
      {#if contested.length > 0}
        <section class="block">
          <div class="block-head">
            <h2>{$t.tournaments.contestedTitle}</h2>
            <span>{$t.tournaments.contestedSub}</span>
          </div>

          <div class="contested-rail">
            {#each contested as h (h.mlid)}
              <button
                type="button"
                class="c-tile"
                on:click={() => openHeroSheet(h.mlid, "stats")}
              >
                <div class="c-img">
                  <HeroAvatar name={h.name} imageKey={h.imageKey} size={50} />
                  <span class="c-pct">{h.presence.toFixed(0)}%</span>
                </div>
                <strong>{h.name}</strong>
                <span class="c-sub">B {h.banRate.toFixed(0)}% · P {h.pickRate.toFixed(0)}%</span>
              </button>
            {/each}
          </div>
        </section>
      {/if}

      <!-- Opponent Scouting Dossier (Phase 3) -->
      {#if scoutingTeams.length > 0}
        <TeamScoutingDossierPanel
          teams={scoutingTeams}
          engineKey={selectedLeague.engineKey}
          {heroByMlid}
          {logoOf}
          {handleLogoErr}
        />
      {/if}

      <!-- Pro Meta Drafts Preview -->
      {#if leagueComps.length > 0}
        <section class="block">
          <div class="block-head">
            <h2>{$t.tournaments.proCompsTitle}</h2>
            <a class="head-link" href="/draft-master?tab=comps">{$t.home.seeTop5} →</a>
          </div>
          <div class="comps-stack">
            {#each leagueComps as comp (comp.id)}
              <MetaDraftCard {comp} engineOverride={selectedLeague.engineKey} featured={comp.rank === 1} />
            {/each}
          </div>
        </section>
      {/if}

      <!-- Pro Match Draft Cards -->
      <section class="block">
        <div class="block-head">
          <h2>{$t.tournaments.matchesTitle}</h2>
          <a class="head-link" href={`/tournament-intelligence/${selectedLeague.slug}`}>
            {$t.common.viewAll} →
          </a>
        </div>

        {#if proMatches.length === 0}
          <div class="empty-box">{$t.tournaments.proEmpty}</div>
        {:else}
          <div class="match-list">
            {#each proMatches as m (m.matchId)}
              {@const g1 = m.gameDetails?.[0]}
              {@const winPicks = g1 ? (g1.winnerSide === "blue" ? g1.bluePicks : g1.redPicks) : []}
              {@const dEval = m.draftEvalSummary ?? g1?.draftEval ?? null}
              <article class="match-card">
                <div class="m-top">
                  <span class="m-tag">{selectedLeague.label}</span>
                  {#if m.roundLabel}<span class="m-round">{m.roundLabel}</span>{/if}
                </div>

                <div class="m-score-row">
                  <div class="m-team winner">
                    <img src={logoOf(m.winnerTeam?.name ?? "")} alt="" width="26" height="26" on:error={handleLogoErr} />
                    <strong>{m.winnerTeam?.name ?? "TBD"}</strong>
                  </div>
                  <span class="score-pill">{m.scoreline}</span>
                  <div class="m-team right">
                    <strong>{m.loserTeam?.name ?? "TBD"}</strong>
                    <img src={logoOf(m.loserTeam?.name ?? "")} alt="" width="26" height="26" on:error={handleLogoErr} />
                  </div>
                </div>

                {#if dEval}
                  <div class="draft-eval-strip verdict-{dEval.verdict}">
                    <span class="de-badge">
                      {dEval.verdict === "draft_diff"
                        ? $t.phase3.verdictDraftDiff
                        : dEval.verdict === "outplay_diff"
                          ? $t.phase3.verdictOutplay
                          : $t.phase3.verdictEven}
                    </span>
                    <span class="de-prob">
                      {$t.phase3.draftProbLbl}: <strong>{dEval.winnerDraftProb.toFixed(0)}%</strong> vs {dEval.loserDraftProb.toFixed(0)}%
                    </span>
                    <p class="de-note">
                      {dEval.verdict === "draft_diff"
                        ? $t.phase3.explainDraftDiff
                        : dEval.verdict === "outplay_diff"
                          ? $t.phase3.explainOutplay
                          : $t.phase3.explainEven}
                    </p>
                  </div>
                {/if}

                {#if g1?.mvp}
                  <div class="mvp-row">
                    <span class="mvp-badge">★ {$t.tournaments.mvpLabel}</span>
                    <span>{g1.mvp}</span>
                  </div>
                {/if}

                {#if winPicks.length > 0}
                  <div class="draft-strip">
                    <span class="ds-lbl">{$t.tournaments.winningDraft}</span>
                    <div class="ds-avatars">
                      {#each winPicks.slice(0, 5) as pick (pick.mlid)}
                        {@const hero = heroByMlid.get(pick.mlid)}
                        <button
                          type="button"
                          class="ds-btn"
                          on:click={() => openHeroSheet(pick.mlid, "stats")}
                          aria-label={pick.heroName}
                        >
                          <HeroAvatar name={pick.heroName} imageKey={hero?.imageKey ?? ""} size={32} />
                        </button>
                      {/each}
                    </div>
                  </div>
                {/if}

                <div class="m-actions">
                  <a class="m-btn primary" href={simulateDraftHref(m)}>{$t.tournaments.simulateDraft}</a>
                  <a class="m-btn" href={`/tournament-intelligence/${selectedLeague.slug}`}>
                    {$t.tournaments.matchDetail} →
                  </a>
                </div>
              </article>
            {/each}
          </div>
        {/if}
      </section>
    {/if}
  {:else}
    <!-- Events & Brackets Tab -->
    <div class="events-tab">
      <input
        class="search-input"
        type="search"
        bind:value={eventSearch}
        placeholder={$t.tournaments.searchEvent}
      />

      {#if filteredEvents.length === 0}
        <div class="empty-box">{$t.tournaments.noEvents}</div>
      {:else}
        <div class="ev-list">
          {#each filteredEvents as ev (ev.id)}
            <a class="ev-card" href={`/tournaments/${ev.slug || ev.id}`}>
              <div class="ev-top">
                <span class="ev-status" class:live={ev.status === "ongoing"}>
                  {ev.status === "ongoing" ? $t.tournaments.eventsLive : $t.tournaments.eventsDone}
                </span>
                <span class="ev-teams">{ev.totalTeams} Tim</span>
              </div>
              <strong>{ev.name}</strong>
              <span class="ev-meta">{ev.eventDate?.slice(0, 10) || "TBA"} · {ev.format}</span>
            </a>
          {/each}
        </div>
      {/if}

      <!-- Collapsible Rulebooks -->
      <div class="rules-box">
        <button type="button" class="rules-toggle" on:click={() => (rulesOpen = !rulesOpen)}>
          <span>{$t.tournaments.rulebooksTitle}</span>
          <span>{rulesOpen ? "−" : "+"}</span>
        </button>
        {#if rulesOpen}
          <div class="rules-grid">
            {#each RULEBOOKS as r}
              <a class="rule-link" href={r.href}>
                <span class="r-badge">{r.badge}</span>
                <span>{r.label}</span>
              </a>
            {/each}
          </div>
        {/if}
      </div>

      <!-- Admin WhatsApp Card (moved cleanly from Home) -->
      <div class="contact-card">
        <h3>{$t.tournaments.contactTitle}</h3>
        <p>{$t.tournaments.contactSub}</p>
        <div class="contact-row">
          <input
            type="text"
            bind:value={waTeamName}
            placeholder={$t.tournaments.teamPlaceholder}
            maxlength="60"
          />
          <button type="button" disabled={!waTeamName.trim()} on:click={openWa}>
            {$t.tournaments.chatWa}
          </button>
        </div>
        {#if waError}<span class="wa-err">{waError}</span>{/if}
      </div>
    </div>
  {/if}
</section>

<style>
  .tourn-page {
    display: grid;
    gap: 14px;
    max-width: 960px;
    margin: 0 auto;
    padding: 0 12px 24px;
    min-width: 0;
  }

  .sticky-dock {
    position: sticky;
    top: 50px;
    z-index: 35;
    display: grid;
    gap: 8px;
    margin: 0 -12px;
    padding: 10px 12px 8px;
    background: var(--bg-glass);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border-bottom: 1px solid var(--border-subtle);
  }

  .tab-bar {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px;
    padding: 4px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .seg {
    min-height: 36px;
    border: none;
    border-radius: 10px;
    background: transparent;
    color: var(--text-secondary);
    font-size: 0.8rem;
    font-weight: 800;
  }

  .seg.active {
    background: var(--accent-gold);
    color: #0B0D12;
  }

  .league-pills {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .l-pill {
    min-height: 32px;
    padding: 0 12px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-secondary);
    font-size: 0.72rem;
    font-weight: 800;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .l-pill.active {
    border-color: var(--border-active);
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
  }

  .block {
    display: grid;
    gap: 10px;
    min-width: 0;
  }

  .block-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }

  .block-head h2 {
    font-size: 0.94rem;
    font-weight: 800;
  }

  .block-head > span {
    font-size: 0.68rem;
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .head-link {
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--accent-gold);
    white-space: nowrap;
  }

  .contested-rail {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    scrollbar-width: none;
    margin: 0 -12px;
    padding: 0 12px 4px;
  }

  .contested-rail::-webkit-scrollbar {
    display: none;
  }

  .c-tile {
    flex: 0 0 84px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 8px 6px;
    border-radius: 12px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
  }

  .c-img {
    position: relative;
    line-height: 0;
  }

  .c-pct {
    position: absolute;
    bottom: -4px;
    right: -6px;
    padding: 1px 5px;
    border-radius: 999px;
    background: var(--accent-crimson);
    color: #fff;
    font-family: var(--font-display);
    font-size: 0.7rem;
    font-weight: 800;
  }

  .c-tile strong {
    font-size: 0.7rem;
    font-weight: 700;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .c-sub {
    font-size: 0.58rem;
    color: var(--text-muted);
    font-weight: 700;
  }

  .comps-stack,
  .match-list,
  .skel-stack,
  .events-tab,
  .ev-list {
    display: grid;
    gap: 10px;
  }

  .match-card {
    display: grid;
    gap: 9px;
    padding: 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .m-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 0.64rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .m-tag {
    color: var(--accent-gold);
  }

  .m-round {
    color: var(--text-muted);
  }

  .m-score-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: 8px;
  }

  .m-team {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }

  .m-team.right {
    justify-content: flex-end;
    text-align: right;
  }

  .m-team img {
    width: 26px;
    height: 26px;
    object-fit: contain;
    flex-shrink: 0;
  }

  .m-team strong {
    font-size: 0.82rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .m-team.winner strong {
    color: var(--text-primary);
  }

  .score-pill {
    font-family: var(--font-display);
    font-size: 1.15rem;
    font-weight: 800;
    padding: 2px 10px;
    border-radius: 999px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-default);
    color: var(--accent-gold);
  }

  .mvp-row {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.74rem;
    font-weight: 700;
    color: var(--text-secondary);
  }

  .mvp-badge {
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
    font-size: 0.62rem;
    font-weight: 800;
  }

  .draft-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .ds-lbl {
    font-size: 0.64rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-muted);
  }

  .ds-avatars {
    display: flex;
    gap: 5px;
  }

  .ds-btn {
    border: none;
    background: transparent;
    padding: 0;
    line-height: 0;
  }

  .m-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px;
  }

  .m-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 36px;
    border-radius: 9px;
    border: 1px solid var(--border-default);
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-size: 0.74rem;
    font-weight: 800;
    text-decoration: none;
  }

  .m-btn.primary {
    border-color: transparent;
    background: var(--accent-gold);
    color: #0B0D12;
  }

  .search-input {
    min-height: 40px;
    padding: 0 12px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 0.86rem;
  }

  .ev-card {
    display: grid;
    gap: 5px;
    padding: 12px;
    border-radius: 12px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    text-decoration: none;
  }

  .ev-top {
    display: flex;
    justify-content: space-between;
    font-size: 0.66rem;
    font-weight: 800;
  }

  .ev-status {
    color: var(--text-muted);
  }

  .ev-status.live {
    color: var(--accent-emerald);
  }

  .ev-teams {
    color: var(--text-secondary);
  }

  .ev-card strong {
    font-size: 0.9rem;
    color: var(--text-primary);
  }

  .ev-meta {
    font-size: 0.72rem;
    color: var(--text-secondary);
  }

  .rules-box,
  .contact-card,
  .empty-box {
    padding: 12px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .empty-box {
    text-align: center;
    font-size: 0.82rem;
    color: var(--text-secondary);
  }

  .rules-toggle {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    border: none;
    background: transparent;
    color: var(--text-primary);
    font-size: 0.84rem;
    font-weight: 700;
    padding: 2px 0;
  }

  .rules-grid {
    display: grid;
    gap: 6px;
    margin-top: 10px;
  }

  .rule-link {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 9px;
    background: var(--bg-elevated);
    font-size: 0.78rem;
    font-weight: 600;
    text-decoration: none;
  }

  .r-badge {
    font-family: var(--font-display);
    font-size: 0.8rem;
    font-weight: 800;
    color: var(--accent-gold);
    min-width: 28px;
  }

  .contact-card {
    display: grid;
    gap: 8px;
  }

  .contact-card h3 {
    font-size: 0.9rem;
    font-weight: 800;
  }

  .contact-card p {
    font-size: 0.76rem;
    color: var(--text-secondary);
  }

  .contact-row {
    display: flex;
    gap: 8px;
  }

  .contact-row input {
    flex: 1;
    min-width: 0;
    min-height: 40px;
    padding: 0 11px;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
    font-size: 0.84rem;
  }

  .contact-row button {
    min-height: 40px;
    padding: 0 14px;
    border-radius: 10px;
    border: none;
    background: var(--accent-emerald);
    color: #0B0D12;
    font-size: 0.76rem;
    font-weight: 800;
    white-space: nowrap;
  }

  .contact-row button:disabled {
    opacity: 0.45;
  }

  .wa-err {
    font-size: 0.74rem;
    color: var(--accent-crimson);
  }

  .draft-eval-strip {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    padding: 7px 9px;
    border-radius: 9px;
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .draft-eval-strip.verdict-draft_diff {
    border-color: rgba(245, 184, 65, 0.32);
    background: rgba(245, 184, 65, 0.08);
  }

  .draft-eval-strip.verdict-outplay_diff {
    border-color: rgba(244, 63, 94, 0.32);
    background: rgba(244, 63, 94, 0.08);
  }

  .de-badge {
    font-size: 0.58rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 2px 6px;
    border-radius: 999px;
    background: var(--accent-cobalt-bg);
    color: #60a5fa;
  }

  .verdict-draft_diff .de-badge {
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
  }

  .verdict-outplay_diff .de-badge {
    background: var(--accent-crimson-bg);
    color: var(--accent-crimson);
  }

  .de-prob {
    font-size: 0.66rem;
    color: var(--text-secondary);
  }

  .de-prob strong {
    color: var(--text-primary);
  }

  .de-note {
    width: 100%;
    font-size: 0.66rem;
    color: var(--text-secondary);
    line-height: 1.3;
  }

  @media (min-width: 1024px) {
    .tourn-page {
      padding: 0 0 32px;
    }
    .sticky-dock {
      top: 0;
      margin: 0;
      padding: 0 0 12px;
      background: var(--bg-canvas);
    }
    .contested-rail {
      margin: 0;
      padding: 0 0 4px;
    }
  }
</style>
