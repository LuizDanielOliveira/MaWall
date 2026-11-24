/**
 * A CASCA DO APP DO DONO (`DonoApp`).
 *
 * - Provedor unico: o `QueryClient` do app, criado UMA vez com a copia do
 *   aparelho ja hidratada (o primeiro quadro tem o numero) e alimentado pelas
 *   leituras cedo da partida.
 * - Topo (nome, sino com a contagem, conta), faixa global "Sem conexao",
 *   abas vivas (`Screen`, nunca `key` por aba) e `TabBar`.
 * - Rota na query string (`route.ts`): abas com `replaceState`, folhas com
 *   `pushState`, `popstate` fecha. Folha aberta segura a recarga por versao
 *   nova (`lifecycle.holdReload`).
 * - Dois contextos (`context.ts`): abrir uma folha muda so a rota; as telas
 *   (memo, sem props) nao renderizam de novo.
 * - A troca para a tela de entrar quando a sessao acaba e o toque na
 *   notificacao (mensagem do service worker -> `popstate`) sao da entrada
 *   (`entry.tsx`, `boot/sw.ts`); aqui so se escuta o `popstate`.
 */
import { QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lifecycle } from "../boot/lifecycle";
import { session } from "../boot/session";
import { currentRegion, setRegion } from "../i18n";
import { bindIdentity, clearPersisted, createDonoQueryClient, forgetPointer, startPersistence } from "../data/cache";
import { DonoHttpError, isOfflineError } from "../data/http";
import { donoKeys, primeFromEarly, useBootstrap, useResumeRefresh } from "../data/queries";
import { Agora } from "../screens/agora/Agora";
import { Soon } from "../screens/soon/Soon";
import { Screen, TabBar, type TabBarTab } from "../ui";
import { preloadSheets, sheetLoaders } from "./sheets";
import { AppContext, RouteContext, type AppState, type Navigator } from "./context";
import { OfflineBar } from "./OfflineBar";
import { readRoute, routeSearch, sheetLevel, type Route, type Tab } from "./route";
import { tShell } from "./texts";
import { TopBar } from "./TopBar";
import "./shell.css";

const StoresSheet = lazy(sheetLoaders.stores);
const BellSheet = lazy(sheetLoaders.bell);
const AccountSheet = lazy(sheetLoaders.account);
const NoticeSheet = lazy(sheetLoaders.notice);
preloadSheets();

type HistoryState = { donoDepth?: number } | null;

const depthNow = () => {
  const value = (window.history.state as HistoryState)?.donoDepth;
  return typeof value === "number" && value > 0 ? value : 0;
};

function writeHistory(route: Route, mode: "push" | "replace", depth: number): void {
  const url = `${window.location.pathname}${routeSearch(route)}${window.location.hash}`;
  const state = { ...((window.history.state as object | null) ?? {}), donoDepth: depth };
  if (mode === "push") window.history.pushState(state, "", url);
  else window.history.replaceState(state, "", url);
}

