import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, button, clearHeld, key, OWNER, settle, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";
import { cents, occupied, openMesa, pickAndItems, salao, writes } from "./test-support/salao-fake.mjs";

/*
 * AJUSTES DO PEDIDO NA MESA: O SERVICO DESTA CONTA (11/11/2026).
 *
 * Na Mesa, os Ajustes sao o servico (`PATCH /bills/:id/service`, contrato 3):
 * o caixa tira os 10% com motivo; outro % e do gerente, que confirma o %
 * EXATO no aparelho do caixa. A conta da sacola e a do servidor de mentira
 * (a regra de `recalculateBill`) batem ao centavo. O servico vai DEPOIS do
 * envio (o lancamento recalcula pela taxa da filial). O comprovante vencido
 * nao lanca nada. Esc fecha a secao aberta antes de tudo e nunca descarta o
 * pedido; o rascunho em espera guarda o ajuste. Asserts booleanos.
 */
const ON = { features: ["bill-service-adjust", "manager-approval"], store: null, prepMinutes: null, brands: [] };
const soon = () => new Date(Date.now() + 240_000).toISOString();
const approveUntil = (expiresAt) => (body, count) => {
  if (body.code !== "482913") {
    throw Object.assign(new Error("Codigo invalido"), { status: 401, payload: { code: "MFA_FACTOR_INVALID" } });
  }
  return { approvalToken: `tk-${count}`, action: body.action, maxAmountCents: body.amountCents, expiresAt: expiresAt(), approver: { id: body.approverUserId, name: "Marcos" } };
};

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

/** Mesa 03 ocupada (R$ 38,90 na conta) + Batata Trufada e Coca (R$ 36,90). */
async function mesa03(options = {}) {
  const sal = salao(occupied());
  const { np, view } = await openMesa(sal, { intake: ON, approve: approveUntil(soon), ...options });
  await pickAndItems("03");
  await settle(60);
  return { sal, np, view };
}

async function openService() {
  await waitFor(() => $("#np-adj-btn"), "o botao Ajustes nao apareceu na mesa");
  await click($("#np-adj-btn"));
  await waitFor(() => $("#aj-row-svc"), "a secao do servico nao apareceu");
  await click($("#aj-row-svc"));
  await waitFor(() => $("#aj-ed"), "o editor do servico nao abriu");
}

const conta = () => cents($("#np-table-after")?.textContent ?? "")[0];

test("sem o recurso anunciado, a mesa nao tem Ajustes", async () => {
  const sal = salao(occupied());
  const { view } = await openMesa(sal, { intake: { features: [], store: null, prepMinutes: null, brands: [] } });
  await pickAndItems("03");
  await settle(60);
  assert.ok(!$("#np-adj-btn"), "o botao Ajustes apareceu sem o recurso");
  await view.unmount();
});

test("caixa tira o servico com motivo: a sacola, a comanda e a conta do servidor batem (R$ 75,80)", async () => {
  const { sal, np, view } = await mesa03();
  // 3890 + 3690 = 7580; servico da casa 10% = 758; conta 8338.
  await waitFor(() => conta() === 8338, "a conta da casa nao foi 83,38");
  await openService();
  assert.ok(!$("#aj-row-disc"), "a mesa ofereceu o desconto sem o recurso anunciado");
  await click(button("novoPedido.adjust.service.none", $("#aj-ed")));
  await click($("#aj-apply"));
  await settle(30);
  assert.match($("#aj-ed .aj-msg").textContent, /problem\.pickReason/, "aplicou sem motivo");
  await click(button("novoPedido.adjust.reasonHouseError", $("#aj-ed")));
  assert.match($(".aj-calc").textContent, /R\$ 0,00/);
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-row-svc")?.closest(".aj-sec")?.dataset.tone === "ok", "o servico nao aplicou");
  assert.match($(".aj-paper").textContent, /SEM SERVICO \(ERRO DA CASA\)/);
  assert.ok(!/APROVADO/.test($(".aj-paper").textContent), "tirar o servico pediu o gerente");
  await click($("#aj-back"));
  await waitFor(() => conta() === 7580, "a conta da sacola nao ficou 75,80");
  assert.match($("#np-adj-svc").textContent, /service\.lineNone/);
  await click($(".np-primary"));
  await waitOutcome(np);
  const patch = sal.log.find((entry) => entry.method === "PATCH" && entry.path === "/bills/bill-03/service");
  assert.ok(patch, "o servico nao foi ao servidor");
  assert.deepEqual(patch.body, { servicePercent: 0, reason: "ERRO_DA_CASA" });
  // O servico vai DEPOIS do envio (o lancamento recalcularia pela filial).
  const order = writes(sal);
  assert.ok(order.indexOf("PATCH /bills/bill-03/service") > order.findIndex((w) => /\/send$/.test(w)), "o servico foi antes do envio");
  const bill = await sal.server("/bills/session/s-03", {});
  assert.equal(bill.totalCents, 7580, "a conta do servidor nao bateu com a da sacola");
  await view.unmount();
});

