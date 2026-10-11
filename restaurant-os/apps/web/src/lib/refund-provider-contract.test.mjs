import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/*
 * O BOTAO QUE DEVOLVE DINHEIRO — O QUE SO SE VE CRUZANDO TELA E SERVIDOR.
 *
 * Em 28/08/2026 a auditoria mediu o buraco: `POST /payments/charges/:id/refund`
 * existia na API desde o piloto do Pix e NENHUMA tela o chamava. As regras que
 * decidem se o botao aparece sao COPIAS de regras do servidor: a lista de
 * provedores que sabem estornar, a lista de estados que tem o que devolver, os
 * marcadores do estorno em andamento e a permissao. Copia envelhece em
 * silencio, e o sintoma aqui e o pior numa tela de dinheiro — a tela oferece o
 * estorno, o servidor recusa com 400, e o cliente esta na frente do operador.
 *
 * DESDE A AUDITORIA DE TESTES (item 12, 10/10/2026) este arquivo so cruza as
 * duas camadas, e compara CONJUNTOS extraidos dos dois lados, nao a grafia de
 * uma linha. O comportamento da tela (o botao, a confirmacao, o duplo clique,
 * o erro, o corpo do pedido) e provado montado em
 * `provider-refund.behavior.test.mjs`.
 */
const read = async (path) =>
  (await readFile(new URL(path, import.meta.url), "utf8")).replace(
    /\r\n/g,
    "\n",
  );
const lerServidor = (path) => read(`../../../../services/api/src/${path}`);

/** As strings entre aspas de um trecho: `["a", 'b', CONST]` -> ["a", "b"]. */
const literais = (trecho) =>
  [...trecho.matchAll(/["']([A-Za-z_:]+)["']/g)].map((m) => m[1]);

function trecho(fonte, inicio, fim, rotulo) {
  const de = fonte.indexOf(inicio);
  assert.notEqual(de, -1, `${rotulo}: inicio sumiu (${inicio})`);
  const ate = fonte.indexOf(fim, de + inicio.length);
  assert.notEqual(ate, -1, `${rotulo}: fim sumiu (${fim})`);
  return fonte.slice(de, ate + fim.length);
}

const ordenado = (lista) => [...new Set(lista)].sort();

test("os provedores com estorno na tela sao os que o servidor sabe estornar", async () => {
  const [painel, servico, registry] = await Promise.all([
    read("../components/billing/BillDetailPanel.tsx"),
    lerServidor("payments/payment-charges.service.ts"),
    lerServidor("payments/mercadopago-provider.registry.ts"),
  ]);
  const mercadoPago = /export const MERCADOPAGO_PROVIDER = '([^']+)';/.exec(registry);
  assert.ok(mercadoPago, "MERCADOPAGO_PROVIDER sumiu do registry");
  const servidor = trecho(servico, "const ESTORNAVEIS", ";", "ESTORNAVEIS").replace(
    "MERCADOPAGO_PROVIDER",
    `'${mercadoPago[1]}'`,
  );
  const tela = trecho(painel, "const PROVEDORES_QUE_ESTORNAM", ";", "tela");
  assert.deepEqual(
    ordenado(literais(tela.slice(tela.indexOf("=")))),
    ordenado(literais(servidor.slice(servidor.indexOf("=")))),
  );
});

test("os estados com o que devolver na tela sao os que o servidor aceita estornar", async () => {
  const [painel, servico] = await Promise.all([
    read("../components/billing/BillDetailPanel.tsx"),
    lerServidor("payments/refund-intent.service.ts"),
  ]);
  const servidor = /if \(!(\[[^\]]+\])\.includes\(charge\.status\)\)/.exec(servico);
  assert.ok(servidor, "a guarda de estado do estorno sumiu de refund-intent.service.ts");
  const tela = trecho(painel, "const ESTADOS_QUE_ESTORNAM", ";", "tela");
  assert.deepEqual(
    ordenado(literais(tela.slice(tela.indexOf("(")))),
    ordenado(literais(servidor[1])),
  );
});

test("os marcadores de estorno em andamento sao os que o worker escreve", async () => {
  const [painel, servico] = await Promise.all([
    read("../components/billing/BillDetailPanel.tsx"),
    lerServidor("payments/payment-charges.service.ts"),
  ]);
  const servidor = [
    ...servico.matchAll(/const REFUND_(?:ATTEMPT|UNSETTLED)_PREFIX = '([^']+)';/g),
  ].map((m) => m[1]);
  assert.equal(servidor.length, 2, "os prefixos do worker sumiram");
  const tela = trecho(painel, "const MARCADORES_DE_ESTORNO", ";", "tela");
  assert.deepEqual(ordenado(literais(tela)), ordenado(servidor));
});

test("a rota que o cliente chama existe, com a mesma permissao que a tela exige", async () => {
  const [cliente, centro, controller] = await Promise.all([
    read("./api.ts"),
    read("../components/billing/BillingCenter.tsx"),
    lerServidor("payments/payments.controller.ts"),
  ]);
  assert.match(controller, /@Controller\('payments'\)/);
  const rota = trecho(controller, "@RequirePermissions(", "@Post('charges/:id/refund')", "rota");
  const permissao = /@RequirePermissions\('([^']+)'\)\s*@RequireIdempotency\([^)]*\)\s*@Post\('charges\/:id\/refund'\)$/.exec(
    rota.slice(rota.lastIndexOf("@RequirePermissions(")),
  );
  assert.ok(permissao, "a rota de estorno perdeu permissao ou idempotencia");
  assert.match(cliente, /`\/payments\/charges\/\$\{chargeId\}\/refund`/);
  assert.match(
    centro,
    new RegExp(`canReversePayment: permissions\\.includes\\("${permissao[1].replace(/\./g, "\\.")}"\\)`),
  );
});

test("o estorno manual pede o comprovante para todo metodo que o servidor exige", async () => {
  const [ajustes, contas] = await Promise.all([
    read("../components/billing/BillAdjustmentsPanel.tsx"),
    lerServidor("bills/bills.service.ts"),
  ]);
  const servidor = trecho(contas, "const externallyCaptured = new Set<PaymentMethod>([", "]);", "servidor")
    .split("\n")
    .filter((linha) => !linha.trim().startsWith("//"))
    .join("\n");
  const exigidos = [...servidor.matchAll(/PaymentMethod\.([A-Z_]+)/g)].map((m) => m[1]);
  assert.ok(exigidos.length >= 4, "a lista do servidor sumiu");
  const tela = trecho(ajustes, "const EXTERNAL_METHODS", "]);", "tela")
    .split("\n")
    .filter((linha) => !linha.trim().startsWith("//"))
    .join("\n");
  const pedidos = new Set(literais(tela));
  const faltando = exigidos.filter((metodo) => !pedidos.has(metodo));
  assert.deepEqual(
    faltando,
    [],
    "a tela nao pede comprovante para metodos que o servidor recusa sem ele",
  );
});
