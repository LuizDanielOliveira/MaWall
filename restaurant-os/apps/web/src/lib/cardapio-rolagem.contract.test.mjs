import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

/**
 * A ROLAGEM DO CARDAPIO NOVO: A MOLDURA QUE CABE (troca de 01/12/2026; plano
 * de construcao P9b; conceito 4.0).
 *
 * Na secao "menu" o painel trava a rolagem do miolo (`.app-content` com
 * `overflow: hidden`). A casa "Prato" cabe na janela: a raiz `.cdk-root`
 * recebe a altura medida ate o pe da janela (`--cdk-height`, casa-pecas.tsx)
 * e nunca rola; quem rola sao so as regioes declaradas abaixo, cada uma com o
 * eixo e o motivo, no molde da lista `ROLAGEM_LIVRE` do Novo pedido
 * (test-support/novo-pedido-rolagem.mjs). No celular (janela ate 767) a
 * altura e a do conteudo e a pagina rola.
 *
 * O jsdom nao faz layout: a prova de que a roda anda e de que a janela nao
 * rola (`__rolagem()` da bancada) fica na conferencia de navegador; aqui fica
 * a regra escrita. A lista e FIXA: uma regiao nova que role entra aqui, com o
 * motivo, no mesmo trabalho em que nasce.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const semComentarios = (css) => css.replace(/\r\n/g, "\n").replace(/\/\*[\s\S]*?\*\//g, "");

/** O corpo da PRIMEIRA regra cujo seletor e exatamente `selector`. */
function blockOf(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(semComentarios(css));
  assert.ok(match, `regra ${selector} existe`);
  return match[1];
}

/*
 * ONDE A CASA PODE ROLAR: a classe que termina o seletor e o eixo.
 * "y" = overflow-y: auto; "x" = overflow-x: auto; "xy" = overflow: auto.
 * `scroll` nunca (a barra fica desenhada mesmo sem o que rolar).
 */
const LISTAS_QUE_ROLAM = Object.freeze({
  // As listas que rolam por desenho (a moldura cabe; a lista e que anda).
  ".cda-pro-lista": "y", // Produtos: a folha dos produtos
  ".cda-ini-corpo": "y", // Inicio: o corpo abaixo do heroi (a 1366 a pagina rola por dentro)
  ".cda-com-palco__mestre": "y", // Complementos: a lista de grupos
  ".cda-com-palco__detalhe": "y", // Complementos: o grupo aberto
  ".cda-prd-bandeja__corpo": "y", // Producao: os produtos de cada praca
  ".cda-can-quadro": "y", // Canais: o quadro das conexoes
  ".cda-sab-quadro": "xy", // Sabores: a grade sabor x tamanho (larga e comprida)
});

const OUTRAS_REGIOES_QUE_ROLAM = Object.freeze({
  // Listas e indices dos destinos.
  ".cda-pro-indice": "y", // Produtos: o indice das categorias
  ".cda-pro-ladrilho__pergunta": "xy", // Produtos, modo Fotos: a pergunta no lugar, presa ao ladrilho
  ".cda-cat-rolagem": "y", // Categorias: a lista das categorias
  ".cda-cat-ordem__rolagem": "y", // Ordem dos produtos: a moldura da lista
  ".cda-com-escolha": "y", // Complementos: a escolha com teto de altura
  ".cda-cus-insumos": "y", // Custo: os insumos da ficha, de 50 em 50, com teto de altura
  ".cda-prd-quadro": "y", // Producao: o quadro das bandejas
  ".cda-sab-pizza": "xy", // Sabores: a pizza do cliente na coluna da grade
  ".cda-sab-escolha__lista": "xy", // Sabores: a escolha com teto de altura
  ".cda-tra-corpo": "y", // Trazer cardapio: o corpo da pagina
  // Pecas da casa.
  ".cdk-index__main": "xy", // a busca do trilho, sobre o palco
  ".cdk-preview__body": "xy", // a coluna de quem recebe
  ".cdk-pop": "xy", // o painel preso, nunca maior que a janela
  ".cdk-tray__body": "xy", // o corpo da bandeja
  ".cdk-editor__lateral": "xy", // pagina do produto: a lateral
  ".cdk-editor__blocos": "xy", // pagina do produto: os blocos
  ".cdk-editor__miolo": "xy", // pagina do produto em uma coluna (abaixo de 1000)
  ".cdm-folha-celular__corpo": "xy", // a folha do celular (abaixo de 1120)
  // O espelho da loja: os trilhos que a loja de verdade rola de lado.
  ".cdm-cats": "x",
  ".cdm-flrail": "x",
  ".cdm-folha--trilho": "x",
  ".cdm-steps": "x",
});

