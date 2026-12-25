import { writable } from "svelte/store";

export type HeroSheetTab = "stats" | "counter" | "build";

export interface HeroSheetState {
  open: boolean;
  mlid: number | null;
  tab: HeroSheetTab;
}

const initialState: HeroSheetState = {
  open: false,
  mlid: null,
  tab: "stats"
};

export const heroSheet = writable<HeroSheetState>(initialState);

export function openHeroSheet(mlid: number, tab: HeroSheetTab = "stats"): void {
  if (!Number.isInteger(mlid) || mlid <= 0) return;
  heroSheet.set({ open: true, mlid, tab });
}

export function setHeroSheetTab(tab: HeroSheetTab): void {
  heroSheet.update((state) => ({ ...state, tab }));
}

export function closeHeroSheet(): void {
  heroSheet.update((state) => ({ ...state, open: false }));
}
