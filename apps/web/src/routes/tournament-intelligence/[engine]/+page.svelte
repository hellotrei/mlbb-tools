<script lang="ts">
  import { fade } from "svelte/transition";
  import { HeroAvatar } from "@mlbb/ui";
  import { apiUrl } from "$lib/api";
  import { t } from "$lib/i18n";
  import { scrollLock } from "$lib/scroll-lock";
  import { openHeroSheet } from "$lib/stores/hero-sheet";

  type DraftEval = {
    winnerDraftProb: number;
    loserDraftProb: number;
    verdict: "draft_diff" | "outplay_diff" | "even";
  };

  type PickEntry = { mlid: number; heroName: string };

  type GameDetail = {
    gameNumber: number;
    mapName?: string | null;
    duration?: string | null;
    mvp?: string | null;
    winnerSide: "blue" | "red";
    winnerTeamName: string;
    blueTeamName: string;
    redTeamName: string;
    bluePicks: PickEntry[];
    redPicks: PickEntry[];
    blueBans: PickEntry[];
    redBans: PickEntry[];
    draftEval?: DraftEval | null;
  };

  type ReviewItem = {
    matchId: number;
    weekNumber?: number;
    roundNumber?: number | null;
    roundLabel?: string | null;
    scoreline: string;
    winnerTeam: { name: string } | null;
    loserTeam: { name: string } | null;
    winnerAnalysis: string[];
    loserAnalysis: string[];
    confidence: string;
    confidenceReason?: string;
    matchDate?: string | null;
    draftEvalSummary?: DraftEval | null;
    gameDetails?: GameDetail[];
  };

  export let data: {
    engine: "mpl-id-s18" | "mpl-ph-s18" | "mct-2026";
    label: string;
    heroes: Array<{ mlid: number; name: string; imageKey: string }>;
    status: {
      totalMaps?: number;
      generatedAt?: string | null;
      reason?: string | null;
      readiness?: string;
    };
    review: {
      methodologyNote?: string;
      draftLogCoverage?: number;
      items?: ReviewItem[];
    };
  };

  const LEAGUES = [
    { slug: "mpl-id-s18", engKey: "mpl_id_s18", label: "MPL ID S18" },
    { slug: "mpl-ph-s18", engKey: "mpl_ph_s18", label: "MPL PH S18" },
    { slug: "mct-2026", engKey: "mct_2026", label: "MCT SEA 2026" }
  ] as const;

  const FALLBACK_LOGO = "/branding/draft-arena-mark.png";
  const TEAM_LOCAL_KEY: Record<string, string> = {
    onic: "onic_esports",
    "onic esports": "onic_esports",
    "team liquid id": "team_liquid_id",
    "team liquid indonesia": "team_liquid_id",
    "dewa united": "dewa_united",
    "dewa united esports": "dewa_united",
    bigetron: "bigetron",
    "bigetron esports": "bigetron",
    "bigetron by vitality": "bigetron",
    "alter ego": "alter_ego",
    evos: "evos",
    "evos legends": "evos",
    "geek fam id": "geek_fam",
    "geek fam": "geek_fam",
    "natus vincere": "natus_vincere",
    navi: "natus_vincere",
    rrq: "rex_regum_qeon",
    "rrq hoshi": "rex_regum_qeon",
    "rex regum qeon": "rex_regum_qeon",
    "onic ph": "onic_esports",
    "onic philippines": "onic_esports",
    "team liquid ph": "team_liquid_ph",
    "team liquid philippines": "team_liquid_ph",
    "team falcons ph": "team_falcons_ph",
    "team falcons": "team_falcons_ph",
    falcons: "team_falcons_ph",
    "twisted minds ph": "twisted_minds",
    "twisted minds": "twisted_minds",
    "aurora gaming ph": "aurora_gaming",
    "aurora gaming": "aurora_gaming",
    "ap bren": "ap_bren",
    "ap.bren": "ap_bren",
    "omega esports": "omega_esports_ph",
    "tnc pro team": "tnc_pro_team",
    tnc: "tnc_pro_team",
    "falcon esports": "falcon_esports",
    "vigor apex": "vigor_apex",
    "team falcons academy": "team_falcons_academy",
    "saigon phantom": "saigon_phantom",
    tenacity: "tenacity",
    "189 esports": "189_esports",
    evil: "evil_sg",
    "evil sg": "evil_sg",
    "3v esports": "3v_esports",
    "veni vidi vici": "3v_esports",
    "esb titans": "esb_titans",
    "bacon time": "bacon_time",
    "bigetron academy": "bigetron_academy",
    "srg academy": "srg_academy",
    "selangor red giants academy": "srg_academy"
  };

  type MatchRow = {
    id: number;
    week: number;
    day: number;
    dayLabel: string;
    roundLabel: string;
    scoreA: number;
    scoreB: number;
    scoreline: string;
    teamA: { name: string; logo: string };
    teamB: { name: string; logo: string };
    winnerName: string;
    completed: boolean;
    draftEvalSummary: DraftEval | null;
    winDraftPreview: PickEntry[];
    games: GameDetail[];
  };

  type StandingRow = {
    teamName: string;
    wins: number;
    losses: number;
    mapsWon: number;
    mapsLost: number;
    logo: string;
  };

  let activeTab: "results" | "standings" = "results";
  let selectedTeam = "";
  let hiddenWeeks: Record<number, boolean> = {};
  let activeMatch: MatchRow | null = null;
  let activeGameNumber = 1;
  let matchScreenshots: Array<{ id: number; url: string; caption: string | null; gameNumber: number }> = [];
  let screenshotsLoading = false;

  function norm(value: string) {
    return value.trim().toLowerCase();
  }

  function logoOf(name: string) {
    const key = TEAM_LOCAL_KEY[norm(name)];
    return key ? `/teams/${key}.png` : FALLBACK_LOGO;
  }

  function onLogoError(e: Event) {
    const img = e.currentTarget as HTMLImageElement;
    if (!img.src.includes(FALLBACK_LOGO)) img.src = FALLBACK_LOGO;
  }

  function parseScoreline(scoreline: string) {
    const [left, right] = scoreline.split("-").map((v) => Number(v.trim()));
    return {
      left: Number.isFinite(left) ? left : 0,
      right: Number.isFinite(right) ? right : 0
    };
  }

  function verdictLabel(verdict: DraftEval["verdict"]): string {
    if (verdict === "draft_diff") return $t.phase3.verdictDraftDiff;
    if (verdict === "outplay_diff") return $t.phase3.verdictOutplay;
    return $t.phase3.verdictEven;
  }

  function verdictExplain(verdict: DraftEval["verdict"]): string {
    if (verdict === "draft_diff") return $t.phase3.explainDraftDiff;
    if (verdict === "outplay_diff") return $t.phase3.explainOutplay;
    return $t.phase3.explainEven;
  }

  $: activeLeagueMeta = LEAGUES.find((l) => l.slug === data.engine) ?? LEAGUES[0];
  $: heroImageMap = new Map(data.heroes.map((h) => [h.name.toLowerCase(), h.imageKey]));
  $: heroImageByMlid = new Map(data.heroes.map((h) => [h.mlid, h.imageKey]));

  function imageKeyOf(hero: PickEntry): string {
    return heroImageByMlid.get(hero.mlid) ?? heroImageMap.get(hero.heroName.toLowerCase()) ?? "";
  }

  $: rawItems = data.review?.items ?? [];

  $: standings = ((): StandingRow[] => {
    const map = new Map<string, StandingRow>();
    for (const item of rawItems) {
      if (!item.winnerTeam || !item.loserTeam) continue;
      const score = parseScoreline(item.scoreline);
      const w = item.winnerTeam.name;
      const l = item.loserTeam.name;
      if (!map.has(w)) map.set(w, { teamName: w, wins: 0, losses: 0, mapsWon: 0, mapsLost: 0, logo: logoOf(w) });
      if (!map.has(l)) map.set(l, { teamName: l, wins: 0, losses: 0, mapsWon: 0, mapsLost: 0, logo: logoOf(l) });
      const wr = map.get(w)!;
      const lr = map.get(l)!;
      wr.wins++;
      wr.mapsWon += score.left;
      wr.mapsLost += score.right;
      lr.losses++;
      lr.mapsWon += score.right;
      lr.mapsLost += score.left;
    }
    return Array.from(map.values()).sort(
      (a, b) => b.wins - a.wins || (b.mapsWon - b.mapsLost) - (a.mapsWon - a.mapsLost)
    );
  })();

  $: matches = rawItems.map((item, index): MatchRow => {
    const base = data.status.generatedAt ? new Date(data.status.generatedAt) : new Date();
    const anchor = Number.isNaN(base.getTime()) ? new Date() : base;
    const when = item.matchDate ? new Date(item.matchDate) : new Date(anchor.getTime() - (rawItems.length - index) * 28800000);
    const week = item.weekNumber ?? Math.floor(index / 9) + 1;
    const day = Math.floor((index % 9) / 3) + 1;
    const score = parseScoreline(item.scoreline);
    const teamAName = item.winnerTeam?.name ?? "TBD";
    const teamBName = item.loserTeam?.name ?? "TBD";
    const games = item.gameDetails ?? [];
    const g1 = games[0];
    const winDraftPreview = g1 ? (g1.winnerSide === "blue" ? g1.bluePicks : g1.redPicks).slice(0, 5) : [];

    return {
      id: item.matchId,
      week,
      day,
      dayLabel: Number.isNaN(when.getTime())
        ? ""
        : when.toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short" }),
      roundLabel: item.roundLabel ?? "",
      scoreA: score.left,
      scoreB: score.right,
      scoreline: `${score.left} - ${score.right}`,
      teamA: { name: teamAName, logo: logoOf(teamAName) },
      teamB: { name: teamBName, logo: logoOf(teamBName) },
      winnerName: teamAName,
      completed: Boolean((item.winnerTeam?.name ?? "").trim()),
      draftEvalSummary: item.draftEvalSummary ?? g1?.draftEval ?? null,
      winDraftPreview,
      games
    };
  });

  $: allTeamNames = Array.from(
    new Set(
      rawItems.flatMap((item) =>
        [item.winnerTeam?.name, item.loserTeam?.name].filter((n): n is string => Boolean(n))
      )
    )
  ).sort();

  // Reset local filter when switching league route
  let lastEngine = data.engine;
  $: if (data.engine !== lastEngine) {
    lastEngine = data.engine;
    selectedTeam = "";
    hiddenWeeks = {};
    activeMatch = null;
    matchScreenshots = [];
  }

  $: filteredMatches = selectedTeam
    ? matches.filter((m) => m.teamA.name === selectedTeam || m.teamB.name === selectedTeam)
    : matches;

  $: headToHead = (() => {
    if (!selectedTeam) return [] as Array<{ opponent: string; wins: number; losses: number }>;
    const opponentMap = new Map<string, { wins: number; losses: number }>();
    for (const m of filteredMatches) {
      const opponent = m.teamA.name === selectedTeam ? m.teamB.name : m.teamA.name;
      if (!opponentMap.has(opponent)) opponentMap.set(opponent, { wins: 0, losses: 0 });
      const rec = opponentMap.get(opponent)!;
      if (m.completed) {
        if (m.winnerName === selectedTeam) rec.wins++;
        else rec.losses++;
      }
    }
    return Array.from(opponentMap.entries())
      .map(([opponent, rec]) => ({ opponent, ...rec }))
      .sort((a, b) => b.wins - a.wins || a.losses - b.losses);
  })();

  $: weekGroups = filteredMatches.reduce<
    Array<{
      week: number;
      days: Array<{ day: number; dayLabel: string; matches: MatchRow[] }>;
    }>
  >((acc, match) => {
    let week = acc.find((g) => g.week === match.week);
    if (!week) {
      week = { week: match.week, days: [] };
      acc.push(week);
    }
    let day = week.days.find((d) => d.day === match.day);
    if (!day) {
      day = { day: match.day, dayLabel: match.dayLabel, matches: [] };
      week.days.push(day);
    }
    day.matches.push(match);
    return acc;
  }, []);

  $: activeGame = activeMatch?.games.find((g) => g.gameNumber === activeGameNumber) ?? activeMatch?.games[0] ?? null;
  $: activeGameShots = matchScreenshots.filter((ss) => ss.gameNumber === activeGame?.gameNumber);
  $: simHref = (() => {
    if (!activeGame) return `/draft-master?eng=${activeLeagueMeta.engKey}`;
    const blue = activeGame.bluePicks.map((p) => p.mlid).filter((id) => id > 0).join(",");
    const red = activeGame.redPicks.map((p) => p.mlid).filter((id) => id > 0).join(",");
    const params = new URLSearchParams({ eng: activeLeagueMeta.engKey, side: "first" });
    if (blue) params.set("a", blue);
    if (red) params.set("e", red);
    return `/draft-master?${params.toString()}`;
  })();

  function toggleWeek(week: number) {
    hiddenWeeks = { ...hiddenWeeks, [week]: !hiddenWeeks[week] };
  }

  async function loadScreenshots(matchId: number) {
    screenshotsLoading = true;
    matchScreenshots = [];
    try {
      const res = await fetch(apiUrl(`/match-screenshots/${data.engine}/${matchId}`));
      if (res.ok) {
        const json = await res.json();
        matchScreenshots = json.screenshots ?? [];
      }
    } catch {
      matchScreenshots = [];
    } finally {
      screenshotsLoading = false;
    }
  }

  function openMatchDetails(m: MatchRow) {
    activeMatch = m;
    activeGameNumber = m.games[0]?.gameNumber ?? 1;
    void loadScreenshots(m.id);
  }

  function closeMatchDetails() {
    activeMatch = null;
    matchScreenshots = [];
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Escape" && activeMatch) closeMatchDetails();
  }