const ROLAGEM_DA_CASA = Object.freeze({ ...LISTAS_QUE_ROLAM, ...OUTRAS_REGIOES_QUE_ROLAM });

/** O ultimo pedaco composto do seletor (".a .b > .c:hover" -> ".c:hover"). */
const lastCompound = (selector) => selector.trim().split(/\s*[>+~]\s*|\s+/).pop() ?? "";
const hasClass = (compound, className) => new RegExp(`${className.replace(/[.]/g, "\\.")}(?![\\w-])`).test(compound);
const EIXO = { "overflow-y": "y", "overflow-x": "x", overflow: "xy" };

/** As declaracoes de rolagem fora da lista (ou no eixo errado). */
function rolagensProibidas(sheet, lista = ROLAGEM_DA_CASA) {
  const found = [];
  for (const [, head, body] of semComentarios(sheet).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    for (const [declaration, property, value] of body.matchAll(/(overflow(?:-[xy])?)\s*:\s*(auto|scroll)\b/g)) {
      const selectors = head.split(",").map((part) => part.replace(/\s+/g, " ").trim()).filter(Boolean);
      const allowed =
        value === "auto" &&
        selectors.length > 0 &&
        selectors.every((selector) =>
          Object.entries(lista).some(([className, eixo]) => hasClass(lastCompound(selector), className) && eixo === EIXO[property]),
        );
      if (!allowed) found.push(`${selectors.join(", ")} { ${declaration} }`);
    }
  }
  return found;
}

function folhasDoCardapio() {
  const root = new URL("../features/cardapio/", import.meta.url);
  return readdirSync(root, { recursive: true })
    .map((name) => String(name).replaceAll("\\", "/"))
    .filter((name) => name.endsWith(".css"));
}

