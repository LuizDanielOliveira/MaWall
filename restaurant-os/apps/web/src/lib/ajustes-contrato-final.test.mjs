import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { ApiError } from "./api-error.ts";
import { operatorErrorMessage } from "./operator-error.ts";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * O CONTRATO FINAL DO #527 (38e77a8e, 11/11/2026) NA TELA.
 * - trava das aprovacoes: 429 APPROVALS_TEMPORARILY_LOCKED com os minutos;
 * - SERVICE_TABLE_ONLY com frase propria;
 * - juntar mesas com servico diferente: a frase do servidor no lugar;
 * - DISCOUNT_OVER_ITEMS em todo caminho que tira item: a frase do servidor
 *   ("Diminua o desconto...") e nao o erro generico;
 * - a Conta e os Ajustes decidem o gerente pela MESMA funcao.
 */
// Arvore CRLF (checkout do Windows com `* text=auto`): o texto e lido em LF.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const codes = loadComponent("components/manager-approval/approval-codes.ts");
const rule = loadComponent("components/manager-approval/discount-rule.ts");
const conta = loadComponent("components/billing/bill-discount.ts", { "../../lib/api": {} });

test("aprovacao travada (429 APPROVALS_TEMPORARILY_LOCKED): a caixa diz os minutos", () => {
  const error = { status: 429, payload: { statusCode: 429, code: "APPROVALS_TEMPORARILY_LOCKED", message: "x", retryAfterSeconds: 540 } };
  assert.deepEqual({ ...codes.approvalError(error, "Marcos") }, { key: "errLockedFor", name: "Marcos", minutes: 9 });
  assert.deepEqual({ ...codes.approvalError({ status: 429, payload: { code: "APPROVALS_TEMPORARILY_LOCKED" } }, "Marcos") }, { key: "errLocked" });
});

