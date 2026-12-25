import type { DraftLane } from "@mlbb/shared";
import { derived, writable } from "svelte/store";

const LEGACY_STORAGE_KEY = "mlbb:comfort-heroes:v1";
const SQUAD_STORAGE_KEY = "mlbb:squad-pool:v2";
const MAX_GENERAL_SIZE = 24;
const MAX_LANE_SIZE = 10;

export const SQUAD_LANES: DraftLane[] = ["exp", "jungle", "mid", "gold", "roam"];

export const SQUAD_LANE_SHORT: Record<DraftLane, string> = {
  exp: "EXP",
  jungle: "JGL",
  mid: "MID",
  gold: "GLD",
  roam: "ROM"
};

export interface SquadLaneSlot {
  lane: DraftLane;
  playerName: string;
  heroMlids: number[];
}

export interface SquadPoolState {
  slots: Record<DraftLane, SquadLaneSlot>;
  generalIds: number[];
}

function createEmptySquadState(): SquadPoolState {
  return {
    slots: {
      exp: { lane: "exp", playerName: "", heroMlids: [] },
      jungle: { lane: "jungle", playerName: "", heroMlids: [] },
      mid: { lane: "mid", playerName: "", heroMlids: [] },
      gold: { lane: "gold", playerName: "", heroMlids: [] },
      roam: { lane: "roam", playerName: "", heroMlids: [] }
    },
    generalIds: []
  };
}

function sanitizeIds(raw: unknown, max: number): number[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  for (const item of raw) {
    const id = Number(item);
    if (Number.isInteger(id) && id > 0) seen.add(id);
    if (seen.size >= max) break;
  }
  return Array.from(seen);
}

function readInitialSquadState(): SquadPoolState {
  const base = createEmptySquadState();
  if (typeof window === "undefined") return base;
  try {
    const rawV2 = window.localStorage.getItem(SQUAD_STORAGE_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<SquadPoolState>;
      for (const lane of SQUAD_LANES) {
        const slot = parsed?.slots?.[lane];
        if (slot) {
          base.slots[lane] = {
            lane,
            playerName: typeof slot.playerName === "string" ? slot.playerName.slice(0, 18) : "",
            heroMlids: sanitizeIds(slot.heroMlids, MAX_LANE_SIZE)
          };
        }
      }
      base.generalIds = sanitizeIds(parsed?.generalIds, MAX_GENERAL_SIZE);
      return base;
    }

    // Auto-migrate legacy v1 comfort pool so existing users keep their starred heroes.
    const rawV1 = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (rawV1) {
      base.generalIds = sanitizeIds(JSON.parse(rawV1), MAX_GENERAL_SIZE);
      persistSquadState(base);
    }
  } catch {
    // Ignore storage quota or private mode restrictions
  }
  return base;
}

function persistSquadState(state: SquadPoolState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SQUAD_STORAGE_KEY, JSON.stringify(state));
    // Keep v1 mirror in sync for safety
    const union = buildUnionSet(state);
    window.localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify([...union]));
  } catch {
    // Ignore storage restrictions
  }
}

function buildUnionSet(state: SquadPoolState): Set<number> {
  const out = new Set<number>(state.generalIds);
  for (const lane of SQUAD_LANES) {
    for (const id of state.slots[lane].heroMlids) out.add(id);
  }
  return out;
}

export const squadPool = writable<SquadPoolState>(readInitialSquadState());

// Backward-compatible union store used by HeroIntelSheet, Counter Lab, and Draft Room.
export const comfortPool = derived(squadPool, ($state) => buildUnionSet($state));

export function hydrateComfortPool(): void {
  squadPool.set(readInitialSquadState());
}

