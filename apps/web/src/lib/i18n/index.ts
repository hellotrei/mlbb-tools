import { browser } from "$app/environment";
import { derived, writable } from "svelte/store";
import { id } from "./id";
import { en } from "./en";
import type { Dictionary, Locale } from "./types";

export type { Dictionary, Locale };

const COOKIE_NAME = "dax_lang";
const STORAGE_KEY = "dax_lang";

export const dictionaries: Record<Locale, Dictionary> = { id, en };

export const locale = writable<Locale>("id");

export const t = derived(locale, ($locale) => dictionaries[$locale] ?? id);

export function normalizeLocale(raw: unknown): Locale {
  return raw === "en" ? "en" : "id";
}

export function initLocale(initial?: string | null): void {
  const next = normalizeLocale(initial);
  locale.set(next);
  if (browser) {
    document.documentElement.lang = next;
  }
}

export function setLocale(next: Locale): void {
  const valid = normalizeLocale(next);
  locale.set(valid);
  if (!browser) return;
  document.documentElement.lang = valid;
  try {
    localStorage.setItem(STORAGE_KEY, valid);
  } catch {
    // ignore storage errors
  }
  document.cookie = `${COOKIE_NAME}=${valid}; path=/; max-age=31536000; SameSite=Lax`;
}

export function hydrateClientLocale(fallback: Locale = "id"): void {
  if (!browser) return;
  const cookieMatch = document.cookie.match(/(?:^|;\s*)dax_lang=(id|en)(?:;|$)/);
  if (cookieMatch) {
    initLocale(cookieMatch[1]);
    return;
  }
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "id" || stored === "en") {
      setLocale(stored);
      return;
    }
  } catch {
    // ignore
  }
  initLocale(fallback);
}
