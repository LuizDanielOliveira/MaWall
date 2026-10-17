import type { KitRoute } from "./kit-types";
import type { KitFieldState } from "./kit-fields";

/*
 * A MEMORIA DE UMA ABA DO KIT MORA FORA DA ARVORE DO REACT.
 *
 * Trocar fuso, moeda ou idioma remonta o app inteiro
 * (`app/settings-context.tsx`: `<div key={regionKey}>` — e assim que toda
 * tela passa a formatar dinheiro e data do jeito novo). Para a aba Geral isso
 * e TODA gravacao: os tres campos dela sao exatamente os tres da chave. Com a
 * rota e o estado de gravacao num `useState`, cada "Salvo" durava menos de um
 * quadro: a gaveta fechava, a aba voltava ao Inicio, o foco caia em `<body>`
 * e o "Salvo as 19:41" nunca era lido (verificacao de 11/10/2026, B2). O
 * mesmo acontece em QUALQUER aba quando outra pessoa troca a regiao da
 * filial: o evento `settings.updated` remonta este aparelho tambem.
 *
 * A casca da Loja publica ja guarda o lugar fora dela (no motor, por ref),
 * mas o motor dela mora dentro da arvore que remonta. Aqui a memoria e do
 * modulo: vive o que a sessao vive, so em memoria (nada em `localStorage`),
 * presa a identidade de quem esta na tela (`settingsDraftScope` com a epoca
 * da sessao). Outra identidade nunca le a memoria da anterior.
 *
 * O que ela guarda, por aba:
 *  - onde a pessoa estava (area, painel, aba do painel), os paineis ja
 *    montados e a ultima aba de cada um;
 *  - o controle que tinha o foco quando a casca saiu da tela;
 *  - a hora da ultima gravacao aceita de cada campo ("Salvo as 19:41").
 *
 * A RETOMADA TEM PRAZO. A casca anota quando saiu da tela; se voltar em ate
 * `KIT_RESUME_MS`, reabre o mesmo painel e devolve o foco — e uma remontagem,
 * a pessoa nao foi a lugar nenhum. Passado o prazo, ela saiu de proposito, e
 * a aba abre do comeco como sempre. O selo de gravacao tem o seu prazo
 * (`KIT_SAVED_MARK_MS`): "Salvo as 19:41" num campo que outra pessoa pode ter
 * mudado uma hora depois seria uma frase velha com cara de nova.
 */
export const KIT_RESUME_MS = 30_000;
export const KIT_SAVED_MARK_MS = 120_000;

/** Como achar de novo o controle que tinha o foco. */
export type KitFocusMark = {
  /** `data-field` do campo (e `data-value` da opcao, quando ha). */
  field?: string;
  value?: string;
  /** `data-card` de um cartao do quadro. */
  card?: string;
  /** `data-panel` de uma linha do celular. */
  row?: string;
};

export type KitTabMemory = {
  route: KitRoute | null;
  mounted: string[];
  lastTabs: Partial<Record<string, string>>;
  /** Quando a casca saiu da tela pela ultima vez (ms), ou null se esta nela. */
  leftAt: number | null;
  focus: KitFocusMark | null;
  /** Campo -> hora da ultima gravacao aceita. */
  saved: Partial<Record<string, number>>;
  lastSavedAt: number | null;
  /** Pedidos pendentes/recusados sobrevivem a troca de aba da mesma sessao. */
  writes: KitWriteState;
};

export type KitWriteState = {
  fields: Partial<Record<string, KitFieldState>>;
  requested: Partial<Record<string, unknown>>;
};

function emptyMemory(): KitTabMemory {
  return {
    route: null,
    mounted: [],
    lastTabs: {},
    leftAt: null,
    focus: null,
    saved: {},
    lastSavedAt: null,
    writes: { fields: {}, requested: {} },
  };
}

let owner: string | null = null;
const tabs = new Map<string, KitTabMemory>();
const identities = new WeakMap<KitTabMemory, { scope: string; tab: string }>();
const writeListeners = new WeakMap<KitTabMemory, Set<() => void>>();

/**
 * A memoria da aba `tab` para a identidade `scope`. Sem identidade (teste,
 * historia de componente) devolve uma memoria nova a cada chamada: nada e
 * compartilhado entre montagens.
 */
export function kitTabMemory(
  scope: string | null | undefined,
  tab: string,
): KitTabMemory {
  if (!scope) return emptyMemory();
  if (scope !== owner) {
    tabs.clear();
    owner = scope;
  }
  let memory = tabs.get(tab);
  if (!memory) {
    memory = emptyMemory();
    tabs.set(tab, memory);
    identities.set(memory, { scope, tab });
  }
  return memory;
}

/** Consulta sem readotar uma identidade antiga quando uma resposta atrasa. */
export function kitMemoryIsCurrent(memory: KitTabMemory): boolean {
  const identity = identities.get(memory);
  return Boolean(
    identity && owner === identity.scope && tabs.get(identity.tab) === memory,
  );
}

