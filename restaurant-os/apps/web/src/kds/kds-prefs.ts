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
  /** Geracao do padrao de visualizacao que este dispositivo ja conheceu. */
  viewDefaults: number;
};

// A cozinha mantém a chave original (preferências já salvas seguem valendo).
function storageKey(kind: KdsKind) {
  return kind === "bar" ? "kds-prefs-bar-v1" : "kds-prefs-v1";
}

/*
 * GERACAO DO PADRAO DE VISUALIZACAO.
 *
 * Foco virou o padrao em 07/09/2026, mas padrao so alcanca quem nunca
 * escolheu — e TODO monitor ja tinha `view` gravado do tempo em que Fluxo era
 * o unico caminho. Na pratica o padrao novo nao chegou a ninguem: o quadro
 * continuou abrindo em Fluxo em todas as telas que ja tinham rodado uma vez.
 *
 * Esta marca separa "preferencia gravada" de "escolha feita". Um registro
 * anterior a geracao atual nao conta como escolha: `view`/`kioskView` voltam
 * ao padrao e o monitor abre no Foco. A praca fixada, a densidade e o resto
 * sobrevivem — essas foram escolhidas de verdade, e um monitor amarrado a
 * "Grelha" nao pode perder a amarra por causa de uma troca de padrao.
 *
 * Trocar o padrao de novo no futuro = subir este numero.
 */
const VIEW_DEFAULTS_GENERATION = 2;

const DEFAULTS: KdsPrefs = {
  view: "focus",
  kioskView: "focus",
  stationId: "ALL",
  density: "comfortable",
  historyOpen: false,
  viewDefaults: VIEW_DEFAULTS_GENERATION,
};

export function loadKdsPrefs(kind: KdsKind): KdsPrefs {
  try {
    const raw = localStorage.getItem(storageKey(kind));
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<KdsPrefs>;
    const escolheuVisualizacao =
      parsed.viewDefaults === VIEW_DEFAULTS_GENERATION;
    return {
      view:
        escolheuVisualizacao && isView(parsed.view)
          ? parsed.view
          : DEFAULTS.view,
      kioskView:
        escolheuVisualizacao && isView(parsed.kioskView)
          ? parsed.kioskView
          : DEFAULTS.kioskView,
      viewDefaults: VIEW_DEFAULTS_GENERATION,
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
