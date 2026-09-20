import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * NENHUMA TELA DERRUBA A CASCA — 20/09/2026, a pedido do dono.
 *
 * COM AS PALAVRAS DELE: "quando eu mudo de tela, vou de entregas para pedidos
 * por exemplo, qualquer uma, ou as vezes ate so entro no sistema normal ele
 * fica com isso! com essa tela, NAO PODE, nenhuma pode dar defeito, nenhum,
 * nao posso ficar tendo que recarregar a pagina DE JEITO NENHUM".
 *
 * A "essa tela" da foto e o MODO SEGURO. E ela ocupava a janela inteira por um
 * motivo de arquitetura, nao de acaso: o unico `SafeErrorBoundary` no caminho
 * era o da RAIZ (`main.tsx`, `surface="application"`, `bootstrap`), em volta
 * de `<Providers />`. Qualquer erro de render, de efeito ou de LIMPEZA de
 * efeito, em qualquer secao, subia ate la — e o que ele trocava pela tela de
 * falha era o app INTEIRO: casca, menu lateral, estado da rede, avisos. Sem
 * menu nao ha para onde ir, e o unico botao remonta `Providers` do zero; na
 * pratica, recarregar.
 *
 * SAO DUAS PECAS, e este contrato guarda as duas:
 *
 *  1. A FALHA PARA NA SECAO. Um limite proprio em volta do troca-secao, com
 *     `resetKey` carregando a secao: a casca sobrevive, e TROCAR DE SECAO
 *     CURA sozinho (o `componentDidUpdate` do limite volta ao estado inicial
 *     quando a chave muda). A tentativa entra na mesma chave e no `key` do
 *     involucro, entao "Tentar novamente" remonta de verdade — e e isso que
 *     faz o `retryableLazyComponent` buscar o chunk outra vez em vez de
 *     reencontrar a promessa ja rejeitada.
 *
 *  2. A DEMOLICAO NAO ACUSA O INOCENTE. Erro lancado na limpeza de um
 *     `useEffect` nao fica no componente que morre: sobe para o limite acima,
 *     que no instante da troca ja e A SECAO NOVA. Sair de Entregas derrubava
 *     Pedidos. Os passos de demolicao do mapa (WebGL, marcadores, estilo)
 *     passam por `safeTeardown`, que vira diagnostico em vez de tela vermelha.
 */

const dashboard = await readFile(
  new URL("../pages/OperationalDashboard.tsx", import.meta.url),
  "utf8",
);
const teardown = await readFile(
  new URL("./safe-teardown.ts", import.meta.url),
  "utf8",
);
const mapbox = await readFile(
  new URL("../components/delivery/MapboxDeliveryMap.tsx", import.meta.url),
  "utf8",
);
const leaflet = await readFile(
  new URL("../components/delivery/LeafletDeliveryMap.tsx", import.meta.url),
  "utf8",
);

test("a secao tem limite proprio, e ele fica DENTRO da casca", () => {
  const abre = dashboard.indexOf("<SafeErrorBoundary");
  assert.notEqual(
    abre,
    -1,
    "o troca-secao voltou a depender do limite da raiz: uma tela derruba o app",
  );
  const fecha = dashboard.indexOf("</SafeErrorBoundary>", abre);
  assert.notEqual(fecha, -1, "o limite de secao nao fecha");
  const limite = dashboard.slice(abre, fecha);
  assert.match(
    limite,
    /renderActiveSection\(\)/,
    "o limite existe mas nao envolve a secao",
  );

  /* DENTRO da casca: o limite nasce entre `<RealtimeAppShell>` e o conteudo.
     Em volta da casca ele apagaria justamente o menu que e a saida da falha. */
  const casca = dashboard.indexOf("<RealtimeAppShell");
  assert.notEqual(casca, -1, "a casca mudou de nome");
  assert.ok(
    casca < abre,
    "o limite subiu para fora da casca: falhar volta a apagar o menu",
  );
});

