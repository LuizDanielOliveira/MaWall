import { useEffect, useState } from "react";

/**
 * Tema claro/escuro (D3 do plano-apex-total).
 *
 * A preferência é por dispositivo (localStorage), com três estados:
 * "system" (padrão — segue prefers-color-scheme), "light" e "dark".
 * O tema resolvido é estampado em <html data-theme="..."> e o CSS em
 * tokens.css faz o resto. Portais (modais, toast) ficam sob <html>,
 * então herdam o tema sem trabalho extra.
 */

export type ThemePreference = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "ros-theme";
const CHANGE_EVENT = "ros-theme-change";

function systemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

export function getThemePreference(): ThemePreference {
  if (typeof window === "undefined") return "light";
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (stored === "light" || stored === "dark" || stored === "system") {
    return stored;
  }
  // Default deliberadamente "light" (não "system") enquanto as telas com hex
  // hardcoded não passam pelo gate em dark — dark é opt-in via toggle.
  return "light";
}

export function resolveTheme(
  preference: ThemePreference = getThemePreference(),
): ResolvedTheme {
  return preference === "system" ? systemTheme() : preference;
}

function stamp(preference: ThemePreference) {
  document.documentElement.dataset.theme = resolveTheme(preference);
}

export function setThemePreference(preference: ThemePreference) {
  window.localStorage.setItem(STORAGE_KEY, preference);
  stamp(preference);
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

/** Aplica o tema salvo no boot e segue o sistema quando em "system". */
export function initTheme() {
  if (typeof window === "undefined") return;
  stamp(getThemePreference());
  window
    .matchMedia("(prefers-color-scheme: dark)")
    .addEventListener("change", () => {
      if (getThemePreference() === "system") {
        stamp("system");
        window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
      }
    });
}

/** Hook para UI de alternância (ex.: botão no shell). */
export function useTheme() {
  const [preference, setPreferenceState] = useState<ThemePreference>(() =>
    getThemePreference(),
  );
  const [resolved, setResolved] = useState<ResolvedTheme>(() => resolveTheme());

  useEffect(() => {
    const sync = () => {
      setPreferenceState(getThemePreference());
      setResolved(resolveTheme());
    };
    window.addEventListener(CHANGE_EVENT, sync);
    return () => window.removeEventListener(CHANGE_EVENT, sync);
  }, []);

  return {
    preference,
    resolved,
    setPreference: setThemePreference,
    /** Alterna claro/escuro a partir do tema resolvido atual. */
    toggle: () => setThemePreference(resolved === "dark" ? "light" : "dark"),
  };
}
