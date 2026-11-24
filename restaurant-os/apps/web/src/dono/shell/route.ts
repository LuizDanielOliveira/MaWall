/**
 * A ROTA DO APP vive na query string de `/dono`:
 *   `?aba=agora|cardapio|numeros`  (sem `aba` = agora)
 *   `&folha=lojas|pausa|avisos|conta|aviso`
 *   `&loja=<id>` (lojas: a loja em foco; pausa: a loja, ou `todas`)
 *   `&aviso=<id>` (detalhe simples de um aviso)
 *
 * Aba troca com `replaceState` (voltar do celular nao passeia pelas abas).
 * Folha abre com `pushState` (o voltar do Android e o gesto fecham a folha);
 * trocar de uma folha para outra no mesmo nivel e `replaceState`; a pagina
 * de pausa e um nivel a mais. `history.state.donoDepth` conta os niveis que o
 * app empilhou, para fechar voltando exatamente esses.
 */
export type Tab = "agora" | "cardapio" | "numeros";
export type SheetName = "lojas" | "pausa" | "avisos" | "conta" | "aviso";
export type Route = { aba: Tab; folha: SheetName | null; loja: string | null; aviso: string | null };

const TABS: readonly Tab[] = ["agora", "cardapio", "numeros"];
const SHEETS: readonly SheetName[] = ["lojas", "pausa", "avisos", "conta", "aviso"];

export function readRoute(search: string): Route {
  const params = new URLSearchParams(search);
  const aba = params.get("aba");
  const folha = params.get("folha");
  const loja = params.get("loja");
  const aviso = params.get("aviso");
  const sheet = SHEETS.includes(folha as SheetName) ? (folha as SheetName) : null;
  return {
    aba: TABS.includes(aba as Tab) ? (aba as Tab) : "agora",
    folha: sheet === "pausa" && !loja ? "lojas" : sheet,
    loja: loja || null,
    aviso: aviso || null,
  };
}

export function routeSearch(route: Route): string {
  const params = new URLSearchParams();
  if (route.aba !== "agora") params.set("aba", route.aba);
  if (route.folha) params.set("folha", route.folha);
  if (route.folha && route.loja) params.set("loja", route.loja);
  if (route.folha === "aviso" && route.aviso) params.set("aviso", route.aviso);
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function sameRoute(a: Route, b: Route): boolean {
  return a.aba === b.aba && a.folha === b.folha && a.loja === b.loja && a.aviso === b.aviso;
}

/** Nivel de uma folha: lojas, avisos, conta e aviso = 1; pausa = 2. */
export function sheetLevel(folha: SheetName | null): number {
  if (!folha) return 0;
  return folha === "pausa" ? 2 : 1;
}
