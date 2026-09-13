import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * OS FATOS DA NOTA DO PEDIDO DE CANAL — avaliados, nao procurados no texto.
 *
 * O servidor escreve a nota operacional em linhas com prefixo fixo
 * (`buildChannelFulfillmentNote`, integration-sync.service.ts): endereco,
 * referencia, logistica do parceiro, taxa, taxas do parceiro e "pago no
 * aplicativo" ou "a receber". O painel imprimia esse bloco CRU, cinco linhas
 * numa grade apertada, repetindo o pagamento. O leitor separa cada linha
 * conhecida num fato que o painel coloca onde o operador procura.
 *
 * A regra que este arquivo prende e a de sempre nesta tela: NADA SOME. Linha
 * sem prefixo conhecido volta em `unknown`, na ordem, e o painel a imprime.
 */
registerTsxHooks({
  stubs: {
    "/lib/api.ts":
      "export const api = {}; export class ApiError extends Error {}",
  },
});

const {
  readChannelFulfillmentNote,
  readChannelNoteFacts,
  readPartnerCancelReason,
} = await import("../components/orders/orders.utils.ts");

/** O formato do construtor do servidor, na ordem em que ele escreve. */
const NOTA_DO_SERVIDOR = [
  "Entrega: Rua TESTE, 999999 (Complemento TESTE · Bairro TESTE)",
  "Ref.: TESTE",
  "Obs.: Deixar na portaria",
  "Obs. do pedido: Sem talher",
  "Logistica do parceiro — entregador do iFood.",
  "Taxa de entrega: R$ 5,00",
  "Taxas adicionais do parceiro: R$ 1,00",
  "Pago no aplicativo — NAO cobrar na entrega.",
].join("\n");

test("a nota do servidor vira fatos: endereco, referencia, taxas e pago no app", () => {
  // O painel le o RESTO da nota: as observacoes ja sairam para secao propria.
  const { rest, deliveryObservations, orderObservations } =
    readChannelFulfillmentNote(NOTA_DO_SERVIDOR);
  assert.equal(deliveryObservations, "Deixar na portaria");
  assert.equal(orderObservations, "Sem talher");

  const facts = readChannelNoteFacts(rest);
  assert.deepEqual(facts.address, {
    line: "Rua TESTE, 999999",
    detail: "Complemento TESTE · Bairro TESTE",
  });
  assert.equal(facts.reference, "TESTE");
  assert.equal(facts.partnerLogistics, true);
  assert.equal(facts.deliveryFee, "R$ 5,00");
  assert.equal(facts.partnerFees, "R$ 1,00");
  assert.equal(facts.prepaid, true);
  assert.equal(facts.collect, null);
  assert.equal(facts.divergence, null);
  assert.deepEqual(facts.unknown, [], "nenhuma linha conhecida pode sobrar crua");
});

test("a receber na entrega e divergencia sao fatos proprios", () => {
  const facts = readChannelNoteFacts(
    [
      "Entrega: Rua TESTE, 999",
      "A receber na entrega: R$ 27,00",
      "Divergencia de R$ 0,50 entre o total do parceiro e a soma dos itens.",
    ].join("\n"),
  );
  assert.deepEqual(facts.address, { line: "Rua TESTE, 999", detail: null });
  assert.equal(facts.prepaid, false);
  assert.equal(facts.collect, "R$ 27,00");
  assert.equal(facts.divergence, "R$ 0,50");
  assert.equal(facts.partnerLogistics, false);
});

test("o exemplo da comanda do servidor (documents.service.spec) tambem se le", () => {
  const nota =
    "Entrega: Rua TESTE, 999 (Ap 12 · Centro)\nObs.: Deixar na portaria\nNão tocar a campainha\nLogistica do parceiro — entregador do iFood.\nPago no aplicativo — NAO cobrar na entrega.";
  const { rest, deliveryObservations } = readChannelFulfillmentNote(nota);
  assert.equal(deliveryObservations, "Deixar na portaria\nNão tocar a campainha");
  const facts = readChannelNoteFacts(rest);
  assert.deepEqual(facts.address, { line: "Rua TESTE, 999", detail: "Ap 12 · Centro" });
  assert.equal(facts.partnerLogistics, true);
  assert.equal(facts.prepaid, true);
  assert.deepEqual(facts.unknown, []);
});

test("linha desconhecida nao some: volta em unknown, na ordem", () => {
  const facts = readChannelNoteFacts(
    [
      "Retirar no balcao lateral",
      "Taxa de entrega: R$ 5,00",
      "Taxa de entrega:",
      "Entrega: Rua A, 1",
      "Entrega: Rua B, 2",
      "Cupom aplicado pelo cliente",
    ].join("\n"),
  );
  assert.equal(facts.deliveryFee, "R$ 5,00");
  assert.deepEqual(facts.address, { line: "Rua A, 1", detail: null });
  assert.deepEqual(facts.unknown, [
    "Retirar no balcao lateral",
    "Taxa de entrega:",
    "Entrega: Rua B, 2",
    "Cupom aplicado pelo cliente",
  ]);
});

test("nota vazia ou ausente nao inventa fato nenhum", () => {
  for (const vazio of [null, undefined, "", "   \n  "]) {
    const facts = readChannelNoteFacts(vazio);
    assert.equal(facts.address, null);
    assert.equal(facts.prepaid, false);
    assert.deepEqual(facts.unknown, []);
  }
});

test("complemento com parenteses no meio do endereco nao corta a rua", () => {
  const facts = readChannelNoteFacts("Entrega: Rua (antiga Estrada) Velha, 10");
  assert.deepEqual(facts.address, {
    line: "Rua (antiga Estrada) Velha, 10",
    detail: null,
  });
});

test("o motivo do cancelamento do parceiro perde o parentese de maquina", () => {
  // O compositor do servidor (describePartnerCancellation) escreve codigos
  // crus no parentese; o historico mostrava ORDER_CANCELLED_BY_CONSUMER.
  assert.deepEqual(
    readPartnerCancelReason(
      "Cancelado no canal pelo parceiro (origem: IFOOD, codigo 501, ocorrencia: ORDER_CANCELLED_BY_CONSUMER): Cliente desistiu: mudou de ideia",
    ),
    { partner: true, reason: "Cliente desistiu: mudou de ideia" },
  );
  assert.deepEqual(
    readPartnerCancelReason("Cancelado no canal pelo parceiro (origem: IFOOD)."),
    { partner: true, reason: null },
  );
  assert.deepEqual(readPartnerCancelReason("Cancelado no canal pelo parceiro."), {
    partner: true,
    reason: null,
  });
  assert.deepEqual(
    readPartnerCancelReason("Cancelado no canal pelo parceiro: Loja fechada"),
    { partner: true, reason: "Loja fechada" },
  );
  // Motivo escrito aqui (cancelamento local) passa intacto.
  assert.deepEqual(readPartnerCancelReason("Cliente ligou desistindo"), {
    partner: false,
    reason: "Cliente ligou desistindo",
  });
  assert.deepEqual(readPartnerCancelReason(null), { partner: false, reason: null });
});
