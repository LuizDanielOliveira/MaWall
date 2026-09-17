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
 * Cada assercao abaixo reprova sozinha.
 */

const lib = dirname(fileURLToPath(import.meta.url));
const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");

const tela = semComentarios(
  readFileSync(join(lib, "..", "components", "sell", "SellCenter.tsx"), "utf8"),
);
const folha = readFileSync(
  join(lib, "..", "components", "sell", "sell.css"),
  "utf8",
);
const servico = readFileSync(
  join(lib, "..", "..", "..", "..", "services", "api", "src", "orders", "direct-order.service.ts"),
  "utf8",
);
const ptBR = readFileSync(
  join(lib, "..", "i18n", "locales", "pt-BR.ts"),
  "utf8",
);
const enUS = readFileSync(
  join(lib, "..", "i18n", "locales", "en-US.ts"),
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

test("a tela guarda a CONTA da venda, e nao so o codigo", () => {
  assert.match(
    tela,
    /const \[lastSale, setLastSale\] = useState<\{[\s\S]*?bill: Pick<Bill, "id" \| "totalCents" \| "paidCents"> \| null;/,
    "o codigo o operador le em voz alta; o saldo e o que ele cobra",
  );
  assert.match(
    tela,
    /const remainingCents = lastSale\?\.bill[\s\S]*?Math\.max\(0, lastSale\.bill\.totalCents - lastSale\.bill\.paidCents\)/,
    "o que falta receber sai do servidor (total menos pago), nunca do total do pedido",
  );
});

test("receber e dois passos, e o segundo libera a chave de idempotencia", () => {
  const bloco = /const receive = useMutation\(\{[\s\S]*?\n  \}\);/.exec(tela)?.[0];
  assert.ok(bloco, "a mutacao de recebimento sumiu da tela");
  const registra = bloco.indexOf("api.registerBillPayment");
  const confirma = bloco.indexOf("api.confirmBillPaymentIntent");
  assert.ok(registra > -1 && confirma > registra, [
    "sem o confirm a chave fica presa e o proximo recebimento IGUAL",
    "(mesmo metodo, mesmo valor, mesma conta) seria deduplicado contra o anterior",
  ].join(" "));
  /*
   * O MOTIVO DA CARTEIRA FAZ PARTE DA IDENTIDADE. `paymentIntentIdempotencyKey`
   * o inclui na chave: registrar com motivo e confirmar sem ele (ou vice-versa)
   * limparia uma chave que nao existe e deixaria a verdadeira presa.
   */
  assert.match(
    bloco,
    /const body = \{[\s\S]*?walletReason: input\.walletReason[\s\S]*?\};/,
    "o motivo entra no corpo UNICO usado nos dois passos",
  );
  assert.ok(
    !/confirmBillPaymentIntent\(\s*billId,\s*input\.payment/.test(bloco),
    "confirmar com um corpo diferente do registrado deriva outra chave",
  );
});

test("o balcao nao perdoa conta e nao mostra porta pintada", () => {
  assert.match(
    tela,
    /allowCourtesy=\{false\}/,
    "cortesia e decisao de gerencia; o balcao recebe, nao perdoa",
  );
  assert.match(
    tela,
    /permissions\?\.includes\("bill\.payment\.register"\)/,
    "a chave do servidor e essa; a tela precisa ler a mesma",
  );
  assert.match(
    tela,
    /!canReceive \?[\s\S]*?sell\.receive\.noPermission/,
    "sem a permissao a tela DIZ onde o dinheiro ficou, em vez de abrir um formulario que o servidor recusaria",
  );
});

test("caixa fechado vira escolha, e nao erro final", () => {
  assert.match(
    tela,
    /if \(isCashRegisterRequired\(error\)\) setWalletPrompt\(true\)/,
    "o servidor devolve CASH_REGISTER_REQUIRED justamente para a tela abrir a escolha",
  );
  assert.match(
    tela,
    /walletReason\.trim\(\)\.length < 3/,
    "guardar na carteira sem motivo declarado e o mesmo que perder o rastro do dinheiro",
  );
});

test("a venda seguinte nao apaga uma conta que ainda deve", () => {
  const bloco = /const pick = \([\s\S]*?\n  \};/.exec(tela)?.[0];
  assert.ok(bloco, "o `pick` sumiu da tela");
  assert.match(
    bloco,
    /setLastSale\(\(current\) => \{[\s\S]*?pending \? current : null/,
    "zerar a conta com o cliente devendo tira da tela a unica pista de que falta receber",
  );
  assert.match(
    tela,
    /remainingCents > 0 \?[\s\S]*?sell\.receive\.owedChip/,
    "com a proxima sacola montada, a faixa da barra de cima e o que resta do aviso",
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

test("os dois catalogos dizem as mesmas coisas sobre receber", () => {
  const chaves = [
    "aria",
    "title",
    "remaining",
    "settled",
    "doneHint",
    "noPermission",
    "owedChip",
    "noBill",
    "failed",
  ];
  const recorte = (texto) =>
    /receive: \{[\s\S]*?\n    \},/.exec(texto)?.[0] ?? "";
  for (const catalogo of [ptBR, enUS]) {
    const slice = recorte(catalogo);
    assert.ok(slice, "o recorte `receive` nao existe num dos catalogos");
    for (const chave of chaves) {
      assert.match(
        slice,
        new RegExp(`${chave}:`),
        `falta \`${chave}\` num dos catalogos — texto cru numa tela de dinheiro`,
      );
    }
    for (const chave of ["reasonLabel", "reasonPlaceholder", "cancel", "confirm"]) {
      assert.match(slice, new RegExp(`${chave}:`));
    }
  }
});
