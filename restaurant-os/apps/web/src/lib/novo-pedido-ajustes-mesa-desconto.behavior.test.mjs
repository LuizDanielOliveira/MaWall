import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, button, clearHeld, product, settle, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";
import { cents, occupied, offline, openMesa, pickAndItems, salao, tableTile, writes } from "./test-support/salao-fake.mjs";

/*
 * AJUSTES DO PEDIDO: O DESCONTO DA CONTA DA MESA E O LIMITE DA FILIAL (11/11/2026).
 *
 * Na Mesa, o desconto e da conta inteira depois de lancar (itens ja na conta
 * + os novos), vai DEPOIS do envio por `PATCH /bills/:id/discount` com motivo
 * (e o comprovante do gerente de R$ 50 em diante). "Conta fica" = conta +
 * servico - desconto, igual ao servidor de mentira. Falha do PATCH depois dos
 * itens: aviso no lugar, e "Tentar de novo" refaz SO o desconto (nenhum item
 * relancado). O limite da filial (`defaultDiscountLimitPercent`) aparece
 * antes de errar e responde no proprio lugar. Asserts booleanos.
 */
const ON = { features: ["order-discount", "bill-service-adjust", "manager-approval"], store: null, prepMinutes: null, brands: [] };
const soon = () => new Date(Date.now() + 240_000).toISOString();
const approve = (body, count) => {
  if (body.code !== "482913") throw Object.assign(new Error("Codigo invalido"), { status: 401, payload: { code: "MFA_FACTOR_INVALID" } });
  return { approvalToken: `tk-${count}`, action: body.action, maxAmountCents: body.amountCents, expiresAt: soon(), approver: { id: body.approverUserId, name: "Marcos" } };
};

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

/** Mesa 03 ocupada (R$ 38,90 na conta) + Batata Trufada e Coca (R$ 36,90): conta R$ 75,80 + 10%. */
async function mesa03(options = {}) {
  const sal = salao(occupied());
  const { np, view } = await openMesa(sal, { intake: ON, approve, ...options });
  await pickAndItems("03");
  await settle(60);
  return { sal, np, view };
}

async function openDiscount() {
  await waitFor(() => $("#np-adj-btn"), "o botao Ajustes nao apareceu na mesa");
  await click($("#np-adj-btn"));
  await waitFor(() => $("#aj-row-disc"), "a mesa nao mostrou o desconto");
  assert.ok($("#aj-row-svc"), "a mesa perdeu o servico");
  await click($("#aj-row-disc"));
  await waitFor(() => $("#aj-disc-in"), "o editor do desconto nao abriu");
}

const conta = () => cents($("#np-table-after")?.textContent ?? "")[0];
const items = (sal) => writes(sal).filter((w) => /\/items$/.test(w)).length;

test("desconto de R$ 10 na conta da mesa: sacola, comanda e servidor batem (R$ 73,38) e vai depois do envio", async () => {
  const { sal, np, view } = await mesa03();
  await waitFor(() => conta() === 8338, "a conta da casa nao foi 83,38");
  await openDiscount();
  await input($("#aj-disc-in"), "10");
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok", "o desconto nao aplicou");
  assert.match($(".aj-paper").textContent, /DESCONTO \(CORTESIA\)-10,00/);
  assert.match($(".aj-paper").textContent, /CONTA DA MESA75,80/);
  await click($("#aj-back"));
  // 7580 + 758 - 1000 = 7338.
  await waitFor(() => conta() === 7338, "a conta da sacola nao ficou 73,38");
  await click($(".np-primary"));
  await waitOutcome(np);
  const order = writes(sal);
  const patch = sal.log.find((entry) => entry.path === "/bills/bill-03/discount");
  assert.ok(patch, "o desconto nao foi ao servidor");
  assert.deepEqual(patch.body, { discountCents: 1000, reason: "CORTESIA" });
  assert.ok(order.indexOf("PATCH /bills/bill-03/discount") > order.findIndex((w) => /\/send$/.test(w)), "o desconto foi antes do envio");
  assert.equal((await sal.server("/bills/session/s-03", {})).totalCents, 7338, "a conta do servidor nao bateu");
  await view.unmount();
});

