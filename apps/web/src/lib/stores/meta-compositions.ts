import { writable } from "svelte/store";
import type { MetaCompositionItem } from "@mlbb/shared";
import { fetchMetaCompositions } from "$lib/tournament-engines";

export const compositionsByEngine = writable<Record<string, MetaCompositionItem[]>>({});
export const compositionsLoading = writable<Record<string, boolean>>({});

const cacheTimestamp = new Map<string, number>();
const inflight = new Map<string, Promise<MetaCompositionItem[]>>();

export async function ensureMetaCompositions(
  engineId: string,
  limit = 5
): Promise<MetaCompositionItem[]> {
  const ts = cacheTimestamp.get(engineId) ?? 0;
  if (ts && Date.now() - ts < 5 * 60 * 1000) {
    let existing: MetaCompositionItem[] = [];
    const unsub = compositionsByEngine.subscribe((map) => {
      existing = map[engineId] ?? [];
    });
    unsub();
    if (existing.length > 0) return existing;
  }

  const running = inflight.get(engineId);
  if (running) return running;

  compositionsLoading.update((m) => ({ ...m, [engineId]: true }));

  const promise = fetchMetaCompositions(engineId, limit)
    .then((res) => {
      const items = res?.items ?? [];
      compositionsByEngine.update((m) => ({ ...m, [engineId]: items }));
      if (items.length > 0) cacheTimestamp.set(engineId, Date.now());
      return items;
    })
    .finally(() => {
      compositionsLoading.update((m) => ({ ...m, [engineId]: false }));
      inflight.delete(engineId);
    });

  inflight.set(engineId, promise);
  return promise;
}