test("caixa com 12%: o gerente confirma o % exato; o token vai no PATCH; conta R$ 84,90 nos dois lados", async () => {
  const { sal, np, view } = await mesa03();
  await openService();
  await click(button("novoPedido.adjust.service.custom", $("#aj-ed")));
  await waitFor(() => $("#aj-svc-in"));
  await input($("#aj-svc-in"), "12");
  await click(button("novoPedido.adjust.reasonFrequent", $("#aj-ed")));
  assert.match($("#aj-apply").textContent, /service\.askManager 12/);
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"), "a confirmacao do gerente nao abriu");
  await input($("#aj-mgr-code"), "000000");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $(".mab .mab-msg[data-tone='danger']")?.textContent.includes("errCode"), "o codigo errado nao avisou no lugar");
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $("#aj-row-svc")?.closest(".aj-sec")?.dataset.tone === "ok", "o aprovado nao aplicou");
  assert.deepEqual(np.calls.approvals.at(-1), { approverUserId: "g1", code: "482913", action: "bill.service.adjust", amountCents: 12 });
  assert.match($(".aj-paper").textContent, /SERVICO 12% \(CLIENTE FREQUENTE\)/);
  assert.match($(".aj-paper").textContent, /APROVADO MARCOS/);
  await click($("#aj-back"));
  // 7580 * 12% = 909,6 -> 910; conta 8490.
  await waitFor(() => conta() === 8490, "a conta com 12% nao foi 84,90");
  await click($(".np-primary"));
  await waitOutcome(np);
  const patch = sal.log.find((entry) => entry.path === "/bills/bill-03/service");
  assert.deepEqual(patch.body, { servicePercent: 12, reason: "CLIENTE_FREQUENTE", approvalToken: "tk-2" });
  assert.equal((await sal.server("/bills/session/s-03", {})).totalCents, 8490);
  await view.unmount();
});

test("logado com a permissao do servico muda para 15%: a permissao nao dispensa o codigo; um gerente da lista confirma e o comprovante vai no PATCH", async () => {
  const { sal, np, view } = await mesa03({ adjustPerms: { service: true } });
  await openService();
  await click(button("novoPedido.adjust.service.custom", $("#aj-ed")));
  await waitFor(() => $("#aj-svc-in"));
  await input($("#aj-svc-in"), "15");
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  assert.match($("#aj-apply").textContent, /service\.askManager 15/, "a permissao dispensou o codigo");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  assert.match($(".mab-what").textContent, /managerApproval\.whatService 15/);
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $("#aj-row-svc")?.closest(".aj-sec")?.dataset.tone === "ok");
  assert.equal(np.calls.approvals.length, 1);
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitOutcome(np);
  const patch = sal.log.find((entry) => entry.path === "/bills/bill-03/service").body;
  assert.equal(patch.servicePercent, 15);
  assert.equal(typeof patch.approvalToken, "string");
  await view.unmount();
});

test("o proprio logado na lista confirma o outro % com o codigo DELE: PATCH sem comprovante, um step-up; o desconto alto em seguida nao pergunta", async () => {
  const { sal, np, view } = await mesa03({
    adjustPerms: { service: true, discount: true, discountHigh: true },
    approvers: [{ id: "u1", name: "Dono Demo", role: "Dono" }],
    intake: { ...ON, features: [...ON.features, "order-discount"], discountApprovalCents: 1000 },
  });
  await openService();
  await click(button("novoPedido.adjust.service.custom", $("#aj-ed")));
  await waitFor(() => $("#aj-svc-in"));
  await waitFor(() => document.activeElement === $("#aj-svc-in"), "o foco nao chegou ao campo do %");
  await input($("#aj-svc-in"), "15");
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  assert.match($(".mab-chip").textContent, /managerApproval\.youChip/);
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $("#aj-row-svc")?.closest(".aj-sec")?.dataset.tone === "ok", "o servico nao aplicou");
  assert.equal(np.calls.stepUps.length, 1);
  assert.equal(np.calls.approvals.length, 0, "o proprio foi pela rota de aprovacao");
  // Desconto alto da conta dentro dos 300 s: nao pergunta de novo.
  await click($("#aj-row-disc"));
  await waitFor(() => $("#aj-disc-in"));
  await input($("#aj-disc-in"), "15");
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await settle(30);
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok", "o desconto alto nao aplicou com o step-up vivo");
  assert.ok(!$("#aj-mgr-code"), "perguntou o codigo de novo dentro dos 300 s");
  assert.equal(np.calls.stepUps.length, 1);
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitOutcome(np);
  const service = sal.log.find((entry) => entry.path === "/bills/bill-03/service").body;
  assert.equal(service.servicePercent, 15);
  assert.ok(!("approvalToken" in service), "o servico do proprio levou comprovante");
  const discount = sal.log.find((entry) => entry.path === "/bills/bill-03/discount")?.body;
  assert.ok(discount && !("approvalToken" in discount), "o desconto do proprio levou comprovante (ou nao saiu)");
  await view.unmount();
});