test("SERVICE_TABLE_ONLY: recusa de servico com frase propria nos dois lados", () => {
  assert.deepEqual([...codes.adjustRefusalOf("SERVICE_TABLE_ONLY")], ["service", "serviceTableOnly"]);
  for (const part of ["pt-BR.novoPedido", "en-US.novoPedido", "pt-BR.billing", "en-US.billing"]) {
    assert.match(read(`../i18n/locales/parts/${part}.ts`), /serviceTableOnly: "/, part);
  }
});

test("a Conta e os Ajustes decidem o gerente pela MESMA regra", () => {
  const rules = { approvalCents: 5000, limitPct: 12.5, allowDiscounts: true, approval: true };
  // 12,5% de R$ 200,00 = R$ 25,00: fronteira exata e o centavo acima.
  assert.equal(conta.managerWhy(2500, 20000, rules, true), null);
  assert.equal(conta.managerWhy(2501, 20000, rules, true), "limit");
  assert.equal(rule.discountNeedsApproval(2501, 20000, { discount: true }, { approvalCents: 5000, limitPct: 12.5 }), true);
  assert.equal(conta.managerWhy(5000, 100000, rules, true), "high");
  assert.equal(conta.managerWhy(100, 100000, rules, false), "deny");
  const ajustes = read("../features/novo-pedido/model/adjust.ts");
  assert.match(ajustes, /from "..\/..\/..\/components\/manager-approval\/discount-rule"/);
  assert.match(read("../components/billing/bill-discount.ts"), /discountNeedsApproval\(cents, base/);
});

test("DISCOUNT_OVER_ITEMS ao tirar item: a frase do servidor, nunca o erro generico", () => {
  const phrase = "O desconto ficaria maior que os itens. Diminua o desconto no caixa antes de tirar o item.";
  const error = new ApiError(phrase, 400, { statusCode: 400, code: "DISCOUNT_OVER_ITEMS", message: phrase });
  assert.equal(operatorErrorMessage(error, (key) => key, "GENERICO"), phrase);
  // Editar o pedido e cancelar pelo Pedidos: as duas telas dizem pelo tradutor de operacao, no lugar.
  const edit = read("../components/orders/EditOrderModal.tsx");
  assert.match(edit, /operatorErrorMessage\(/);
  const utils = read("../components/orders/orders.utils.ts");
  assert.match(utils, /return operatorErrorMessage\(error, t, t\("orders\.errors\.update"\)\)/);
});

test("juntar mesas com servico diferente (409 MERGE_SERVICE_MISMATCH): a frase do servidor no lugar, sem toast", () => {
  const salon = read("../components/floor-map/SalonView.tsx");
  assert.match(salon, /mergeMutation\.error,/);
  assert.match(salon, /role=\{operationError \? "alert" : "status"\}[\s\S]{0,120}operationError instanceof Error\s*\? operationError\.message/);
  const merge = salon.slice(salon.indexOf("const mergeMutation = useMutation"), salon.indexOf("const cancelSessionMutation"));
  assert.doesNotMatch(merge, /toast/);
  const phrase = "As duas mesas estão com serviço diferente. Iguale o serviço nas duas contas antes de juntar.";
  assert.ok(phrase.length <= 110, "a frase cabe em 2 linhas a 360 px");
});

test("trava DIARIA (lock DAILY): a frase de destravar entrando na conta, sem minutos", () => {
  const error = { status: 429, payload: { code: "APPROVALS_TEMPORARILY_LOCKED", lock: "DAILY", retryAfterSeconds: 86000 } };
  assert.deepEqual({ ...codes.approvalError(error, "Marcos") }, { key: "errLockedDaily", name: "Marcos" });
  const pair = { status: 429, payload: { code: "APPROVALS_TEMPORARILY_LOCKED", lock: "PAIR", retryAfterSeconds: 300 } };
  assert.equal(codes.approvalError(pair, "Marcos").key, "errLockedFor");
  assert.equal(codes.approvalError({ status: 403, payload: { code: "MFA_ENROLLMENT_REQUIRED" } }, "Eu").key, "errNoMfaSelf");
});

test("o step-up proprio vale 300 s (com margem) so para quem confirmou", () => {
  const self = loadComponent("features/novo-pedido/model/self-step-up.ts");
  self.forgetSelfStepUp();
  assert.equal(self.reuseSelfStepUp("u1", "Dono", 500, 1_000), null);
  const first = self.markSelfStepUp("u1", "Dono", 500, 1_000);
  assert.equal(first.token, "");
  assert.equal(self.reuseSelfStepUp("u1", "Dono", 9_000, 1_000 + 279_000).upToCents, 9_000);
  assert.equal(self.reuseSelfStepUp("u1", "Dono", 9_000, 1_000 + 280_000), null, "passou dos 300 s (menos a margem)");
  assert.equal(self.reuseSelfStepUp("u2", "Outro", 500, 2_000), null, "outro usuario");
});

test("um codigo novo do proprio logado renova os ajustes que ele ja tinha confirmado (a taxa nao pede de novo)", () => {
  const self = loadComponent("features/novo-pedido/model/self-step-up.ts");
  const adj = loadComponent("features/novo-pedido/model/adjust.ts", { "./self-step-up": self });
  self.forgetSelfStepUp();
  const fee = self.markSelfStepUp("u1", "Dono", 0, 1_000);
  assert.ok(adj.approvalLive(fee, 2_000));
  // 5 min depois o comprovante da taxa venceu...
  assert.ok(!adj.approvalLive(fee, 1_000 + 300_000));
  // ...ate o dono digitar o codigo de novo (para o desconto): a taxa volta a valer.
  self.markSelfStepUp("u1", "Dono", 5600, 1_000 + 300_000);
  assert.ok(adj.approvalLive(fee, 1_000 + 301_000));
  // O comprovante de OUTRA pessoa nao entra nessa regra.
  assert.ok(!adj.approvalLive({ token: "tk", byId: "g1", byName: "M", upToCents: 0, at: 1_000, expiresAt: 1_000 + 300_000 }, 1_000 + 301_000));
});

test("F3: no caminho do PROPRIO a trava e a do acesso dele e o 429 e o teto por minuto; no do gerente, as aprovacoes", () => {
  const wrong = { status: 401, payload: { code: "MFA_FACTOR_INVALID" } };
  const locked = { status: 401, payload: { statusCode: 401, code: "ACCOUNT_TEMPORARILY_LOCKED", retryAfterSeconds: 840 } };
  const throttle = { status: 429, payload: { statusCode: 429, message: "ThrottlerException: Too Many Requests" } };
  assert.equal(codes.approvalError(wrong, "Eu", "errLacks", true).key, "errCodeSelf");
  assert.deepEqual({ ...codes.approvalError(locked, "Eu", "errLacks", true) }, { key: "errSelfLockedFor", name: "Eu", minutes: 14 });
  assert.equal(codes.approvalError(throttle, "Eu", "errLacks", true).key, "errSelfThrottle");
  // O gerente (rota de aprovacao): as frases de sempre.
  assert.equal(codes.approvalError(wrong, "Marcos").key, "errCode");
  assert.equal(codes.approvalError(throttle, "Marcos").key, "errLocked");
  const pair = { status: 429, payload: { code: "APPROVALS_TEMPORARILY_LOCKED", lock: "PAIR", retryAfterSeconds: 600 } };
  assert.deepEqual({ ...codes.approvalError(pair, "Marcos") }, { key: "errLockedFor", name: "Marcos", minutes: 10 });
  for (const part of ["pt-BR", "en-US"]) {
    const text = read(`../i18n/locales/parts/${part}.managerApproval.ts`);
    assert.match(text, /errSelfLockedFor: "[^"]{10,110}"/, part);
    assert.match(text, /errSelfThrottle: "[^"]{10,110}"/, part);
  }
});
