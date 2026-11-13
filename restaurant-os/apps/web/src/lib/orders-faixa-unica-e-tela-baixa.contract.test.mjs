import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * O CABECALHO NUMA FAIXA SO E A COMANDA EM TELA BAIXA (PR 3.4, 13/11/2026).
 *
 * Decisoes do dono:
 *  - A1: entre 1366 e 1679 px de largura o cabecalho de Pedidos cabe numa
 *    faixa: a busca vira um icone que abre o campo, e a origem perde os
 *    NUMEROS a vista (o leitor de tela continua lendo o numero). A partir de
 *    1680 px nada muda: a faixa unica de sempre, com o campo e os numeros.
 *    De 1280 a 1365 a barra fica nas duas faixas de sempre, por desenho: no
 *    estado normal da loja ("Recebendo pedidos") a faixa unica nao cabe ali.
 *  - A4: ate 819 px de altura (e 1280 px ou mais de largura) a comanda fica
 *    mais compacta: codigo um pouco menor e respiros menores. Com 820 px ou
 *    mais nada muda.
 *
 * Este contrato prende as pontas que um ajuste de folha soltaria em silencio:
 * o intervalo das regras, que a barra nao muda de largura com o dado (as
 * contagens reservam a largura, os selos ficam fora do fluxo), que o numero
 * some so para o olho, que a busca com texto nunca se esconde, a ordem da
 * barra quando a pilula longa ou o "Retomar" levam a duas linhas, e que a
 * densidade e por media query de janela, so com seletor de classe, com a
 * MESMA consulta no TSX e nas duas folhas.
 */

const web = new URL("../", import.meta.url);
// Num checkout CRLF (Windows) a folha chega com CR+LF; as agulhas sao em LF.
const lf = (texto) => texto.replace(/\r\n/g, "\n");
const ler = async (rel) => lf(await readFile(new URL(rel, web), "utf8"));
const bancada = await ler("components/orders/orders-workbench.css");
const v3 = await ler("components/orders/orders-v3.css");
const barra = await ler("components/orders/OrdersToolbar.tsx");
const painel = await ler("components/orders/OrderDetailPanel.tsx");

const semComentario = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** O corpo inteiro de cada `@media <consulta>` (pelas chaves, nao pela 1a). */
function blocos(folha, consulta) {
  const css = semComentario(folha);
  const achados = [];
  let de = 0;
  for (;;) {
    const i = css.indexOf(`@media ${consulta} {`, de);
    if (i < 0) break;
    const abre = css.indexOf("{", i);
    let fundo = 1;
    let j = abre + 1;
    for (; j < css.length && fundo > 0; j++) {
      if (css[j] === "{") fundo++;
      else if (css[j] === "}") fundo--;
    }
    achados.push(css.slice(abre + 1, j - 1));
    de = j;
  }
  return achados;
}

/** As regras de um bloco: [{ seletores: [...], corpo }]. */
function regras(bloco) {
  return [...bloco.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({
    seletores: m[1].split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean),
    corpo: m[2],
  }));
}

function corpoDe(bloco, seletor) {
  const regra = regras(bloco).find((r) => r.seletores.includes(seletor));
  assert.ok(regra, `o bloco nao tem ${seletor}`);
  return regra.corpo;
}

/** As regras fora de toda media query. */
const base = regras(
  semComentario(bancada).replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, ""),
);
function corpoBase(seletor) {
  const regra = base.find((r) => r.seletores.includes(seletor));
  assert.ok(regra, `sem regra base para ${seletor}`);
  return regra.corpo;
}

const ordem = (corpo) => {
  const m = /order:\s*([^;]+);/.exec(corpo);
  assert.ok(m, "sem order");
  return m[1].trim();
};

const FAIXA = "(min-width: 1366px) and (max-width: 1679.98px)";
const LARGA = "(min-width: 1680px)";
const BAIXA = "(min-width: 1280px) and (max-height: 819px)";

