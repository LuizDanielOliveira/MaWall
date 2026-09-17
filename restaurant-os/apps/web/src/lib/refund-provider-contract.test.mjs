import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/*
 * O BOTAO QUE DEVOLVE DINHEIRO — e as quatro coisas que ele nao pode errar.
 *
 * Em 28/08/2026 a auditoria mediu o buraco: `POST /payments/charges/:id/refund`
 * existia na API desde o piloto do Pix e NENHUMA tela o chamava. Quem precisava
 * devolver o dinheiro de um pedido pago no link abria o painel do Mercado Pago,
 * estornava por la, copiava o NSU e colava no estorno manual da conta.
 *
 * Este contrato le a tela e o servidor como TEXTO e cruza os dois. Ele existe
 * porque as regras que decidem se o botao aparece sao COPIAS de regras do
 * servidor: a lista de provedores que sabem estornar e a lista de estados que
 * tem o que devolver. Copia envelhece em silencio, e o sintoma de envelhecer
 * aqui e o pior possivel numa tela de dinheiro — a tela oferece o estorno, o
 * servidor recusa com 400, e o cliente esta na frente do operador esperando.
 */

const read = async (path) =>
  (await readFile(new URL(path, import.meta.url), "utf8")).replace(
    /\r\n/g,
    "\n",
  );

const lerServidor = (path) => read(`../../../../services/api/src/${path}`);

/** O corpo de `refundCharge` no cliente, isolado do resto do arquivo. */
function blocoDoCliente(fonte) {
  const inicio = fonte.indexOf("refundCharge(token: string");
  assert.notEqual(inicio, -1, "o cliente do estorno integrado sumiu de api.ts");
  const fim = fonte.indexOf("\n    },", inicio);
  assert.notEqual(fim, -1, "nao achei o fim do bloco de refundCharge");
  return fonte.slice(inicio, fim);
}

test("a tela chama a rota de estorno que o servidor realmente declara", async () => {
  const [cliente, controller] = await Promise.all([
    read("./api.ts"),
    lerServidor("payments/payments.controller.ts"),
  ]);

  assert.match(controller, /@Post\('charges\/:id\/refund'\)/);
  assert.match(
    cliente,
    /apiFetch<ChargeRefundResult>\(\s*`\/payments\/charges\/\$\{chargeId\}\/refund`,\s*\{ method: "POST", token, body: \{ reason: input\.reason \} \},/,
  );
});

test("o cliente nunca manda valor: o piloto do servidor so aceita estorno total", async () => {
  const [cliente, servico] = await Promise.all([
    read("./api.ts"),
    lerServidor("payments/refund-intent.service.ts"),
  ]);

  // O servidor recusa qualquer valor diferente do total da cobranca...
  assert.match(servico, /O piloto aceita somente estorno total da cobranca\./);
  // ...entao mandar um numero calculado na tela so cria formas novas de errar.
  assert.doesNotMatch(blocoDoCliente(cliente), /amountCents/);
});

test("o botao so aparece para provedor que o servidor sabe estornar", async () => {
  const [painel, servico, registry] = await Promise.all([
    read("../components/billing/BillDetailPanel.tsx"),
    lerServidor("payments/payment-charges.service.ts"),
    lerServidor("payments/mercadopago-provider.registry.ts"),
  ]);

  assert.match(
    servico,
    /const ESTORNAVEIS: readonly string\[\] = \['pagseguro', MERCADOPAGO_PROVIDER\];/,
  );
  assert.match(registry, /export const MERCADOPAGO_PROVIDER = 'mercadopago';/);
  assert.match(
    painel,
    /const PROVEDORES_QUE_ESTORNAM = new Set\(\["mercadopago", "pagseguro"\]\);/,
  );
  assert.match(
    painel,
    /if \(!PROVEDORES_QUE_ESTORNAM\.has\(charge\.provider\)\) return "NENHUM";/,
  );
});

test("o botao so aparece para cobranca que tem o que devolver", async () => {
  const [painel, servico] = await Promise.all([
    read("../components/billing/BillDetailPanel.tsx"),
    lerServidor("payments/refund-intent.service.ts"),
  ]);

  assert.match(servico, /!\['PAID', 'SETTLED'\]\.includes\(charge\.status\)/);

  const linha =
    /const ESTADOS_QUE_ESTORNAM = new Set<PaymentChargeStatus>\(\[[^\]]*\]\);/.exec(
      painel,
    );
  assert.ok(linha, "a lista de estados estornaveis sumiu da tela");
  assert.match(linha[0], /"PAID"/);
  assert.match(linha[0], /"SETTLED"/);
  // Cobranca que nunca capturou nao pode oferecer devolucao: pedir de volta um
  // dinheiro que nunca entrou termina em 409 e em cliente sem resposta.
  for (const morto of ["PENDING", "EXPIRED", "CANCELLED", "FAILED"]) {
    assert.doesNotMatch(linha[0], new RegExp(`"${morto}"`));
  }
});

