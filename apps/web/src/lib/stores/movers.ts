import { derived, writable } from "svelte/store";
import { fetchMetaMovers } from "$lib/tournament-engines";

export type MoverEntry = {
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

export type MoversPayload = {
  timeframe: string;
  rankScope: string;
  rising: MoverEntry[];
  banSurge: MoverEntry[];
  falling: MoverEntry[];
};

export const moversData = writable<MoversPayload | null>(null);
export const moversLoading = writable(false);

let fetchedAt = 0;
let inflight: Promise<MoversPayload | null> | null = null;

export async function ensureMoversLoaded(force = false): Promise<MoversPayload | null> {
  if (!force && fetchedAt && Date.now() - fetchedAt < 5 * 60 * 1000) {
    return null;
  }
  if (inflight) return inflight;
  moversLoading.set(true);
  inflight = fetchMetaMovers()
    .then((res) => {
      if (res && Array.isArray(res.rising)) {
        moversData.set(res);
        fetchedAt = Date.now();
        return res;
      }
      return null;
    })
    .finally(() => {
      moversLoading.set(false);
      inflight = null;
    });
  return inflight;
}

export type HeroTrendBadge = {
  direction: "up" | "down" | "ban";
  delta: number;
};

export const moverByMlid = derived(moversData, ($data) => {
  const map = new Map<number, HeroTrendBadge>();
  if (!$data) return map;
  for (const row of $data.rising) {
    if (!map.has(row.mlid) && row.winDelta > 0) {
      map.set(row.mlid, { direction: "up", delta: row.winDelta });
    }
  }
  for (const row of $data.falling) {
    if (!map.has(row.mlid) && row.winDelta < 0) {
      map.set(row.mlid, { direction: "down", delta: row.winDelta });
    }
  }
  for (const row of $data.banSurge) {
    if (!map.has(row.mlid) && row.banDelta >= 2) {
      map.set(row.mlid, { direction: "ban", delta: row.banDelta });
    }
  }
  return map;
});
