import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type MutableRefObject,
} from "react";
import type { StorefrontPanelId } from "./areas";

/*
 * O QUE UM PAINEL PODE PEDIR A GAVETA — e nada alem disto.
 *
 * O painel e o CONTEUDO; a gaveta (StorefrontDrawer) e quem desenha cabecalho,
 * abas e rodape, para que os 32 paineis tenham UM jeito de fechar, UM jeito de
 * gravar e UMA pergunta de descarte. Um painel diz o que precisa chamando
 * `usePanelChrome` uma vez, com o estado atual:
 *
 *  - `footer`: o modelo de gravacao dito em voz alta (SPEC §1.2 item 9).
 *      simple -> "Cada campo salva sozinho quando voce sai dele." + Concluir
 *      list   -> uma frase sobre a lista + Concluir
 *      draft  -> "Salvar <objeto>" (apagado e "Nada mudou ainda" sem rascunho)
 *                + "Descartar" quando ha rascunho. Com `dirty`, fechar, trocar
 *                de painel ou de area PERGUNTA antes, no proprio rodape.
 *  - `tabs`: estreitar as abas do registro (o editor de um cupom troca
 *    "Cupons/Uso" por "Desconto/Quem pode usar/Na vitrine/Quando").
 *  - `heading`: trocar a pergunta por um titulo (o codigo do cupom) com o
 *    "‹ Todos os cupons" de volta.
 *  - `extra`: um botao a esquerda do rodape ("Usar visual padrao").
 *
 * As funcoes sao lidas no CLIQUE (por referencia), e o resto vira uma
 * assinatura: a gaveta so redesenha quando algo visivel mudou.
 */
export type PanelFooter =
  | { mode: "simple" }
  | { mode: "list"; hint: string }
  | {
      mode: "draft";
      /** "Salvar cupom", "Salvar semana"… */
      label: string;
      dirty: boolean;
      saving?: boolean;
      /** Frase do erro da ultima tentativa; o botao vira "Tentar de novo". */
      error?: string | null;
      /** Quando a ultima gravacao deste objeto terminou (epoch ms). */
      savedAt?: number | null;
      /** Falso quando o rascunho existe mas ainda nao e gravavel. */
      canSave?: boolean;
      onSave: () => void;
      onDiscard: () => void;
    };

export type PanelChrome = {
  footer?: PanelFooter;
  tabs?: readonly string[] | null;
  heading?: {
    title: string;
    back?: { label: string; onBack: () => void };
  } | null;
  extra?: { label: string; onClick: () => void; disabled?: boolean } | null;
};

export type PanelChromeEntry = {
  ref: MutableRefObject<PanelChrome>;
  signature: string;
};

export type PanelHost = {
  panel: StorefrontPanelId;
  /** O painel e o aberto agora (os outros ficam montados e escondidos). */
  active: boolean;
  /** A aba deste painel (a ultima usada, quando escondido). */
  tab: string | null;
  setTab: (tab: string) => void;
  publish: (panel: StorefrontPanelId, entry: PanelChromeEntry | null) => void;
};

export const PanelHostContext = createContext<PanelHost | null>(null);

export function chromeSignature(chrome: PanelChrome): string {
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

/** O painel declara rodape, abas e titulo. Uma chamada por painel. */
export function usePanelChrome(chrome: PanelChrome): void {
  const host = useContext(PanelHostContext);
  const ref = useRef(chrome);
  ref.current = chrome;
  const signature = chromeSignature(chrome);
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
export function usePanelTab(): {
  tab: string | null;
  setTab: (tab: string) => void;
  active: boolean;
} {
  const host = useContext(PanelHostContext);
  return {
    tab: host?.tab ?? null,
    setTab: host?.setTab ?? (() => undefined),
    active: host?.active ?? false,
  };
}

export const panelTabId = (panel: StorefrontPanelId, tab: string) =>
  `sfx-tab-${panel}-${tab}`;
export const panelTabpanelId = (panel: StorefrontPanelId, tab: string) =>
  `sfx-tabpanel-${panel}-${tab}`;
