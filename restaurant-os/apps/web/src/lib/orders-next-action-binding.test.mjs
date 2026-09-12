import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A TELA USA A TABELA — e ninguem mais decide o proximo passo.
 *
 * A onda nasceu para acabar com telas divergentes sobre o MESMO pedido, e
 * escreveu a tabela unica (`orders-next-action.ts`). Mas nada prendia as telas
 * a ela: so o proprio teste da tabela a importava. Enquanto isso a linha e o
 * agrupador ja tinham VOLTADO a decidir por conta propria o booleano da
 * DISPUTA — `Boolean(disputeExpiresAt)` na linha, `mapa.has(id)` no
 * agrupador — sobre dinheiro, e com resultados diferentes.
 *
 * Este contrato tem duas metades:
 *  1. COMPORTAMENTO: `orderDisputeOf`, a leitura unica, avaliada de verdade;
 *  2. POSSE: a area `components/orders` inteira e varrida, e so a tabela pode
 *     produzir grupo, rotulo, tom ou o booleano da disputa. Uma varredura, e
 *     nao um regex sobre uma expressao: renomear variavel nao quebra, voltar a
 *     decidir na tela quebra.
 */
registerTsxHooks();

const { orderDisputeOf, orderGroup, orderNextAction } = await import(
  "../components/orders/orders-next-action.ts"
);
const { buildOrdersGroups } = await import(
  "../components/orders/orders-summary-scope.ts"
);
const { isOrderLate } = await import("../components/orders/orders.utils.ts");

const ORDERS_DIR = fileURLToPath(
  new URL("../components/orders/", import.meta.url),
);
const TABELA = "orders-next-action.ts";

/**
 * Todo arquivo de codigo da area, exceto a propria tabela.
 *
 * RECURSIVO. `readdirSync` sem `recursive` lia so o primeiro nivel: bastava
 * criar uma subpasta em `components/orders/` para a varredura de posse parar
 * de ver o arquivo, e a segunda leitura do proximo passo nascer fora do
 * alcance do contrato sem nada reprovar.
 */
function arquivosDaArea(dir = ORDERS_DIR, prefixo = "", achados = []) {
  for (const entrada of readdirSync(dir, { withFileTypes: true })) {
    const nome = `${prefixo}${entrada.name}`;
    if (entrada.isDirectory()) {
      arquivosDaArea(`${dir}${entrada.name}/`, `${nome}/`, achados);
      continue;
    }
    if (!/\.(ts|tsx)$/.test(entrada.name)) continue;
    if (entrada.name.endsWith(".d.ts")) continue;
    if (nome === TABELA) continue;
    achados.push([nome, readFileSync(`${dir}${entrada.name}`, "utf8")]);
    // Sem os comentarios: o registro de POR QUE a regra existe cita os nomes
    // que a regra proibe, e uma varredura que os lesse reprovaria a propria
    // explicacao — e empurraria o proximo autor a apagar o registro.
    achados[achados.length - 1][1] = achados[achados.length - 1][1]
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^[ \t]*\/\/.*$/gm, "");
  }
  return achados;
}

test("a varredura de posse enxerga a area INTEIRA", () => {
  // Guarda contra leitura vazia: um filtro que nao acha nada passaria calado
  // em todos os testes abaixo — que e como o defeito escapava.
  const nomes = arquivosDaArea().map(([nome]) => nome);
  assert.ok(nomes.length >= 10, `a varredura leu so ${nomes.length} arquivos`);
  for (const esperado of ["OrderCard.tsx", "OrdersList.tsx", "OrdersCenter.tsx"]) {
    assert.ok(nomes.includes(esperado), `a varredura nao ve ${esperado}`);
  }
});

