import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * A PILULA DE STATUS TEM UM DONO SO.
 *
 * ETAPA 4 do redesenho de Pedidos. O dono pediu a lingua da Conta na tela de
 * Pedidos; as etapas 1 a 3 entraram nos #288 e #292. Esta tirou do substrato
 * legado as ultimas cores cruas da tela.
 *
 * O DEFEITO QUE ESTE ARQUIVO EXISTE PARA NAO DEIXAR VOLTAR nao e uma cor: e
 * uma ESPECIFICIDADE. A correcao de AA da pilula estava escrita em
 * commerce-v2.css sob `:where()`, que contribui especificidade ZERO. Ela valia
 * (0,1,0) e perdia para `.order-status-pill.status-ready` (0,2,0) do
 * substrato. Resultado: quem lia o CSS via `--ros-success-strong`; a tela
 * mostrava `--ros-success`, e ready/delivered no tema claro media 4,37:1
 * contra os 4,5:1 que AA exige. O comentario da propria regra dizia a verdade
 * ("small tinted text uses the -strong variant") e a linha embaixo dele nao
 * valia um pixel — a mesma especie de defeito do `background-color` morto que
 * o #292 encontrou no cabecalho de grupo.
 *
 * Por isso os casos abaixo medem ONDE a regra mora e QUANTO ela pesa, nao so
 * que token ela cita. Um `:where()` de volta nesta familia reprova aqui.
 */

const web = new URL("../", import.meta.url);
const substrato = await readFile(new URL("styles.css", web), "utf8");
const sistema = await readFile(new URL("design-system.css", web), "utf8");
const commerce = await readFile(
  new URL("features/commerce/commerce-v2.css", web),
  "utf8",
);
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

/** O corpo da PRIMEIRA regra cujo seletor contem `agulha`. */
function corpo(folha, agulha) {
  const de = folha.indexOf(agulha);
  assert.ok(de >= 0, `nao achei ${agulha}`);
  const abre = folha.indexOf("{", de);
  const fecha = folha.indexOf("}", abre);
  assert.ok(abre > 0 && fecha > abre, `regra malformada em ${agulha}`);
  return folha.slice(abre + 1, fecha);
}

test("o substrato legado nao tem mais uma linha sobre a pilula nem sobre a paginacao", () => {
  /*
   * Ancora de inicio de linha: `.order-status-pill` sem ancora casaria tambem
   * `.order-detail-status > span:not(.order-status-pill)`, que e uma NEGACAO e
   * pode continuar la.
   */
  assert.doesNotMatch(
    substrato,
    /^\.order-status-pill/m,
    "a pilula voltou ao substrato legado",
  );
  assert.doesNotMatch(
    substrato,
    /^\.orders-pagination/m,
    "a paginacao voltou ao substrato legado",
  );
});

test("o grupo de pilulas do design-system nao reivindica mais a de pedido", () => {
  assert.doesNotMatch(
    sistema,
    /^\.order-status-pill,$/m,
    "a pilula de pedido voltou ao seletor agrupado com .rsv-pill",
  );
  // E o grupo continua vivo para quem sempre foi dele.
  assert.match(sistema, /^\.rsv-pill,$/m, "o grupo de pilulas sumiu inteiro");
});