test("trocar de secao CURA, e tentar de novo REMONTA", () => {
  const abre = dashboard.indexOf("<SafeErrorBoundary");
  const limite = dashboard.slice(abre, dashboard.indexOf(">", abre));
  const chave = /resetKey=\{`([^`]+)`\}/.exec(limite);
  assert.ok(chave, "o limite de secao perdeu o `resetKey`");
  assert.match(
    chave[1],
    /\$\{activeSection\}/,
    "sem a secao na chave, sair da tela quebrada deixa de curar",
  );
  assert.match(
    chave[1],
    /\$\{sectionAttempt\}/,
    "sem a tentativa na chave, `Tentar novamente` nao volta o limite ao normal",
  );

  /* A MESMA chave manda no `key` do involucro: sem isso a cura seria
     cosmetica — o limite se recomporia sobre a subarvore velha, com as
     consultas, os efeitos e o `lazy` rejeitado ainda de pe. */
  const involucro = /key=\{`([^`]+)`\}\s*\n\s*className=\{`app-section-swap/.exec(
    dashboard,
  );
  assert.ok(involucro, "o involucro do troca-secao perdeu o `key`");
  assert.equal(
    involucro[1],
    chave[1],
    "limite e involucro com chaves diferentes: um cura sem o outro",
  );

  assert.match(
    dashboard,
    /const retrySection = useCallback\(\(\) => setSectionAttempt\(/,
    "`Tentar novamente` precisa avancar a tentativa, nao so limpar o estado",
  );
});

test("`safeTeardown` vira diagnostico e NAO relanca", () => {
  assert.match(
    teardown,
    /export function safeTeardown/,
    "a porta da demolicao sumiu",
  );
  const corpo = teardown.slice(teardown.indexOf("export function safeTeardown"));
  assert.match(corpo, /try \{/);
  assert.match(
    corpo,
    /reportClientError\(error, surface\)/,
    "engolir sem carimbar some com a falha: ela tem de continuar sendo coletada",
  );
  assert.doesNotMatch(
    corpo,
    /throw/,
    "relancar devolve o erro ao limite da secao nova — o defeito inteiro",
  );
});

test("os dois motores do mapa demolem por dentro de `safeTeardown`", () => {
  for (const [nome, fonte] of [
    ["Mapbox", mapbox],
    ["Leaflet", leaflet],
  ]) {
    assert.match(
      fonte,
      /import \{ safeTeardown \} from "\.\.\/\.\.\/lib\/safe-teardown";/,
      `${nome} nao importa a porta da demolicao`,
    );
  }

  /* O FECHAMENTO DO CONTEXTO E O PASSO QUE MAIS LANCA (GPU reiniciada, aba em
     segundo plano, `setStyle` no mesmo quadro) e o que mais importa rodar: e
     ele que devolve a memoria de video. Os dois vao envolvidos. */
  assert.match(
    mapbox,
    /safeTeardown\("delivery-map:mapbox-remove", \(\) => \{\s*created\.remove\(\);/,
    "o `remove()` do Mapbox voltou a poder derrubar a secao nova",
  );
  assert.match(
    leaflet,
    /safeTeardown\("delivery-map:leaflet-remove", \(\) => \{\s*map\.remove\(\);/,
    "o `remove()` do Leaflet voltou a poder derrubar a secao nova",
  );
});

test("bundle velho se cura sozinho, e uma vez so", async () => {
  /*
   * Depois de um deploy, a aba aberta continua rodando o JS antigo e o
   * primeiro `import()` de uma rota nova cai numa URL que nao existe mais.
   * Nao ha conserto na arvore — refazer o MESMO loader reencontra o registro
   * ja rejeitado no module map —, e ate 20/09/2026 quem recarregava era a
   * PESSOA, depois de ler uma tela de falha que ela nao tinha como
   * interpretar.
   *
   * O orcamento e o que impede o laco: `recoverFromStaleBundle` conta UMA
   * recarga por superficie por sessao, entao um asset que falha por outro
   * motivo nao vira recarga infinita.
   */
  const limite = await readFile(
    new URL("../components/errors/SafeErrorBoundary.tsx", import.meta.url),
    "utf8",
  );
  const capturou = limite.slice(
    limite.indexOf("componentDidCatch("),
    limite.indexOf("componentDidUpdate("),
  );
  assert.match(
    capturou,
    /if \(staleBundle\) recoverFromStaleBundle\(this\.props\.surface\);/,
    "a recuperacao do bundle velho voltou a depender de alguem clicar",
  );

  const recuperacao = await readFile(
    new URL("./stale-bundle-recovery.ts", import.meta.url),
    "utf8",
  );
  assert.match(
    recuperacao,
    /if \(window\.sessionStorage\.getItem\(marker\)\) return false;/,
    "sem orcamento, a recarga automatica vira laco",
  );
});

test("a tela de falha dentro da casca nao mede a janela inteira", async () => {
  const folha = await readFile(
    new URL("../components/errors/safe-error-boundary.css", import.meta.url),
    "utf8",
  );
  const alvo = '.ros-safe-error[data-bootstrap="false"] {';
  const de = folha.indexOf(alvo);
  assert.notEqual(
    de,
    -1,
    "sem regra propria, o cartao de erro da secao herda `100dvh` e nasce abaixo da dobra",
  );
  const corpo = folha.slice(de + alvo.length, folha.indexOf("\n}", de));
  assert.match(corpo, /min-height:\s*0;/);
});
