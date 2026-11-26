/**
 * AS TELAS QUE FICAM MONTADAS DEPOIS DE VISITADAS (04/10/2026, rodada 3).
 *
 * POR QUE EXISTE. O dono abre o painel num MacBook Pro Intel e acha "muito
 * travado". Trocar de tela pelo trilho remontava a tela inteira a cada visita:
 * render do React, criacao de 1.000 a 2.000 elementos, estilo e layout do zero.
 * No Mac Intel emulado (CPU 4x, Retina) o primeiro quadro da tela nova levava
 * 250-760 ms MESMO NA VOLTA a uma tela que ele acabou de usar
 * (auditoria/desktop-mac-20261004-desempenho/lisura-painel.md, "Fora do
 * orcamento"). O turno e um vaivem entre as mesmas quatro ou cinco telas.
 *
 * Agora as ultimas telas visitadas ficam montadas e OCULTAS (`<Activity>` do
 * React 19.2, em components/layout/SectionSwap.tsx): voltar a uma delas so
 * revela o que ja existe. Oculta, a tela nao roda NADA — o React desmonta os
 * efeitos dela (consultas com intervalo, relogios, assinaturas de tempo real,
 * ouvintes de teclado) e os remonta na volta, como numa montagem nova.
 *
 * Este modulo e so a regra (pura, testada em section-keep-alive.test.mjs):
 * quais telas, quantas, e em que ordem elas moram no DOM.
 *
 * QUAIS. So as telas operacionais do trilho, as do vaivem do turno. Ficam DE
 * FORA de proposito:
 * - Caixa, Conta, Vender e a operacao de mesa: superficies de dinheiro. Uma
 *   cobranca pela metade nao pode sobreviver escondida atras de outra tela;
 *   elas continuam nascendo limpas a cada visita, como sempre;
 * - Configuracoes (rascunho proprio, e folhas com `:has()` no `.app-content`
 *   que casariam com a tela escondida) e as demais telas de gestao, que nao
 *   sao vaivem.
 *
 * QUANTAS. Experimento com seis, contando a ativa: Pedidos, Salao, Cozinha,
 * Entregas, Mesas e Visao geral cabem no mesmo vaivem. Com quatro, cada tela desse
 * ciclo ja tinha sido descartada quando a pessoa voltava. A menos recente
 * sai quando entra a setima. O heap medido com quatro em rodada3/A.md nao
 * certifica este limite: memoria, repouso e ocultacao de cinco precisam de
 * nova prova local; identidade, autorizacao e drop continuam obrigatorios.
 *
 * ORDEM NO DOM. A ordem de entrada, nunca a de uso. Reordenar filhos faz o
 * React MOVER o no no DOM, e o navegador descarta estilo e layout do que se
 * move — justamente o que guardar a tela quer poupar. Por isso a recencia
 * (quem sai primeiro) e a ordem (onde cada um mora) sao listas separadas.
 *
 * TELA COM CAMADA ABERTA NAO FICA GUARDADA (`hasOpenSectionLayer`). Dialogos,
 * gavetas e o quiosque da Cozinha sao portais no `<body>`, FORA da moldura da
 * tela. O React 19.2 esconde o que esta dentro da `<Activity>`, mas nao um
 * portal aninhado num elemento dela (react-dom 19.2.7, `commitMutationEffects`
 * do Offscreen: a busca para no primeiro no do DOM e nao desce ate o portal).
 * Guardar a tela deixaria o dialogo dela pintado e clicavel por cima da tela
 * seguinte, com os efeitos (Esc, foco preso) ja desmontados. Por isso, se ha
 * uma camada da tela aberta na hora de sair, a tela sai como sempre saiu:
 * desmonta, e a camada vai junto.
 */

/** As telas que ficam guardadas depois de visitadas. */
export const KEEP_ALIVE_SECTIONS = Object.freeze([
  "overview",
  "orders",
  "floor",
  "tables",
  "kitchen",
  "bar",
  "delivery",
]);

/** Quantas telas ficam montadas, contando a ativa. */
export const KEEP_ALIVE_LIMIT = 6;

/** @type {import("./section-keep-alive").KeptSections} */
export const EMPTY_KEPT_SECTIONS = Object.freeze({
  order: Object.freeze([]),
  recency: Object.freeze([]),
});

/**
 * @param {string} section
 * @returns {boolean}
 */
export function isKeepAliveSection(section) {
  return KEEP_ALIVE_SECTIONS.includes(section);
}