test("estorno em andamento nao vira botao de pedir outro", async () => {
  const [painel, servico] = await Promise.all([
    read("../components/billing/BillDetailPanel.tsx"),
    lerServidor("payments/payment-charges.service.ts"),
  ]);

  // Os mesmos marcadores que o worker escreve em `settleError` enquanto tenta.
  assert.match(servico, /const REFUND_ATTEMPT_PREFIX = 'REFUND_ATTEMPT:';/);
  assert.match(servico, /const REFUND_UNSETTLED_PREFIX = 'REFUND_UNSETTLED:';/);
  assert.match(
    painel,
    /const MARCADORES_DE_ESTORNO = \["REFUND_ATTEMPT:", "REFUND_UNSETTLED:"\];/,
  );
  assert.match(painel, /return "EM_CURSO";/);
  // Espacos tolerantes: o prettier quebra a condicao em linhas quando o
  // bloco JSX fica mais fundo; a regra e a mesma (oferece so sem registro).
  assert.match(painel, /estado === "OFERECE" &&\s*!registrada/);
});

test("ninguem dispara sem confirmar, e a confirmacao diz quanto, para quem e por onde", async () => {
  const painel = await read("../components/billing/BillDetailPanel.tsx");

  // A caixa pode carregar classes da lingua nova ao lado da legada; o que
  // importa e existir e o disparo sair de dentro dela.
  const confirmacao = painel.indexOf('className="billing-confirmation');
  const disparo = painel.indexOf("void devolver(charge)");
  assert.notEqual(confirmacao, -1, "a caixa de confirmacao sumiu");
  assert.ok(
    disparo > confirmacao,
    "o estorno tem que sair de DENTRO da confirmacao, nunca do botao que a abre",
  );
  assert.equal(
    (painel.match(/void devolver\(charge\)/g) ?? []).length,
    1,
    "existe mais de um caminho disparando o estorno",
  );

  assert.match(painel, /amount: formatMoney\(charge\.amountCents\)/);
  assert.match(painel, /rail: nomeDoTrilho\(charge\.rail\)/);
  assert.match(painel, /provider: nomeDoProvedor\(charge\.provider\)/);

  /*
   * O TEXTO mora no catalogo (a catraca de i18n reprova pt-BR cravado em
   * componente), entao a frase e conferida LA — e nao no TSX. O que este teste
   * garante e a corrente inteira: a tela pede a chave, a chave existe nos dois
   * idiomas, e a frase em portugues diz as tres coisas que uma saida de
   * dinheiro precisa dizer (para quem volta, que nao ha volta, e de onde sai).
   */
  const chaves = ["confirmBody", "confirmWarning", "confirmTitle"];
  for (const chave of chaves) {
    assert.match(
      painel,
      new RegExp(`billing\\.providerRefund\\.${chave}`),
      `a confirmacao parou de usar a chave ${chave}`,
    );
  }
  const ptBR = await read("../i18n/locales/pt-BR.ts");
  const enUS = await read("../i18n/locales/en-US.ts");
  for (const chave of chaves) {
    assert.match(ptBR, new RegExp(`${chave}:`), `${chave} sumiu do pt-BR`);
    assert.match(enUS, new RegExp(`${chave}:`), `${chave} sumiu do en-US`);
  }
  assert.match(ptBR, /volta para quem pagou/);
  assert.match(ptBR, /Não tem como desfazer/);
  assert.match(ptBR, /sai da conta da loja/);
  // Motivo obrigatorio, com o mesmo piso do servidor (3 caracteres).
  assert.match(painel, /motivo\.trim\(\)\.length < 3/);
});

