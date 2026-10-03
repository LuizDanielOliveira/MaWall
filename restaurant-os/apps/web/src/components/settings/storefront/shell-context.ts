import { createContext, useContext } from "react";
import type {
  StorefrontAreaId,
  StorefrontPanelId,
  StorefrontPreviewAnchor,
  StorefrontPreviewScreen,
} from "./areas";

/*
 * A CASCA DA ABA (SPEC §5): onde a pessoa esta e como ela anda.
 *
 * Tres caminhos para qualquer ajuste (SPEC §3): area -> cartao -> aba; indice
 * "/" -> item; clique no celular -> painel e aba. Os tres chamam o MESMO
 * `openPanel`, e e por isso que existe um contexto: o cartao do quadro, o item
 * do indice, o ponto clicavel da previa e o "Proximo" da jornada nao sabem uns
 * dos outros, e nenhum deles pode abrir um painel "do seu jeito".
 *
 * Fechar e GUARDADO: se o painel aberto tem rascunho composto nao salvo (um
 * cupom, uma semana de horarios), fechar, trocar de painel ou de area vira a
 * pergunta no rodape ("Descartar as alteracoes que nao foram salvas?") — nunca
 * um modal, nunca uma perda calada.
 */
export type StorefrontRoute = {
  area: StorefrontAreaId;
  panel: StorefrontPanelId | null;
  tab: string | null;
  index: boolean;
};

export type StorefrontShell = {
  route: StorefrontRoute;
  /** Abre uma area (fecha o painel; pergunta antes se houver rascunho). */
  goArea: (area: StorefrontAreaId) => void;
  /** Abre um painel na aba pedida (ou na primeira). */
  openPanel: (panel: StorefrontPanelId, tab?: string | null) => void;
  /** Fecha o painel aberto (guardado pelo rascunho composto). */
  closePanel: () => void;
  setTab: (tab: string) => void;
  openIndex: () => void;
  closeIndex: () => void;
  /** Celular (< 768 px): paineis e previa viram folha cheia. */
  mobile: boolean;
  /** O que a previa deve mostrar agora (segue o painel aberto). */
  previewScreen: StorefrontPreviewScreen;
  previewAnchor: StorefrontPreviewAnchor | null;
  /** Ha rascunho composto nao salvo em algum painel. */
  compositeDraft: boolean;
};

export const StorefrontShellContext = createContext<StorefrontShell | null>(
  null,
);

export function useStorefrontShell(): StorefrontShell {
  const shell = useContext(StorefrontShellContext);
  if (!shell) throw new Error("STOREFRONT_SHELL_MISSING");
  return shell;
}
