import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseDashboardRoute } from "./dashboard-route.js";

/**
 * O CAMINHO DE VOLTA DO MERCADO PAGO PRECISA EXISTIR NO ROTEADOR.
 *
 * O callback do OAuth e a UNICA rota deste sistema em que o servidor escolhe
 * uma URL do painel e um navegador com um lojista dentro e mandado para ela.
 * Nao ha tipo compartilhado entre os dois lados, e nao ha teste de navegador
 * que percorra esse caminho — o gate de navegador sobe o app autenticado, e
 * quem volta do provedor chega de fora, com um parametro na URL.
 *
 * Foi assim que a primeira versao passou verde apontando para `/settings`: um
 * caminho que `parseDashboardRoute` devolve `null`, porque o roteador so
 * reconhece o que comeca em `app`. O lojista autorizava acesso a conta
 * bancaria dele, voltava para a tela inicial e nao lia nada sobre o que tinha
 * acabado de acontecer. Nada quebrava; a mensagem simplesmente nao existia.
 *
 * Este contrato le o SERVIDOR e o roteador do cliente no mesmo comando, que e
 * a unica forma de a divergencia aparecer aqui em vez de no lojista.
 */

const controller = readFileSync(
  new URL(
    "../../../../services/api/src/payments/mercadopago-oauth.controller.ts",
    import.meta.url,
  ),
  "utf8",
);

/** O template literal do redirect, exatamente como o controller o escreve. */
function redirectTemplate() {
  const match = controller.match(
    /const destino = \(resultado: string\) =>\s*`\$\{this\.frontendBase\(\)\}([^`]*)`/,
  );
  assert.ok(
    match,
    "o callback precisa continuar montando o destino por template a partir de frontendBase()",
  );
  return match[1];
}

test("o destino do callback e uma rota que o painel sabe abrir", () => {
  const template = redirectTemplate();
  const [pathname, query] = template.split("?");

  assert.ok(
    parseDashboardRoute(pathname),
    `o callback manda o lojista para "${pathname}", e parseDashboardRoute devolve null para esse caminho`,
  );
  assert.equal(
    parseDashboardRoute(pathname).section,
    "settings",
    "o resultado do vinculo so tem tela em Configuracoes",
  );
  assert.ok(
    query?.startsWith("mercadopago="),
    "o resultado viaja no parametro que a tela le",
  );
});

test("a aba de Recebimento e a que abre na volta do provedor", () => {
  // Sem isto, o lojista cai em Configuracoes > Geral e a unica tela capaz de
  // traduzir `account_already_linked_elsewhere` numa frase nem chega a montar.
  const center = readFileSync(
    new URL("../components/settings/SettingsCenter.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    center,
    /new URLSearchParams\(window\.location\.search\)\.has\("mercadopago"\)/,
  );
  assert.match(center, /return "payment-account";/);
});

test("o parametro sobrevive ao replaceState do painel", () => {
  /*
   * O painel reescreve a URL na montagem (`navigateDashboard(..., {replace})`)
   * e `dashboardSectionPath` nao carrega query. O que salva o parametro e a
   * guarda `pathname !== nextPath`: chegando ja em `/app/settings`, a troca
   * nao acontece e a query permanece.
   *
   * Esta prova fixa essa guarda. Sem ela, alguem que "simplifique" o replace
   * para incondicional apagaria o resultado do vinculo antes de qualquer
   * componente ler — e o sintoma seria uma tela muda, nao um erro.
   */
  const dashboard = readFileSync(
    new URL("../pages/OperationalDashboard.tsx", import.meta.url),
    "utf8",
  );
  assert.match(dashboard, /if \(window\.location\.pathname !== nextPath\) \{/);

  const template = redirectTemplate();
  const [pathname] = template.split("?");
  assert.equal(
    pathname,
    "/app/settings",
    "o destino precisa ser exatamente o caminho que a secao ja usa, senao o replace troca a URL e leva a query junto",
  );
});