test("nenhuma regra da pilula usa :where() — foi o :where() que matou a correcao de AA", () => {
  assert.doesNotMatch(
    commerce,
    /^\.commerce-v2 :where\(\.order-status-pill/m,
    "a pilula voltou a morar sob :where(), que vale especificidade ZERO e perde do substrato",
  );
});

test("a regra-base carrega o que morreu junto com o substrato e com o design-system", () => {
  const base = corpo(commerce, ".commerce-v2 .order-status-pill {");
  /*
   * Sem `inline-flex` a pilula vira caixa inline, e `min-block-size` nao se
   * aplica a caixa inline: a altura e o ponto de 6px sumiriam juntos. Os dois
   * unicos declarantes disto estavam no substrato.
   */
  assert.match(base, /display:\s*inline-flex;/);
  assert.match(base, /min-block-size:\s*1\.65rem;/);
  /* `padding-block` e `line-height` eram orfaos de design-system.css. */
  assert.match(base, /padding-block:\s*3px;/);
  assert.match(base, /line-height:\s*1\.5;/);
  /*
   * 800, e nao 900. design-system.css carregava DEPOIS de styles.css e vencia
   * o empate de (0,1,0): o peso que chegava a tela sempre foi 800. Escrever
   * 900 aqui engrossaria a pilula que esta no ar.
   */
  assert.match(base, /font-weight:\s*800;/);
  /* E o fundo, que so o substrato tinha. */
  assert.match(base, /background:\s*var\(--ros-color-ivory-200\);/);
});

test("os cinco estados existem, e cada um traz tinta E contorno", () => {
  /*
   * `draft` e `sent` NAO tinham regra nenhuma nesta folha — nem a morta. Eram
   * justamente os dois piores: draft a 1,78:1 no escuro (hex cru que nao vira)
   * e sent a 4,45:1 no escuro.
   */
  const estados = [
    "status-draft {",
    "status-sent {",
    "status-in_preparation,",
    "status-ready,",
    "status-cancelled {",
  ];
  for (const estado of estados) {
    const regra = corpo(commerce, `.commerce-v2 .order-status-pill.${estado}`);
    assert.match(regra, /\n\s*color:\s*var\(--ros-/, `${estado} sem tinta`);
    assert.match(
      regra,
      /border-color:\s*color-mix\(\s*\n?\s*in srgb,/,
      `${estado} sem contorno que vira no tema escuro`,
    );
  }
});

test("a tinta de cada estado e a variante -strong (ou -ink), nunca o tom base", () => {
  /*
   * ESTA E A ASSERCAO QUE O :where() BURLAVA. O tom BASE reprova AA em
   * ready/delivered no claro (4,37:1) e em sent no escuro (4,45:1), e passa
   * por 0,03 em in_preparation no claro (4,53:1). Com `-strong` o pior dos
   * sete estados e cancelled no escuro, 5,31:1.
   */
  const pares = [
    ["status-sent {", "--ros-info-strong"],
    ["status-in_preparation,", "--ros-warning-strong"],
    ["status-ready,", "--ros-success-strong"],
    ["status-cancelled {", "--ros-danger-strong"],
    ["status-draft {", "--ros-gold-ink"],
  ];
  for (const [estado, token] of pares) {
    const regra = corpo(commerce, `.commerce-v2 .order-status-pill.${estado}`);
    assert.match(
      regra,
      new RegExp(`color:\\s*var\\(${token}\\)`),
      `${estado} deveria pintar com ${token}`,
    );
  }
});

test("draft nao tinge o preenchimento — senao vira gemea de 'em preparo'", () => {
  /*
   * Com `--ros-gold-soft` no fundo, a pilula de DRAFT fica a ΔE 0,92 da de
   * in_preparation no tema escuro: indistinguiveis lado a lado. DRAFT e o
   * pedido do iFood esperando aceite; confundi-lo com producao e o defeito.
   * Ele se separa pela TINTA e pelo anel, sobre o fundo neutro da base.
   */
  const draft = corpo(commerce, ".commerce-v2 .order-status-pill.status-draft {");
  assert.doesNotMatch(
    draft,
    /background(?:-color)?:/,
    "draft voltou a tingir o preenchimento e fica igual a 'em preparo'",
  );
});

test("nenhum hex cru e nenhum rgba cru na familia da pilula", () => {
  const de = commerce.indexOf("DE STATUS TEM UM DONO");
  assert.ok(de > 0, "o bloco da pilula sumiu de commerce-v2.css");
  const ate = commerce.indexOf("/* Register status rail", de);
  assert.ok(ate > de, "nao achei o fim do bloco da pilula");
  const bloco = commerce.slice(de, ate);
  /* O `#` do comentario de cor nao existe aqui; qualquer hex e valor cru. */
  assert.doesNotMatch(bloco, /:\s*#[0-9a-fA-F]{3,8}\b/, "hex cru na pilula");
  assert.doesNotMatch(bloco, /:\s*rgba?\(/, "rgba cru na pilula");
  assert.doesNotMatch(bloco, /!important/, "!important na pilula");
});

test("todo token --ros-* que a pilula cita existe de verdade", () => {
  /*
   * O #291 gastou uma rodada inteira por causa de `--ros-surface-2`, um token
   * que NAO EXISTE: seis superficies teriam nascido transparentes, e nenhum
   * teste reprovaria. Aqui a conferencia e mecanica.
   */
  const de = commerce.indexOf("DE STATUS TEM UM DONO");
  const ate = commerce.indexOf("/* Register status rail", de);
  const bloco = commerce.slice(de, ate);
  const definidos = new Set(
    [...`${tokens}\n${fundacoes}\n${cem}`.matchAll(/(--ros-[a-z0-9-]+)\s*:/g)].map(
      (m) => m[1],
    ),
  );
  const citados = new Set(
    [...bloco.matchAll(/var\((--ros-[a-z0-9-]+)/g)].map((m) => m[1]),
  );
  assert.ok(citados.size >= 10, `poucos tokens citados: ${citados.size}`);
  for (const token of citados) {
    assert.ok(definidos.has(token), `${token} nao existe no design system`);
  }
});
