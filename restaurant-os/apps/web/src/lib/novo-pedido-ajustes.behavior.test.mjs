import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, button, clearHeld, product, settle, setupNovoPedido, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

/*
 * AJUSTES DO PEDIDO NA TELA: O DESCONTO (10/11/2026).
 *
 * O botao so aparece com o recurso anunciado; o desconto sai na sacola, no
 * total, na comanda e no corpo; R$ 50 ou mais pede o gerente, que confirma no
 * aparelho do caixa com o codigo do app; sem permissao, so com o gerente;
 * tirar item depois de um desconto em R$ que passa dos itens trava o envio;
 * a aprovacao que venceu volta a pedir o gerente. Asserts booleanos (um
 * elemento do React comparado com null serializa o grafo quando falha).
 */
const ITEMS = [product("smash", "Smash Duplo", 4490), product("coca", "Coca Lata", 1900)];
const ON = { features: ["order-discount", "manager-approval"] };

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

const stored = () => Object.keys(window.localStorage).map((name) => window.localStorage.getItem(name)).join(" | ");

async function withItems(options = {}) {
  const np = setupNovoPedido({ products: ITEMS, intake: ON, ...options });
  const view = await np.open();
  await click(tile("Smash Duplo"));
  await click(tile("Coca Lata"));
  await settle(60);
  return { np, view };
}

async function openDiscount() {
  await waitFor(() => $("#np-adj-btn"), "o botao Ajustes nao apareceu");
  await click($("#np-adj-btn"));
  await waitFor(() => $("#aj-row-disc"), "o painel dos Ajustes nao abriu");
  await click($("#aj-row-disc"));
  await waitFor(() => $("#aj-disc-in"), "o editor do desconto nao abriu");
}

async function fill(value, reason = "novoPedido.adjust.reasonCourtesy") {
  await input($("#aj-disc-in"), value);
  await click(button(reason, $("#aj-ed")));
  await settle(30);
}

test("sem o recurso anunciado, nao ha botao Ajustes", async () => {
  const { view } = await withItems({ intake: { features: [] } });
  await settle(60);
  assert.ok(!$("#np-adj-btn"), "o botao apareceu sem o servidor anunciar");
  await view.unmount();
});

test("desconto de R$ 10 com motivo: linha na sacola, total menor, comanda e corpo", async () => {
  const { np, view } = await withItems();
  await openDiscount();
  await fill("10");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok", "o desconto nao ficou aplicado");
  assert.match($(".aj-paper").textContent, /DESCONTO \(CORTESIA\)/);
  assert.match($(".aj-paper").textContent, /R\$ 53,90/);
  await click($("#aj-back"));
  await waitFor(() => $("#np-adj-line"), "a linha do desconto nao apareceu na sacola");
  // O tradutor do teste devolve a chave; o motivo vem em minusculas, como na tela.
  assert.match($("#np-adj-line").textContent, /novoPedido\.adjust\.line R\$ -10,00 novopedido\.adjust\.reasoncourtesy/);
  assert.match($("#np-total").textContent, /53,90/);
  assert.ok($("#np-adj-btn").hasAttribute("data-on"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1, "o pedido nao foi enviado");
  assert.equal(np.calls.direct[0].body.discountCents, 1000);
  assert.equal(np.calls.direct[0].body.discountReason, "CORTESIA");
  await view.unmount();
});

test("% arredonda ao centavo: 12,5% de R$ 63,90 = R$ 7,99 no corpo", async () => {
  const { np, view } = await withItems();
  await openDiscount();
  await click(button("novoPedido.adjust.inPct", $("#aj-ed")));
  await fill("12,5", "novoPedido.adjust.reasonFrequent");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1);
  assert.equal(np.calls.direct[0].body.discountCents, 799);
  assert.equal(np.calls.direct[0].body.discountPercentTenths, 125);
  await view.unmount();
});

test("desconto maior que os itens: o Aplicar fica travado e diz a base", async () => {
  const { view } = await withItems();
  await openDiscount();
  await fill("70");
  assert.equal($("#aj-apply").getAttribute("aria-disabled"), "true");
  await click($("#aj-apply"));
  await settle(30);
  assert.match($("#aj-ed .aj-msg").textContent, /novoPedido\.adjust\.problem\.overItems R\$ 63,90/);
  assert.ok(!$("#aj-row-disc").closest(".aj-sec").dataset.tone, "aplicou um desconto maior que os itens");
  await view.unmount();
});

