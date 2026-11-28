import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * A ROLAGEM DO CARDAPIO NOVO (26/11/2026).
 *
 * Na secao "menu" o painel trava a rolagem do miolo: `.app-content` fica com
 * `overflow: hidden` e a tela precisa rolar sozinha (o Cardapio de antes rola
 * dentro das listas). O Cardapio novo nasceu como pagina corrida, sem rolagem
 * propria: em producao a roda do mouse nao andava em nenhuma parte da tela e
 * tudo abaixo da dobra ficava fora de alcance.
 *
 * Nenhum teste viu porque rolar POR CODIGO (`scrollIntoView`, o clique do
 * Playwright) funciona num conteiner com `overflow: hidden`; so a mao de quem
 * usa nao rola. Este contrato prende as duas pontas: o painel continua
 * travando o miolo, e a raiz da tela continua rolando por dentro. O jsdom nao
 * faz layout, entao a prova de que a roda anda fica na conferencia de
 * navegador; aqui fica a regra escrita.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/** O corpo da PRIMEIRA regra cujo seletor e exatamente `selector`. */
function blockOf(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(match, `regra ${selector} existe`);
  return match[1].replace(/\/\*[\s\S]*?\*\//g, "");
}

test("o painel trava a rolagem do miolo na secao menu: a tela tem de rolar sozinha", () => {
  const shell = read("../features/operations/operations-v2.css");
  const rule = /\.app-main\[data-active-section="menu"\] \.app-content,[^{]*\{[^}]*overflow:\s*hidden/.exec(shell);
  assert.ok(
    rule,
    "o painel deixou de travar `.app-content` na secao menu: reveja a rolagem propria do Cardapio novo (`.cdp`)",
  );
});

test("a raiz do Cardapio novo ocupa a altura do painel e rola por dentro", () => {
  const root = blockOf(read("../features/cardapio/cardapio.css"), ".cdp");
  assert.match(root, /flex:\s*1\s*;/, "ocupa a altura que o painel da");
  assert.match(root, /min-block-size:\s*0\s*;/, "pode ficar menor que o conteudo (senao nao rola)");
  assert.match(root, /overflow-y:\s*auto\s*;/, "rola por dentro");
  assert.doesNotMatch(root, /overflow(-y)?:\s*hidden/, "nunca esconde o que sobra");
});

test("clicar numa area vazia poe o foco na tela, para o teclado rolar (PageDown, espaco, setas)", () => {
  const screen = read("../features/cardapio/CardapioScreen.tsx");
  assert.match(screen, /<div className="cdp cpg" ref=\{rootRef\} tabIndex=\{-1\}/);
});

/*
 * A TELA OCUPA O MIOLO INTEIRO DO PAINEL (28/11/2026). A primeira versao foi
 * medida numa bancada sem a casca e chegou a producao estreita, centrada e com
 * o titulo repetido sob a barra do sistema. Estas travas guardam o encaixe.
 */
test("o Cardapio em uma pagina ocupa o miolo inteiro e alinha com a barra do sistema", () => {
  const css = readFileSync(new URL("../features/cardapio/pagina/cardapio-pagina.css", import.meta.url), "utf8");
  const screen = readFileSync(new URL("../features/cardapio/CardapioScreen.tsx", import.meta.url), "utf8");
  const block = (selector) => new RegExp(`(?:^|\n)${selector.replace(/[.[\]]/g, "\$&")} \{([^}]*)\}`).exec(css)?.[1] ?? "";
  assert.match(block(".cpg"), /margin:\s*calc\(var\(--ros-shell-content-pad[^)]*\)\s*\*\s*-1\)/, "a tela deixou de tirar o respiro da casca");
  assert.match(block(".cpg"), /--cpg-pad:\s*var\(--ros-shell-topbar-pad-x/, "o respiro da tela deixou de ser o da barra do sistema");
  assert.doesNotMatch(block(".cpg-page"), /max-width/, "a pagina voltou a ter teto de largura");
  assert.match(block(".cpg-page"), /var\(--cpg-pad-end\)[^;]*var\(--cpg-pad\)/, "a pagina deixou de usar o respiro da tela");
  assert.match(css, /html\[data-cpg-page\] \{\s*scrollbar-gutter:\s*auto;/, "a calha da pagina voltou sob a tela");
  assert.ok(screen.includes("useJanelaInteira(rootRef)"), "a tela deixou de pedir a janela inteira");
  assert.ok(!/cpg-brand/.test(screen + css), "o titulo repetido voltou: o titulo da rota e so o da barra do sistema");
});
