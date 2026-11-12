import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, button, clearHeld, settle, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

/*
 * AJUSTES DO PEDIDO NA TELA: A TAXA DE ENTREGA E O ACRESCIMO (10/11/2026).
 *
 * A taxa so o gerente muda (Gratis, Metade ou outro valor, com motivo): quem
 * tem a permissao aplica; o caixa pede ao gerente, que confirma a taxa EXATA
 * no aparelho do caixa. O acrescimo vai ate R$ 50, um por pedido, com nome na
 * comanda. Cada um so aparece com o recurso anunciado. Asserts booleanos.
 */
const DELIVERY_ON = { features: ["item-notes", "delivery-note", "delivery-fee-override", "manager-approval"], store: null, prepMinutes: { min: 20, max: 30 }, brands: [] };

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

const AGUIRRE = {
  id: "aguirre",
  label: "Rua Dom Aguirre, 1500",
  fullLabel: "Rua Dom Aguirre, 1500, Centro, Sorocaba, SP",
  lat: -23.51,
  lng: -47.46,
  precisionMeters: 8,
  street: "Rua Dom Aguirre",
  houseNumber: "1500",
  accuracy: "rooftop",
  numberMatched: true,
  kind: "address",
  postalCode: null,
  city: "Sorocaba",
  state: "SP",
  district: "Centro",
  distanceKm: 2.1,
  feeCents: 500,
  outOfRange: false,
};

/** Uma entrega pronta (cliente, endereco cotado em R$ 5,00, um item, cartao). */
async function readyDelivery(options = {}) {
  const np = setupNovoPedido({ delivery: true, intake: DELIVERY_ON, search: () => [AGUIRRE], ...options });
  const view = await np.open();
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => $("#np-phone"), "o passo 1 da entrega nao abriu");
  await input($("#np-phone"), "15996302214");
  await input($("#np-name"), "Juliana Prado");
  await input($("#np-addr"), "rua aguirre");
  await settle(380);
  await waitFor(() => $("#np-addrlist .np-pop-item"));
  await click($("#np-addrlist .np-pop-item"));
  await click($("#np-confirm"));
  await waitFor(() => /novoPedido\.totals\.fee R\$ 5,00/.test($(".np-totals")?.textContent ?? ""), "a taxa nao chegou");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"));
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.card"));
  await settle(60);
  return { np, view };
}

async function openFee() {
  await waitFor(() => $("#np-adj-btn"), "o botao Ajustes nao apareceu na entrega");
  await click($("#np-adj-btn"));
  await waitFor(() => $("#aj-row-fee"), "a secao da taxa nao apareceu");
  await click($("#aj-row-fee"));
  await settle(30);
}

const tone = (id) => $(id)?.closest(".aj-sec")?.dataset.tone;

test("dono logado: a taxa gratis pede o codigo DELE (Voce, primeiro), pelo step-up do painel; o desconto alto seguinte nao pergunta de novo", async () => {
  // Conta de um login so (11/11): o proprio logado confirma com o segundo
  // fator do painel (300 s); o corpo vai sem comprovante.
  const self = [{ id: "g1", name: "Marcos", role: "Gerente" }, { id: "u1", name: "Dono Demo", role: "Dono" }];
  const { np, view } = await readyDelivery({
    adjustPerms: { fee: true, discountHigh: true },
    approvers: self,
    // Teto do caixa em R$ 10 (anunciado): R$ 15 de desconto ja pede o codigo.
    intake: { ...DELIVERY_ON, features: [...DELIVERY_ON.features, "order-discount"], discountApprovalCents: 1000 },
    deliveryResults: [{ result: { deliveryFeeCents: 0 } }],
  });
  await openFee();
  await click(button("novoPedido.adjust.fee.free", $("#aj-ed")));
  await click(button("novoPedido.adjust.reasonHouseError", $("#aj-ed")));
  await settle(30);
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"), "a permissao pulou o codigo da taxa");
  const chips = [...document.querySelectorAll(".mab-chip")];
  assert.match(chips[0].textContent, /^managerApproval\.youChipDono Demo$/, "o logado nao veio primeiro como Voce");
  assert.equal(chips[0].getAttribute("aria-checked"), "true");
  assert.match($("#aj-mgr-code").placeholder, /codePlaceholderSelf/);
  await input($("#aj-mgr-code"), "000000");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $(".mab .mab-msg[data-tone='danger']")?.textContent.includes("errCodeSelf"), "o codigo errado do proprio logado nao disse que e o dele");
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => tone("#aj-row-fee") === "ok", "a taxa nao ficou aplicada");
  assert.equal(np.calls.approvals.length, 0, "o proprio logado foi pela rota de aprovacao");
  assert.equal(np.calls.stepUps.length, 2);
  // Desconto alto no MESMO pedido, dentro dos 300 s: nao pergunta de novo.
  await click($("#aj-row-disc"));
  await waitFor(() => $("#aj-disc-in"));
  await input($("#aj-disc-in"), "15");
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await settle(30);
  await click($("#aj-apply"));
  await waitFor(() => tone("#aj-row-disc") === "ok", "o desconto alto nao aplicou com o step-up vivo");
  assert.ok(!$("#aj-mgr-code"), "perguntou o codigo de novo dentro dos 300 s");
  assert.equal(np.calls.stepUps.length, 2, "pediu outro step-up");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.delivery.length === 1, "nao criou a entrega");
  const body = np.calls.delivery[0].body;
  assert.equal(body.deliveryFeeOverrideCents, 0);
  assert.equal(body.discountCents, 1500);
  assert.ok(!("deliveryFeeApprovalToken" in body), "o proprio logado nao leva comprovante");
  assert.ok(!("approvalToken" in body), "o proprio logado nao leva comprovante");
  await waitOutcome(np);
  await view.unmount();
});