test("o comprovante do gerente venceu antes do envio: nada e lancado e o Falta pede o gerente de novo", async () => {
  // Vale 0,5 s alem da margem de 10 s: aplica, e vence antes do envio.
  const { sal, view } = await mesa03({ approve: approveUntil(() => new Date(Date.now() + 10_500).toISOString()) });
  await openService();
  await click(button("novoPedido.adjust.service.custom", $("#aj-ed")));
  await waitFor(() => $("#aj-svc-in"));
  await input($("#aj-svc-in"), "12");
  await click(button("novoPedido.adjust.reasonFrequent", $("#aj-ed")));
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $("#aj-row-svc")?.closest(".aj-sec")?.dataset.tone === "ok");
  await click($("#aj-back"));
  await settle(900);
  const before = sal.log.length;
  await click($(".np-primary"));
  await waitFor(
    () => /approvalExpired|missing\.approveService/.test($("#np-falta")?.textContent ?? "") || $("#aj-row-svc"),
    "o comprovante vencido nao pediu o gerente",
  );
  assert.equal(sal.log.length, before, "lancou algo com o comprovante vencido");
  await waitFor(() => $("#np-adj-btn")?.hasAttribute("data-bad") || $("#aj-row-svc")?.closest(".aj-sec")?.dataset.tone === "danger", "o servico sem aprovacao nao ficou em alerta");
  await view.unmount();
});

test("Esc em camadas: fecha a secao, depois os Ajustes, depois poe em espera COM o servico", async () => {
  const { np, view } = await mesa03();
  await openService();
  await click(button("novoPedido.adjust.service.none", $("#aj-ed")));
  await click(button("novoPedido.adjust.reasonCourtesy", $("#aj-ed")));
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-row-svc")?.closest(".aj-sec")?.dataset.tone === "ok");
  await click($("#aj-row-svc"));
  await waitFor(() => $("#aj-ed"));
  await key(document.activeElement ?? document.body, { key: "Escape" });
  await settle(30);
  assert.ok(!$("#aj-ed"), "o Esc nao fechou a secao");
  assert.ok($("#aj-back"), "o Esc fechou os Ajustes junto com a secao");
  assert.equal(np.outcomes.length, 0, "o Esc fechou o pedido");
  await key(document.activeElement ?? document.body, { key: "Escape" });
  await settle(30);
  assert.ok(!$("#aj-back"), "o segundo Esc nao fechou os Ajustes");
  assert.equal(np.outcomes.length, 0, "o segundo Esc fechou o pedido");
  await key(document.activeElement ?? document.body, { key: "Escape" });
  await waitOutcome(np);
  const [held] = np.store.readHeld(OWNER);
  assert.ok(held, "o pedido nao ficou em espera");
  assert.equal(held.adjust?.service?.mode, "none", "o rascunho perdeu o servico");
  assert.equal(held.adjust?.service?.reason?.code, "courtesy");
  await view.unmount();
});

test("teclado: Esc com o gerente aberto fecha so a caixa (o editor fica como estava); setas andam e escolhem no grupo", async () => {
  const { view } = await mesa03();
  await openService();
  await click(button("novoPedido.adjust.service.custom", $("#aj-ed")));
  await waitFor(() => $("#aj-svc-in"));
  // O clique foca o campo do % dois quadros depois (np.act.focus): espera o foco
  // chegar antes de mexer no teclado, senao ele rouba o foco da seta abaixo.
  await waitFor(() => document.activeElement === $("#aj-svc-in"), "o foco nao chegou ao campo do %");
  await input($("#aj-svc-in"), "12");
  // Motivo pelo teclado: uma parada de Tab no grupo; a seta anda e escolhe.
  const reasons = $('#aj-ed [role="radiogroup"][aria-label="novoPedido.adjust.reasonAria"]');
  const radios = [...reasons.querySelectorAll('[role="radio"]')];
  assert.deepEqual(radios.map((radio) => radio.tabIndex), [0, -1, -1, -1], "o grupo nao tem uma parada so");
  radios[0].focus();
  await key(radios[0], { key: "ArrowRight" });
  assert.equal(radios[1].getAttribute("aria-checked"), "true", "a seta nao escolheu");
  assert.ok(document.activeElement === radios[1], "a seta nao levou o foco ao motivo seguinte");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  await input($("#aj-mgr-code"), "48");
  await key($("#aj-mgr-code"), { key: "Escape" });
  await settle(30);
  assert.ok(!$("#aj-mgr-code"), "o Esc nao fechou a caixa do gerente");
  assert.ok($("#aj-ed"), "o Esc fechou a secao junto com o gerente");
  assert.equal($("#aj-svc-in")?.value, "12", "o Esc perdeu o que estava digitado");
  await key(document.activeElement ?? document.body, { key: "Escape" });
  await settle(30);
  assert.ok(!$("#aj-ed"), "o segundo Esc nao fechou a secao");
  assert.ok($("#aj-back"), "o segundo Esc fechou os Ajustes");
  await view.unmount();
});