test("R$ 55 na mesa: o gerente confirma no aparelho do caixa e o token vai no PATCH", async () => {
  const { sal, np, view } = await mesa03();
  await openDiscount();
  await input($("#aj-disc-in"), "55");
  await click(button("novoPedido.adjust.reasonFrequent", $("#aj-ed")));
  assert.match($("#aj-apply").textContent, /askManager/);
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok");
  assert.deepEqual(np.calls.approvals.at(-1), { approverUserId: "g1", code: "482913", action: "bill.discount.high", amountCents: 5500 });
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitOutcome(np);
  assert.deepEqual(sal.log.find((entry) => entry.path === "/bills/bill-03/discount").body, { discountCents: 5500, reason: "CLIENTE_FREQUENTE", approvalToken: "tk-1" });
  await view.unmount();
});

test("o PATCH do desconto falhou depois dos itens: aviso no lugar e Tentar de novo refaz SO o desconto", async () => {
  const { sal, np, view } = await mesa03();
  sal.fail((method, path) => method === "PATCH" && path === "/bills/bill-03/discount", offline);
  await openDiscount();
  await input($("#aj-disc-in"), "10");
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => $("#np-falta")?.textContent.includes("novoPedido.mesa.adjustFailed"), "a falha do desconto nao apareceu no lugar");
  assert.equal(np.outcomes.length, 0, "pousou sem o desconto");
  const launched = items(sal);
  assert.equal(launched, 2);
  await click($(".np-primary"));
  await waitOutcome(np);
  assert.equal(items(sal), launched, "relancou itens para refazer o desconto");
  assert.equal(writes(sal).filter((w) => /\/send$/.test(w)).length, 1, "enviou de novo");
  const patches = sal.log.filter((entry) => entry.path === "/bills/bill-03/discount");
  assert.equal(patches.length, 2);
  assert.ok(patches[0].key && patches[0].key === patches[1].key, "Tentar de novo repetiu o desconto com outra chave");
  assert.equal((await sal.server("/bills/session/s-03", {})).totalCents, 7338);
  await view.unmount();
});

test("comprovante vencido na mesa: nada e lancado e o desconto pede o gerente de novo", async () => {
  // Vale 0,5 s alem da margem de 10 s: aplica, e vence antes do envio.
  const late = (body, count) => ({ ...approve(body, count), expiresAt: new Date(Date.now() + 10_500).toISOString() });
  const { sal, view } = await mesa03({ approve: late });
  await openDiscount();
  await input($("#aj-disc-in"), "55");
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok");
  await click($("#aj-back"));
  await settle(900);
  const before = sal.log.length;
  await click($(".np-primary"));
  await waitFor(
    () => /approvalExpired|missing\.approveDiscount/.test($("#np-falta")?.textContent ?? "") || $("#aj-row-disc"),
    "o comprovante vencido nao pediu o gerente",
  );
  assert.equal(sal.log.length, before, "lancou algo com o comprovante vencido");
  await waitFor(() => $("#np-adj-btn")?.hasAttribute("data-bad") || $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "danger", "o desconto sem aprovacao nao ficou em alerta");
  await view.unmount();
});

async function counter(options = {}) {
  const np = setupNovoPedido({
    products: [product("smash", "Smash Duplo", 5280), product("coca", "Coca Lata", 1900)],
    intake: { features: ["order-discount", "manager-approval"] },
    discountLimitPct: 20,
    ...options,
  });
  const view = await np.open();
  await click(tile("Smash Duplo"));
  await click(tile("Coca Lata"));
  await settle(60);
  return { np, view };
}

test("limite da filial a vista: 'sozinho ate R$ 14,36'; dentro aplica sem gerente; acima vira 'Pedir ao gerente' e o aprovado passa", async () => {
  const { np, view } = await counter();
  await click($("#np-adj-btn"));
  await waitFor(() => $("#aj-row-disc"));
  // 20% de R$ 71,80 = R$ 14,36 (menos de R$ 50).
  assert.match($("#aj-row-disc").textContent, /novoPedido\.adjust\.aloneShort R\$ 14,36/);
  await click($("#aj-row-disc"));
  await waitFor(() => $("#aj-disc-in"));
  assert.match($(".aj-calc").textContent, /novoPedido\.adjust\.aloneNote 20 R\$ 14,36 R\$ 50,00/);
  await input($("#aj-disc-in"), "14,36");
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await settle(30);
  assert.ok(!/askManager/.test($("#aj-apply").textContent), "dentro do limite pediu o gerente");
  // Acima do limite: nao e erro, e o caminho do gerente.
  await input($("#aj-disc-in"), "14,37");
  await settle(30);
  assert.match($("#aj-apply").textContent, /novoPedido\.adjust\.askManager R\$/);
  assert.ok($("#aj-apply").getAttribute("aria-disabled") !== "true", "acima do limite travou em vez de pedir o gerente");
  assert.match($(".aj-calc").textContent, /calcOverLimit 20/);
  await input($("#aj-disc-in"), "40");
  await settle(30);
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"), "acima do limite nao abriu o gerente");
  assert.match($(".mab").textContent, /whyLimit R\$ 40,00 20/);
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok", "o aprovado nao passou do limite");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1);
  assert.equal(np.calls.direct[0].body.discountCents, 4000);
  assert.equal(np.calls.direct[0].body.approvalToken, "tk-1");
  await view.unmount();
});