test("R$ 55: o gerente confirma no aparelho do caixa; codigo errado avisa; certo aplica com o token", async () => {
  const { np, view } = await withItems({ products: [product("smash", "Smash Duplo", 9000), product("coca", "Coca Lata", 1900)] });
  await openDiscount();
  await fill("55");
  assert.match($("#aj-apply").textContent, /novoPedido\.adjust\.askManager/);
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"), "a confirmacao do gerente nao abriu");
  assert.ok(!$("#aj-row-disc").closest(".aj-sec").dataset.tone, "aplicou antes do gerente");
  await input($("#aj-mgr-code"), "123");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $(".mab .mab-msg[data-tone='danger']")?.textContent.includes("errDigits"), "o codigo curto nao avisou");
  await input($("#aj-mgr-code"), "000000");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $(".mab .mab-msg[data-tone='danger']")?.textContent.includes("errCode"), "o codigo errado nao avisou");
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok", "o aprovado nao aplicou");
  assert.deepEqual(np.calls.approvals[1], { approverUserId: "g1", code: "482913", action: "bill.discount.high", amountCents: 5500 });
  assert.match($(".aj-paper").textContent, /APROVADO MARCOS/);
  // O comprovante so vive na memoria da aba: o aparelho nunca o guarda.
  await settle(400);
  assert.ok(!stored().includes("tk-2"), "o token do gerente foi para o localStorage");
  assert.ok(stored().includes("5500"), "o rascunho nem foi gravado (o teste acima seria vazio)");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1);
  assert.ok(!stored().includes("tk-2"), "o corpo congelado levou o token para o localStorage");
  assert.equal(np.calls.direct[0].body.discountCents, 5500);
  assert.equal(np.calls.direct[0].body.approvalToken, "tk-2");
  await view.unmount();
});

test("sem bill.discount.apply: nao ha desconto nem gerente; a linha diz por que", async () => {
  const { np, view } = await withItems({ adjustPerms: { discount: false } });
  await waitFor(() => $("#np-adj-btn"));
  await click($("#np-adj-btn"));
  await waitFor(() => $("#aj-noperm"), "a linha do porque nao apareceu");
  assert.match($("#aj-noperm").textContent, /novoPedido\.adjust\.noPermission/);
  assert.ok(!$("#aj-row-disc"), "ofereceu o desconto sem a permissao");
  assert.ok(!$("#aj-mgr-code"), "ofereceu o gerente sem a permissao");
  assert.equal(np.calls.approvals.length, 0);
  await view.unmount();
});

test("o servidor diz NO_DISCOUNT_PERMISSION: a frase do porque, sem o teclado do gerente", async () => {
  const error = Object.assign(new Error("perm"), { status: 403, payload: { code: "APPROVAL_REQUIRED", reason: "NO_DISCOUNT_PERMISSION" } });
  const { np, view } = await withItems({ directResults: [{ error }] });
  const refused = () => np.calls.direct.length;
  await openDiscount();
  await fill("10");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => refused() === 1, "o envio nao saiu");
  await waitFor(() => document.body.textContent.includes("novoPedido.adjust.approvalNoPermission"), "a frase do porque nao apareceu");
  assert.ok(!$("#aj-mgr-code"), "abriu o teclado do gerente");
  assert.ok(!document.body.textContent.includes("novoPedido.missing.approveDiscount"), "o Falta pediu o gerente");
  assert.equal(np.calls.approvals.length, 0);
  await view.unmount();
});

test("F1: o servidor recusou (APPROVAL_REQUIRED) o desconto que o proprio confirmou: ao reabrir, a caixa aparece (sem laco)", async () => {
  const error = Object.assign(new Error("gerente"), { status: 403, payload: { code: "APPROVAL_REQUIRED", reason: "OVER_BRANCH_LIMIT", limitPercent: 20, discountPercent: 25 } });
  const { np, view } = await withItems({
    adjustPerms: { discountHigh: true },
    approvers: [{ id: "u1", name: "Dono Demo", role: "Dono" }],
    intake: { ...ON, discountApprovalCents: 1000 },
    directResults: [{ error }],
  });
  await openDiscount();
  await fill("15");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok", "o desconto nao aplicou");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1, "o envio nao saiu");
  await waitFor(() => $("#np-adj-btn")?.hasAttribute("data-bad"), "a recusa nao marcou o desconto");
  // O step-up proprio ainda vale, mas o servidor recusou: reabrir mostra a caixa.
  await click($(".np-primary"));
  await waitFor(() => $("#aj-row-disc"));
  await click($("#aj-row-disc"));
  await waitFor(() => $("#aj-apply"));
  await click($("#aj-apply"));
  await settle(60);
  assert.ok(Boolean($("#aj-mgr-code")), "o reaproveitamento aprovou de novo o que o servidor recusou");
  assert.equal(np.calls.stepUps.length, 1);
  assert.equal(np.calls.direct.length, 1, "laco: reenviou sem a caixa");
  await view.unmount();
});

