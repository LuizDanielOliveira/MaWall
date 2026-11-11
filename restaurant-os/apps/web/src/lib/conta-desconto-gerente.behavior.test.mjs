import assert from "node:assert/strict";
import test from "node:test";
import { act, click, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";

/*
 * O DESCONTO DA TELA DA CONTA COM O GERENTE (11/11/2026).
 *
 * Desde o #527 o desconto de R$ 50 ou mais (ou acima do limite da filial)
 * responde `APPROVAL_REQUIRED`, e a Conta nao tinha como pedir o gerente.
 * Aqui: motivo obrigatorio, o teto do caixa a vista, "Pedir ao gerente" com a
 * MESMA caixa dos Ajustes (que mostra o que esta sendo aprovado), a recusa
 * do servidor abrindo a caixa no lugar e repetindo a MESMA chave com o
 * comprovante, a lista vazia apontando o cadastro do app, e o gerente logado
 * indo direto (o proprio step-up). Asserts booleanos para elementos.
 */
const translate = (key, options) => (options ? `${key} ${Object.values(options).join(" ")}` : key);
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: translate } },
});
formatting.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });

class ApiError extends Error {}
const { BillAdjustmentsPanel } = loadComponent("components/billing/BillAdjustmentsPanel.tsx", {
  "react-i18next": { useTranslation: () => ({ t: translate }) },
  "../../ui/formatters": formatting,
  "../../lib/api": { api: {}, apiFetch: async () => ({}) },
  "../../lib/api-error": { ApiError },
  "../manager-approval/manager-approval-locale": { ensureManagerApprovalLocale: async () => {} },
});

const RULES = { approvalCents: 5000, limitPct: 20, allowDiscounts: true, approval: true };
const bill = (overrides = {}) => ({
  id: "bill-1",
  status: "OPEN",
  orderId: null,
  subtotalCents: 30000,
  serviceFeeCents: 0,
  discountCents: 0,
  totalCents: 30000,
  paidCents: 0,
  items: [],
  payments: [],
  ...overrides,
});

const refusal = (status, payload) => Object.assign(new ApiError(payload.code), { status, payload });

function setup({ rules = RULES, canHigh = false, approvers, approve, answers = [] } = {}) {
  const calls = { discount: [], approvals: [], approvers: 0 };
  const props = {
    bill: bill(),
    canDiscount: true,
    canDiscountHigh: canHigh,
    canReverse: false,
    busy: false,
    discountRules: rules,
    approvalCalls: {
      loadApprovers: async (action) => {
        calls.approvers += 1;
        assert.equal(action, "bill.discount.high");
        return approvers ?? [{ id: "g1", name: "Marcos", role: "Gerente" }];
      },
      approve: async (body) => {
        calls.approvals.push(body);
        if (approve) return approve(body, calls.approvals.length);
        if (body.code !== "482913") throw refusal(401, { code: "MFA_FACTOR_INVALID" });
        return {
          approvalToken: `tk-${calls.approvals.length}`,
          action: body.action,
          maxAmountCents: body.amountCents,
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
          approver: { id: body.approverId, name: "Marcos" },
        };
      },
    },
    onDiscount: async (body, key) => {
      calls.discount.push({ body, key });
      const answer = answers[calls.discount.length - 1];
      return answer === undefined ? true : { error: answer };
    },
    onReverse: async () => true,
  };
  return { calls, props };
}

const $ = (selector) => document.querySelector(selector);
const chip = (index) => document.querySelectorAll(".bill-discount-chip")[index];

async function fill(amount, reasonIndex = 0, note) {
  await input($("#bil-disc-in"), amount);
  if (reasonIndex !== null) await click(chip(reasonIndex));
  if (note !== undefined) await input($("#bil-disc-note"), note);
}