test("R$ 49,99 a 25% com limite de 20%: pede o gerente", async () => {
  // Itens R$ 218,96: R$ 49,99 e 22,8% (acima dos 20%), abaixo de R$ 50.
  const { view } = await counter({ products: [product("smash", "Smash Duplo", 19996), product("coca", "Coca Lata", 1900)] });
  await click($("#np-adj-btn"));
  await waitFor(() => $("#aj-row-disc"));
  await click($("#aj-row-disc"));
  await waitFor(() => $("#aj-disc-in"));
  await input($("#aj-disc-in"), "49,99");
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await settle(30);
  assert.match($("#aj-apply").textContent, /novoPedido\.adjust\.askManager/);
  await view.unmount();
});

test("allowDiscounts=false esconde o desconto; um desconto guardado aparece so com 'Tirar' e o Falta leva ate ele", async () => {
  const { np, view } = await counter({ discountLimitPct: undefined });
  await click($("#np-adj-btn"));
  await waitFor(() => $("#aj-row-disc"));
  await click($("#aj-row-disc"));
  await waitFor(() => $("#aj-disc-in"));
  await input($("#aj-disc-in"), "5");
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok");
  await click($("#aj-back"));
  await click($("#np-close"));
  await view.unmount();
  const [held] = np.store.readHeld({ tenantId: "t1", branchId: "b1", userId: "u1" });
  assert.ok(held?.adjust?.discount, "o rascunho em espera perdeu o desconto");
  // A filial desligou o desconto: o rascunho volta e o envio espera "tirar o ajuste".
  const off = setupNovoPedido({
    products: [product("smash", "Smash Duplo", 5280), product("coca", "Coca Lata", 1900)],
    intake: { features: ["order-discount", "manager-approval"] },
    allowDiscounts: false,
  });
  const again = await off.open({ resumeKey: held.key });
  await waitFor(() => $("#np-falta")?.textContent.includes("novoPedido.missing.adjustOff"), "o Falta nao pediu tirar o ajuste");
  assert.ok($("#np-adj-btn"), "o botao Ajustes sumiu com o ajuste guardado");
  await click($("#np-adj-btn"));
  await waitFor(() => $("#aj-off-discount"), "a secao do desconto guardado (so com Tirar) nao apareceu");
  assert.ok(!$("#aj-disc-in"), "a filial sem desconto abriu o editor");
  await click($("#aj-off-discount"));
  await waitFor(() => !$("#np-falta")?.textContent.includes("adjustOff"), "tirar o ajuste nao liberou o envio");
  assert.ok(!off.calls.direct.length);
  await again.unmount();
});

test("comanda vazia: o limite diz so a regra em % e o teto em R$ (nunca 'ate R$ 0,00'), no cabecalho e no editor", async () => {
  const np = setupNovoPedido({
    products: [product("smash", "Smash Duplo", 5280)],
    intake: { features: ["order-discount", "manager-approval"] },
    discountLimitPct: 20,
  });
  const view = await np.open();
  await settle(60);
  await waitFor(() => $("#np-adj-btn"), "o botao Ajustes nao apareceu com a comanda vazia");
  await click($("#np-adj-btn"));
  await waitFor(() => $("#aj-row-disc"));
  const row = $("#aj-row-disc").textContent;
  assert.match(row, /novoPedido\.adjust\.aloneShortEmpty 20 R\$ 50,00/);
  assert.ok(!/R\$ 0,00/.test(row), "o cabecalho do desconto disse R$ 0,00");
  await click($("#aj-row-disc"));
  await waitFor(() => $("#aj-disc-in"));
  const calc = $(".aj-calc").textContent;
  assert.match(calc, /novoPedido\.adjust\.aloneNoteEmpty 20 R\$ 50,00/);
  assert.ok(!/R\$ 0,00/.test(calc), "a linha de apoio disse R$ 0,00");
  await view.unmount();
});