test("dois cliques no mesmo quadro nao viram dois estornos", async () => {
  const painel = await read("../components/billing/BillDetailPanel.tsx");

  // A trava e um ref e nao estado: estado so muda na renderizacao seguinte, e
  // os dois cliques leriam o mesmo valor antigo.
  assert.match(painel, /if \(enviandoRef\.current \|\| !token\) return;/);
  assert.match(painel, /enviandoRef\.current = true;/);
  assert.match(painel, /enviandoRef\.current = false;/);
  assert.equal(
    (painel.match(/api\.payments\.refundCharge\(/g) ?? []).length,
    1,
    "o estorno integrado e chamado de mais de um lugar nesta tela",
  );
});

test("o erro que aparece e a causa que a API deu", async () => {
  const painel = await read("../components/billing/BillDetailPanel.tsx");

  assert.match(painel, /falha instanceof Error\s*\?\s*falha\.message/);
  // Sucesso recarrega a conta: o lancamento compensatorio precisa aparecer.
  assert.match(painel, /invalidateQueries\(\{ queryKey: \["bills"\] \}\)/);
});

test("o estorno integrado usa o mesmo gate do estorno manual", async () => {
  const [painel, centro, controller] = await Promise.all([
    read("../components/billing/BillDetailPanel.tsx"),
    read("../components/billing/BillingCenter.tsx"),
    lerServidor("payments/payments.controller.ts"),
  ]);

  assert.match(
    painel,
    /<ProviderRefundSection\s+charges=\{bill\.paymentCharges \?\? \[\]\}\s+canReverse=\{permissions\.canReversePayment\}/,
  );
  assert.match(
    centro,
    /canReversePayment: permissions\.includes\("bill\.payment\.reverse"\)/,
  );
  assert.match(
    controller,
    /@RequirePermissions\('bill\.payment\.reverse'\)\n\s*@RequireIdempotency\(PIX_CHARGE_IDEMPOTENCY\.refund\)\n\s*@Post\('charges\/:id\/refund'\)/,
  );
});

test("o caminho manual com NSU continua inteiro ao lado", async () => {
  const [painel, ajustes] = await Promise.all([
    read("../components/billing/BillDetailPanel.tsx"),
    read("../components/billing/BillAdjustmentsPanel.tsx"),
  ]);

  assert.match(painel, /<BillAdjustmentsPanel/);
  // Dinheiro capturado fora daqui — maquininha de outra adquirente, voucher,
  // Pix na chave da casa — so tem esta saida, e ela nao pode sumir.
  assert.match(ajustes, /providerReference/);
});

test("sem cobranca conhecida a tela nao oferece nada", async () => {
  const [cliente, painel] = await Promise.all([
    read("./api.ts"),
    read("../components/billing/BillDetailPanel.tsx"),
  ]);

  /*
   * O CAMPO E OPCIONAL PORQUE A API AINDA NAO O MANDA.
   *
   * Nao existe rota que liste as cobrancas de uma conta: a unica leitura e
   * `GET /payments/charges/:id`, e ninguem na tela sabe esse id. Enquanto
   * `bills.service.billInclude()` nao incluir a relacao `paymentCharges`, a
   * lista chega vazia — e vazia a tela nao mostra botao nenhum, que e o
   * comportamento certo para uma acao que tira dinheiro da loja: sem saber
   * QUAL cobranca, nao ha o que oferecer.
   */
  assert.match(cliente, /paymentCharges\?: PaymentCharge\[\];/);
  assert.match(painel, /if \(cobrancas\.length === 0\) return null;/);
});
