<script lang="ts">
  import type { TeamScoutingDossier } from "@mlbb/shared";
  import { HeroAvatar } from "@mlbb/ui";
  import { t } from "$lib/i18n";
  import { openHeroSheet } from "$lib/stores/hero-sheet";

  type HeroLite = {
    mlid: number;
    name: string;
    imageKey: string;
  };

  export let teams: TeamScoutingDossier[] = [];
  export let engineKey = "mpl_id_s18";
  export let heroByMlid: Map<number, HeroLite>;
  export let logoOf: (name: string) => string;
  export let handleLogoErr: (e: Event) => void;

  let selectedTeamName = "";

  $: if (teams.length > 0 && !teams.some((tm) => tm.teamName === selectedTeamName)) {
    selectedTeamName = teams[0].teamName;
  }

  $: activeTeam = teams.find((tm) => tm.teamName === selectedTeamName) ?? teams[0] ?? null;
  $: sigIds = activeTeam ? activeTeam.signaturePicks.map((p) => p.mlid).slice(0, 5).join(",") : "";
</script>

{#if teams.length > 0 && activeTeam}
  <section class="scouting-card" aria-label={$t.phase3.scoutingTitle}>
    <div class="sc-head">
      <div>
        <h2>{$t.phase3.scoutingTitle}</h2>
        <p>{$t.phase3.scoutingSub}</p>
      </div>
    </div>

    <!-- Horizontal Team Selector -->
    <div class="team-rail" role="tablist">
      {#each teams as tm (tm.teamName)}
        <button
          type="button"
          role="tab"
          aria-selected={activeTeam.teamName === tm.teamName}
          class="tm-pill"
          class:active={activeTeam.teamName === tm.teamName}
          on:click={() => (selectedTeamName = tm.teamName)}
        >
          <img src={logoOf(tm.teamName)} alt="" width="20" height="20" on:error={handleLogoErr} />
          <span class="tm-name">{tm.teamName}</span>
          <em class="tm-rec">{tm.wins}-{tm.losses}</em>
        </button>
      {/each}
    </div>

    <!-- Selected Team Dossier Body -->
    <div class="dossier-body">
      <div class="d-top">
        <div class="d-id">
          <img src={logoOf(activeTeam.teamName)} alt="" width="34" height="34" on:error={handleLogoErr} />
          <div>
            <strong>{activeTeam.teamName}</strong>
            <span>{activeTeam.mapsPlayed} {$t.phase3.mapsUnit} · {activeTeam.wins}W-{activeTeam.losses}L ({activeTeam.winRate.toFixed(1)}%)</span>
          </div>
        </div>
        <span class="tempo-pill">{($t.phase3.tempo as Record<string, string>)[activeTeam.tempoStyle] ?? activeTeam.tempoStyle}</span>
      </div>

      <div class="side-split">
        <div class="side-box blue">
          <span>{$t.phase3.blueWr}</span>
          <strong>{activeTeam.blueWinRate !== null ? `${activeTeam.blueWinRate.toFixed(0)}%` : "—"}</strong>
          <em>{activeTeam.blueWins}/{activeTeam.blueMaps}</em>
        </div>
        <div class="side-box red">
          <span>{$t.phase3.redWr}</span>
          <strong>{activeTeam.redWinRate !== null ? `${activeTeam.redWinRate.toFixed(0)}%` : "—"}</strong>
          <em>{activeTeam.redWins}/{activeTeam.redMaps}</em>
        </div>
      </div>

      <!-- Signature Picks -->
      {#if activeTeam.signaturePicks.length > 0}
        <div class="d-sec">
          <span class="d-lbl">{$t.phase3.signaturePicks}</span>
          <div class="hero-strip">
            {#each activeTeam.signaturePicks as p (p.mlid)}
              {@const h = heroByMlid.get(p.mlid)}
              <button type="button" class="h-chip" on:click={() => openHeroSheet(p.mlid, "stats")}>
                <HeroAvatar name={p.heroName} imageKey={h?.imageKey ?? ""} size={34} />
                <strong>{p.heroName}</strong>
                <span class="h-sub" class:high={p.winRate >= 55} class:low={p.winRate < 45}>
                  {p.picks}× · {p.winRate.toFixed(0)}%
                </span>
              </button>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Respect Bans Against Team -->
      {#if activeTeam.respectBansAgainst.length > 0}
        <div class="d-sec">
          <span class="d-lbl">{$t.phase3.respectBans}</span>
          <div class="ban-strip">
            {#each activeTeam.respectBansAgainst.slice(0, 4) as b (b.mlid)}
              {@const h = heroByMlid.get(b.mlid)}
              <button type="button" class="b-chip" on:click={() => openHeroSheet(b.mlid, "counter")}>
                <HeroAvatar name={b.heroName} imageKey={h?.imageKey ?? ""} size={24} />
                <span>{b.heroName}</span>
                <em>{b.banRate.toFixed(0)}%</em>
              </button>
            {/each}
          </div>
        </div>
      {/if}

      <!-- Top Core Duos -->
      {#if activeTeam.topDuos.length > 0}
        <div class="d-sec">
          <span class="d-lbl">{$t.phase3.coreDuos}</span>
          <div class="duo-list">
            {#each activeTeam.topDuos as d (`${d.mlidA}:${d.mlidB}`)}
              {@const ha = heroByMlid.get(d.mlidA)}
              {@const hb = heroByMlid.get(d.mlidB)}
              <div class="duo-row">
                <div class="duo-pair">
                  <HeroAvatar name={d.heroNameA} imageKey={ha?.imageKey ?? ""} size={24} />
                  <HeroAvatar name={d.heroNameB} imageKey={hb?.imageKey ?? ""} size={24} />
                  <strong>{d.heroNameA} + {d.heroNameB}</strong>
                </div>
                <span class="duo-stat">
                  {d.games} {$t.phase3.gameUnit} · <b class:high={d.winRate >= 55}>{d.winRate.toFixed(0)}% WR</b>
                </span>
              </div>
            {/each}
          </div>
        </div>
      {/if}

      {#if sigIds}
        <div class="d-actions">
          <a class="d-btn primary" href={`/counter-pick?hero=${sigIds}`}>
            {$t.phase3.counterTeamBtn} →
          </a>
          <a class="d-btn" href={`/draft-master?eng=${engineKey}&side=second&e=${sigIds}`}>
            {$t.phase3.simVsTeamBtn}
          </a>
        </div>
      {/if}
    </div>
  </section>
{/if}

<style>
  .scouting-card {
    display: grid;
    gap: 10px;
    padding: 13px;
    border-radius: var(--radius-lg);
    border: 1px solid rgba(245, 184, 65, 0.28);
    background: var(--bg-surface);
  }

  .sc-head h2 {
    font-size: 0.96rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .sc-head p {
    margin-top: 2px;
    font-size: 0.72rem;
    color: var(--text-secondary);
  }

  .team-rail {
    display: flex;
    gap: 6px;
    overflow-x: auto;
    scrollbar-width: none;
    padding-bottom: 2px;
  }

  .team-rail::-webkit-scrollbar {
    display: none;
  }

  .tm-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 9px;
    border-radius: 999px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-elevated);
    color: var(--text-secondary);
    font-size: 0.7rem;
    font-weight: 700;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .tm-pill img {
    border-radius: 4px;
    object-fit: contain;
  }

  .tm-pill.active {
    border-color: var(--border-active);
    background: var(--accent-gold-bg);
    color: var(--text-primary);
  }

  .tm-rec {
    font-style: normal;
    font-size: 0.62rem;
    font-weight: 800;
    color: var(--accent-gold);
  }

  .dossier-body {
    display: grid;
    gap: 11px;
    padding: 11px;
    border-radius: var(--radius-md);
    background: var(--bg-elevated);
    border: 1px solid var(--border-subtle);
  }

  .d-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .d-id {
    display: flex;
    align-items: center;
    gap: 9px;
    min-width: 0;
  }

  .d-id img {
    border-radius: 8px;
    object-fit: contain;
    flex-shrink: 0;
  }

  .d-id strong {
    display: block;
    font-size: 0.92rem;
    font-weight: 800;
    color: var(--text-primary);
  }

  .d-id span {
    font-size: 0.68rem;
    color: var(--text-secondary);
  }

  .tempo-pill {
    flex-shrink: 0;
    font-size: 0.6rem;
    font-weight: 800;
    padding: 3px 8px;
    border-radius: 999px;
    background: var(--accent-gold-bg);
    color: var(--accent-gold);
  }

  .side-split {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px;
  }

  .side-box {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 6px;
    padding: 7px 10px;
    border-radius: 9px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .side-box span {
    font-size: 0.64rem;
    font-weight: 700;
    color: var(--text-secondary);
  }

  .side-box strong {
    font-family: var(--font-display);
    font-size: 0.95rem;
    font-weight: 800;
  }

  .side-box.blue strong {
    color: #60a5fa;
  }

  .side-box.red strong {
    color: #fb7185;
  }

  .side-box em {
    font-style: normal;
    font-size: 0.6rem;
    color: var(--text-muted);
  }

  .d-sec {
    display: grid;
    gap: 6px;
  }

  .d-lbl {
    font-size: 0.64rem;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
  }

  .hero-strip {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 5px;
  }

  .h-chip {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: 6px 2px;
    border-radius: 9px;
    border: 1px solid var(--border-subtle);
    background: var(--bg-surface);
    color: var(--text-primary);
    min-width: 0;
  }

  .h-chip strong {
    font-size: 0.6rem;
    font-weight: 700;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .h-sub {
    font-size: 0.56rem;
    font-weight: 800;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .h-sub.high,
  .duo-stat b.high {
    color: var(--accent-emerald);
  }

  .h-sub.low {
    color: var(--accent-crimson);
  }

  .ban-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .b-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px 3px 4px;
    border-radius: 999px;
    border: 1px solid rgba(244, 63, 94, 0.3);
    background: rgba(244, 63, 94, 0.08);
    color: var(--text-primary);
    font-size: 0.66rem;
    font-weight: 700;
  }

  .b-chip em {
    font-style: normal;
    font-weight: 800;
    color: var(--accent-crimson);
  }

  .duo-list {
    display: grid;
    gap: 5px;
  }

  .duo-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 9px;
    background: var(--bg-surface);
    border: 1px solid var(--border-subtle);
  }

  .duo-pair {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
  }

  .duo-pair strong {
    font-size: 0.72rem;
    font-weight: 700;
    color: var(--text-primary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .duo-stat {
    font-size: 0.68rem;
    color: var(--text-secondary);
    white-space: nowrap;
  }

  .d-actions {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px;
  }

  .d-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 36px;
    padding: 0 10px;
    border-radius: 10px;
    border: 1px solid var(--border-default);
    background: var(--bg-surface);
    color: var(--text-primary);
    font-size: 0.74rem;
    font-weight: 800;
    text-decoration: none;
  }

  .d-btn.primary {
    background: var(--accent-gold);
    border-color: var(--accent-gold);
    color: #0b0d12;
  }
</style>