test("o painel trava a rolagem do miolo na secao menu: a casa tem de caber", () => {
  const shell = read("../features/operations/operations-v2.css");
  const rule = /\.app-main\[data-active-section="menu"\] \.app-content,[^{]*\{[^}]*overflow:\s*hidden/.exec(shell);
  assert.ok(rule, "o painel deixou de travar `.app-content` na secao menu: reveja a moldura do Cardapio (`.cdk-root`)");
});

test("a raiz .cdk-root tem a altura medida ate o pe da janela e nunca rola", () => {
  const css = read("../features/cardapio/casa/casa-cardapio.css");
  const root = blockOf(css, ".cdk-root");
  assert.match(root, /height:\s*max\(var\(--cdk-height\b[^;]*\),\s*41rem\)\s*;/, "a altura da raiz e a medida, com o piso de 41rem");
  assert.match(root, /min-height:\s*0\s*;/);
  assert.doesNotMatch(root, /overflow/, "a raiz nao rola nem esconde: quem rola sao as listas");
  assert.match(blockOf(css, ".cdk-area"), /height:\s*100%\s*;/, "a area enche a raiz");
  // No celular a altura e a do conteudo: a pagina rola (conceito 9).
  assert.match(css, /@media \(max-width: 767px\) \{\s*\.cdk-root \{\s*height: auto;/);
  // A medida: o que sobra ate o pe da janela, na raiz da casa.
  const pecas = read("../features/cardapio/casa/casa-pecas.tsx");
  assert.match(pecas, /setProperty\("--cdk-height"/);
  assert.match(pecas, /new ResizeObserver\(measure\)/, "a medida acompanha a barra de cima");
});

test("a tela do Cardapio e a casa: a pagina unica (e a sua rolagem propria) saiu", () => {
  const screen = read("../features/cardapio/CardapioScreen.tsx");
  assert.match(screen, /return <CardapioCasa \{\.\.\.props\} \/>;/);
  for (const sheet of folhasDoCardapio()) {
    assert.doesNotMatch(semComentarios(read(`../features/cardapio/${sheet}`)), /\.(?:cdp|cpg)(?![\w-])|\.cpg-/, `${sheet}: classe da pagina unica`);
  }
  assert.ok(!folhasDoCardapio().includes("cardapio.css"), "a folha da pagina unica voltou");
  assert.ok(!folhasDoCardapio().includes("pagina/cardapio-pagina.css"), "a folha da pagina unica voltou");
});

test("so as regioes declaradas rolam, cada uma no seu eixo", () => {
  const sheets = folhasDoCardapio();
  assert.ok(sheets.length >= 20, `as folhas da casa: ${sheets.join(", ")}`);
  for (const sheet of sheets) {
    assert.deepEqual(rolagensProibidas(read(`../features/cardapio/${sheet}`)), [], sheet);
  }
});

test("as listas que rolam por desenho rolam de verdade e podem encolher", () => {
  const all = folhasDoCardapio()
    .map((sheet) => semComentarios(read(`../features/cardapio/${sheet}`)))
    .join("\n");
  for (const className of Object.keys(LISTAS_QUE_ROLAM)) {
    const rules = [...all.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, head]) =>
      head.split(",").some((selector) => hasClass(lastCompound(selector), className)),
    );
    const rolando = rules.filter(([, , body]) => /overflow(?:-y)?\s*:\s*auto\b/.test(body));
    assert.ok(rolando.length > 0, `${className} deixou de rolar`);
    assert.ok(
      rolando.every(([, , body]) => /min-height:\s*0\s*;/.test(body)),
      `${className}: a regra que rola precisa de min-height: 0 (senao a lista estica e nao rola)`,
    );
  }
});

test("a lista da casa reprova o que deve reprovar", () => {
  assert.equal(rolagensProibidas(".cdk-root { overflow-y: auto; }").length, 1, "a raiz nunca rola");
  assert.equal(rolagensProibidas(".cdk-stage { overflow: auto; }").length, 1, "o palco nunca rola");
  assert.equal(rolagensProibidas(".cda-pro-lista { overflow: auto; }").length, 1, "a lista de produtos so rola na vertical");
  assert.equal(rolagensProibidas(".cda-pro-lista { overflow-x: auto; }").length, 1);
  assert.equal(rolagensProibidas(".cda-pro-lista { overflow-y: scroll; }").length, 1, "scroll nunca");
  assert.equal(rolagensProibidas(".cda-pro-lista, .cda-pro-x { overflow-y: auto; }").length, 1);
  assert.equal(rolagensProibidas(".cda-pro-listax { overflow-y: auto; }").length, 1);
  assert.equal(rolagensProibidas(".cda-pro-lista .cdk-prow { overflow-y: auto; }").length, 1);
  assert.equal(rolagensProibidas(".cdm-cats { overflow-y: auto; }").length, 1, "o trilho da loja so rola de lado");
  assert.equal(rolagensProibidas(".cda-sab-quadro { overflow: auto; }").length, 0);
  assert.equal(rolagensProibidas('.cda-prd-quadro[data-bandejas="2"] .cda-prd-bandeja__corpo { overflow-y: auto; }').length, 0);
  assert.equal(rolagensProibidas(".cdk-pop { overflow: hidden; }").length, 0, "esconder nao e rolar");
});