test("A1: um bloco so liga a faixa unica de 1366 a 1679 px, e ela quebra em vez de estourar", () => {
  const achados = blocos(bancada, FAIXA);
  assert.equal(achados.length, 1, `esperava um bloco ${FAIXA}`);
  const faixa = achados[0];
  const toolbar = corpoDe(faixa, ".orders-workbench .orders-toolbar");
  assert.match(toolbar, /display:\s*flex;/);
  // A rede: sem `wrap`, um rotulo maior empurraria a barra para fora da janela.
  assert.match(toolbar, /flex-wrap:\s*wrap;/);
  // As abas absorvem a sobra: icones e acoes ficam juntos a direita.
  assert.match(corpoDe(faixa, ".orders-workbench .orders-toolbar > .orders-tabs"), /flex:\s*1 0 auto;/);
  const acoes = corpoDe(faixa, ".orders-workbench .orders-toolbar-actions");
  assert.match(acoes, /margin-inline-start:\s*auto;/);
  // De 1280 a 1365 a barra e a de duas faixas: nenhum bloco liga a faixa la.
  assert.equal(blocos(bancada, "(min-width: 1280px) and (max-width: 1679.98px)").length, 0);
  assert.equal(blocos(bancada, "(min-width: 1280px) and (max-width: 1365.98px)").length, 0);
});

test("A1: os respiros apertam so na faixa (abas, origem, pilula, Novo pedido)", () => {
  const faixa = blocos(bancada, FAIXA)[0];
  const px = (corpo, prop) => Number(new RegExp(`${prop}:\\s*([\\d.]+)px;`).exec(corpo)?.[1]);
  const abaBase = /padding:\s*\d+px (\d+)px;/.exec(corpoBase(".orders-workbench .orders-tab"));
  assert.ok(abaBase, "a aba mudou a forma do respiro");
  assert.ok(px(corpoDe(faixa, ".orders-workbench .orders-tab"), "padding-inline") < Number(abaBase[1]));
  assert.ok(px(corpoDe(faixa, ".orders-workbench .orders-tab"), "gap") < px(corpoBase(".orders-workbench .orders-tab"), "gap"));
  assert.ok(px(corpoDe(faixa, ".orders-workbench .orders-origin-option"), "padding-inline") < px(corpoBase(".orders-workbench .orders-origin-option"), "padding-inline"));
  assert.ok(px(corpoDe(faixa, ".orders-workbench .orders-store > summary"), "padding-inline") < px(corpoBase(".orders-workbench .orders-store > summary"), "padding-inline"));
  assert.ok(px(corpoDe(faixa, ".orders-workbench .orders-new-delivery"), "padding-inline") < px(corpoBase(".orders-workbench .orders-new-delivery"), "padding-inline"));
});

test("a barra nao muda de largura com o dado: contagem reservada, selos fora do fluxo", () => {
  // A caixa da contagem existe sempre (vazia enquanto carrega) e reserva 3 algarismos.
  assert.match(
    barra,
    /<span className="orders-tab-count">\s*\{typeof item\.count === "number" \? item\.count : null\}\s*<\/span>/,
  );
  assert.match(corpoBase(".orders-workbench .orders-tab-count"), /min-inline-size:\s*3ch;/);
  // O ponto do "o que pede voce" e o numero do Filtros nao empurram vizinhos.
  assert.match(corpoBase(".orders-workbench .orders-tab-attention"), /position:\s*absolute;/);
  assert.match(corpoBase(".orders-workbench .orders-filter-count"), /position:\s*absolute;/);
});

test("A1: pilula pausada e Retomar levam a duas linhas na ordem de antes (abas e acoes em cima)", () => {
  const faixa = blocos(bancada, FAIXA)[0];
  for (const gatilho of [
    '.orders-workbench .orders-toolbar:has(.orders-resume-held)',
    '.orders-workbench .orders-toolbar:has(.orders-store-dot[data-state="paused"])',
  ]) {
    const corpo = corpoDe(faixa, gatilho);
    assert.match(corpo, /--orders-cluster-order:\s*4;/);
    assert.match(corpo, /--orders-band-break:\s*block;/);
  }
  const quebra = corpoDe(faixa, ".orders-workbench .orders-toolbar::after");
  assert.match(quebra, /display:\s*var\(--orders-band-break, none\);/);
  assert.match(quebra, /flex:\s*0 0 100%;/);
  const nQuebra = Number(ordem(quebra));
  const nAcoes = Number(ordem(corpoDe(faixa, ".orders-workbench .orders-toolbar-actions")));
  // Acoes antes da quebra; o grupo da lupa depois dela (4), e so com o gatilho.
  assert.ok(nAcoes < nQuebra && nQuebra < 4);
  for (const peca of ["orders-search-toggle", "orders-origin-seg", "orders-filters", "orders-refresh-button", "orders-toolbar-tools"]) {
    assert.equal(ordem(corpoDe(faixa, `.orders-workbench .orders-toolbar > .${peca}`)), "var(--orders-cluster-order, 0)", peca);
  }
  // O campo e os chips vem depois de tudo, nessa ordem.
  const nCampo = Number(ordem(corpoDe(faixa, ".orders-workbench .orders-toolbar > .orders-search")));
  const nChips = Number(ordem(corpoDe(faixa, ".orders-workbench .orders-active-filters")));
  assert.ok(4 < nCampo && nCampo < nChips);
});

