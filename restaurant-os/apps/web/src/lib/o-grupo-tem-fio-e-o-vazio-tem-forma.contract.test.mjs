import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * O GRUPO SE SEPARA POR FIO, E O VAZIO TEM FORMA.
 *
 * ETAPA 5 do redesenho de Pedidos na lingua da Conta. Duas coisas que o
 * operador ve no tablet e que nenhum teste media:
 *
 * 1. OS GRUPOS. O cabecalho era uma caixa fechada (borda nos quatro lados e
 *    raio de 10px, que nao rimava com raio nenhum da casa) pairando 6px acima
 *    das proprias linhas. Empilhados tres a cinco na coluna, no pico do
 *    jantar, viravam molduras soltas. A Conta resolve o mesmo problema com um
 *    fio: respiro e filete em CIMA no grupo (borda de cima e CATEGORIA na
 *    gramatica da casa), e o cabecalho fechado por um filete EMBAIXO.
 *
 * 2. O VAZIO. Era texto centralizado num retangulo sem contorno: as 15h, com a
 *    fila zerada, le como tela quebrada em vez de "nao ha nada aqui". A casa
 *    ja diz ausencia com TRACEJADO em mais de dez folhas.
 *
 * A REGRA DE ONDE CADA COISA MORA e o que este arquivo mais guarda.
 * `.orders-list-state` casa `/\.orders-list\b/` porque `\b` casa ANTES do
 * hifen, e `orders-nothing-hidden-contract.test.mjs` proibe geometria para
 * qualquer seletor que case — lendo APENAS `orders-v3.css`. A forma do vazio
 * precisa de `min-block-size`, entao ela TEVE de nascer na bancada. Isso nao
 * pode virar rota de fuga: por isso o caso 8 exige que a bancada esteja na
 * lista fixa de `check-web-design-contract.mjs`, que foi onde ela entrou no
 * mesmo commit.
 */

const web = new URL("../", import.meta.url);
const v3 = await readFile(
  new URL("components/orders/orders-v3.css", web),
  "utf8",
);
const bancada = await readFile(
  new URL("components/orders/orders-workbench.css", web),
  "utf8",
);
const substrato = await readFile(new URL("styles.css", web), "utf8");
const tokens = await readFile(
  new URL("design-system/v2/tokens.css", web),
  "utf8",
);
const fundacoes = await readFile(
  new URL("design-system/v2/foundations.css", web),
  "utf8",
);
const cem = await readFile(
  new URL("design-system/v2/design-100.css", web),
  "utf8",
);
const portao = await readFile(
  new URL("../../../../scripts/check-web-design-contract.mjs", import.meta.url),
  "utf8",
);

/**
 * O corpo da PRIMEIRA regra cujo seletor contem `agulha`, SEM comentarios.
 *
 * Tirar o comentario nao e detalhe: as regras desta entrega explicam no
 * proprio corpo o que DEIXARAM de declarar (`border-radius: 10px`,
 * `border-color: transparent`). Um `doesNotMatch` sobre o texto cru casaria a
 * prosa e reprovaria a regra certa — um contrato que reprova onde nao devia
 * acaba desligado.
 */