test("dono logado: passam 5 min, UM codigo novo revalida a taxa gratis E o desconto alto; o criar fica ativo", async () => {
  const self = [{ id: "u1", name: "Dono Demo", role: "Dono" }];
  const realNow = Date.now;
  let skew = 0;
  Date.now = () => realNow() + skew;
  try {
    const { np, view } = await readyDelivery({
      adjustPerms: { fee: true, discountHigh: true },
      approvers: self,
      intake: { ...DELIVERY_ON, features: [...DELIVERY_ON.features, "order-discount"], discountApprovalCents: 1000 },
      deliveryResults: [{ result: { deliveryFeeCents: 0 } }],
    });
    await openFee();
    await click(button("novoPedido.adjust.fee.free", $("#aj-ed")));
    await click(button("novoPedido.adjust.reasonHouseError", $("#aj-ed")));
    await settle(30);
    await click($("#aj-apply"));
    await waitFor(() => $("#aj-mgr-code"));
    await input($("#aj-mgr-code"), "482913");
    await click($("#aj-mgr-ok"));
    await waitFor(() => tone("#aj-row-fee") === "ok", "a taxa nao aplicou");
    await click($("#aj-row-disc"));
    await waitFor(() => $("#aj-disc-in"));
    await input($("#aj-disc-in"), "15");
    await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
    await settle(30);
    await click($("#aj-apply"));
    await waitFor(() => tone("#aj-row-disc") === "ok", "o desconto nao aplicou com o step-up vivo");
    assert.equal(np.calls.stepUps.length, 1);
    // 5 min depois: os dois venceram; trocar o desconto pede o codigo DELE de novo.
    skew = 310_000;
    await click($("#aj-row-disc"));
    await waitFor(() => $("#aj-disc-in"));
    await input($("#aj-disc-in"), "16");
    await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
    await settle(30);
    await click($("#aj-apply"));
    await waitFor(() => $("#aj-mgr-code"), "passados 5 min, nao pediu o codigo de novo");
    await input($("#aj-mgr-code"), "482913");
    await click($("#aj-mgr-ok"));
    await waitFor(() => tone("#aj-row-disc") === "ok", "o desconto novo nao aplicou");
    assert.equal(np.calls.stepUps.length, 2);
    await click($("#aj-back"));
    await settle(60);
    // A taxa confirmada antes tambem voltou a valer: nada falta, o criar fica ativo.
    assert.ok(!($("#np-falta")?.textContent ?? "").includes("approveFee"), "a taxa seguiu pedindo o gerente depois do codigo novo");
    assert.ok($(".np-primary").getAttribute("aria-disabled") !== "true", "o criar ficou travado");
    await click($(".np-primary"));
    await waitFor(() => np.calls.delivery.length === 1, "nao criou a entrega");
    assert.equal(np.calls.delivery[0].body.deliveryFeeOverrideCents, 0);
    assert.equal(np.calls.delivery[0].body.discountCents, 1600);
    await waitOutcome(np);
    await view.unmount();
  } finally {
    Date.now = realNow;
  }
});