</script>

<svelte:head>
  <title>{activeLeagueMeta.label} — DraftArenaX</title>
</svelte:head>

<svelte:window on:keydown={handleKeydown} />

{#if activeMatch}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="modal-backdrop" use:scrollLock on:click={closeMatchDetails} transition:fade={{ duration: 140 }}>
    <div
      class="modal-sheet"
      role="dialog"
      tabindex="-1"
      aria-modal="true"
      aria-label={`${activeMatch.teamA.name} vs ${activeMatch.teamB.name}`}
      on:click|stopPropagation
    >
      <div class="sheet-handle" aria-hidden="true"></div>

      <div class="modal-head">
        <div class="mh-teams">
          <div class="mh-team">
            <img src={activeMatch.teamA.logo} alt="" width="24" height="24" on:error={onLogoError} />
            <strong>{activeMatch.teamA.name}</strong>
          </div>
          <span class="mh-score">{activeMatch.scoreline}</span>
          <div class="mh-team right">
            <strong>{activeMatch.teamB.name}</strong>
            <img src={activeMatch.teamB.logo} alt="" width="24" height="24" on:error={onLogoError} />
          </div>
        </div>
        <button type="button" class="close-btn" aria-label={$t.common.close} on:click={closeMatchDetails}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </div>

      <div class="modal-body">
        {#if activeMatch.games.length > 1}
          <div class="game-pills" role="tablist">
            {#each activeMatch.games as g (g.gameNumber)}
              <button
                type="button"
                role="tab"
                aria-selected={activeGame?.gameNumber === g.gameNumber}
                class="game-pill"
                class:active={activeGame?.gameNumber === g.gameNumber}
                on:click={() => (activeGameNumber = g.gameNumber)}
              >
                Game {g.gameNumber}
              </button>
            {/each}
          </div>
        {/if}

        {#if activeGame}
          {#if activeGame.mvp || activeGame.duration}
            <div class="game-meta">
              {#if activeGame.mvp}
                <span class="gm-chip">MVP: <strong>{activeGame.mvp}</strong></span>
              {/if}
              {#if activeGame.duration}
                <span class="gm-chip">{activeGame.duration}</span>
              {/if}
            </div>
          {/if}

          {#if activeGame.draftEval}
            <div class="eval-strip verdict-{activeGame.draftEval.verdict}">
              <span class="ev-badge">{verdictLabel(activeGame.draftEval.verdict)}</span>
              <span class="ev-prob">
                {$t.phase3.draftProbLbl}: <strong>{activeGame.draftEval.winnerDraftProb.toFixed(0)}%</strong> vs {activeGame.draftEval.loserDraftProb.toFixed(0)}%
              </span>
              <p class="ev-note">{verdictExplain(activeGame.draftEval.verdict)}</p>
            </div>
          {/if}

          {#if activeGameShots.length > 0}
            <div class="shot-grid">
              {#each activeGameShots as ss (ss.id)}
                <img src={ss.url} alt={`Game ${ss.gameNumber}`} loading="lazy" />
              {/each}
            </div>
          {:else if screenshotsLoading}
            <p class="muted-note">{$t.common.loading}</p>
          {/if}

          <div class="sides-grid">
            <!-- Blue Side -->
            <div class="side-panel blue" class:won={activeGame.winnerSide === "blue"}>
              <div class="sp-head">
                <div>
                  <span class="sp-side">{$t.intel.blueSide}</span>
                  <strong>{activeGame.blueTeamName}</strong>
                </div>
                {#if activeGame.winnerSide === "blue"}
                  <span class="win-tag">{$t.intel.winner}</span>
                {/if}
              </div>

              <div class="sp-sec">
                <span class="sp-lbl">{$t.intel.picks}</span>
                <div class="hero-list">
                  {#each activeGame.bluePicks as h (`bp-${h.mlid}-${h.heroName}`)}
                    <button type="button" class="hero-chip" on:click={() => openHeroSheet(h.mlid, "stats")}>
                      <HeroAvatar name={h.heroName} imageKey={imageKeyOf(h)} size={30} />
                      <span>{h.heroName}</span>
                    </button>
                  {/each}
                </div>
              </div>

              {#if activeGame.blueBans.length > 0}
                <div class="sp-sec">
                  <span class="sp-lbl">{$t.intel.bans}</span>
                  <div class="ban-list">
                    {#each activeGame.blueBans as h (`bb-${h.mlid}-${h.heroName}`)}
                      <button type="button" class="ban-chip" on:click={() => openHeroSheet(h.mlid, "counter")}>
                        <HeroAvatar name={h.heroName} imageKey={imageKeyOf(h)} size={22} />
                        <span>{h.heroName}</span>
                      </button>
                    {/each}
                  </div>
                </div>
              {/if}
            </div>

            <!-- Red Side -->
            <div class="side-panel red" class:won={activeGame.winnerSide === "red"}>
              <div class="sp-head">
                <div>
                  <span class="sp-side">{$t.intel.redSide}</span>
                  <strong>{activeGame.redTeamName}</strong>
                </div>
                {#if activeGame.winnerSide === "red"}
                  <span class="win-tag">{$t.intel.winner}</span>
                {/if}
              </div>

              <div class="sp-sec">
                <span class="sp-lbl">{$t.intel.picks}</span>
                <div class="hero-list">
                  {#each activeGame.redPicks as h (`rp-${h.mlid}-${h.heroName}`)}
                    <button type="button" class="hero-chip" on:click={() => openHeroSheet(h.mlid, "stats")}>
                      <HeroAvatar name={h.heroName} imageKey={imageKeyOf(h)} size={30} />
                      <span>{h.heroName}</span>
                    </button>
                  {/each}
                </div>
              </div>

              {#if activeGame.redBans.length > 0}
                <div class="sp-sec">
                  <span class="sp-lbl">{$t.intel.bans}</span>
                  <div class="ban-list">
                    {#each activeGame.redBans as h (`rb-${h.mlid}-${h.heroName}`)}
                      <button type="button" class="ban-chip" on:click={() => openHeroSheet(h.mlid, "counter")}>
                        <HeroAvatar name={h.heroName} imageKey={imageKeyOf(h)} size={22} />
                        <span>{h.heroName}</span>
                      </button>
                    {/each}
                  </div>
                </div>
              {/if}
            </div>
          </div>

          <a class="sim-cta" href={simHref} on:click={closeMatchDetails}>
            {$t.intel.simulateGame} →
          </a>
        {/if}
      </div>
    </div>
  </div>
{/if}

<section class="intel-page">
  <div class="sticky-dock">
    <div class="dock-top">
      <a class="back-link" href="/tournaments">← {$t.intel.backToTournaments}</a>
      <span class="stat-meta">{matches.length} {$t.intel.matchesUnit} · {data.status?.totalMaps ?? 0} {$t.intel.mapsUnit}</span>
    </div>

    <div class="league-rail" role="tablist">
      {#each LEAGUES as lg (lg.slug)}
        <a
          class="lg-pill"
          class:active={lg.slug === data.engine}
          href={`/tournament-intelligence/${lg.slug}`}
        >
          {lg.label}
        </a>
      {/each}
    </div>

    <div class="tab-track" role="tablist">
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "results"}
        class="tab-btn"
        class:active={activeTab === "results"}
        on:click={() => (activeTab = "results")}
      >
        {$t.intel.tabResults}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "standings"}
        class="tab-btn"
        class:active={activeTab === "standings"}
        on:click={() => (activeTab = "standings")}
      >
        {$t.intel.tabStandings}
      </button>
    </div>
  </div>

  {#if activeTab === "standings"}
    <section class="panel-card">
      {#if standings.length === 0}
        <p class="empty-msg">{$t.intel.emptyStandings}</p>
      {:else}
        <div class="stand-list">
          <div class="stand-head">
            <span>#</span>
            <span>{$t.intel.team}</span>
            <span>W</span>
            <span>L</span>
          </div>
          {#each standings as row, i (row.teamName)}
            <button
              type="button"
              class="stand-row"
              on:click={() => {
                selectedTeam = row.teamName;
                activeTab = "results";
              }}
            >
              <span class="s-rank" class:top={i < 3}>{i + 1}</span>
              <div class="s-team">
                <img src={row.logo} alt="" width="24" height="24" on:error={onLogoError} />
                <strong>{row.teamName}</strong>
              </div>
              <span class="s-win">{row.wins}</span>
              <span class="s-loss">{row.losses}</span>
            </button>
          {/each}
        </div>
      {/if}
    </section>
  {:else}
    {#if allTeamNames.length > 0}
      <div class="filter-bar">
        <select aria-label={$t.intel.filterTeam} class="team-select" bind:value={selectedTeam}>
          <option value="">{$t.intel.allTeams}</option>
          {#each allTeamNames as name (name)}
            <option value={name}>{name}</option>
          {/each}
        </select>
        {#if selectedTeam}
          <button type="button" class="clear-btn" on:click={() => (selectedTeam = "")}>
            {$t.common.reset}
          </button>
        {/if}
      </div>

      {#if selectedTeam && headToHead.length > 0}
        <section class="panel-card">
          <h2 class="sec-title">{$t.intel.h2hTitle} · {selectedTeam}</h2>
          <div class="stand-list">
            <div class="stand-head h2h">
              <span>{$t.intel.opponent}</span>
              <span>W</span>
              <span>L</span>
            </div>
            {#each headToHead as row (row.opponent)}
              <div class="stand-row h2h static">
                <div class="s-team">
                  <img src={logoOf(row.opponent)} alt="" width="20" height="20" on:error={onLogoError} />
                  <strong>{row.opponent}</strong>
                </div>
                <span class="s-win">{row.wins}</span>
                <span class="s-loss">{row.losses}</span>
              </div>
            {/each}
          </div>
        </section>
      {/if}
    {/if}

    {#if weekGroups.length === 0}
      <div class="panel-card">
        <p class="empty-msg">{$t.intel.emptyMatches}</p>
      </div>
    {:else}
      <div class="weeks-stack">
        {#each weekGroups as week (week.week)}
          <section class="week-block">
            <header class="week-head">
              <h2>{$t.intel.week} {week.week}</h2>
              <button type="button" class="week-toggle" on:click={() => toggleWeek(week.week)}>
                {hiddenWeeks[week.week] ? $t.intel.show : $t.intel.hide}
              </button>
            </header>

            {#if !hiddenWeeks[week.week]}
              {#each week.days as day (`${week.week}-${day.day}`)}
                <div class="day-group">
                  <h3 class="day-label">
                    {$t.intel.day} {day.day}{#if day.dayLabel} · {day.dayLabel}{/if}
                  </h3>
                  <div class="match-list">
                    {#each day.matches as match (match.id)}
                      <button
                        type="button"
                        class="match-card"
                        disabled={!match.completed}
                        on:click={() => openMatchDetails(match)}
                      >
                        <div class="mc-top">
                          <span class="mc-round">{match.roundLabel || activeLeagueMeta.label}</span>
                          {#if match.draftEvalSummary}
                            <span class="ev-pill verdict-{match.draftEvalSummary.verdict}">
                              {verdictLabel(match.draftEvalSummary.verdict)}
                            </span>
                          {/if}
                        </div>

                        <div class="mc-score-row">
                          <div class="mc-team">
                            <img src={match.teamA.logo} alt="" width="24" height="24" loading="lazy" decoding="async" on:error={onLogoError} />
                            <strong>{match.teamA.name}</strong>
                          </div>
                          <span class="score-pill">{match.scoreline}</span>
                          <div class="mc-team right">
                            <strong>{match.teamB.name}</strong>
                            <img src={match.teamB.logo} alt="" width="24" height="24" loading="lazy" decoding="async" on:error={onLogoError} />
                          </div>
                        </div>

                        {#if match.winDraftPreview.length > 0 || match.completed}
                          <div class="mc-foot">
                            <div class="mc-avatars">
                              {#each match.winDraftPreview as h (`prev-${match.id}-${h.mlid}`)}
                                <HeroAvatar name={h.heroName} imageKey={imageKeyOf(h)} size={22} />
                              {/each}
                            </div>
                            <span class="mc-cta">{$t.intel.viewDraft} →</span>
                          </div>
                        {/if}
                      </button>
                    {/each}
                  </div>
                </div>
              {/each}
            {/if}
          </section>
        {/each}
      </div>
    {/if}
  {/if}
</section>

<style>
  .intel-page {
    display: grid;
    gap: 12px;
    max-width: 960px;
    margin: 0 auto;
    padding: 0 12px 28px;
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

  .dock-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .back-link {
    font-size: 0.76rem;
    font-weight: 800;
    color: var(--accent-gold);
    text-decoration: none;
  }

  .stat-meta {
    font-size: 0.68rem;
    font-weight: 700;
    color: var(--text-muted);
  }

  .league-rail {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .league-rail::-webkit-scrollbar {
    display: none;
  }

  .lg-pill {
    flex-shrink: 0;
    min-height: 30px;
    display: inline-flex;
    align-items: center;
    padding: 0 11px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-secondary);
    font-size: 0.7rem;
    font-weight: 700;
    text-decoration: none;
    white-space: nowrap;
  }

  .lg-pill.active {
    border-color: var(--border-active);
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
    font-weight: 800;
  }

  .tab-track {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px;
    padding: 3px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .tab-btn {
    min-height: 32px;
    border-radius: 9px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--text-secondary);
    font-size: 0.74rem;
    font-weight: 700;
  }

  .tab-btn.active {
    border-color: rgba(245, 184, 65, 0.35);
    background: var(--bg-elevated);
    color: var(--accent-gold);
    font-weight: 800;
  }

  .panel-card {
    display: grid;
    gap: 10px;
    padding: 12px;
    border-radius: var(--radius-lg);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .sec-title {
    margin: 0;
    font-size: 0.84rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .empty-msg,
  .muted-note {
    margin: 0;
    text-align: center;
    padding: 14px 8px;
    font-size: 0.78rem;
    color: var(--text-secondary);
  }

  .stand-list {
    display: grid;
    gap: 4px;
  }

  .stand-head,
  .stand-row {
    display: grid;
    grid-template-columns: 28px minmax(0, 1fr) 34px 34px;
    align-items: center;
    gap: 8px;
    padding: 7px 8px;
    border-radius: 10px;
  }

  .stand-head.h2h,
  .stand-row.h2h {
    grid-template-columns: minmax(0, 1fr) 34px 34px;
  }

  .stand-head {
    font-size: 0.62rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
    padding-bottom: 4px;
  }

  .stand-head span:nth-last-child(-n+2) {
    text-align: center;
  }

  .stand-row {
    width: 100%;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
    text-align: left;
  }

  .stand-row:not(.static):active {
    border-color: var(--border-active);
  }

  .s-rank {
    font-family: var(--font-display);
    font-size: 0.8rem;
    font-weight: 800;
    color: var(--text-muted);
  }

  .s-rank.top {
    color: var(--accent-gold);
  }

  .s-team {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .s-team img {
    border-radius: 5px;
    object-fit: contain;
    flex-shrink: 0;
  }

  .s-team strong {
    font-size: 0.8rem;
    font-weight: 700;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .s-win,
  .s-loss {
    font-family: var(--font-display);
    font-size: 0.82rem;
    font-weight: 800;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }

  .s-win { color: var(--accent-emerald); }
  .s-loss { color: var(--accent-crimson); }

  .filter-bar {
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .team-select {
    flex: 1;
    min-width: 0;
    min-height: 38px;
    padding: 0 11px;
    border-radius: 10px;
    border: 1px solid var(--border-default);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 0.8rem;
    font-weight: 700;
  }

  .clear-btn,
  .week-toggle {
    flex-shrink: 0;
    min-height: 34px;
    padding: 0 12px;
    border-radius: 9px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: 0.72rem;
    font-weight: 700;
  }

  .weeks-stack {
    display: grid;
    gap: 10px;
  }

  .week-block {
    display: grid;
    gap: 10px;
    padding: 12px;
    border-radius: var(--radius-lg);
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
  }

  .week-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--border-subtle);
  }

  .week-head h2 {
    margin: 0;
    font-size: 0.9rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .day-group {
    display: grid;
    gap: 7px;
  }

  .day-label {
    margin: 0;
    font-size: 0.68rem;
    font-weight: 700;
    color: var(--text-muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .match-list {
    display: grid;
    gap: 8px;
  }

  .match-card {
    display: grid;
    gap: 8px;
    width: 100%;
    padding: 11px;
    border-radius: var(--radius-md);
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
    text-align: left;
    cursor: pointer;
    transition: border-color 140ms ease;
  }

  .match-card:not(:disabled):active {
    border-color: var(--border-active);
  }

  .mc-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .mc-round {
    font-size: 0.62rem;
    font-weight: 700;
    color: var(--text-muted);
  }

  .ev-pill,
  .ev-badge {
    font-size: 0.6rem;
    font-weight: 800;
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.07);
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .ev-pill.verdict-draft_diff,
  .eval-strip.verdict-draft_diff .ev-badge {
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
  }

  .ev-pill.verdict-outplay_diff,
  .eval-strip.verdict-outplay_diff .ev-badge {
    background: var(--accent-emerald-bg);
    color: var(--accent-emerald);
  }

  .mc-score-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: 8px;
  }

  .mc-team {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }

  .mc-team.right {
    justify-content: flex-end;
    text-align: right;
  }

  .mc-team img {
    border-radius: 5px;
    object-fit: contain;
    flex-shrink: 0;
  }

  .mc-team strong {
    font-size: 0.78rem;
    font-weight: 800;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .score-pill {
    font-family: var(--font-display);
    font-size: 0.84rem;
    font-weight: 800;
    padding: 3px 9px;
    border-radius: 8px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .mc-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 6px;
    border-top: 1px solid var(--border-subtle);
  }

  .mc-avatars {
    display: flex;
    align-items: center;
    gap: 3px;
  }

  .mc-cta {
    font-size: 0.7rem;
    font-weight: 800;
    color: var(--accent-gold);
    white-space: nowrap;
  }

  /* Match Detail Bottom Sheet / Modal */
  .modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 120;
    background: rgba(5, 7, 12, 0.76);
    backdrop-filter: blur(5px);
    display: flex;
    align-items: flex-end;
    justify-content: center;
    overscroll-behavior: contain;
  }

  @media (min-width: 720px) {
    .modal-backdrop {
      align-items: center;
      padding: 16px;
    }
  }

  .modal-sheet {
    width: 100%;
    max-width: 680px;
    max-height: 90dvh;
    display: flex;
    flex-direction: column;
    background: var(--bg-elevated);
    border: 1px solid var(--border-default);
    border-bottom: none;
    border-radius: 20px 20px 0 0;
    padding: 8px 14px calc(16px + env(safe-area-inset-bottom));
    box-shadow: var(--shadow-sheet);
    overflow: hidden;
  }

  @media (min-width: 720px) {
    .modal-sheet {
      border-bottom: 1px solid var(--border-default);
      border-radius: 18px;
      padding: 14px 18px 18px;
    }
  }

  .sheet-handle {
    width: 36px;
    height: 4px;
    border-radius: 999px;
    background: rgba(235, 240, 255, 0.22);
    margin: 0 auto 10px;
    flex-shrink: 0;
  }

  @media (min-width: 720px) {
    .sheet-handle { display: none; }
  }

  .modal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-bottom: 10px;
    border-bottom: 1px solid var(--border-subtle);
    flex-shrink: 0;
  }

  .mh-teams {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
    align-items: center;
    gap: 7px;
    flex: 1;
    min-width: 0;
  }

  .mh-team {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .mh-team.right {
    justify-content: flex-end;
    text-align: right;
  }

  .mh-team img {
    border-radius: 5px;
    object-fit: contain;
    flex-shrink: 0;
  }

  .mh-team strong {
    font-size: 0.78rem;
    font-weight: 800;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mh-score {
    font-family: var(--font-display);
    font-size: 0.88rem;
    font-weight: 800;
    color: var(--accent-gold);
    white-space: nowrap;
  }

  .close-btn {
    width: 32px;
    height: 32px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-secondary);
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }

  .modal-body {
    display: grid;
    gap: 10px;
    padding-top: 10px;
    overflow-y: auto;
    overscroll-behavior: contain;
  }

  .game-pills {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .game-pills::-webkit-scrollbar { display: none; }

  .game-pill {
    flex-shrink: 0;
    min-height: 30px;
    padding: 0 12px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-secondary);
    font-size: 0.72rem;
    font-weight: 700;
  }

  .game-pill.active {
    border-color: var(--border-active);
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
    font-weight: 800;
  }

  .game-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .gm-chip {
    font-size: 0.68rem;
    padding: 3px 8px;
    border-radius: 999px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    color: var(--text-secondary);
  }

  .gm-chip strong { color: var(--text-primary); }

  .eval-strip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    padding: 9px 10px;
    border-radius: 10px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .ev-prob {
    font-size: 0.7rem;
    color: var(--text-secondary);
  }

  .ev-prob strong { color: var(--text-primary); }

  .ev-note {
    margin: 0;
    width: 100%;
    font-size: 0.7rem;
    color: var(--text-secondary);
  }

  .shot-grid {
    display: grid;
    gap: 8px;
  }

  .shot-grid img {
    width: 100%;
    border-radius: 10px;
    border: 1px solid var(--border-subtle);
  }

  .sides-grid {
    display: grid;
    grid-template-columns: 1fr;
    gap: 8px;
  }

  @media (min-width: 600px) {
    .sides-grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  .side-panel {
    display: grid;
    gap: 9px;
    padding: 10px;
    border-radius: 12px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .side-panel.blue.won { border-color: rgba(59, 130, 246, 0.42); }
  .side-panel.red.won { border-color: rgba(244, 63, 94, 0.42); }

  .sp-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .sp-side {
    display: block;
    font-size: 0.58rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
  }

  .side-panel.blue .sp-side { color: #60a5fa; }
  .side-panel.red .sp-side { color: #fb7185; }

  .sp-head strong {
    font-size: 0.82rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .win-tag {
    font-size: 0.58rem;
    font-weight: 800;
    padding: 2px 7px;
    border-radius: 999px;
    background: var(--accent-emerald-bg);
    color: var(--accent-emerald);
  }

  .sp-sec {
    display: grid;
    gap: 5px;
  }

  .sp-lbl {
    font-size: 0.6rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
  }

  .hero-list {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 5px;
  }

  .hero-chip {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: 4px 2px;
    border-radius: 8px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-primary);
    min-width: 0;
  }

  .hero-chip span {
    font-size: 0.56rem;
    font-weight: 700;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ban-list {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .ban-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px 2px 3px;
    border-radius: 999px;
    border: 1px solid rgba(244, 63, 94, 0.25);
    background: rgba(244, 63, 94, 0.07);
    color: var(--text-secondary);
    font-size: 0.62rem;
    font-weight: 700;
  }

  .sim-cta {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 42px;
    border-radius: 11px;
    background: var(--accent-gold);
    color: #0b0d12;
    font-size: 0.8rem;
    font-weight: 800;
    text-decoration: none;
  }

  @media (min-width: 1024px) {
    .intel-page {
      padding: 0 0 32px;
    }
    .sticky-dock {
      top: 0;
      margin: 0;
      padding: 0 0 12px;
      background: var(--bg-canvas);
    }
  }
</style>