test("a leitura da disputa e UMA: existencia e prazo saem juntos", () => {
  const mapa = new Map([
    ["com-prazo", "2026-09-11T23:40:00.000Z"],
    // O caso que custava dinheiro: o parceiro abriu a disputa e NAO publicou
    // prazo. `Boolean(expiresAt)` a apagava da linha, enquanto o agrupador
    // jogava o pedido em "Decidir agora" — grupo urgente, linha dizendo
    // "Pronto para sair".
    ["sem-prazo", null],
  ]);

  assert.deepEqual(orderDisputeOf("com-prazo", mapa), {
    disputeOpen: true,
    disputeExpiresAt: "2026-09-11T23:40:00.000Z",
  });
  assert.deepEqual(orderDisputeOf("sem-prazo", mapa), {
    disputeOpen: true,
    disputeExpiresAt: null,
  });
  assert.deepEqual(orderDisputeOf("nao-esta-em-disputa", mapa), {
    disputeOpen: false,
    disputeExpiresAt: null,
  });
  // Sem mapa nenhum (a fila de disputas ainda nao respondeu): nao se inventa
  // disputa, e nao se inventa prazo.
  assert.deepEqual(orderDisputeOf("qualquer"), {
    disputeOpen: false,
    disputeExpiresAt: null,
  });
});

test("a mesma leitura leva o pedido ao MESMO grupo e ao MESMO proximo passo", () => {
  const mapa = new Map([["sem-prazo", null]]);
  const order = {
    id: "sem-prazo",
    origin: "IFOOD",
    channel: "DELIVERY",
    status: "READY",
    delivery: null,
    channelLink: null,
  };
  const entrada = { order, ...orderDisputeOf(order.id, mapa) };

  assert.equal(orderGroup(entrada), "decidir");
  const acao = orderNextAction(entrada);
  assert.equal(acao.group, "decidir");
  assert.equal(acao.kind, "dispute");
  assert.equal(acao.clock, null, "relogio inventado para prazo que nao existe");
});

test("o grupo em que a LISTA poe o pedido e o que a LINHA anuncia", () => {
  /*
   * A prova que faltava, e que a antiga fingia dar.
   *
   * O contrato exaustivo comparava `orderNextAction(x).group` com
   * `orderGroup(x)` — e o primeiro CHAMA o segundo na primeira linha: o modulo
   * medido contra si mesmo, verde sempre.
   *
   * A divergencia que custa dinheiro e OUTRA: quem monta a lista deriva as
   * entradas (atraso, hora marcada, disputa) por conta propria antes de
   * perguntar o grupo, e a linha as deriva de novo. Aqui as duas travessias
   * rodam de verdade sobre os mesmos pedidos, e o contrato afirma que o pedido
   * aparece no grupo cujo proximo passo ele exibe.
   */
  const agora = Date.parse("2026-09-12T20:00:00.000Z");
  const disputas = new Map([["disputa", null]]);
  const base = {
    channel: "DELIVERY",
    delivery: null,
    channelLink: null,
    items: [],
    totalCents: 1000,
  };
  const casos = [
    { ...base, id: "rascunho", origin: "IFOOD", status: "DRAFT" },
    { ...base, id: "disputa", origin: "IFOOD", status: "READY" },
    { ...base, id: "pronto", origin: "INTERNAL", status: "READY" },
    { ...base, id: "producao", origin: "INTERNAL", status: "IN_PREPARATION" },
    {
      ...base,
      id: "rota",
      origin: "IFOOD",
      status: "READY",
      channelLink: { externalStatus: "DSP" },
    },
    {
      ...base,
      id: "cancelado-parceiro",
      origin: "IFOOD",
      status: "IN_PREPARATION",
      channelLink: { externalStatus: "CAN" },
    },
    { ...base, id: "entregue", origin: "INTERNAL", status: "DELIVERED" },
    { ...base, id: "atrasado", origin: "INTERNAL", status: "SENT",
      createdAt: new Date(agora - 90 * 60_000).toISOString() },
  ].map((order) => ({
    createdAt: new Date(agora - 5 * 60_000).toISOString(),
    ...order,
  }));

  const grupos = buildOrdersGroups({
    orders: casos,
    readyOrders: [],
    chip: null,
    now: agora,
    disputeDeadlineByOrderId: disputas,
    summary: undefined,
    coversList: true,
  });

  const ondeApareceu = new Map();
  for (const grupo of grupos) {
    for (const order of grupo.orders) ondeApareceu.set(order.id, grupo.key);
  }
  assert.equal(
    ondeApareceu.size,
    casos.length,
    "algum pedido sumiu da lista inteira",
  );

  for (const order of casos) {
    const acao = orderNextAction({
      order,
      ...orderDisputeOf(order.id, disputas),
      late: isOrderLate(order, agora),
    });
    assert.equal(
      ondeApareceu.get(order.id),
      acao.group,
      `${order.id}: a lista poe num grupo e a linha anuncia o de outro`,
    );
  }

  // E a matriz precisa cobrir mais de um grupo, senao a igualdade e trivial.
  assert.ok(new Set(ondeApareceu.values()).size >= 5);
});

