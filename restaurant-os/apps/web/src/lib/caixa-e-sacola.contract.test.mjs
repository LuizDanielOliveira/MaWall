import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * CAIXA: O CAIXA PRIMEIRO. SACOLA: UMA COLUNA E UMA COLUNA (08/09/2026).
 *
 * Duas telas reportadas na mesma frase: "em venda rapida ... fica sem padrao
 * ali os nomes, os valores, os botoes" e "deixar a tela de caixa mais simples
 * no sentido de entender o que ta acontecendo".
 *
 * Este contrato fixa o que, quebrado, desfaz as duas em silencio — nenhuma das
 * quatro afirmacoes abaixo aparece como erro em tempo de compilacao.
 */

const lib = dirname(fileURLToPath(import.meta.url));
const src = join(lib, "..");
const ler = (caminho) =>
  readFileSync(join(src, caminho), "utf8").replace(/\r\n/g, "\n");

const caixa = ler("components/cash/CashCenter.tsx");
const commerce = ler("features/commerce/commerce-v2.css");
const sell = ler("components/sell/sell.css");

test("o caixa vem antes dos avisos, e os avisos so existem na aba do caixa atual", () => {
  const principal = caixa.indexOf('{tab !== "shifts" && (');
  const avisos = caixa.indexOf('<div className="cash-exceptions">');
  assert.ok(principal > 0, "o painel principal do caixa tem de existir");
  assert.ok(avisos > 0, "o grupo de excecoes tem de existir");
  assert.ok(
    principal < avisos,
    "quem abre a tela ve o caixa antes de atravessar os avisos",
  );

  // Os quatro paineis ficaram DENTRO do grupo: nenhum voltou para cima.
  const grupo = caixa.slice(avisos, caixa.indexOf("</div>\n      )}", avisos));
  for (const painel of [
    "cash-unlinked-warning",
    "<PendingBillsPanel",
    "<StuckChargesSection",
    "<CashWalletPanel",
  ]) {
    assert.ok(grupo.includes(painel), `${painel} tem de estar no grupo`);
  }

  assert.match(
    caixa.slice(avisos - 400, avisos),
    /\{tab === "current" && \(/,
    'os avisos sao do caixa de agora: em "Historico" e "Turnos" sao ruido',
  );
});

test("o cabecalho dos avisos so aparece com conteudo, e a regra falha ABERTA", () => {
  /*
   * Cada painel some sozinho quando nao tem o que dizer, mas a boundary de
   * cada um deixa um `<div>` vazio no DOM — "sobrou um irmao" seria sempre
   * verdadeiro. A pergunta e por CONTEUDO.
   *
   * E o padrao (`.cash-exceptions` sem `:has`) e VISIVEL: um navegador sem
   * `:has()` descarta o seletor e o grupo continua na tela. Se um dia isto for
   * invertido — esconder por padrao e mostrar com `:has` — esse navegador para
   * de ver aviso de dinheiro preso, e ninguem fica sabendo.
   */
  assert.match(
    commerce,
    /\.commerce-v2 \.cash-exceptions \{\s*\n\s*display: grid;/,
    "o grupo e visivel por padrao",
  );
  assert.match(
    commerce,
    /\.cash-exceptions:not\(\s*:has\(\.remote-data-content > \*\),\s*:has\(\.remote-data-state\),\s*:has\(> \.rep-stuck\)\s*\)\s*\{\s*\n\s*display: none;/,
    "o grupo so some quando NENHUM irmao tem conteudo",
  );
  assert.doesNotMatch(
    commerce,
    /\.cash-exceptions-head \{[^}]*display:\s*none/,
    "esconder o cabecalho por padrao esconderia junto os avisos em navegador sem :has()",
  );
});

test('"Tudo" nao inventa um total, porque as contagens nao se somam', () => {
  /*
   * `summary.byKind` ignora o filtro de proposito e as quatro contagens NAO SE
   * SOMAM: uma cobranca com estorno interrompido cuja devolucao tambem morreu
   * aparece em duas (lib/api.ts, ChargeAttentionPage). Somar as fichas daria um
   * numero maior que a verdade, e o servidor so manda o total do conjunto
   * PEDIDO — que e o conjunto inteiro so quando nao ha filtro.
   */
  const painel = ler("components/reports/GatewayPanel.tsx");
  const ficha = painel.slice(
    painel.indexOf('className={`rep-stuck-card is-all'),
    painel.indexOf("CHARGE_ATTENTION_KINDS.map"),
  );
  assert.ok(ficha.length > 0, 'a ficha "Tudo" tem de existir');
  assert.doesNotMatch(
    ficha,
    /rep-stuck-count/,
    'a ficha "Tudo" nao carrega numero: nao existe um para carregar',
  );
  /*
   * O total por extenso tem DUAS guardas, e as duas dizem a mesma coisa: o
   * numero e do conjunto que foi PEDIDO. `kind === null` garante que o pedido
   * e o conjunto inteiro; `!isPlaceholderData` garante que a resposta na tela
   * e a desse pedido, e nao a anterior que `keepPreviousData` segura enquanto
   * a nova viaja — voltar de uma classe para "Tudo" anunciaria por um instante
   * o total daquela classe como se fosse o de tudo.
   */
  assert.match(
    painel,
    /query\.isSuccess && !query\.isPlaceholderData && \(\s*<p className="rep-stuck-lead">\s*\{t\("reports\.stuck\.summaryCount", \{ count: query\.data\.total \}\)\}/,
    "o total por extenso so sai do conjunto SEM filtro e da resposta DELE",
  );
  const porta = painel.indexOf("rep-stuck-lead");
  assert.ok(
    porta > painel.indexOf("{kind === null ? ("),
    "e ele mora no ramo do conjunto inteiro",
  );
});

test("as colunas da sacola sao da lista, nao da linha", () => {
  /*
   * DEFEITO MEDIDO: cada `li` era o proprio grid `1fr auto auto`, e coluna
   * `auto` se mede pelo conteudo DA LINHA. "R$ 8,00" e "R$ 128,00" comecavam em
   * x diferentes e uma quantidade de dois digitos empurrava so o preco daquela
   * linha.
   */
  assert.match(
    sell,
    /\.sell-cart ul \{[^}]*display: grid;[^}]*grid-template-columns: 1fr auto auto;/,
    "quem tem as colunas e a LISTA",
  );
  const linha = sell.slice(
    sell.indexOf(".sell-cart li {"),
    sell.indexOf(".sell-cart li:last-child"),
  );
  assert.match(
    linha,
    /grid-template-columns: 1fr auto auto;\s*\n\s*grid-template-columns: subgrid;/,
    "subgrid herda as colunas da lista, com a reserva declarada ANTES para o navegador que nao o tem",
  );
  assert.match(
    sell,
    /\.sell-cart-total \{[^}]*text-align: end;/,
    "coluna de dinheiro alinha pela direita",
  );
});

test('"Nada preso" nao pode ser a resposta de uma classe vazia', () => {
  /*
   * O painel filtra por classe. Com uma classe escolhida e a lista vazia, a
   * frase de conjunto ("Nada preso. Todo dinheiro que o provedor confirmou
   * esta registrado no razao.") afirmaria que NADA esta preso enquanto as
   * outras classes seguram dinheiro — falso, e falso sobre dinheiro.
   *
   * E a lista trocar de classe nao pode APAGAR o painel: a classe entra na
   * chave da consulta, a consulta nova nasce `pending` e no Caixa `pending`
   * com `quiet` e `return null`. Medido no navegador antes da correcao:
   * depois do clique, `.rep-stuck` era outro no do DOM e todas as fichas
   * mediam 0x0.
   */
  const painel = ler("components/reports/GatewayPanel.tsx");
  assert.match(
    painel,
    /empty=\{t\(\s*kind === null \? "reports\.stuck\.empty" : "reports\.stuck\.emptyKind",\s*\)\}/,
    "classe vazia tem frase propria",
  );
  assert.match(
    painel,
    /previousQuery\?\.queryKey\[1\] === scopeKey\s*\? keepPreviousData\(previousData\)\s*: undefined/,
    "a resposta anterior segura o painel entre filtros da mesma filial, nunca entre escopos",
  );
  for (const catalogo of ["pt-BR", "en-US"]) {
    assert.match(
      ler(`i18n/locales/parts/${catalogo}.reports.ts`),
      /emptyKind:/,
      `${catalogo} precisa da frase da classe vazia`,
    );
  }
});