test("tirar item depois de R$ 30: maior que os itens trava o envio (Falta: ajustar o desconto)", async () => {
  const { np, view } = await withItems();
  await openDiscount();
  await fill("30");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok");
  await click($("#aj-back"));
  await waitFor(() => $(".np-line"));
  // Tira o Smash (R$ 44,90): sobram R$ 19,00 de itens, menos que os R$ 30.
  const smash = [...document.querySelectorAll(".np-line")].find((line) => line.textContent.includes("Smash Duplo"));
  // Abaixo de 1280 px o chip abre o -/+; na Comanda viva ele ja esta a vista.
  if (smash.querySelector(".np-qbtn")) await click(smash.querySelector(".np-qbtn"));
  await waitFor(() => smash.querySelector(".np-qm"), "o menos nao apareceu");
  await click(smash.querySelector(".np-qm"));
  await waitFor(() => $("#np-falta")?.textContent.includes("novoPedido.missing.adjustDiscount"), "o Falta nao pediu ajustar o desconto");
  assert.ok($("#np-adj-btn").hasAttribute("data-bad"));
  assert.match($("#np-total").textContent, /19,00/);
  await click($(".np-primary"));
  await waitFor(() => $("#aj-row-disc"), "o botao nao levou aos Ajustes");
  assert.equal(np.calls.direct.length, 0);
  await view.unmount();
});

test("a aprovacao venceu no envio: nada foi criado, o gerente confirma de novo", async () => {
  const expired = Object.assign(new Error("Aprovacao invalida"), { status: 403, payload: { code: "APPROVAL_INVALID" } });
  const { np, view } = await withItems({
    products: [product("smash", "Smash Duplo", 9000), product("coca", "Coca Lata", 1900)],
    directResults: [{ error: expired }],
  });
  await openDiscount();
  await fill("55");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1);
  await waitFor(() => $("#np-falta")?.textContent.includes("novoPedido.adjust.approvalExpired"), "a recusa nao disse que a aprovacao venceu");
  assert.ok($("#np-adj-btn").hasAttribute("data-bad"), "o desconto sem aprovacao nao ficou em alerta");
  const firstKey = np.calls.direct[0].key;
  // Aprova de novo e envia: a MESMA chave (o token fica fora da identidade).
  await click($(".np-primary"));
  await waitFor(() => $("#aj-row-disc"));
  await click($("#aj-row-disc"));
  await waitFor(() => $("#aj-apply"));
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 2, "nao reenviou");
  assert.equal(np.calls.direct[1].key, firstKey);
  assert.notEqual(np.calls.direct[1].body.approvalToken, np.calls.direct[0].body.approvalToken);
  await view.unmount();
});

test("sem resposta do envio: o corpo congelado fica no aparelho SEM o token do gerente; a retentativa da aba leva o token", async () => {
  const lost = Object.assign(new Error("rede"), { status: 0 });
  const { np, view } = await withItems({
    products: [product("smash", "Smash Duplo", 9000), product("coca", "Coca Lata", 1900)],
    directResults: [{ error: lost }],
  });
  await openDiscount();
  await fill("55");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1);
  await settle(400);
  assert.ok(stored().includes('"discountCents":5500'), "o corpo congelado nao foi gravado");
  assert.ok(!stored().includes("tk-1"), "o token foi para o localStorage com o corpo congelado");
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 2, "nao tentou de novo");
  assert.equal(np.calls.direct[1].key, np.calls.direct[0].key);
  assert.equal(np.calls.direct[1].body.approvalToken, "tk-1", "a retentativa da mesma aba perdeu o token");
  await view.unmount();
});

test("recusas do gerente com codigo proprio: cada uma com a sua frase no lugar (o 400 e o 503 do contrato final)", async () => {
  const codes = [
    [400, "APPROVAL_AMOUNT_INVALID", "errAmount"],
    [400, "APPROVAL_ACTION_UNKNOWN", "errAction"],
    [400, "ACTIVE_BRANCH_REQUIRED", "errBranch"],
    [503, "APPROVAL_UNAVAILABLE", "errUnavailable"],
    [403, "APPROVER_NOT_FOUND", "errGone"],
  ];
  const approve = (_body, count) => {
    const [status, code] = codes[count - 1];
    throw Object.assign(new Error(code), { status, payload: { code } });
  };
  const { view } = await withItems({ products: [product("smash", "Smash Duplo", 9000), product("coca", "Coca Lata", 1900)], approve });
  await openDiscount();
  await fill("55");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  for (const [, , key] of codes) {
    await input($("#aj-mgr-code"), "482913");
    await click($("#aj-mgr-ok"));
    await waitFor(() => $(".mab .mab-msg[data-tone='danger']")?.textContent.includes(`managerApproval.${key}`), `a recusa ${key} nao teve a sua frase`);
  }
  await view.unmount();
});

