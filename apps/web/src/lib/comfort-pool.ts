import { writable } from "svelte/store";

const STORAGE_KEY = "mlbb:comfort-heroes:v1";
const MAX_POOL_SIZE = 24;

function readInitialPool(): Set<number> {
  if (typeof window === "undefined") return new Set<number>();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set<number>();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set<number>();
    const ids = parsed
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n > 0)
      .slice(0, MAX_POOL_SIZE);
    return new Set<number>(ids);
  } catch {
    return new Set<number>();
  }
}

function persistPool(next: Set<number>): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
  } catch {
    // Ignore storage quota or private mode restrictions
  }
}

export const comfortPool = writable<Set<number>>(readInitialPool());

export function hydrateComfortPool(): void {
  comfortPool.set(readInitialPool());
}

export function toggleComfortHero(mlid: number): boolean {
  if (!Number.isInteger(mlid) || mlid <= 0) return false;
  let added = false;
  comfortPool.update((current) => {
    const next = new Set(current);
    if (next.has(mlid)) {
      next.delete(mlid);
      added = false;
    } else {
      if (next.size >= MAX_POOL_SIZE) {
        const oldest = next.values().next().value;
        if (typeof oldest === "number") next.delete(oldest);
      }
      next.add(mlid);
      added = true;
    }
    persistPool(next);
    return next;
  });
  return added;
}

export function clearComfortPool(): void {
  const empty = new Set<number>();
  comfortPool.set(empty);
  persistPool(empty);
}