/** A navegacao do app, estavel (nao muda entre renderizacoes). */
function useNavigator(setRoute: (route: Route) => void): Navigator {
  const closingAll = useRef(false);

  useEffect(() => {
    const onPop = () => {
      const route = readRoute(window.location.search);
      if (closingAll.current) {
        closingAll.current = false;
        if (route.folha) {
          // Folha aberta por link (sem nivel empilhado): fecha substituindo.
          const closed = { ...route, folha: null, loja: null, aviso: null };
          writeHistory(closed, "replace", 0);
          setRoute(closed);
          return;
        }
      }
      setRoute(route);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [setRoute]);

  return useMemo<Navigator>(() => {
    const current = () => readRoute(window.location.search);
    const close = () => {
      const depth = depthNow();
      if (depth > 0) {
        closingAll.current = true;
        window.history.go(-depth);
        return;
      }
      const route = { ...current(), folha: null, loja: null, aviso: null };
      writeHistory(route, "replace", 0);
      setRoute(route);
    };
    return {
      setTab(tab: Tab) {
        const route = { ...current(), aba: tab };
        writeHistory(route, "replace", depthNow());
        setRoute(route);
      },
      open(folha, params = {}) {
        const from = current();
        const route: Route = { ...from, folha, loja: params.loja ?? null, aviso: params.aviso ?? null };
        if (sheetLevel(folha) > sheetLevel(from.folha)) writeHistory(route, "push", depthNow() + 1);
        else writeHistory(route, "replace", depthNow());
        setRoute(route);
      },
      close,
      back() {
        const from = current();
        if (from.folha !== "pausa") {
          close();
          return;
        }
        // Pausa aberta por cima da lista: o voltar do historico ja volta a ela.
        if (depthNow() >= 2) {
          window.history.back();
          return;
        }
        const target = from.loja && from.loja !== "todas" ? from.loja : null;
        const route: Route = { ...from, folha: "lojas", loja: target };
        writeHistory(route, "replace", depthNow());
        setRoute(route);
      },
    };
  }, [setRoute]);
}

const Body = memo(function Body({ aba }: { aba: Tab }) {
  return (
    <>
      <Screen active={aba === "agora"} label={tShell("tab.agora")} className="dn-shell__screen">
        <Agora />
      </Screen>
      <Screen active={aba === "cardapio"} label={tShell("tab.cardapio")} className="dn-shell__screen">
        <Soon area="menu" />
      </Screen>
      <Screen active={aba === "numeros"} label={tShell("tab.numeros")} className="dn-shell__screen">
        <Soon area="numbers" />
      </Screen>
    </>
  );
});

function ShellInner() {
  const client = useQueryClient();
  const bootstrap = useBootstrap();
  const [route, setRoute] = useState<Route>(() => readRoute(window.location.search));
  const nav = useNavigator(setRoute);
  useResumeRefresh();

  useEffect(() => startPersistence(client), [client]);
  // Os filhos (leituras) montam antes: se nenhuma consumiu as respostas cedo,
  // elas entram no cache aqui.
  useEffect(() => primeFromEarly(client), [client]);
  useEffect(() => session.onLost(forgetPointer), []);

  const boot = bootstrap.data ?? null;
  const userId = boot?.user.id ?? null;
  const branchId = boot?.branch.id ?? null;
  useEffect(() => {
    if (userId && branchId) bindIdentity(client, userId, branchId);
  }, [client, userId, branchId]);

  const region = boot?.region ?? null;
  useEffect(() => {
    if (region) setRegion(region);
  }, [region]);

  const sheetOpen = route.folha !== null;
  useEffect(() => (sheetOpen ? lifecycle.holdReload("folha aberta") : undefined), [sheetOpen]);

  const signOut = useCallback(async () => {
    // Antes de tudo: nada mais grava a copia desta pessoa no aparelho.
    clearPersisted();
    await session.signOut();
    client.clear();
  }, [client]);

  const retryAll = useCallback(() => {
    void client.refetchQueries({ queryKey: donoKeys.bootstrap });
    void client.refetchQueries({ queryKey: donoKeys.homeAll });
  }, [client]);

  const bootStatus = bootstrap.status;
  const bootOffline = bootstrap.isError && isOfflineError(bootstrap.error);
  const bootDenied = bootstrap.error instanceof DonoHttpError && bootstrap.error.kind === "forbidden";
  const can = boot?.can ?? null;
  const app = useMemo<AppState>(
    () => ({
      bootstrap: boot,
      bootStatus,
      bootOffline,
      bootDenied,
      can,
      region: region ?? currentRegion(),
      nav,
      signOut,
      retryAll,
    }),
    [boot, bootStatus, bootOffline, bootDenied, can, region, nav, signOut, retryAll],
  );

  const tabs = useMemo<TabBarTab[]>(
    () => [
      { key: "agora", label: tShell("tab.agora"), icon: "bolt" },
      { key: "cardapio", label: tShell("tab.cardapio"), icon: "menu" },
      { key: "numeros", label: tShell("tab.numeros"), icon: "chart" },
    ],
    [],
  );
  const onTab = useCallback((key: string) => nav.setTab(key as Tab), [nav]);

  return (
    <AppContext.Provider value={app}>
      <RouteContext.Provider value={route}>
        <div className="dn-app dn-shell">
          <TopBar />
          <OfflineBar />
          <main className="dn-shell__main">
            <Body aba={route.aba} />
          </main>
          <TabBar tabs={tabs} value={route.aba} onChange={onTab} label={tShell("tabs.label")} />
        </div>
        <Suspense fallback={null}>
          <StoresSheet />
          <BellSheet />
          <AccountSheet />
          <NoticeSheet />
        </Suspense>
      </RouteContext.Provider>
    </AppContext.Provider>
  );
}

export function DonoApp() {
  const [client] = useState(createDonoQueryClient);
  return (
    <QueryClientProvider client={client}>
      <ShellInner />
    </QueryClientProvider>
  );
}