test("A1: o botao da busca so aparece na faixa unica; o campo fechado some, o aberto ganha a linha dele", () => {
  assert.match(corpoBase(".orders-workbench .orders-search-toggle"), /display:\s*none;/);
  const faixa = blocos(bancada, FAIXA)[0];
  const botao = corpoDe(faixa, ".orders-workbench .orders-search-toggle");
  assert.match(botao, /display:\s*inline-flex;/);
  // Alvo de dedo de 44 px, como os outros icones da barra.
  assert.match(botao, /min-block-size:\s*2\.75rem;/);
  assert.match(botao, /flex:\s*0 0 2\.75rem;/);
  // O que esconde o campo e o atributo que o toolbar publica, nunca a falta
  // de texto: com texto o toolbar diz "open" e o campo fica.
  assert.match(
    corpoDe(faixa, '.orders-workbench .orders-toolbar:not([data-search="open"]) > .orders-search'),
    /display:\s*none;/,
  );
  // Aberto: ate 30rem (nao a largura toda), com os chips do recorte ao lado.
  assert.match(corpoDe(faixa, ".orders-workbench .orders-toolbar > .orders-search"), /flex:\s*0 1 30rem;/);
  assert.match(
    corpoDe(faixa, '.orders-workbench .orders-toolbar[data-search="open"] > .orders-active-filters'),
    /flex:\s*1 1 0;/,
  );
  // E o toolbar publica "open" quando ha texto, nao so quando o botao abriu.
  assert.match(barra, /const searchShown = searchOpen \|\| filters\.search !== "";/);
  assert.match(barra, /data-search=\{searchShown \? "open" : undefined\}/);
});

test("A1: o numero da origem some so para o olho (o leitor de tela continua lendo)", () => {
  const faixa = blocos(bancada, FAIXA)[0];
  const numero = corpoDe(faixa, ".orders-workbench .orders-origin-count");
  assert.doesNotMatch(numero, /display:\s*none/);
  assert.doesNotMatch(numero, /visibility:\s*hidden/);
  assert.match(numero, /position:\s*absolute;/);
  assert.match(numero, /clip-path:\s*inset\(50%\);/);
  assert.match(numero, /inline-size:\s*1px;/);
  // Nenhuma outra regra (de nenhuma media query) esconde o numero de vez.
  for (const regra of regras(semComentario(bancada) + semComentario(v3))) {
    if (!regra.seletores.some((s) => s.includes("orders-origin-count"))) continue;
    assert.doesNotMatch(regra.corpo, /display:\s*none|visibility:\s*hidden/, regra.seletores.join(", "));
  }
  // O ponto da origem fica: nenhuma regra da faixa mexe nele.
  assert.ok(!faixa.includes("orders-origin-dot"));
  // E nenhum `title` passa a dizer um numero que a tela nao mostra.
  assert.doesNotMatch(barra, /title=\{[^}]*count/);
});

test("A1: de 1680 px para cima o cabecalho e o de antes (grade, campo aberto, numeros)", () => {
  const larga = blocos(bancada, LARGA);
  assert.equal(larga.length, 1);
  assert.match(
    corpoDe(larga[0], ".orders-workbench .orders-toolbar"),
    /grid-template-columns:\s*auto minmax\(0, 1fr\) minmax\(10rem, 19\.5rem\) auto auto auto auto auto;/,
  );
  assert.match(corpoDe(larga[0], ".orders-workbench .orders-toolbar > .orders-search"), /grid-column:\s*3;/);
  assert.ok(!larga[0].includes("orders-search-toggle"));
  assert.ok(!larga[0].includes("orders-origin-count"));
});