test("o teto do caixa a vista; abaixo dele aplica sozinho com o motivo", async (t) => {
  const { calls, props } = setup();
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  // Itens R$ 300,00 e limite 20% (R$ 60,00): o teto em R$ (menos de R$ 50) manda.
  assert.match($(".bill-discount-help").textContent, /billing\.discountFlow\.alonePct R\$\s49,99 20/);
  await fill("10", 0);
  assert.match($("#bil-disc-go").textContent, /billing\.adjustments\.apply/);
  await click($("#bil-disc-go"));
  assert.equal(calls.discount.length, 1);
  assert.deepEqual(calls.discount[0].body, { discountCents: 1000, reason: "CORTESIA" });
  assert.equal(calls.approvers, 0, "abriu o gerente abaixo do teto");
  await waitFor(() => $(".bill-discount-msg[data-tone='ok']"));
  assert.match($(".bill-discount-msg").textContent, /billing\.discountFlow\.applied R\$\s10,00 billing\.discountflow\.reasons\.courtesy/);
});

test("motivo obrigatorio; com Outro, a nota de 3 a 60", async (t) => {
  const { calls, props } = setup();
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  await fill("10", null);
  await click($("#bil-disc-go"));
  assert.match($(".bill-discount-msg[data-tone='danger']").textContent, /problem\.reason/);
  await click(chip(3));
  assert.match($("#bil-disc-note").placeholder, /noteRequired/);
  await input($("#bil-disc-note"), "ok");
  await click($("#bil-disc-go"));
  assert.match($(".bill-discount-msg[data-tone='danger']").textContent, /problem\.noteShort/);
  assert.equal(calls.discount.length, 0, "mandou sem motivo valido");
  await input($("#bil-disc-note"), "Aniversario");
  await click($("#bil-disc-go"));
  assert.deepEqual(calls.discount[0].body, { discountCents: 1000, reason: "OUTRO", note: "Aniversario" });
});

test("R$ 55: Pedir ao gerente; a caixa mostra o que e aprovado; o comprovante vai no PATCH", async (t) => {
  const { calls, props } = setup();
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  await fill("55", 0);
  assert.match($("#bil-disc-go").textContent, /billing\.discountFlow\.askManager R\$\s55,00/);
  await click($("#bil-disc-go"));
  assert.equal(calls.discount.length, 0, "mandou antes do gerente");
  await waitFor(() => $("#bil-mgr-code"), "a caixa do gerente nao abriu");
  assert.match($(".mab-what").textContent, /^billing\.discountFlow\.what R\$\s55,00 billing\.discountflow\.reasons\.courtesy$/);
  assert.match($(".mab .mab-msg").textContent, /billing\.discountFlow\.why\.high R\$\s50,00/);
  await input($("#bil-mgr-code"), "000000");
  await click($("#bil-mgr-ok"));
  await waitFor(() => $(".mab .mab-msg[data-tone='danger']")?.textContent.includes("managerApproval.errCode"), "o codigo errado nao avisou");
  await input($("#bil-mgr-code"), "482913");
  await click($("#bil-mgr-ok"));
  await waitFor(() => calls.discount.length === 1, "o desconto aprovado nao saiu");
  assert.deepEqual(calls.approvals[1], { approverId: "g1", code: "482913", action: "bill.discount.high", amountCents: 5500 });
  assert.deepEqual(calls.discount[0].body, { discountCents: 5500, reason: "CORTESIA", approvalToken: "tk-2" });
  await waitFor(() => $(".bill-discount-msg[data-tone='ok']"));
  assert.match($(".bill-discount-msg").textContent, /appliedBy R\$\s55,00 .* Marcos/);
  assert.ok(!$(".mab"), "a caixa do gerente ficou aberta depois de aplicar");
});

test("acima do limite da filial (abaixo de R$ 50): o porque e o limite", async (t) => {
  const { props } = setup({ rules: { ...RULES, limitPct: 12.5 }, });
  const ui = await mount(BillAdjustmentsPanel, { ...props, bill: bill({ subtotalCents: 20000 }) });
  t.after(() => ui.unmount());
  // 12,5% de R$ 200,00 = R$ 25,00; R$ 30,00 passa.
  assert.match($(".bill-discount-help").textContent, /alonePct R\$\s25,00 12,5/);
  await fill("30", 1);
  await click($("#bil-disc-go"));
  await waitFor(() => $("#bil-mgr-code"));
  assert.match($(".mab .mab-msg").textContent, /why\.limit 12,5/);
});

