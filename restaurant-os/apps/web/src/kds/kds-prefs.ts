import type { KdsKind, KdsView } from "./kds-model";

/**
 * Preferências persistidas do KDS (por dispositivo E por fila): visualização
 * escolhida, praça fixada no modo cozinha e histórico aberto. Cada monitor
 * pode ficar vinculado a uma estação e reencontrar seu estado após recarregar.
 */

export type KdsPrefs = {
  view: KdsView;
  kioskView: KdsView;
  stationId: string;
  density: "comfortable" | "compact";
  historyOpen: boolean;
};

// A cozinha mantém a chave original (preferências já salvas seguem valendo).
function storageKey(kind: KdsKind) {
  return kind === "bar" ? "kds-prefs-bar-v1" : "kds-prefs-v1";
}

// Foco e o padrao desde 07/09/2026; quem ja tinha salvo outro modo continua
// nele (a preferencia gravada vence o padrao).
const DEFAULTS: KdsPrefs = {
  view: "focus",
  kioskView: "focus",
  stationId: "ALL",
  density: "comfortable",
  historyOpen: false,
};

export function loadKdsPrefs(kind: KdsKind): KdsPrefs {
  try {
    const raw = localStorage.getItem(storageKey(kind));
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<KdsPrefs>;
    return {
      view: isView(parsed.view) ? parsed.view : DEFAULTS.view,
      kioskView: isView(parsed.kioskView)
        ? parsed.kioskView
        : DEFAULTS.kioskView,
      stationId:
        typeof parsed.stationId === "string" ? parsed.stationId : "ALL",
      density:
        parsed.density === "compact" || parsed.density === "comfortable"
          ? parsed.density
          : DEFAULTS.density,
      historyOpen: Boolean(parsed.historyOpen),
    };
  } catch {
    return DEFAULTS;
  }
}

export function saveKdsPrefs(kind: KdsKind, patch: Partial<KdsPrefs>) {
  try {
    const next = { ...loadKdsPrefs(kind), ...patch };
    localStorage.setItem(storageKey(kind), JSON.stringify(next));
  } catch {
    /* melhor esforço */
  }
}

function isView(value: unknown): value is KdsView {
  return (
    value === "focus" ||
    value === "flow" ||
    value === "stations" ||
    value === "grid" ||
    value === "pass"
  );
}
