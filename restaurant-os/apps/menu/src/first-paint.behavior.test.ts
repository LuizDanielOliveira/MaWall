import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";

/**
 * A PRIMEIRA PINTURA DO CARDAPIO NAO ESPERA ENFEITE.
 *
 * Provado por LEITURA DA FONTE, e nao por render: o `apps/menu` nao tem DOM
 * nos testes (ver o comentario do teste do selo de pago). O que decide cada
 * um destes comportamentos e uma costura pequena num arquivo grande, e cada
 * costura sozinha e o tipo de linha que some numa refatoracao sem que nenhum
 * gate acuse — o gate de navegador mede o resultado numa maquina rapida, onde
 * 300 ms de fade nao viram reprovacao.
 *
 * Achados (auditoria de 02/09/2026): PERF-005 (card nasce com `opacity: 0` e o
 * Chrome so registra o LCP quando ele fica visivel), PERF-007 (zero
 * `React.memo`, `useCart` devolve objeto novo a cada render), PERF-008 (busca
 * sem debounce), PERF-011 (dois `backdrop-filter` na rolagem do celular).
 */

const fonte = (caminho: string) =>
  readFileSync(fileURLToPath(new URL(caminho, import.meta.url)), "utf8");

const shopV2 = fonte("./shop-v2.css");
const paridade = fonte("./shop-paridade.css");
const card = fonte("./components/ProductCard.tsx");
const cart = fonte("./state/cart.ts");
const menuScreen = fonte("./screens/MenuScreen.tsx");
const app = fonte("./App.tsx");

test("a celula do cardapio nasce VISIVEL: a entrada escalonada so move, nunca apaga", () => {
  const keyframes = /@keyframes shop-cell-in \{([\s\S]*?)\n\}/.exec(shopV2);
  assert.ok(keyframes, "os keyframes da entrada escalonada continuam existindo");
  assert.doesNotMatch(
    keyframes[1],
    /opacity/,
    "opacity nos keyframes de entrada esconde o LCP por 300-500 ms",
  );
  assert.match(keyframes[1], /transform: translateY\(/);
});

test("no celular, a faixa de categorias e a barra compacta rolam sem blur", () => {
  // O MESMO remedio ja aplicado a `.shop-bar` (shop-paridade.css): abaixo de
  // 62rem o veu vira fundo solido — o compositor para de reamostrar duas
  // camadas por quadro em cima de conteudo que se move.
  const bloco = /@media \(max-width: 61\.9375rem\) \{\s*\.shop-catnav,\s*\.shop-sticky \{([\s\S]*?)\}/.exec(
    paridade,
  );
  assert.ok(bloco, "falta o bloco mobile de .shop-catnav/.shop-sticky");
  assert.match(bloco[1], /backdrop-filter: none/);
  assert.match(bloco[1], /background: var\(--store-bg\)/);
});

test("o card de produto e memoizado — e as tres costuras que fazem o memo valer", () => {
  assert.match(
    card,
    /export const ProductCard = memo\(function ProductCard\(/,
    "sem memo, todo card re-renderiza a cada um dos 26 estados do App",
  );
  // (1) o objeto da sacola precisa ser ESTAVEL entre renders...
  assert.match(
    cart,
    /return useMemo\(\s*\(\) => \(\{\s*lines,/,
    "useCart devolvendo objeto novo a cada render anula o memo",
  );
  // (2) ...e o handler de abrir o produto tambem.
  assert.match(app, /const openItem = useCallback\(/);
  assert.match(app, /onPick=\{openItem\}/);
  assert.doesNotMatch(app, /onPick=\{\(item\) => setSheet/);
});

test("a busca do cardapio filtra com 150 ms de folga depois da ultima tecla", () => {
  assert.match(menuScreen, /useDebouncedValue\(term, SEARCH_DEBOUNCE_MS\)/);
  // O filtro le o valor ASSENTADO; o campo continua controlado pelo imediato.
  assert.match(menuScreen, /filterMenu\(categories \?\? \[\], query\)/);
  assert.match(menuScreen, /value=\{term\}/);
});
