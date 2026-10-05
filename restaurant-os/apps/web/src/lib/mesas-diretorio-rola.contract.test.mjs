import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * MESAS PRECISA ROLAR (17/09/2026).
 *
 * Relato do dono, com captura: "mesas, que nem tem scroll". Em 1920x1080 a
 * tela mostrava a primeira fileira de 4 cartoes e cortava as outras 9 mesas;
 * em tablet retrato o corte come tres telas de conteudo. Nao havia barra de
 * rolagem em lugar nenhum — o conteudo simplesmente terminava na borda.
 *
 * A CAUSA NAO ESTAVA NO DIRETORIO. `operations-v2.css` impoe
 * `max-block-size: 100dvh` + `overflow: hidden` a secao `tables` inteira e
 * passa a altura para baixo por uma corrente flex (`.app-main` ->
 * `.app-content` -> `.app-section-swap`). Essa corrente foi escrita em
 * 17/08/2026 para a OPERACAO DE MESA, que e mesmo uma superficie de altura
 * cheia e tem paineis rolaveis proprios. Como as duas telas compartilham
 * `data-active-section="tables"` (o dashboard devolve a operacao antes do
 * `switch`), o teto caiu tambem sobre a LISTA. Uma lista com teto e sem no
 * rolavel nao ganha barra: ela corta.
 *
 * Por que um contrato e nao so o conserto: a regra que corta e a regra que
 * conserta moram em arquivos diferentes e nenhuma falha de compilacao liga uma
 * a outra. Qualquer refactor que reescreva a corrente de altura, ou que troque
 * o no raiz do diretorio, devolve o corte em silencio — e o portao de
 * navegador nao tinha sonda de recorte nesta rota. Este arquivo prende os tres
 * fatos que fazem a lista rolar: quem tem teto, quem rola, e que o que rola
 * pode encolher.
 */

const lib = dirname(fileURLToPath(import.meta.url));
const folha = readFileSync(
  join(lib, "..", "features", "operations", "operations-v2.css"),
  "utf8",
);

/*
 * O contrato le CODIGO, nunca prosa: os comentarios acima citam as mesmas
 * propriedades que as assercoes procuram, e sem esta limpeza o teste ficaria
 * verde (ou vermelho) por causa da explicacao, nao da regra.
 */
const semComentarios = folha.replace(/\/\*[\s\S]*?\*\//g, "");

/** Corpo da primeira regra cujo seletor casa com o padrao dado. */
const corpoDaRegra = (padrao) => {
  const blocos = semComentarios.matchAll(/([^{}]+)\{([^{}]*)\}/g);
  for (const [, seletor, corpo] of blocos) {
    if (padrao.test(seletor)) return corpo;
  }
  return null;
};

const declaracao = (corpo, propriedade) => {
  const encontrada = corpo
    .split(";")
    .map((linha) => linha.trim())
    .find((linha) => linha.startsWith(`${propriedade}:`));
  return encontrada ? encontrada.slice(propriedade.length + 1).trim() : null;
};

test("a secao de mesas continua com teto de altura (a operacao de mesa depende dele)", () => {
  const corpo = corpoDaRegra(
    /\.app-main\[data-active-section="tables"\]\s*\{?\s*$|\.app-main\[data-active-section="tables"\],/,
  );
  assert.ok(
    corpo,
    "a regra que da teto a secao `tables` sumiu; se o teto saiu de proposito, este contrato deve mudar junto com a tela de operacao de mesa",
  );
  assert.equal(
    declaracao(corpo, "max-block-size"),
    "100dvh",
    "o teto da secao mudou de valor",
  );
  assert.equal(
    declaracao(corpo, "overflow"),
    "hidden",
    "a secao deixou de cortar; se isso foi intencional, a lista nao precisa mais do no rolavel",
  );
});

test("o diretorio de mesas e o no que rola dentro desse teto", () => {
  const corpo = corpoDaRegra(
    /\.app-section-swap\[data-section-key="tables"\]\s+\.table-directory-page/,
  );
  assert.ok(
    corpo,
    "nao existe regra que faca `.table-directory-page` rolar dentro da secao `tables`: com o teto de 100dvh acima, as mesas que nao couberem ficam inalcancaveis",
  );

  const overflowY = declaracao(corpo, "overflow-y");
  const overflow = declaracao(corpo, "overflow");
  assert.ok(
    ["auto", "scroll"].includes(overflowY ?? overflow ?? ""),
    `o diretorio precisa de overflow-y auto|scroll para ganhar barra; lido: ${String(overflowY ?? overflow)}`,
  );

  /*
   * `min-block-size: 0` NAO E DETALHE. O valor inicial de um item flex e
   * `auto`, e um item com `min-block-size: auto` recusa encolher abaixo do
   * proprio conteudo: o `overflow` fica escrito e nunca entra em acao. Este
   * assert existe porque a regressao mais provavel e alguem "limpar" esta
   * linha por parecer redundante.
   */
  assert.equal(
    declaracao(corpo, "min-block-size"),
    "0",
    "sem `min-block-size: 0` o item flex nao encolhe e o overflow declarado nao produz rolagem",
  );

  assert.equal(
    declaracao(corpo, "flex"),
    "1",
    "sem `flex: 1` o diretorio nao recebe a altura que sobrou da corrente e volta a ter altura automatica dentro de um pai que corta",
  );
});

test("a operacao de mesa nao ganhou rolagem de pagina junto (ela rola por dentro)", () => {
  /*
   * A correcao precisa ser cirurgica: se alguem aplicar o mesmo `overflow-y`
   * ao shell da operacao de mesa, a tela ganha DUAS barras (a da pagina e a de
   * cada painel interno) e o cabecalho da mesa sai de vista ao rolar a lista de
   * itens — exatamente o defeito que a corrente de altura existe para evitar.
   */
  const corpo = corpoDaRegra(
    /(?:\.app-main\[data-active-section="tables"\]|\.app-section-swap\[data-section-key="tables"\])\s+\.table-operation-v2-shell/,
  );
  if (!corpo) return;
  const overflowY = declaracao(corpo, "overflow-y");
  const overflow = declaracao(corpo, "overflow");
  assert.ok(
    !["auto", "scroll"].includes(overflowY ?? overflow ?? ""),
    "a tela de operacao de mesa passou a rolar como pagina; ela deve continuar rolando pelos paineis internos (`table-operation-v2.css`)",
  );
});