test("F1: o logado aprova o desconto pelo proprio codigo, mas NAO a taxa: a caixa da taxa aparece, sem Voce, e o corpo leva o comprovante do gerente", async () => {
  const people = (action) =>
    action === "bill.discount.high"
      ? [{ id: "u1", name: "Dono Demo", role: "Dono" }, { id: "g1", name: "Marcos", role: "Gerente" }]
      : [{ id: "g1", name: "Marcos", role: "Gerente" }];
  const { np, view } = await readyDelivery({
    adjustPerms: { fee: false, discountHigh: true },
    approvers: people,
    intake: { ...DELIVERY_ON, features: [...DELIVERY_ON.features, "order-discount"], discountApprovalCents: 1000 },
    deliveryResults: [{ result: { deliveryFeeCents: 0 } }],
  });
  await waitFor(() => $("#np-adj-btn"));
  await click($("#np-adj-btn"));
  await waitFor(() => $("#aj-row-disc"));
  await click($("#aj-row-disc"));
  await waitFor(() => $("#aj-disc-in"));
  await input($("#aj-disc-in"), "15");
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await settle(30);
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => tone("#aj-row-disc") === "ok", "o desconto nao aplicou");
  assert.equal(np.calls.stepUps.length, 1);
  // A taxa: o logado nao tem a permissao dela; o step-up vivo NAO a aprova sozinho.
  await click($("#aj-row-fee"));
  await settle(30);
  await click(button("novoPedido.adjust.fee.free", $("#aj-ed")));
  await click(button("novoPedido.adjust.reasonHouseError", $("#aj-ed")));
  await settle(30);
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"), "a taxa foi aprovada pelo step-up de quem nao tem a permissao");
  assert.ok(![...document.querySelectorAll(".mab-chip")].some((chip) => chip.textContent.includes("managerApproval.youChip")), "a caixa da taxa ofereceu Voce");
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => tone("#aj-row-fee") === "ok", "a taxa nao aplicou com o gerente");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.delivery.length === 1, "nao criou a entrega");
  const body = np.calls.delivery[0].body;
  assert.equal(body.deliveryFeeOverrideCents, 0);
  assert.equal(body.deliveryFeeApprovalToken, "tk-1", "a taxa saiu sem o comprovante do gerente");
  assert.ok(!("approvalToken" in body), "o desconto do proprio levou comprovante");
  await waitOutcome(np);
  await view.unmount();
});

test("a mesma taxa da cotacao nao aplica; sem a confirmacao no caixa, so o gerente no aparelho dele", async () => {
  const run = await readyDelivery({ adjustPerms: { fee: true } });
  await openFee();
  await input($("#aj-fee-in"), "5,00");
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await settle(30);
  assert.equal($("#aj-apply").getAttribute("aria-disabled"), "true");
  assert.match($("#aj-ed .aj-msg").textContent, /novoPedido\.adjust\.problem\.sameFee/);
  await run.view.unmount();
  const other = await readyDelivery({ intake: { ...DELIVERY_ON, features: ["item-notes", "delivery-note", "delivery-fee-override"] } });
  await openFee();
  assert.ok($(".aj-deny"), "sem a confirmacao no caixa, nao disse que e do gerente");
  assert.ok(!$("#aj-fee-in"), "abriu o campo da taxa sem permissao");
  await other.view.unmount();
});

test("a aprovacao da taxa venceu no envio: Falta o gerente confirmar a taxa, mesma chave depois", async () => {
  const expired = Object.assign(new Error("Aprovacao invalida"), { status: 403, payload: { code: "APPROVAL_INVALID" } });
  const { np, view } = await readyDelivery({ deliveryResults: [{ error: expired }] });
  await openFee();
  await click(button("novoPedido.adjust.fee.free", $("#aj-ed")));
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => tone("#aj-row-fee") === "ok");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.delivery.length === 1);
  await waitFor(() => $("#np-falta")?.textContent.includes("novoPedido.adjust.approvalExpired"), "a recusa nao disse que a aprovacao venceu");
  assert.ok($("#np-adj-btn").hasAttribute("data-bad"), "a taxa sem aprovacao nao ficou em alerta");
  await click($(".np-primary"));
  await waitFor(() => $("#aj-row-fee"), "o botao nao levou aos Ajustes");
  await click($("#aj-row-fee"));
  await waitFor(() => $("#aj-apply"));
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => tone("#aj-row-fee") === "ok");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.delivery.length === 2, "nao reenviou");
  assert.equal(np.calls.delivery[1].key, np.calls.delivery[0].key);
  assert.notEqual(np.calls.delivery[1].body.deliveryFeeApprovalToken, np.calls.delivery[0].body.deliveryFeeApprovalToken);
  await view.unmount();
});