test("o servidor pede o gerente (APPROVAL_REQUIRED): a caixa abre no lugar e repete a MESMA chave com o comprovante", async (t) => {
  const { calls, props } = setup({
    rules: { approvalCents: null, limitPct: null, allowDiscounts: true, approval: true },
    answers: [refusal(403, { code: "APPROVAL_REQUIRED", reason: "OVER_BRANCH_LIMIT", limitPercent: 20, discountPercent: 77 })],
  });
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  await fill("40", 2);
  await click($("#bil-disc-go"));
  await waitFor(() => $("#bil-mgr-code"), "a recusa do servidor nao abriu o gerente");
  assert.match($(".mab .mab-msg").textContent, /why\.limit/);
  await input($("#bil-mgr-code"), "482913");
  await click($("#bil-mgr-ok"));
  await waitFor(() => calls.discount.length === 2);
  assert.equal(calls.discount[1].key, calls.discount[0].key, "a volta do gerente trocou a chave do comando");
  assert.deepEqual(calls.discount[1].body, { discountCents: 4000, reason: "CLIENTE_FREQUENTE", approvalToken: "tk-1" });
});

test("aprovacao vencida (APPROVAL_INVALID): avisa e pede o gerente de novo", async (t) => {
  const { calls, props } = setup({ answers: [refusal(403, { code: "APPROVAL_INVALID" })] });
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  await fill("55", 0);
  await click($("#bil-disc-go"));
  await waitFor(() => $("#bil-mgr-code"));
  await input($("#bil-mgr-code"), "482913");
  await click($("#bil-mgr-ok"));
  await waitFor(() => $(".bill-discount-msg[data-tone='danger']"));
  assert.match($(".bill-discount-msg").textContent, /approvalExpired/);
  assert.ok($(".mab"), "a caixa do gerente nao voltou");
  assert.equal(calls.discount.length, 1);
});

test("recusa com codigo: a frase do mapa compartilhado, no lugar e sem toast", async (t) => {
  const { props } = setup({ answers: [refusal(400, { code: "DISCOUNT_OVER_ITEMS" })] });
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  await fill("10", 0);
  await click($("#bil-disc-go"));
  await waitFor(() => $(".bill-discount-msg[data-tone='danger']"));
  assert.equal($(".bill-discount-msg").getAttribute("role"), "alert");
  assert.match($(".bill-discount-msg").textContent, /billing\.discountFlow\.refused\.overItems/);
});

test("nenhum gerente com o app: diz isso e aponta onde cadastrar; Esc fecha so a caixa", async (t) => {
  const { calls, props } = setup({ approvers: [] });
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  await fill("55", 0);
  await click($("#bil-disc-go"));
  await waitFor(() => $(".mab-none"), "a lista vazia nao avisou");
  assert.match($(".mab-none").textContent, /noneFound managerApproval\.noneWhere/);
  assert.ok(!$("#bil-mgr-code"), "campo do codigo sem gerente");
  assert.ok(!$(".mab [role='radiogroup']"), "seletor vazio");
  await act(async () => {
    document.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  });
  await waitFor(() => !$(".mab"), "o Esc nao fechou a caixa do gerente");
  assert.equal($("#bil-disc-in").value, "55", "o Esc apagou o que o caixa digitou");
  assert.equal(calls.approvals.length, 0);
});

test("o gerente logado (bill.discount.high) aplica direto: o proprio step-up, como antes", async (t) => {
  const { calls, props } = setup({ canHigh: true });
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  assert.ok(!$(".bill-discount-help"), "o teto do caixa apareceu para o gerente");
  await fill("80", 0);
  assert.match($("#bil-disc-go").textContent, /billing\.adjustments\.apply/);
  await click($("#bil-disc-go"));
  assert.equal(calls.approvers, 0);
  assert.deepEqual(calls.discount[0].body, { discountCents: 8000, reason: "CORTESIA" });
});