test("APPROVAL_REQUIRED com reason: a frase do porque (acima do limite) e o desconto passa a pedir o gerente", async () => {
  const required = Object.assign(new Error("precisa"), { status: 403, payload: { code: "APPROVAL_REQUIRED", reason: "OVER_BRANCH_LIMIT", limitPercent: 20, discountPercent: 25 } });
  const { np, view } = await withItems({ directResults: [{ error: required }] });
  await openDiscount();
  await fill("10");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-row-disc")?.closest(".aj-sec")?.dataset.tone === "ok");
  await click($("#aj-back"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1);
  await waitFor(() => $("#np-falta")?.textContent.includes("novoPedido.adjust.approvalOverLimit"), "a recusa nao disse que passou do limite");
  assert.ok($("#np-adj-btn").hasAttribute("data-bad"), "o desconto nao passou a pedir o gerente");
  await click($(".np-primary"));
  await waitFor(() => $("#aj-row-disc"));
  await click($("#aj-row-disc"));
  await waitFor(() => $("#aj-apply"));
  assert.match($("#aj-apply").textContent, /askManager/, "nao pediu o gerente depois do APPROVAL_REQUIRED");
  assert.equal(np.calls.direct.length, 1, "laco: reenviou sem o gerente");
  await view.unmount();
});

test("o gerente le em destaque o que aprova: a acao e o valor EXATO do pedido de aprovacao", async () => {
  const { np, view } = await withItems({ products: [product("smash", "Smash Duplo", 9000), product("coca", "Coca Lata", 1900)] });
  await openDiscount();
  await fill("55");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"), "a confirmacao do gerente nao abriu");
  // O tradutor do teste devolve a chave e os valores: a acao, o valor e o motivo.
  assert.match($(".mab-what").textContent, /^managerApproval\.whatDiscount R\$ 55,00 novopedido\.adjust\.reasoncourtesy$/);
  assert.match($(".mab .mab-msg").textContent, /novoPedido\.adjust\.mgr\.whyDiscount/);
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => np.calls.approvals.length === 1, "o pedido de aprovacao nao saiu");
  // O valor que o gerente leu e o valor que vai no corpo.
  assert.equal(np.calls.approvals[0].amountCents, 5500);
  await view.unmount();
});

test("nenhum gerente com o app: a caixa diz isso e aponta onde cadastrar, sem seletor vazio", async () => {
  const { np, view } = await withItems({ products: [product("smash", "Smash Duplo", 9000), product("coca", "Coca Lata", 1900)], approvers: [] });
  await openDiscount();
  await fill("55");
  await click($("#aj-apply"));
  await waitFor(() => $(".mab-none"), "a caixa nao disse que nao ha gerente com o app");
  assert.match($(".mab-none").textContent, /managerApproval\.noneFound managerApproval\.noneWhere/);
  assert.ok(!$("#aj-mgr-code"), "mostrou o campo do codigo sem ninguem para confirmar");
  assert.ok(!$("#aj-mgr-ok"), "mostrou o Confirmar sem ninguem para confirmar");
  assert.ok(!$(".mab [role='radiogroup']"), "mostrou um seletor vazio");
  assert.match($("#aj-mgr-cancel").textContent, /managerApproval\.back/);
  await click($("#aj-mgr-cancel"));
  await waitFor(() => !$(".mab"), "o Voltar nao fechou a caixa");
  assert.equal(np.calls.approvals.length, 0);
  await view.unmount();
});

test("o unico gerente responde sem o app (APPROVER_MFA_REQUIRED): vira o aviso de onde cadastrar", async () => {
  const approve = () => {
    throw Object.assign(new Error("mfa"), { status: 403, payload: { code: "APPROVER_MFA_REQUIRED" } });
  };
  const { view } = await withItems({ products: [product("smash", "Smash Duplo", 9000), product("coca", "Coca Lata", 1900)], approve });
  await openDiscount();
  await fill("55");
  await click($("#aj-apply"));
  await waitFor(() => $("#aj-mgr-code"));
  await input($("#aj-mgr-code"), "482913");
  await click($("#aj-mgr-ok"));
  await waitFor(() => $(".mab-none"), "sem ninguem com o app, a caixa nao apontou o cadastro");
  assert.ok(!$("#aj-mgr-code"), "o campo do codigo ficou sem gerente");
  await view.unmount();
});