/* ------------------------------- acrescimo ------------------------------ */

const EXTRA_ON = { features: ["order-surcharge"] };

async function counterWithItem(options = {}) {
  const np = setupNovoPedido({ intake: EXTRA_ON, ...options });
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await settle(60);
  return { np, view };
}

async function openExtra() {
  await waitFor(() => $("#np-adj-btn"), "o botao Ajustes nao apareceu com o acrescimo");
  await click($("#np-adj-btn"));
  await waitFor(() => $("#aj-row-extra"), "a secao do acrescimo nao apareceu");
  assert.ok(!$("#aj-row-disc"), "o desconto apareceu sem o recurso");
  assert.ok(!$("#aj-row-fee"), "a taxa apareceu fora da entrega");
  await click($("#aj-row-extra"));
  await settle(30);
}

test("acrescimo 'Sacola' de R$ 3: linha, total maior, comanda e corpo", async () => {
  const { np, view } = await counterWithItem();
  const before = $("#np-total").textContent;
  await openExtra();
  await click(button("novoPedido.adjust.extra.other", $("#aj-ed")));
  await waitFor(() => $("#aj-xname"));
  await input($("#aj-xname"), "Sacola");
  await input($("#aj-x-in"), "3");
  await settle(30);
  assert.match($("#aj-apply").textContent, /novoPedido\.adjust\.extra\.applyAmount R\$ 3,00/);
  await click($("#aj-apply"));
  await waitFor(() => tone("#aj-row-extra") === "ok", "o acrescimo nao ficou aplicado");
  assert.match($(".aj-paper").textContent, /SACOLA3,00/);
  await click($("#aj-back"));
  await waitFor(() => /novoPedido\.adjust\.extra\.line Sacola R\$ 3,00/.test($(".np-totals").textContent), "a linha do acrescimo nao apareceu");
  assert.notEqual($("#np-total").textContent, before);
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1, "o pedido nao foi enviado");
  assert.deepEqual(np.calls.direct[0].body.surcharges, [{ name: "Sacola", amountCents: 300 }]);
  await view.unmount();
});

test("acrescimo acima de R$ 50 e nome curto nao aplicam", async () => {
  const { view } = await counterWithItem();
  await openExtra();
  await click(button("novoPedido.adjust.extra.other", $("#aj-ed")));
  await input($("#aj-xname"), "Sacola");
  await input($("#aj-x-in"), "50,01");
  await settle(30);
  assert.equal($("#aj-apply").getAttribute("aria-disabled"), "true");
  assert.match($("#aj-ed .aj-msg").textContent, /novoPedido\.adjust\.problem\.surchargeMax R\$ 50,00/);
  await input($("#aj-x-in"), "2");
  await input($("#aj-xname"), "Taxa de entrega");
  await settle(30);
  await click($("#aj-apply"));
  await settle(30);
  assert.match($("#aj-ed .aj-msg").textContent, /novoPedido\.adjust\.problem\.reservedSurcharge/);
  assert.ok(tone("#aj-row-extra") !== "ok", "aplicou um acrescimo com o nome da taxa de entrega");
  await input($("#aj-xname"), "");
  await settle(30);
  await click($("#aj-apply"));
  await settle(30);
  assert.match($("#aj-ed .aj-msg").textContent, /novoPedido\.adjust\.problem\.nameSurcharge/);
  assert.ok(tone("#aj-row-extra") !== "ok", "aplicou um acrescimo sem nome");
  await view.unmount();
});

test("acrescimo 'Embalagem': a tela mostra a traducao, o corpo e a comanda levam o nome fixo em pt-BR", async () => {
  const { np, view } = await counterWithItem();
  await openExtra();
  // A tela de teste traduz para a propria chave: a opcao fixa nunca vai crua.
  await input($("#aj-x-in"), "2");
  await settle(30);
  await click($("#aj-apply"));
  await waitFor(() => tone("#aj-row-extra") === "ok");
  assert.match($("#aj-row-extra").textContent, /novoPedido\.adjust\.extra\.pack/);
  assert.match($(".aj-paper").textContent, /EMBALAGEM2,00/);
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1);
  assert.deepEqual(np.calls.direct[0].body.surcharges, [{ name: "Embalagem", amountCents: 200 }]);
  await view.unmount();
});