test("a loja desligou o desconto: diz no lugar e trava o formulario", async (t) => {
  const { props } = setup({ rules: { ...RULES, allowDiscounts: false } });
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  assert.match($(".bill-discount-help").textContent, /billing\.discountFlow\.off/);
  assert.ok($("#bil-disc-in").disabled);
  assert.ok($("#bil-disc-go").disabled);
});

test("setas andam nos motivos (um grupo de opcoes, uma parada de Tab)", async (t) => {
  const { props } = setup();
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  const group = $(".bill-discount-reasons");
  assert.equal(group.getAttribute("role"), "radiogroup");
  assert.deepEqual([...group.querySelectorAll("[role='radio']")].map((radio) => radio.tabIndex), [0, -1, -1, -1]);
  chip(0).focus();
  await act(async () => {
    chip(0).dispatchEvent(new window.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
  });
  assert.equal(chip(1).getAttribute("aria-checked"), "true");
  assert.ok(document.activeElement === chip(1), "o foco nao andou");
});

test("aprovacoes travadas (429): a caixa diz os minutos no lugar, sem toast", async (t) => {
  const { props } = setup({ approve: () => { throw refusal(429, { statusCode: 429, code: "APPROVALS_TEMPORARILY_LOCKED", retryAfterSeconds: 600 }); } });
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  await fill("55", 0);
  await click($("#bil-disc-go"));
  await waitFor(() => $("#bil-mgr-code"));
  await input($("#bil-mgr-code"), "482913");
  await click($("#bil-mgr-ok"));
  await waitFor(() => $(".mab .mab-msg[data-tone='danger']"));
  assert.match($(".mab .mab-msg[data-tone='danger']").textContent, /managerApproval\.errLockedFor Marcos 10/);
});

test("o servidor diz NO_DISCOUNT_PERMISSION: a frase de quem da desconto, nunca o teclado do gerente", async (t) => {
  const { calls, props } = setup({ answers: [refusal(403, { code: "APPROVAL_REQUIRED", reason: "NO_DISCOUNT_PERMISSION" })] });
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  await fill("10", 0);
  await click($("#bil-disc-go"));
  await waitFor(() => $(".bill-discount-msg[data-tone='danger']"));
  assert.match($(".bill-discount-msg").textContent, /billing\.discountFlow\.noPerm/);
  assert.ok(!$(".mab"), "abriu a caixa do gerente");
  assert.equal(calls.approvers, 0);
});

test("codigo ja usado (MFA_CODE_ALREADY_USED): frase propria, campo limpo, o mesmo gerente escolhido", async (t) => {
  const { calls, props } = setup({
    approvers: [{ id: "g1", name: "Marcos", role: "Gerente" }, { id: "g2", name: "Luiz", role: "Dono" }],
    approve: (body, n) => {
      if (n === 1) throw refusal(401, { code: "MFA_CODE_ALREADY_USED" });
      return { approvalToken: "tk-ok", action: body.action, maxAmountCents: body.amountCents, expiresAt: new Date(Date.now() + 300_000).toISOString(), approver: { id: body.approverId, name: "Luiz" } };
    },
  });
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  await fill("55", 0);
  await click($("#bil-disc-go"));
  await waitFor(() => $("#bil-mgr-code"));
  await click(document.querySelectorAll(".mab-chip")[1]);
  await input($("#bil-mgr-code"), "482913");
  await click($("#bil-mgr-ok"));
  await waitFor(() => $(".mab .mab-msg[data-tone='danger']"));
  assert.match($(".mab .mab-msg[data-tone='danger']").textContent, /managerApproval\.errUsed/);
  assert.doesNotMatch($(".mab .mab-msg[data-tone='danger']").textContent, /errCode/);
  assert.equal($("#bil-mgr-code").value, "", "o campo nao limpou");
  assert.equal(document.querySelectorAll(".mab-chip")[1].getAttribute("aria-checked"), "true", "trocou o gerente escolhido");
  await input($("#bil-mgr-code"), "551204");
  await click($("#bil-mgr-ok"));
  await waitFor(() => calls.discount.length === 1);
  assert.equal(calls.approvals[1].approverId, "g2");
});

test("409 APPROVAL_IN_PROGRESS uma vez: repete sozinho depois de 1 s e aprova sem o caixa ver erro", async (t) => {
  const { calls, props } = setup({
    approve: (body, n) => {
      if (n === 1) throw refusal(409, { statusCode: 409, code: "APPROVAL_IN_PROGRESS", retryAfterSeconds: 1 });
      return { approvalToken: "tk-ok", action: body.action, maxAmountCents: body.amountCents, expiresAt: new Date(Date.now() + 300_000).toISOString(), approver: { id: body.approverId, name: "Marcos" } };
    },
  });
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  await fill("55", 0);
  await click($("#bil-disc-go"));
  await waitFor(() => $("#bil-mgr-code"));
  await input($("#bil-mgr-code"), "482913");
  await click($("#bil-mgr-ok"));
  await waitFor(() => calls.approvals.length === 1);
  assert.ok($(".mab")?.hasAttribute("data-busy"), "a caixa saiu do confirmando");
  assert.ok(!$(".mab .mab-msg[data-tone='danger']"), "o caixa viu o erro da 1a tentativa");
  await act(async () => new Promise((done) => setTimeout(done, 1200)));
  await waitFor(() => calls.discount.length === 1, "nao repetiu");
  assert.equal(calls.approvals.length, 2);
  assert.equal(calls.approvals[1].code, "482913", "a repeticao trocou o codigo");
});

test("409 APPROVAL_IN_PROGRESS duas vezes: a frase no lugar, o codigo fica, o confirmar volta; no maximo 2 chamadas", async (t) => {
  const { calls, props } = setup({
    approvers: [{ id: "g1", name: "Marcos", role: "Gerente" }, { id: "g2", name: "Luiz", role: "Dono" }],
    approve: () => {
      throw refusal(409, { statusCode: 409, code: "APPROVAL_IN_PROGRESS", retryAfterSeconds: 1 });
    },
  });
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  await fill("55", 0);
  await click($("#bil-disc-go"));
  await waitFor(() => $("#bil-mgr-code"));
  await click(document.querySelectorAll(".mab-chip")[1]);
  await input($("#bil-mgr-code"), "482913");
  await click($("#bil-mgr-ok"));
  await act(async () => new Promise((done) => setTimeout(done, 1200)));
  await waitFor(() => $(".mab .mab-msg[data-tone='danger']"), "a frase nao apareceu");
  assert.match($(".mab .mab-msg[data-tone='danger']").textContent, /managerApproval\.errBusy/);
  assert.equal(calls.approvals.length, 2, "mais de uma repeticao automatica");
  assert.equal($("#bil-mgr-code").value, "482913", "o codigo digitado sumiu");
  assert.ok($("#bil-mgr-ok").getAttribute("aria-disabled") !== "true", "o confirmar nao voltou");
  assert.equal(document.querySelectorAll(".mab-chip")[1].getAttribute("aria-checked"), "true", "trocou o gerente");
});

test("codigo errado (401) nunca se repete sozinho", async (t) => {
  const { calls, props } = setup();
  const ui = await mount(BillAdjustmentsPanel, props);
  t.after(() => ui.unmount());
  await fill("55", 0);
  await click($("#bil-disc-go"));
  await waitFor(() => $("#bil-mgr-code"));
  await input($("#bil-mgr-code"), "000000");
  await click($("#bil-mgr-ok"));
  await waitFor(() => $(".mab .mab-msg[data-tone='danger']"));
  await new Promise((done) => setTimeout(done, 1300));
  assert.equal(calls.approvals.length, 1);
});
