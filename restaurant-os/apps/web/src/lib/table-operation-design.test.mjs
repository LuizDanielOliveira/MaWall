import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const componentUrl = new URL(
  "../components/table-action/TableOperationModal.tsx",
  import.meta.url,
);
const stylesheetUrl = new URL(
  "../components/table-action/table-operation-v2.css",
  import.meta.url,
);

const orderPadUrl = new URL(
  "../components/table-action/OrderPad.tsx",
  import.meta.url,
);
const padStylesheetUrl = new URL(
  "../components/table-action/order-pad.css",
  import.meta.url,
);

const [component, stylesheet, orderPad, padStylesheet] = await Promise.all([
  readFile(componentUrl, "utf8"),
  readFile(stylesheetUrl, "utf8"),
  readFile(orderPadUrl, "utf8"),
  readFile(padStylesheetUrl, "utf8"),
]);

test("table operation owns a dedicated, state-aware dialog surface", () => {
  assert.match(component, /import "\.\/table-operation-v2\.css";/);
  assert.match(component, /import \{ createPortal \} from "react-dom";/);
  assert.match(component, /return createPortal\(/);
  assert.match(component, /document\.body/);
  assert.match(
    component,
    /className="salon-modal-backdrop table-operation-v2-backdrop"/,
  );
  assert.match(component, /data-table-operation-state=\{view\}/);
  assert.match(component, /data-ui-version="2"/);
  assert.match(component, /aria-labelledby="table-operation-title"/);
  assert.match(
    component,
    /aria-busy=\{submitting \|\| sessionQuery\.isFetching\}/,
  );
  assert.match(component, /useDialogLifecycle\(dialogRef, onClose\)/);
  assert.match(component, /useDialogLifecycle\([\s\S]*?customizerRef/);
  assert.match(component, /role="dialog"[\s\S]*?aria-modal="true"/);
});

test("product personalization does not nest a synthetic button inside a button", () => {
  // O lancamento migrou para `OrderPad` (comanda rapida): o botao de opcoes e
  // um IRMAO do botao principal, nunca um filho — botao dentro de botao nao
  // existe em HTML e o navegador desmonta a arvore de um jeito imprevisivel.
  assert.doesNotMatch(orderPad, /className="pad-tile-config"\s+role="button"/);
  assert.match(orderPad, /className="pad-tile-main"/);
  assert.match(orderPad, /className="pad-tile-config"/);
  assert.match(
    orderPad,
    /aria-label=\{t\("pad\.customizeAria", \{\s*name: produto\.name,?\s*\}\)\}/,
  );
  assert.match(component, /inert=\{customizingProductId \? true : undefined\}/);
  assert.match(component, /aria-labelledby="table-operation-customizer-title"/);
});

test("the order pad fits the viewport instead of scrolling the catalogue", () => {
  // O DEFEITO QUE ESTE TESTE PRENDE: o cardapio rolava, e o que ficava abaixo
  // da borda so aparecia com zoom out do navegador. A grade agora MEDE o
  // espaco e pagina; se alguem trocar a medicao por rolagem, isto quebra.
  assert.match(orderPad, /new ResizeObserver\(/);
  assert.match(orderPad, /Math\.floor\(caixa\.largura \/ ALVO_LARGURA\)/);
  assert.match(orderPad, /Math\.floor\(caixa\.altura \/ ALVO_ALTURA\)/);
  assert.match(orderPad, /const porPagina = colunas \* linhas;/);
  assert.match(padStylesheet, /\.pad-grid\s*\{[\s\S]*?overflow: hidden;/);
  assert.match(padStylesheet, /\.pad\s*\{[\s\S]*?overflow: hidden;/);

  // A UNICA lista que pode rolar e a rodada, porque ela cresce com o pedido.
  const areasComRolagem = [...padStylesheet.matchAll(/overflow-y: auto;/g)];
  assert.equal(
    areasComRolagem.length,
    1,
    "so a lista da rodada pode rolar no teclado de pedidos",
  );
  assert.match(padStylesheet, /\.pad-round-list\s*\{[\s\S]*?overflow-y: auto;/);
});

test("the order pad answers the finger, not the network", () => {
  // A LENTIDAO ORIGINAL: cada toque esperava `addOrderItem` + refetch com o
  // cardapio inteiro desabilitado por `submitting`. Estas asserts prendem as
  // tres partes do conserto — fila serializada, rascunho por ref e acumulo.
  assert.match(component, /const filaRef = useRef<Promise<void>>/);
  assert.match(
    component,
    /const rascunhoIdRef = useRef<string \| null>\(null\)/,
  );
  assert.match(component, /function descarregarBuffer\(\)/);
  assert.match(component, /function lancarRapido\(product: Product\)/);

  // O botao de produto NAO pode voltar a depender de `submitting`: era isso
  // que travava o cardapio inteiro entre um item e o proximo.
  assert.doesNotMatch(orderPad, /disabled=\{props\.sending\}/);
  assert.match(orderPad, /disabled=\{esgotado\}/);

  // Enviar e limpar esperam a fila drenar — item em voo depois do envio
  // ficaria orfao num pedido ja fechado.
  assert.match(component, /async function aguardarFila\(\)/);
  assert.match(
    component,
    /async function sendDraft\(\) \{\s*if \(!hasCurrentAuthority\("order\.send_to_kitchen"\)\) return;\s*await aguardarFila\(\);/,
  );
  assert.match(
    component,
    /async function clearDraft\(\) \{\s*if \(!hasCurrentAuthority\("order\.item\.cancel"\)\) return;\s*await aguardarFila\(\);/,
  );
});

test("every order pad control keeps the 44px touch floor", () => {
  for (const seletor of [
    "\\.pad-search",
    "\\.pad-cats button",
    "\\.pad-pager button",
    "\\.pad-tile-config",
    "\\.pad-qty button",
    "\\.pad-round-clear",
  ]) {
    assert.match(
      padStylesheet,
      new RegExp(`${seletor}\\s*\\{[\\s\\S]*?min-block-size: 44px;`),
      `${seletor} precisa manter o piso de toque de 44px`,
    );
  }
});

test("nested product customizer makes every covered parent region unavailable", () => {
  const protectedRegions = [
    "salon-modal-head",
    "table-operation-v2-query-state",
    "table-operation-v2-query-state is-error",
    "salon-work-tabs",
    "salon-ready-strip",
    // O cardapio e a comanda deixaram de ser duas regioes irmas: viraram uma
    // so (`OrderPad`) dentro de `salon-pad-host`. Proteger o hospedeiro
    // protege as duas de uma vez, e nao ha caminho pelo qual uma fique
    // alcancavel atras do personalizador enquanto a outra nao.
    "salon-pad-host",
    "salon-conta",
  ];
  // O feedback transitório migrou para o ToastProvider global (portal no
  // <body>, fora do dialog) — não existe mais região de toast a proteger.
  assert.doesNotMatch(component, /className="salon-toast"/);

  for (const className of protectedRegions) {
    const regionPattern = new RegExp(
      `className="${className}"[\\s\\S]{0,260}?inert=\\{customizingProductId \\? true : undefined\\}[\\s\\S]{0,160}?aria-hidden=\\{customizingProductId \\? true : undefined\\}`,
    );
    assert.match(
      component,
      regionPattern,
      `${className} must be inert and hidden from AT behind the customizer`,
    );
  }

  assert.match(
    component,
    /className="salon-comanda-pad"[\s\S]{0,220}?tabIndex=\{customizingProductId \? -1 : 0\}/,
  );
  assert.match(
    component,
    /ref=\{customizerRef\}[\s\S]{0,180}?role="dialog"[\s\S]{0,100}?aria-modal="true"/,
  );
});

test("table operation tabs implement the complete keyboard pattern", () => {
  assert.match(component, /aria-orientation="horizontal"/);
  assert.match(component, /tabIndex=\{activeTab === "comanda" \? 0 : -1\}/);
  assert.match(component, /tabIndex=\{activeTab === "conta" \? 0 : -1\}/);
  assert.match(component, /event\.key === "ArrowRight"/);
  assert.match(component, /event\.key === "Home"/);
  assert.match(component, /event\.key === "End"/);
  assert.match(component, /role="tabpanel"/);
  assert.match(component, /aria-labelledby="table-operation-tab-comanda"/);
  assert.match(component, /aria-labelledby="table-operation-tab-conta"/);
});

test("table operation visual contract is flat, touch-safe and viewport-contained", () => {
  assert.doesNotMatch(stylesheet, /(?:linear|radial|conic)-gradient\s*\(/i);
  assert.match(
    stylesheet,
    /\.table-operation-v2\.salon-modal\.is-work\s*\{[\s\S]*?100dvh/,
  );
  assert.match(
    stylesheet,
    /\[data-ui-version="2"\]\.table-operation-v2-backdrop\.salon-modal-backdrop\s*\{[\s\S]*?position: fixed;[\s\S]*?inset: 0;[\s\S]*?block-size: 100dvh;[\s\S]*?place-items: center;/,
  );
  assert.match(
    stylesheet,
    /\.table-operation-v2 \.salon-modal-close[\s\S]*?inline-size: 44px;[\s\S]*?block-size: 44px;/,
  );
  assert.match(stylesheet, /@media \(max-width: 780px\)/);
  assert.match(stylesheet, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(stylesheet, /@media \(forced-colors: active\)/);
  assert.match(
    stylesheet,
    /\.table-operation-v2 \.salon-cat\s*\{[\s\S]*?min-height: 44px;/,
  );
  assert.match(
    stylesheet,
    /\.table-operation-v2 \.salon-prod-config\s*\{[\s\S]*?min-block-size: 44px;/,
  );
});