/**
 * A visita a `next`. Devolve o novo conjunto guardado, sem mexer no anterior.
 *
 * @param {import("./section-keep-alive").KeptSections} state
 * @param {string} next a tela que fica ativa
 * @param {{ limit?: number, drop?: readonly string[] }} [options]
 *   `drop`: telas que saem JA, mesmo guardaveis (a operacao de mesa aberta
 *   sobre o Salao ou Mesas: dinheiro nao fica escondido).
 * @returns {import("./section-keep-alive").KeptSections}
 */
export function visitKeptSection(state, next, options = {}) {
  const limit = Math.max(1, options.limit ?? KEEP_ALIVE_LIMIT);
  const drop = new Set(options.drop ?? []);
  drop.delete(next);
  let order = state.order.filter((section) => !drop.has(section));
  let recency = state.recency.filter((section) => !drop.has(section));
  if (isKeepAliveSection(next)) {
    recency = [next, ...recency.filter((section) => section !== next)];
    if (!order.includes(next)) order = [...order, next];
  }
  // A mais antiga sai primeiro; a ativa nunca sai (ela e a primeira).
  while (recency.length > limit) {
    const oldest = recency[recency.length - 1];
    recency = recency.slice(0, -1);
    order = order.filter((section) => section !== oldest);
  }
  // Nada mudou, mesmo objeto: o painel canoniza a URL navegando para a
  // propria tela, e um estado novo a cada vez seria um render a toa.
  if (sameList(order, state.order) && sameList(recency, state.recency)) {
    return state;
  }
  return { order, recency };
}

/**
 * @param {readonly string[]} a
 * @param {readonly string[]} b
 */
function sameList(a, b) {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * As camadas DA CASCA no `<body>`: nao pertencem a tela nenhuma e nao impedem
 * guardar a que sai. A paleta e a ajuda estao aqui porque navegar por elas e
 * um caminho normal de troca de tela (elas fecham na mesma troca).
 */
export const SHELL_LAYER_SELECTOR = [
  ".ros-toast-viewport",
  ".sfr",
  ".sfr-degraded",
  ".cmdp-root",
  ".help-drawer-backdrop",
].join(", ");

/**
 * Toda raiz de portal do painel declara o escopo de tema
 * (`data-ui-version="2"`) ou `data-ui-scope="portal"` — o contrato em
 * section-keep-alive.test.mjs varre os `createPortal` e reprova quem nao
 * declarar. Assim um no que uma extensao do navegador pendura no `<body>` nao
 * desliga o guardar das telas.
 */
const APP_LAYER_SELECTOR = '[data-ui-scope="portal"], [data-ui-version]';

/**
 * Ha uma camada aberta que pode ser da tela que esta saindo?
 *
 * @param {Document} [doc]
 * @returns {boolean}
 */
export function hasOpenSectionLayer(doc = globalThis.document) {
  const body = doc?.body;
  if (!body) return false;
  for (const node of body.children) {
    if (node.id === "root") continue;
    if (node.hasAttribute("data-section-portal-host")) {
      // The owner is a body child without a layout/stacking box. Empty owners
      // and layers belonging to a hidden section must not evict the active one.
      if (node.getAttribute("data-section-portal-active") !== "true") continue;
      for (const layer of node.children) {
        if (layer.matches(APP_LAYER_SELECTOR) && !layer.matches(SHELL_LAYER_SELECTOR)) return true;
      }
      continue;
    }
    if (!node.matches(APP_LAYER_SELECTOR)) continue;
    if (node.matches(SHELL_LAYER_SELECTOR)) continue;
    return true;
  }
  return false;
}

/**
 * O que desenhar agora: as guardadas na ordem do DOM, filtradas pela
 * autoridade DE AGORA, mais a ativa (no fim, se ela nao e guardavel).
 *
 * `allowed` e perguntado a cada render: uma tela guardada cuja permissao caiu
 * desmonta no mesmo commit em que a permissao muda, em vez de esperar a
 * proxima visita.
 *
 * @param {import("./section-keep-alive").KeptSections} state
 * @param {string} active
 * @param {(section: string) => boolean} allowed
 * @returns {string[]}
 */
export function renderedKeptSections(state, active, allowed) {
  const sections = state.order.filter(
    (section) => section === active || allowed(section),
  );
  if (!sections.includes(active)) sections.push(active);
  return sections;
}