export function toggleSquadHero(lane: DraftLane, mlid: number): boolean {
  if (!Number.isInteger(mlid) || mlid <= 0) return false;
  let added = false;
  squadPool.update((current) => {
    const slot = current.slots[lane];
    const nextIds = new Set(slot.heroMlids);
    if (nextIds.has(mlid)) {
      nextIds.delete(mlid);
      added = false;
    } else {
      if (nextIds.size >= MAX_LANE_SIZE) {
        const oldest = nextIds.values().next().value;
        if (typeof oldest === "number") nextIds.delete(oldest);
      }
      nextIds.add(mlid);
      added = true;
    }
    const nextState: SquadPoolState = {
      ...current,
      slots: {
        ...current.slots,
        [lane]: {
          ...slot,
          heroMlids: Array.from(nextIds)
        }
      }
    };
    persistSquadState(nextState);
    return nextState;
  });
  return added;
}

export function setSquadPlayerName(lane: DraftLane, playerName: string): void {
  const cleaned = playerName.slice(0, 18);
  squadPool.update((current) => {
    const nextState: SquadPoolState = {
      ...current,
      slots: {
        ...current.slots,
        [lane]: {
          ...current.slots[lane],
          playerName: cleaned
        }
      }
    };
    persistSquadState(nextState);
    return nextState;
  });
}

export function clearSquadLane(lane: DraftLane): void {
  squadPool.update((current) => {
    const nextState: SquadPoolState = {
      ...current,
      slots: {
        ...current.slots,
        [lane]: {
          ...current.slots[lane],
          heroMlids: []
        }
      }
    };
    persistSquadState(nextState);
    return nextState;
  });
}

export function toggleComfortHero(mlid: number, preferredLane?: DraftLane): boolean {
  if (preferredLane && SQUAD_LANES.includes(preferredLane)) {
    return toggleSquadHero(preferredLane, mlid);
  }
  if (!Number.isInteger(mlid) || mlid <= 0) return false;
  let added = false;
  squadPool.update((current) => {
    const existsInSlot = SQUAD_LANES.some((lane) => current.slots[lane].heroMlids.includes(mlid));
    const nextGeneral = new Set(current.generalIds);
    const nextSlots = { ...current.slots };

    if (nextGeneral.has(mlid) || existsInSlot) {
      nextGeneral.delete(mlid);
      for (const lane of SQUAD_LANES) {
        if (nextSlots[lane].heroMlids.includes(mlid)) {
          nextSlots[lane] = {
            ...nextSlots[lane],
            heroMlids: nextSlots[lane].heroMlids.filter((id) => id !== mlid)
          };
        }
      }
      added = false;
    } else {
      if (nextGeneral.size >= MAX_GENERAL_SIZE) {
        const oldest = nextGeneral.values().next().value;
        if (typeof oldest === "number") nextGeneral.delete(oldest);
      }
      nextGeneral.add(mlid);
      added = true;
    }

    const nextState: SquadPoolState = {
      slots: nextSlots,
      generalIds: Array.from(nextGeneral)
    };
    persistSquadState(nextState);
    return nextState;
  });
  return added;
}

export function clearComfortPool(): void {
  const empty = createEmptySquadState();
  squadPool.set(empty);
  persistSquadState(empty);
}

export function getSquadBadgeForHero(
  mlid: number,
  state: SquadPoolState
): { lane: DraftLane | null; label: string } | null {
  for (const lane of SQUAD_LANES) {
    const slot = state.slots[lane];
    if (slot.heroMlids.includes(mlid)) {
      const trimmed = slot.playerName.trim();
      return {
        lane,
        label: trimmed || SQUAD_LANE_SHORT[lane]
      };
    }
  }
  if (state.generalIds.includes(mlid)) {
    return { lane: null, label: "Squad" };
  }
  return null;
}

export function getLanePoolSet(lane: string, state: SquadPoolState): Set<number> {
  const normalized = lane.toLowerCase() as DraftLane;
  if (SQUAD_LANES.includes(normalized)) {
    const laneIds = state.slots[normalized].heroMlids;
    if (laneIds.length > 0) return new Set(laneIds);
  }
  return buildUnionSet(state);
}
