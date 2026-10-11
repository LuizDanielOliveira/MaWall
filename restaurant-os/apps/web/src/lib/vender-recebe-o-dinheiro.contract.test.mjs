import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * A VENDER PASSA A RECEBER (17/09/2026).
 *
 * A PREMISSA, que e do servidor: `direct-order.service.ts` cria o `Bill` em
 * `BillStatus.PAYMENT_REQUESTED` no mesmo instante do pedido. Toda venda de
 * balcao nascia COBRADA e ficava esperando alguem receber em outra tela. O
 * operador com o cliente na frente e dinheiro na mao tinha que sair da Vender,
 * achar a conta na Conta ou no Caixa, e receber la.
 *
 * Nada faltava no servidor: a resposta do `POST /orders/direct` ja devolve o
 * pedido com o `bill` inteiro, `registerBillPayment` existe desde sempre e
 * `payment-destination.ts` ja resolve caixa fechado sem beco. Faltava a
 * superficie — e e so ela que este trabalho acrescenta.
 *
 * A SUPERFICIE SAIU DAQUI (auditoria de testes, item 12, fase 2, continuacao,
 * 11/10/2026): saldo do servidor (total menos pago), registrar E confirmar a
 * intencao com o mesmo corpo, cortesia fora do balcao, permissao do servidor,
 * caixa fechado virando escolha com motivo de 3 letras e a conta devedora que
 * sobrevive a venda seguinte sao afirmados montando a `SellCenter` real em
 * `sell-center.behavior.test.mjs`; as frases sao chamadas estaticas de `t()`,
 * cobertas por `i18n-static-keys.contract.test.mjs`. Ficam aqui a premissa do
 * SERVIDOR (so uma integracao com banco criaria a venda direta de verdade) e o
 * piso de toque da FOLHA (o jsdom nao mede CSS).
 */

const lib = dirname(fileURLToPath(import.meta.url));

const folha = readFileSync(
  join(lib, "..", "components", "sell", "sell.css"),
  "utf8",
);
const servico = readFileSync(
  join(lib, "..", "..", "..", "..", "services", "api", "src", "orders", "direct-order.service.ts"),
  "utf8",
);

test("a premissa continua de pe: a venda de balcao abre a conta ja cobrada", () => {
  assert.match(
    servico,
    /status: BillStatus\.PAYMENT_REQUESTED/,
    "se a venda direta deixar de abrir a conta cobrada, o painel de recebimento perde a razao de existir e este contrato inteiro precisa ser relido",
  );
  assert.match(
    servico,
    /bill: \{ include: \{ items: true, payments: true \} \}/,
    "o painel depende do `bill` vir na resposta do POST /orders/direct",
  );
});

test("o campo do motivo respeita o piso de toque da tela", () => {
  const bloco = /\.sell-wallet-prompt input \{([^}]*)\}/.exec(folha)?.[1];
  assert.ok(bloco, "o campo de motivo sumiu da folha");
  const rem = Number(/min-block-size: ([\d.]+)rem/.exec(bloco)?.[1]);
  assert.ok(
    rem >= 2.75,
    `o campo esta em ${rem}rem, abaixo do piso de 2,75rem (44px) da tela`,
  );
});
