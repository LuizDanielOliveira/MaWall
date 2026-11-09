import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

/**
 * A PRIMEIRA PINTURA DO CARDAPIO NAO ESPERA ENFEITE.
 *
 * Provado por LEITURA DA FONTE, e nao por render: o `apps/menu` nao tem DOM
 * nos testes (ver o comentario do teste do selo de pago). O que decide cada um
 * destes comportamentos e uma costura pequena num arquivo grande, e cada
 * costura sozinha e o tipo de linha que some numa refatoracao sem que nenhum
 * gate acuse — o gate de navegador mede o resultado numa maquina rapida, onde
 * 300 ms de fade nao viram reprovacao.
 *
 * Achados (auditoria de 02/09/2026): PERF-005 (o card nasce com `opacity: 0` e
 * o Chrome so registra o LCP quando ele fica visivel) e PERF-007 (zero
 * `React.memo` na loja, `useCart` devolvendo objeto novo a cada render).
 */

const fonte = (caminho: string) =>
  readFileSync(fileURLToPath(new URL(caminho, import.meta.url)), "utf8");

test("a celula do cardapio nasce VISIVEL: a entrada escalonada so move, nunca apaga", () => {
  const shopV2 = fonte("./shop-v2.css");
  const keyframes = /@keyframes shop-cell-in \{([\s\S]*?)\n\}/.exec(shopV2);
  assert.ok(keyframes, "os keyframes da entrada escalonada continuam existindo");
  /*
   * O ponto: com `opacity: 0` no `from` e `animation-fill-mode: backwards`, a
   * celula fica INVISIVEL durante o proprio `animation-delay` (ate 200 ms) e
   * so termina de aparecer no fim da animacao. O Chrome so considera um
   * elemento candidato a LCP quando ele esta visivel — logo, o maior conteudo
   * da primeira tela so entrava na conta 300-500 ms depois de ja estar pronto.
   * Deslizar 12 px continua sendo movimento; apagar e adiar a medida.
   */
  assert.doesNotMatch(
    keyframes[1],
    /opacity/,
    "opacity nos keyframes de entrada esconde o LCP por 300-500 ms",
  );
  assert.match(keyframes[1], /transform: translateY\(/);
});

test("o card de produto e memoizado — e as duas costuras que fazem o memo valer", () => {
  const card = fonte("./components/ProductCard.tsx");
  const cart = fonte("./state/cart.ts");
  const app = fonte("./App.tsx");

  assert.match(
    card,
    /export const ProductCard = memo\(function ProductCard\(/,
    "sem memo, todo card re-renderiza a cada um dos vinte estados do App",
  );
  // (1) o objeto da sacola precisa ser ESTAVEL entre renders...
  assert.match(
    cart,
    /return useMemo\(\s*\(\) => \(\{\s*lines,/,
    "useCart devolvendo objeto novo a cada render anula o memo rio abaixo",
  );
  // (2) ...e o handler de abrir o produto tambem, senao a comparacao rasa do
  // memo falha sempre por causa dele e o memo vira custo puro.
  assert.match(app, /const openItem = useCallback\(/);
  assert.match(app, /onPick=\{openItem\}/);
  assert.doesNotMatch(app, /onPick=\{\(item\) => setSheet/);
});

/**
 * A BUSCA FILTRA COM FOLGA (PERF-008).
 *
 * O campo continua controlado pelo valor IMEDIATO (`value={term}`) — a letra
 * aparece na hora. Quem espera assentar e so o FILTRO, que roda
 * `normalize('NFD')` sobre o cardapio inteiro e re-renderiza a lista a cada
 * tecla. Confundir os dois e o defeito classico de debounce em campo de texto.
 */
test("a busca do cardapio filtra 150 ms depois da ultima tecla, sem prender o campo", () => {
  const menuScreen = fonte("./screens/MenuScreen.tsx");
  assert.match(menuScreen, /useDebouncedValue\(term, SEARCH_DEBOUNCE_MS\)/);
  // O filtro le o valor ASSENTADO...
  // (09/11/2026: sem a gaveta de filtros a ordem e sempre a da casa.)
  assert.match(menuScreen, /discoverMenu\(categories \?\? \[\], query, filters, "house", favorites\)/);
  // ...e o campo, o imediato.
  assert.match(menuScreen, /value=\{term\}/);
});
