import { writable } from "svelte/store";

export type SeriesFormat = "bo1" | "bo3" | "bo5" | "bo7";
export type FearlessMode = "none" | "global" | "team_only";

export interface SeriesGameRecord {
  gameNumber: number;
  winner: "ally" | "enemy";
  allySide: "blue" | "red";
  allyMlids: number[];
  enemyMlids: number[];
  allyBans: number[];
  enemyBans: number[];
  allyDraftProb?: number | null;
}

export interface SeriesDraftState {
  format: SeriesFormat;
  fearlessMode: FearlessMode;
  allyWins: number;
  enemyWins: number;
  games: SeriesGameRecord[];
}

const STORAGE_KEY = "mlbb:series-draft:v1";

function createDefaultState(): SeriesDraftState {
  return {
    format: "bo1",
    fearlessMode: "global",
    allyWins: 0,
    enemyWins: 0,
    games: []
  };
}

function readInitialState(): SeriesDraftState {
  if (typeof window === "undefined") return createDefaultState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw) as Partial<SeriesDraftState>;
    const format: SeriesFormat =
      parsed.format === "bo3" || parsed.format === "bo5" || parsed.format === "bo7"
        ? parsed.format
        : "bo1";
    const fearlessMode: FearlessMode =
      parsed.fearlessMode === "none" || parsed.fearlessMode === "team_only"
        ? parsed.fearlessMode
        : "global";
    const games = Array.isArray(parsed.games) ? parsed.games.slice(0, 7) : [];
    const allyWins = games.filter((g) => g.winner === "ally").length;
    const enemyWins = games.filter((g) => g.winner === "enemy").length;
    return { format, fearlessMode, allyWins, enemyWins, games };
  } catch {
    return createDefaultState();
  }
}

function persist(state: SeriesDraftState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage limits
  }
}

export const seriesDraft = writable<SeriesDraftState>(readInitialState());

export function hydrateSeriesDraft(): void {
  seriesDraft.set(readInitialState());
}

export function getSeriesWinTarget(format: SeriesFormat): number {
  if (format === "bo3") return 2;
  if (format === "bo5") return 3;
  if (format === "bo7") return 4;
  return 1;
}

export function startNewSeries(format: SeriesFormat, fearlessMode: FearlessMode): void {
  const next: SeriesDraftState = {
    format,
    fearlessMode: format === "bo1" ? "none" : fearlessMode,
    allyWins: 0,
    enemyWins: 0,
    games: []
  };
  seriesDraft.set(next);
  persist(next);
}

export function configureSeries(format: SeriesFormat, fearlessMode: FearlessMode): void {
  seriesDraft.update((cur) => {
    const next: SeriesDraftState = {
      ...cur,
      format,
      fearlessMode: format === "bo1" ? "none" : fearlessMode
    };
    persist(next);
    return next;
  });
}

export function recordSeriesGame(game: Omit<SeriesGameRecord, "gameNumber">): void {
  seriesDraft.update((cur) => {
    const gameNumber = cur.games.length + 1;
    const nextGames = [...cur.games, { ...game, gameNumber }];
    const next: SeriesDraftState = {
      ...cur,
      games: nextGames,
      allyWins: nextGames.filter((g) => g.winner === "ally").length,
      enemyWins: nextGames.filter((g) => g.winner === "enemy").length
    };
    persist(next);
    return next;
  });
}

export function resetSeries(): void {
  const next = createDefaultState();
  seriesDraft.set(next);
  persist(next);
}

/**
 * Returns a Map<mlid, gameNumber> of heroes locked by Fearless Draft rules
 * for the given acting side ("ally" | "enemy").
 */
export function getFearlessLockedForSide(
  state: SeriesDraftState,
  side: "ally" | "enemy"
): Map<number, number> {
  const locked = new Map<number, number>();
  if (state.format === "bo1" || state.fearlessMode === "none") return locked;

  for (const g of state.games) {
    if (state.fearlessMode === "global") {
      for (const id of g.allyMlids) {
        if (!locked.has(id)) locked.set(id, g.gameNumber);
      }
      for (const id of g.enemyMlids) {
        if (!locked.has(id)) locked.set(id, g.gameNumber);
      }
    } else if (side === "ally") {
      for (const id of g.allyMlids) {
        if (!locked.has(id)) locked.set(id, g.gameNumber);
      }
    } else {
      for (const id of g.enemyMlids) {
        if (!locked.has(id)) locked.set(id, g.gameNumber);
      }
    }
  }
  return locked;
}

/**
 * Returns all locked heroes across both teams (for UI scoreboard summary).
 */
export function getAllFearlessLocked(state: SeriesDraftState): Map<number, number> {
  const locked = new Map<number, number>();
  if (state.format === "bo1" || state.fearlessMode === "none") return locked;
  for (const g of state.games) {
    for (const id of [...g.allyMlids, ...g.enemyMlids]) {
      if (!locked.has(id)) locked.set(id, g.gameNumber);
    }
  }
  return locked;
}
