import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  act,
  click,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

/*
 * CONFERENCIA CEGA DO FECHAMENTO DE CAIXA, MONTADA (auditoria de testes, item
 * 12, fase 2). Substitui `cash-blind-count-contract.test.mjs`, que recortava o
 * `CloseCashDialog` do fonte e conferia a ordem de `{revealed && (` e
 * `readOnly={revealed}`.
 *
 * A regra: o esperado da gaveta e a diferenca so aparecem DEPOIS que o contado
 * foi confirmado, e dali em diante o contado nao muda. Antes, o esperado ficava
 * acima do campo e a diferenca caia a zero conforme se digitava — uma contagem
 * que "batia" nao provava nada.
 */
// O lock de rolagem do dialogo le a calha do documento.
globalThis.getComputedStyle ??= window.getComputedStyle.bind(window);

const translate = (key, options) =>
  options ? `${key} ${Object.values(options).join(" ")}` : key;
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: translate } },
});
formatting.configureFormatting({ locale: "en-US", currency: "USD", timeZone: "UTC" });

const { CloseCashDialog } = loadComponent("components/cash/CashDialogs.tsx", {
  "react-i18next": { useTranslation: () => ({ t: translate }) },
  "../../ui/formatters": formatting,
});

const EXPECTED = "$873.45";
const summary = (pendingBillsCount = 0) => ({
  cash: { expectedCashCents: 87345 },
  payments: Object.fromEntries(
    ["CASH", "CREDIT_MACHINE", "DEBIT_MACHINE", "PIX_EXTERNAL", "VOUCHER"].map((m) => [
      m,
      { amountCents: 0 },
    ]),
  ),
  totals: {
    pendingBillsCount,
    paymentRequestedBillsCount: pendingBillsCount,
    partiallyPaidBillsCount: 0,
    paidUnclosedBillsCount: 0,
    openSessionsCount: 0,
  },
});

async function dialog({ pending = 0 } = {}) {
  const saved = [];
  const ui = await mount(CloseCashDialog, {
    summary: summary(pending),
    saving: false,
    onSave: async (payload) => {
      saved.push(payload);
      return true;
    },
    onClose() {},
  });
  const form = () => document.body.querySelector(".cash-close-form");
  const button = (key) =>
    [...form().querySelectorAll("button")].find((b) =>
      b.textContent.includes(`cash.dialogs.close.${key}`),
    );
  return {
    ui,
    saved,
    form,
    counted: () => form().querySelector('input[aria-describedby="cash-close-count-hint"]'),
    confirmCount: () => button("confirmCount"),
    closeButton: () => form().querySelector('footer button[type="submit"]'),
    text: () => form().textContent,
  };
}

test("o esperado da gaveta nao aparece enquanto se conta, nem a diferenca", async (t) => {
  const d = await dialog();
  t.after(() => d.ui.unmount());
  assert.equal(d.text().includes(EXPECTED), false, "esperado escondido antes de confirmar");
  assert.equal(d.text().includes("cash.dialogs.close.expectedCash"), false);
  assert.equal(d.confirmCount().disabled, true, "sem valor valido nao ha o que confirmar");
  await input(d.counted(), "873.45");
  assert.equal(d.text().includes(EXPECTED), false, "digitar o valor certo nao revela nada");
  assert.equal(d.closeButton().disabled, true, "fechar so depois da contagem confirmada");
});

test("confirmar revela esperado e diferenca, e trava o contado", async (t) => {
  const d = await dialog();
  t.after(() => d.ui.unmount());
  await input(d.counted(), "850.00");
  await click(d.confirmCount());
  assert.ok(d.text().includes(EXPECTED), "esperado aparece depois de confirmar");
  assert.ok(d.form().querySelector(".cash-close-locked"));
  assert.equal(d.counted().readOnly, true, "o contado nao muda depois de revelar");
  assert.equal(Boolean(d.confirmCount()), false);
  assert.equal(d.closeButton().disabled, false);
});

test("Enter no contado antes de revelar confirma a contagem, nao fecha o caixa", async (t) => {
  const d = await dialog();
  t.after(() => d.ui.unmount());
  await input(d.counted(), "873.45");
  const submit = new window.Event("submit", { bubbles: true, cancelable: true });
  await act(async () => {
    d.form().dispatchEvent(submit);
  });
  assert.deepEqual(d.saved, []);
  assert.ok(d.text().includes(EXPECTED), "o Enter revelou");
  assert.equal(d.counted().readOnly, true);
});

test("conta pendente segura o fechamento mesmo com a contagem confirmada", async (t) => {
  const d = await dialog({ pending: 1 });
  t.after(() => d.ui.unmount());
  await input(d.counted(), "873.45");
  await click(d.confirmCount());
  assert.equal(d.closeButton().disabled, true);
});

test("o estilo cego existe na folha e o botao de confirmar tem alvo de toque", () => {
  const styles = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  assert.match(styles, /\.cash-difference-preview\.is-blind \{/);
  assert.match(styles, /\.cash-difference-preview\.is-blind button \{[^}]*min-height: 44px/);
});
