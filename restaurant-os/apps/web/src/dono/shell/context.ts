/**
 * DOIS CONTEXTOS, de proposito:
 *  - `AppContext`: o que quase nunca muda (quem e, o que pode, regiao,
 *    navegacao). As telas leem este; abrir uma folha NAO muda este valor,
 *    entao a tela de baixo nao renderiza de novo.
 *  - `RouteContext`: a rota (muda a cada toque de navegacao). So a casca e as
 *    folhas leem.
 */
import { createContext, useContext } from "react";
import type { OwnerBootstrap, OwnerCan } from "../contract";
import type { Route, SheetName, Tab } from "./route";

export type Region = OwnerBootstrap["region"];

export type Navigator = {
  setTab(tab: Tab): void;
  /** Abre (ou troca para) uma folha. */
  open(folha: SheetName, params?: { loja?: string | null; aviso?: string | null }): void;
  /** Fecha todas as folhas. */
  close(): void;
  /** Volta uma pagina (pausa -> lojas) ou fecha. */
  back(): void;
};

export type AppState = {
  bootstrap: OwnerBootstrap | null;
  bootStatus: "pending" | "error" | "success";
  /** O bootstrap falhou por rede ou prazo (sem copia: tela "Sem conexao"). */
  bootOffline: boolean;
  /** O servidor recusou o app para esta conta (403). */
  bootDenied: boolean;
  /** `null` enquanto o bootstrap nao chegou (nem da copia do aparelho). */
  can: OwnerCan | null;
  region: Region;
  nav: Navigator;
  /** Sair: apaga a copia e encerra a sessao. */
  signOut(): Promise<void>;
  /** Pede de novo o bootstrap e a home (estado de erro sem copia). */
  retryAll(): void;
};

export const AppContext = createContext<AppState | null>(null);
export const RouteContext = createContext<Route>({ aba: "agora", folha: null, loja: null, aviso: null });

export function useApp(): AppState {
  const value = useContext(AppContext);
  if (!value) throw new Error("DONO_APP_CONTEXT_MISSING");
  return value;
}

export function useRoute(): Route {
  return useContext(RouteContext);
}