test("A4: a mesma consulta no TSX e nas duas folhas", () => {
  const tsx = /const SHORT_SCREEN_QUERY = "([^"]+)";/.exec(painel);
  assert.ok(tsx, "o painel nao declara a consulta da tela baixa");
  assert.equal(tsx[1], BAIXA);
  assert.equal(blocos(v3, tsx[1]).length, 1, "orders-v3.css nao usa a consulta do painel");
  assert.equal(blocos(bancada, tsx[1]).length, 1, "orders-workbench.css nao usa a consulta do painel");
});

test("A4: a comanda compacta e media query de JANELA, so com classe", () => {
  const todos = [...blocos(v3, BAIXA), ...blocos(bancada, BAIXA)];
  for (const bloco of todos) {
    for (const { seletores } of regras(bloco)) {
      for (const s of seletores) {
        // So seletor de classe na ponta (o balde universal nao cresce).
        const ponta = s.split(/\s+|>/).filter(Boolean).at(-1);
        assert.match(ponta, /^\.[a-z]/, `seletor sem classe na ponta: ${s}`);
        assert.ok(!s.includes("*"), `seletor universal: ${s}`);
      }
    }
  }
  // Container query de altura exigiria `container-type: size` nas colunas.
  assert.doesNotMatch(semComentario(v3 + bancada), /@container[^{]*height/);
});

test("A4: o codigo fica um pouco menor e os respiros do papel e do pe encolhem", () => {
  const baixa = blocos(v3, BAIXA)[0];
  const css = semComentario(v3);
  const rem = (corpo, prop) => {
    const m = new RegExp(`(?:^|[;\\s])${prop}:\\s*([^;]+);`).exec(corpo);
    assert.ok(m, `sem ${prop}`);
    return m[1].trim().split(/\s+/).map((v) => Number(v.replace("rem", "")));
  };
  const corpoV3 = (sel) => {
    const i = css.indexOf(`${sel} {`);
    assert.ok(i >= 0, sel);
    return css.slice(css.indexOf("{", i) + 1, css.indexOf("}", i));
  };
  // Codigo do pedido: menor, mas nao muito.
  const codigo = rem(corpoDe(baixa, ".orders-center .order-paper .order-detail-header .order-detail-code"), "font-size")[0];
  const codigoBase = rem(corpoV3(".orders-center .order-paper .order-detail-header .order-detail-code"), "font-size")[0];
  assert.ok(codigo < codigoBase, "o codigo nao encolheu");
  assert.ok(codigo >= 1.375, "o codigo encolheu demais (o dono aprovou 'um pouco menor')");
  // Papel: vao e respiro de cima e de baixo menores; os lados iguais.
  const papel = corpoDe(baixa, ".orders-center .order-paper");
  const papelBase = corpoV3(".orders-center .order-paper");
  assert.ok(rem(papel, "gap")[0] < rem(papelBase, "gap")[0]);
  const [pt, pl, pb] = rem(papel, "padding");
  const [bt, bl, bb] = rem(papelBase, "padding");
  assert.ok(pt < bt && pb < bb, "o respiro do papel nao encolheu");
  assert.equal(pl, bl, "os lados do papel mudaram");
  // Secao do papel: a regua tracejada fica mais perto.
  const secao = rem(corpoDe(baixa, ".orders-center .order-paper > .order-detail-section"), "padding-block-start")[0];
  assert.ok(secao < 0.5);
  // O pe da coluna da comanda (folha da bancada).
  const pe = rem(corpoDe(blocos(bancada, BAIXA)[0], ".orders-workbench .order-comanda"), "padding-block-end")[0];
  assert.ok(pe < 1.25);
  // Os textos dos itens, do total e da acao nao mudam de corpo.
  for (const { seletores, corpo } of regras(baixa)) {
    if (seletores.some((s) => s.endsWith(".order-detail-code"))) continue;
    assert.doesNotMatch(corpo, /font-size/, `${seletores.join(", ")} mudou o corpo do texto`);
  }
});
