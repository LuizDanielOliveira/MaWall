import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  deferred,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * O CARTAO DO KDS TEM UM GATILHO DE TECLADO PROPRIO, E O BOTAO DE IMPRIMIR
 * CONTINUA FOCAVEL ENQUANTO CARREGA — montados (auditoria de testes, item 12,
 * fase 2, continuacao).
 *
 * `interactive-card-accessibility.test.mjs` procurava no texto do
 * `ProductionTicketCard` o `className="production-ticket-select"`, o
 * `aria-label={t("kds.ticket.openDetails"` e um `event.stopPropagation()`
 * antes do `onSelect(ticket.id)`; e no `PrintButton` o `aria-disabled` e o
 * `aria-busy` sem `disabled`. Aqui os dois componentes reais montam: o
 * gatilho e um botao com nome que seleciona o cartao UMA vez (o clique nao
 * sobe e seleciona de novo); sem `onSelect` nao ha gatilho; e o botao de
 * imprimir, enquanto o documento chega, fica ocupado, nao recebe o segundo
 * toque e continua com o foco (um `disabled` o tiraria, e o foco nao teria
 * para onde voltar quando a previa fechar). As folhas (`:focus-visible`) e os
 * cartoes das reservas seguem no contrato reduzido.
 */
const h = React.createElement;
const translate = (key, values) =>
  values && Object.keys(values).length > 0
    ? `${key}${JSON.stringify(values)}`
    : key;

const { ProductionTicketCard } = loadComponent(
  "components/production/ProductionTicketCard.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: translate }) },
    "../../lib/api": { api: {}, ApiError: class ApiError extends Error {} },
    "../../lib/operator-error": {
      operatorErrorMessage: (_error, _t, fallback) => fallback,
    },
    "../../i18n": { __esModule: true, default: { t: (key) => key } },
    "../../app/use-branch-settings-context": {
      useBranchSettingsContext: () => ({
        settings: { lateOrderThresholdMinutes: 20 },
      }),
    },
    "../../ui/formatters": { formatTime: () => "12:00" },
    "../../ui/use-operational-change-motion": {
      useOperationalChangeMotion: () => undefined,
    },
    "../documents/PrintButton": { PrintButton: () => null },
    "../modifiers/ModifierSummary": { ModifierSummary: () => null },
  },
);

const ticket = {
  id: "tk-1",
  orderId: "order-123456789",
  status: "OPEN",
  createdAt: new Date().toISOString(),
  items: [],
  kitchenStation: { type: "KITCHEN" },
  order: {
    code: "P-12",
    channel: "DINE_IN",
    session: { waiterName: "Ana", table: { number: 5 } },
  },
};

function card(onSelect) {
  return {
    ticket,
    now: Date.now(),
    busy: false,
    recent: false,
    transitioning: false,
    focused: false,
    permissions: { canStart: true, canReady: true, canDeliver: true },
    onAction: async () => {},
    onItemReady: async () => {},
    onSelect,
  };
}

test("o gatilho do cartao do KDS e um botao com nome que seleciona o cartao uma vez so", async () => {
  const selected = [];
  const view = await mount(
    ProductionTicketCard,
    card((id) => selected.push(id)),
  );
  try {
    const trigger = view.element.querySelector(
      "button.production-ticket-select",
    );
    assert.ok(trigger, "sem botao, o teclado nao abre os detalhes");
    assert.match(
      trigger.getAttribute("aria-label") ?? "",
      /^kds\.ticket\.openDetails/,
    );
    await click(trigger);
    assert.deepEqual(
      selected,
      ["tk-1"],
      "o clique do gatilho subiu e selecionou de novo",
    );
    await click(view.element.querySelector("article.production-ticket"));
    assert.deepEqual(
      selected,
      ["tk-1", "tk-1"],
      "o cartao inteiro continua clicavel",
    );
  } finally {
    await view.unmount();
  }
});

test("sem quem selecione, o cartao nao finge ser clicavel", async () => {
  const view = await mount(ProductionTicketCard, card(undefined));
  try {
    assert.ok(view.element.querySelector(".production-ticket-select") == null);
    assert.equal(
      view.element
        .querySelector("article.production-ticket")
        .classList.contains("is-clickable"),
      false,
    );
  } finally {
    await view.unmount();
  }
});

test("o botao de imprimir fica ocupado e com o foco enquanto o documento chega", async () => {
  const loads = [];
  const { PrintButton } = loadComponent(
    "components/documents/PrintButton.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "../../lib/operator-error": {
        operatorErrorMessage: (_error, _t, fallback) => fallback,
      },
      "../../lib/api": { api: { documents: { logPrint: async () => ({}) } } },
      "../../auth/use-auth": { useAuth: () => ({ token: "tok" }) },
      "../../auth/permissions": { usePermissions: () => ({ can: () => true }) },
      "../../lib/thermal-printer": {
        forgetPrinterRoute() {},
        printEscPosBase64: async () => {},
        printerRoleForDocument: () => null,
        thermalPrintingSupported: () => false,
      },
      "./DocumentPreviewModal": {
        DocumentPreviewModal: () => h("div", { "data-preview": "" }, "previa"),
      },
      "../../lib/desktop-bridge": { getDesktopBridge: () => null },
    },
  );
  const view = await mount(PrintButton, {
    label: "Imprimir comanda",
    reference: { type: "order", id: "o-1" },
    load: () => {
      const pending = deferred();
      loads.push(pending);
      return pending.promise;
    },
  });
  try {
    const button = view.element.querySelector("button.doc-print-btn");
    button.focus();
    await click(button);
    assert.equal(loads.length, 1);
    assert.equal(button.getAttribute("aria-busy"), "true");
    assert.equal(button.getAttribute("aria-disabled"), "true");
    assert.equal(
      button.hasAttribute("disabled"),
      false,
      "disabled tira o foco de quem abriu",
    );
    assert.ok(document.activeElement === button, "o foco saiu do botao");
    await click(button);
    assert.equal(loads.length, 1, "o segundo toque carregou de novo");
    await act(async () => {
      loads[0].resolve({
        type: "kitchen-ticket",
        layout: "thermal",
        html: "<p>ok</p>",
      });
    });
    await waitFor(
      () =>
        view.element.querySelector("[data-preview]") ||
        document.querySelector("[data-preview]"),
    );
    assert.equal(button.getAttribute("aria-busy"), "false");
  } finally {
    await view.unmount();
  }
});