async function emptyCounterDiscount(raw) {
  const np = setupNovoPedido({
    products: [product("smash", "Smash Duplo", 5280)],
    intake: { features: ["order-discount", "manager-approval"] },
    discountLimitPct: 20,
  });
  const view = await np.open();
  await settle(60);
  await waitFor(() => $("#np-adj-btn"), "o botao Ajustes nao apareceu com a comanda vazia");
  await click($("#np-adj-btn"));
  await waitFor(() => $("#aj-row-disc"));
  await click($("#aj-row-disc"));
  await waitFor(() => $("#aj-disc-in"));
  await click(button("novoPedido.adjust.inPct", $("#aj-ed")));
  await input($("#aj-disc-in"), raw);
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await settle(30);
  return { np, view };
}

test("comanda vazia: 10% aplicado diz '10%' no retorno, no resumo e na comanda (nunca R$ 0,00)", async () => {
  const { view } = await emptyCounterDiscount("10");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok", "o 10% no vazio nao aplicou");
  const fb = $(".aj-fb")?.textContent ?? "";
  assert.match(fb, /novoPedido\.adjust\.applied/);
  assert.ok(fb.includes("10%") && !/R\$ 0,00/.test(fb), `o retorno disse R$ 0,00: ${fb}`);
  const row = $("#aj-row-disc").textContent;
  assert.ok(row.includes("10%") && !/R\$ 0,00/.test(row), `o resumo disse R$ 0,00: ${row}`);
  const paper = $(".aj-paper").textContent;
  assert.match(paper, /DESCONTO \(CORTESIA\)10%/);
  assert.ok(!/DESCONTO \(CORTESIA\)-?0,00/.test(paper), `a comanda disse 0,00: ${paper}`);
  await view.unmount();
});

test("comanda vazia: 50% com limite de 20% ja avisa no editor que vai pedir o gerente, e o Falta trava depois", async () => {
  const { view } = await emptyCounterDiscount("50");
  assert.match($(".aj-calc").textContent, /novoPedido\.adjust\.calcOverLimitEmpty 20/);
  // Dentro do limite, nenhum aviso.
  await input($("#aj-disc-in"), "20");
  await settle(30);
  assert.ok(!/calcOverLimitEmpty/.test($(".aj-calc").textContent), "20% (no limite) avisou o gerente");
  await input($("#aj-disc-in"), "50");
  await settle(30);
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok", "o 50% no vazio nao aplicou");
  await click($("#aj-back"));
  await click(tile("Smash Duplo"));
  await waitFor(() => /approveDiscount/.test($("#np-falta")?.textContent ?? ""), "o Falta nao pediu o gerente com o item");
  await view.unmount();
});

test("Mesa com a comanda vazia: o desconto em % e recusado no editor (na mesa ele vale sobre a conta)", async () => {
  const sal = salao(occupied());
  const { view } = await openMesa(sal, { intake: ON, approve, discountLimitPct: 20 });
  await click(tableTile("03"));
  await waitFor(() => tableTile("03")?.getAttribute("aria-checked") === "true", "a mesa 03 nao ficou escolhida");
  await waitFor(() => $("#np-go-menu, #np-skip"), "faltou o caminho para os itens");
  await click($("#np-go-menu") ?? $("#np-skip"));
  await waitFor(() => tile("Batata Trufada"), "o cardapio nao abriu");
  await settle(60);
  await openDiscount();
  await click(button("novoPedido.adjust.inPct", $("#aj-ed")));
  await input($("#aj-disc-in"), "100");
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await settle(30);
  assert.ok($("#aj-apply").getAttribute("aria-disabled") === "true", "a mesa vazia deixou aplicar o %");
  assert.ok(!/calcOverLimitEmpty/.test($(".aj-calc").textContent), "a mesa vazia avisou o gerente em vez de recusar");
  await click($("#aj-apply"));
  await waitFor(() => /problem\.emptyMesa/.test($(".aj-msg")?.textContent ?? ""), "a mesa vazia nao disse para por um item antes");
  assert.ok($("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone !== "ok", "a mesa vazia aplicou o desconto");
  await view.unmount();
});
