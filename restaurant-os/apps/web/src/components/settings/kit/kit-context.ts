import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type MutableRefObject,
} from "react";
import type { KitRoute, KitTabDef } from "./kit-types";

/*
 * A CASCA DA ABA E O QUE UM PAINEL PODE PEDIR A GAVETA.
 *
 * Mesmo contrato da Loja publica (`storefront/shell-context.ts` e
 * `storefront/panel-chrome.ts`), sem o registro e o motor dela: o cartao do
 * quadro, a linha do Inicio, o ladrilho do celular e o indice chamam o MESMO
 * `openPanel`, e nenhum deles abre um painel "do seu jeito". O painel e o
 * CONTEUDO; a gaveta desenha cabecalho, abas e rodape — UM jeito de fechar,
 * UM jeito de gravar, UMA pergunta de descarte.
 */
export type KitShellApi = {
  def: KitTabDef;
  route: KitRoute;
  goArea: (area: string) => void;
  openPanel: (panel: string, tab?: string | null) => void;
  closePanel: () => void;
  setTab: (tab: string) => void;
  openIndex: () => void;
  closeIndex: () => void;
  /** Celular (< 768 px): paineis e previa viram folha cheia. */
  mobile: boolean;
  /** Ha rascunho composto nao salvo em algum painel. */
  compositeDraft: boolean;
  /** Full modules open in the page rather than an overlay. */
  inlinePanels?: boolean;
};

export const KitShellContext = createContext<KitShellApi | null>(null);

export function useKitShell(): KitShellApi {
  const shell = useContext(KitShellContext);
  if (!shell) throw new Error("SETTINGS_KIT_SHELL_MISSING");
  return shell;
}

/**
 * O rodape dito em voz alta:
 *  - simple: "Cada escolha salva sozinha." + Concluir;
 *  - list: uma frase sobre a lista (ou sobre o botao proprio) + Concluir;
 *  - draft: "Salvar <objeto>" apagado com "Nada mudou ainda", aceso com "Nao
 *    salvo" + Descartar; com `dirty`, fechar ou trocar PERGUNTA no rodape.
 */
export type KitFooter =
  | { mode: "simple"; hint?: string }
  | { mode: "list"; hint: string }
  | {
      mode: "draft";
      label: string;
      dirty: boolean;
      saving?: boolean;
      error?: string | null;
      savedAt?: number | null;
      canSave?: boolean;
      onSave: () => void;
      onDiscard: () => void;
    };

export type KitChrome = {
  footer?: KitFooter;
  tabs?: readonly string[] | null;
  heading?: {
    title: string;
    back?: { label: string; onBack: () => void };
  } | null;
  extra?: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
    confirmDiscard?: boolean;
  } | null;
};

export type KitChromeEntry = {
  ref: MutableRefObject<KitChrome>;
  signature: string;
};

export type KitPanelHost = {
  panel: string;
  active: boolean;
  tab: string | null;
  setTab: (tab: string) => void;
  publish: (panel: string, entry: KitChromeEntry | null) => void;
};

export const KitPanelHostContext = createContext<KitPanelHost | null>(null);

export function kitChromeSignature(chrome: KitChrome): string {
  const footer = chrome.footer;
  return JSON.stringify({
    footer: footer
      ? footer.mode === "draft"
        ? {
            mode: footer.mode,
            label: footer.label,
            dirty: footer.dirty,
            saving: Boolean(footer.saving),
            error: footer.error ?? null,
            savedAt: footer.savedAt ?? null,
            canSave: footer.canSave ?? true,
          }
        : footer
      : null,
    tabs: chrome.tabs ?? null,
    heading: chrome.heading
      ? {
          title: chrome.heading.title,
          back: chrome.heading.back?.label ?? null,
        }
      : null,
    extra: chrome.extra
      ? { label: chrome.extra.label, disabled: Boolean(chrome.extra.disabled) }
      : null,
  });
}

/**
 * O painel declara rodape, abas e titulo — uma chamada por painel. As funcoes
 * sao lidas no CLIQUE pela referencia mais recente; o resto vira assinatura,
 * e a gaveta so redesenha quando algo visivel mudou.
 */
export function useKitPanelChrome(chrome: KitChrome): void {
  const host = useContext(KitPanelHostContext);
  const ref = useRef(chrome);
  ref.current = chrome;
  const signature = kitChromeSignature(chrome);
  const panel = host?.panel;
  const publish = host?.publish;
  useLayoutEffect(() => {
    if (panel && publish) publish(panel, { ref, signature });
  }, [panel, publish, signature]);
  useLayoutEffect(
    () => () => {
      if (panel && publish) publish(panel, null);
    },
    [panel, publish],
  );
}

/** A aba do painel em que o componente esta (e como trocar). */
export function useKitPanelTab(): {
  tab: string | null;
  setTab: (tab: string) => void;
  active: boolean;
  panel: string | null;
} {
  const host = useContext(KitPanelHostContext);
  return {
    tab: host?.tab ?? null,
    setTab: host?.setTab ?? (() => undefined),
    active: host?.active ?? false,
    panel: host?.panel ?? null,
  };
}