export function kitSubscribeWrites(
  memory: KitTabMemory,
  listener: () => void,
): () => void {
  let listeners = writeListeners.get(memory);
  if (!listeners) {
    listeners = new Set();
    writeListeners.set(memory, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Snapshot imutavel: a nova montagem observa a resposta da montagem antiga. */
export function kitUpdateWrites(
  memory: KitTabMemory,
  update: (current: KitWriteState) => KitWriteState,
): void {
  memory.writes = update(memory.writes);
  for (const listener of writeListeners.get(memory) ?? []) listener();
}

/** Esquece tudo (troca de identidade forcada; testes). */
export function resetKitSession(): void {
  tabs.clear();
  owner = null;
}

/**
 * A casca voltou dentro do prazo: e uma remontagem, nao uma visita nova.
 *
 * `leftAt === null` com rota guardada quer dizer que a casca anterior AINDA
 * esta na tela: numa remontagem por `key`, o React desenha a arvore nova
 * antes de desmontar a velha, entao quem esta chegando encontra a memoria
 * "viva". E a mesma remontagem — retoma.
 */
export function kitShouldResume(memory: KitTabMemory, now: number): boolean {
  return (
    memory.route !== null &&
    (memory.leftAt === null || now - memory.leftAt <= KIT_RESUME_MS)
  );
}

/** As gravacoes recentes o bastante para o selo "Salvo as HH:MM" valer. */
export function kitFreshSaves(
  memory: KitTabMemory,
  now: number,
): { fields: Partial<Record<string, number>>; lastSavedAt: number | null } {
  const fields: Partial<Record<string, number>> = {};
  for (const [field, at] of Object.entries(memory.saved)) {
    if (at !== undefined && now - at <= KIT_SAVED_MARK_MS) fields[field] = at;
  }
  const last = memory.lastSavedAt;
  return {
    fields,
    lastSavedAt: last !== null && now - last <= KIT_SAVED_MARK_MS ? last : null,
  };
}

/** Anota uma gravacao aceita (chamado pelo motor, montado ou nao). */
export function kitRecordSave(
  memory: KitTabMemory,
  fields: readonly string[],
  at: number,
): void {
  for (const field of fields) memory.saved[field] = at;
  memory.lastSavedAt = at;
  kitUpdateWrites(memory, (current) => {
    const next = {
      fields: { ...current.fields },
      requested: { ...current.requested },
    };
    for (const field of fields) {
      delete next.fields[field];
      delete next.requested[field];
    }
    return next;
  });
}

/** O que identifica o controle focado dentro da casca, ou null. */
export function kitFocusMarkOf(
  shell: HTMLElement | null,
  active: Element | null,
): KitFocusMark | null {
  if (!shell || !(active instanceof HTMLElement) || !shell.contains(active))
    return null;
  const field = active.closest<HTMLElement>("[data-field]");
  if (field?.dataset.field) {
    const option = active.closest<HTMLElement>("[data-value]");
    return option?.dataset.value !== undefined && field.contains(option)
      ? { field: field.dataset.field, value: option.dataset.value }
      : { field: field.dataset.field };
  }
  const card = active.closest<HTMLElement>("[data-card]");
  if (card?.dataset.card) return { card: card.dataset.card };
  const row = active.closest<HTMLElement>(".skit-mcard[data-panel]");
  if (row?.dataset.panel) return { row: row.dataset.panel };
  return null;
}

const CONTROL =
  "button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

/** O controle que a marca descreve, se ele esta na tela agora. */
export function kitFindFocus(
  shell: HTMLElement | null,
  mark: KitFocusMark,
): HTMLElement | null {
  if (!shell) return null;
  const quote = (value: string) => value.replace(/["\\]/g, "\\$&");
  let found: HTMLElement | null = null;
  if (mark.field) {
    // O mesmo campo pode aparecer no quadro e no painel: vale o que esta
    // visivel (o do painel aberto).
    const fields = shell.querySelectorAll<HTMLElement>(
      `[data-field="${quote(mark.field)}"]`,
    );
    for (const field of fields) {
      const candidate =
        mark.value !== undefined
          ? field.querySelector<HTMLElement>(
              `[data-value="${quote(mark.value)}"]`,
            )
          : field.querySelector<HTMLElement>(CONTROL);
      if (candidate && visible(candidate)) {
        found = candidate;
        break;
      }
    }
  } else if (mark.card) {
    found = shell.querySelector<HTMLElement>(
      `[data-card="${quote(mark.card)}"] .skit-card__open`,
    );
  } else if (mark.row) {
    found = shell.querySelector<HTMLElement>(
      `.skit-mcard[data-panel="${quote(mark.row)}"]`,
    );
  }
  return found && visible(found) ? found : null;
}

function visible(element: HTMLElement): boolean {
  return (
    !element.closest("[hidden], [inert]") &&
    !(element as HTMLButtonElement).disabled
  );
}
