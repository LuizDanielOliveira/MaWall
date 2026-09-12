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

const ORDERS_DIR = fileURLToPath(
  new URL("../components/orders/", import.meta.url),
);
const TABELA = "orders-next-action.ts";

/** Todo arquivo de codigo da area, exceto a propria tabela. */
function arquivosDaArea() {
  return readdirSync(ORDERS_DIR)
    .filter((name) => /\.(ts|tsx)$/.test(name) && !name.endsWith(".d.ts"))
    .filter((name) => name !== TABELA)
    .map((name) => [name, readFileSync(ORDERS_DIR + name, "utf8")]);
}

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

test("nenhuma tela da area escreve `disputeOpen` por conta propria", () => {
  const culpados = arquivosDaArea()
    .filter(([, fonte]) => /disputeOpen\s*[:=]/.test(fonte))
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