function corpo(folha, agulha) {
  const de = folha.indexOf(agulha);
  assert.ok(de >= 0, `nao achei ${agulha}`);
  const abre = folha.indexOf("{", de);
  const fecha = folha.indexOf("}", abre);
  assert.ok(abre > 0 && fecha > abre, `regra malformada em ${agulha}`);
  return folha.slice(abre + 1, fecha).replace(/\/\*[\s\S]*?\*\//g, "");
}

test("o grupo e separado por um fio EM CIMA, que na casa significa categoria", () => {
  const grupo = corpo(v3, ".orders-center .orders-group {");
  assert.match(
    grupo,
    /border-block-start:\s*1px solid var\(--ros-border\);/,
    "o fio de cima do grupo sumiu",
  );
  assert.match(grupo, /padding-block-start:\s*0\.6rem;/);
  /*
   * NUNCA a esquerda: nesta tela a beira esquerda ja pertence ao ESTADO de
   * cada linha (`.order-row-edge`, 4px). Um trilho vertical de grupo correria
   * paralelo a uma cor que significa outra coisa.
   */
  assert.doesNotMatch(
    grupo,
    /border-inline-start/,
    "o grupo ganhou trilho a esquerda e passou a disputar com a coluna de estado",
  );
});

test("o cabecalho do grupo e BANDA, nao caixa", () => {
  const cabecalho = corpo(v3, ".orders-center .orders-group-head {");
  assert.match(
    cabecalho,
    /border-block-end:\s*1px solid var\(--ros-border\);/,
    "o fio de baixo do cabecalho sumiu",
  );
  assert.doesNotMatch(
    cabecalho,
    /border-radius/,
    "o cabecalho voltou a ser caixa com raio proprio",
  );
  /*
   * E continua OPACO: o cabecalho gruda no topo enquanto as linhas passam por
   * baixo. Esta linha ja teve de ser ressuscitada uma vez (#292), quando um
   * `background:` abreviado matava um `background-color` sete linhas acima na
   * mesma regra.
   */
  assert.match(cabecalho, /background:\s*var\(--ros-surface\);/);
  assert.match(cabecalho, /position:\s*sticky;/);
});

test("o grupo com prazo correndo nao apaga o proprio fio", () => {
  /*
   * `border-color: transparent` existia para esconder QUATRO bordas quando o
   * cabecalho era caixa. Com uma borda so, ele apagaria a separacao justamente
   * no grupo "Decidir agora", que e o que tem prazo.
   */
  const info = corpo(v3, '.orders-center .orders-group-head[data-tone="info"]');
  assert.doesNotMatch(
    info,
    /border-color/,
    "o grupo info voltou a apagar o fio que o separa",
  );
  /* E sem a segunda copia do fundo que a regra-base ja declara. */
  assert.doesNotMatch(
    info,
    /background(?:-color)?:/,
    "voltou a copia do fundo que a regra-base ja da",
  );
  assert.match(info, /box-shadow:\s*inset 0 0 0 100vmax var\(--ros-info-soft\)/);
});

test("o ar que o grupo perdeu foi para dentro do bloco de linhas", () => {
  /*
   * O `gap: 0.375rem` do grupo mudou de dono. A soma renderizada e a mesma; o
   * que muda e que o fio do cabecalho encosta no bloco de linhas em vez de
   * pairar acima dele.
   */
  const linhas = corpo(v3, ".orders-center .orders-group-rows {");
  assert.match(linhas, /padding-block-start:\s*0\.375rem;/);
  assert.match(linhas, /gap:\s*0\.375rem;/, "a folga ENTRE linhas sumiu");
});

test("a forma do vazio mora na bancada, e NAO na folha da rota", () => {
  /*
   * `.orders-list-state` casa `/\.orders-list\b/`, e o contrato de geometria
   * da rota proibe `min-block-size` para quem case — lendo so orders-v3.css.
   * Esta assercao trava as duas pontas de uma vez.
   */
  assert.doesNotMatch(
    v3,
    /\.orders-list-state/,
    "a forma do vazio foi para orders-v3.css, onde a geometria e proibida",
  );
  const vazio = corpo(bancada, ".orders-workbench .orders-list-state {");
  assert.match(vazio, /min-block-size:\s*190px;/);
  /* 12/10/2026: o tracejado lia como area de soltar; a forma agora e um
     cartao de filete solido de 1px (auditoria de telas). */
  assert.match(vazio, /border:\s*1px solid var\(--ros-border\);/);
  assert.match(vazio, /background:\s*var\(--ros-canvas-soft\);/);
});

test("o raio do vazio e o raio da LINHA, e os tres numeros conferem", () => {
  /*
   * A caixa vazia ocupa o lugar das linhas com a forma das linhas. `--ros-
   * radius-md` seria 1rem (16px) e nao rima com nada; a linha usa 12px, que e
   * `--ros-radius-sm`. Os tres lados sao afirmados juntos para que mudar um
   * sem o outro reprove.
   */
  assert.match(
    corpo(bancada, ".orders-workbench .orders-list-state {"),
    /border-radius:\s*var\(--ros-radius-sm\);/,
  );
  assert.match(corpo(v3, ".orders-center .order-row {"), /border-radius:\s*12px;/);
  assert.match(tokens, /--ros-radius-sm:\s*0\.75rem;/);
});

test("o substrato legado nao dita mais a caixa do vazio", () => {
  /*
   * `min-height: 260px` e `gap: 6px` viraram letra morta no instante em que a
   * bancada declarou 190px e 7px a (0,2,0) — os numeros da Conta. Codigo morto
   * que sobra no substrato e o que faz o proximo leitor acreditar em 260px.
   */
  const vazioLegado = corpo(substrato, ".orders-list-state {");
  assert.doesNotMatch(vazioLegado, /min-height/);
  assert.doesNotMatch(vazioLegado, /gap:/);
  /* O resto da regra continua vivo: e ela quem centraliza. */
  assert.match(vazioLegado, /place-content:\s*center;/);
});

test("a bancada esta na lista FIXA do portao de desenho", () => {
  /*
   * ESTE E O CASO QUE IMPEDE A MUDANCA DE FOLHA DE VIRAR ROTA DE FUGA.
   * `check-web-design-contract.mjs` roda sobre uma lista escrita a mao, nao
   * por varredura: uma folha que recebe desenho e nao entra na lista fica fora
   * da proibicao de gradiente. Ja aconteceu com a folha de Mesas em 17/09, e o
   * conserto so veio depois de uma auditoria apontar a ausencia.
   */
  assert.match(
    portao,
    /"apps\/web\/src\/components\/orders\/orders-workbench\.css"/,
    "a bancada recebeu desenho e ficou fora do portao de desenho",
  );
});

test("no celular a caixa vazia segue a goteira da lista", () => {
  /*
   * A goteira de 14px da lista e zerada em 760px. Sem acompanhar, o tracejado
   * nasce 14px mais estreito que as linhas exatamente na tela mais estreita.
   */
  const de = bancada.indexOf("@media (max-width: 760px)");
  assert.ok(de > 0, "o ponto de quebra de 760px sumiu da bancada");
  const bloco = bancada.slice(de);
  assert.match(
    bloco,
    /\.orders-workbench \.orders-list-state \{\s*margin-inline-end:\s*0;/,
    "a caixa vazia deixou de seguir a goteira no celular",
  );
});

test("o vazio nao anima: ele aparece por MONTAGEM, nao por evento", () => {
  /*
   * Montagem acontece a cada chegada de pagina do polling. Uma entrada animada
   * aqui piscaria a cada refresh sem nada ter acontecido — e o contrato de
   * movimento da casa exige `[data-operational-change]` no SELETOR de toda
   * regra com `animation:`.
   */
  const vazio = corpo(bancada, ".orders-workbench .orders-list-state {");
  assert.doesNotMatch(vazio, /animation/);
  assert.doesNotMatch(vazio, /transition/);
  assert.doesNotMatch(bancada, /@keyframes/);
});

test("todo token --ros-* dos blocos novos existe de verdade", () => {
  const de = bancada.indexOf("O VAZIO TEM FORMA");
  assert.ok(de > 0, "o bloco do vazio sumiu da bancada");
  const bloco = bancada.slice(de);
  const definidos = new Set(
    [
      ...`${tokens}\n${fundacoes}\n${cem}`.matchAll(/(--ros-[a-z0-9-]+)\s*:/g),
    ].map((m) => m[1]),
  );
  const citados = new Set(
    [...bloco.matchAll(/var\((--ros-[a-z0-9-]+)/g)].map((m) => m[1]),
  );
  assert.ok(citados.size >= 3, `poucos tokens citados: ${citados.size}`);
  for (const token of citados) {
    assert.ok(definidos.has(token), `${token} nao existe no design system`);
  }
});