test("nenhuma tela da area escreve `disputeOpen` por conta propria", () => {
  /*
   * A pergunta e sobre o IDENTIFICADOR, nao sobre uma forma de escrita.
   * `/disputeOpen\s*[:=]/` cobria `disputeOpen:` e `disputeOpen =` e deixava
   * passar a desestruturacao por atalho — `const { disputeOpen } = ...`, `{
   * disputeOpen }` num argumento —, que e justamente como uma segunda leitura
   * do booleano de DINHEIRO voltaria pela porta dos fundos.
   */
  const culpados = arquivosDaArea()
    .filter(([, fonte]) => /\bdisputeOpen\b/.test(fonte))
    .map(([nome]) => nome);
  assert.deepEqual(
    culpados,
    [],
    `segunda leitura da disputa (dinheiro) em: ${culpados.join(", ")}`,
  );
});

test("nenhuma tela da area inventa rotulo, grupo ou tom do proximo passo", () => {
  for (const [nome, fonte] of arquivosDaArea()) {
    assert.doesNotMatch(
      fonte,
      /"orders\.nextAction\./,
      `${nome} escreve rotulo de proximo passo: ele tem de vir da tabela`,
    );
    // `passReleaseOf`/`passReleaseConcludes` respondem "quem conclui". Quem
    // precisa disso na area de pedidos ja tem a resposta em `concludes`;
    // importa-los de novo e abrir uma segunda regra de passe.
    assert.doesNotMatch(
      fonte,
      /\bpassRelease(Of|Concludes)\s*\(/,
      `${nome} reabre a tabela do passe por fora do proximo passo`,
    );
  }
});

test("a linha e o agrupador importam a tabela — e e de la que sai a decisao", () => {
  const card = readFileSync(ORDERS_DIR + "OrderCard.tsx", "utf8");
  // O AGRUPADOR saiu da Central: ele era um `useMemo` de sessenta linhas que
  // nenhum teste conseguia avaliar, e virou funcao pura em
  // `orders-summary-scope.ts`. A posse continua a mesma — quem agrupa importa
  // a tabela —, so mudou de arquivo.
  const center = readFileSync(ORDERS_DIR + "orders-summary-scope.ts", "utf8");
  const list = readFileSync(ORDERS_DIR + "OrdersList.tsx", "utf8");

  const importaDaTabela = (fonte, simbolo) =>
    new RegExp(
      `import\\s*\\{[^}]*\\b${simbolo}\\b[^}]*\\}\\s*from\\s*"\\./orders-next-action"`,
      "s",
    ).test(fonte);

  assert.ok(importaDaTabela(card, "orderNextAction"), "a linha largou a tabela");
  assert.ok(importaDaTabela(card, "orderRowState"), "a borda largou a tabela");
  assert.ok(importaDaTabela(card, "orderDisputeOf"));
  assert.ok(importaDaTabela(center, "orderGroup"), "o agrupador largou a tabela");
  assert.ok(importaDaTabela(center, "orderDisputeOf"));

  // O mapa desce inteiro ate a linha: entregar so o prazo devolveria a segunda
  // leitura pela porta dos fundos.
  assert.match(list, /disputeDeadlineByOrderId=\{disputeDeadlineByOrderId\}/);
});
