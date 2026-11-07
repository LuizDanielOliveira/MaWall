import assert from "node:assert/strict";
import test from "node:test";
import pt from "../i18n/locales/pt-BR.ts";
import { loadComponent, mount } from "./test-support/component-harness.mjs";

const t = (key, options = {}) =>
  String(
    key.split(".").reduce((part, segment) => part?.[segment], pt) ?? key,
  ).replace(/\{\{(\w+)\}\}/g, (_, field) => String(options[field] ?? ""));
const { TicketDocument } = loadComponent(
  "components/documents/TicketDocument.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t }) },
    "./documents.utils": {
      formatDateTime: (value) => value,
      formatTime: (value) => value,
      formatMoney: (value) => String(value),
    },
  },
);
const { OrderReceiptDocument } = loadComponent("components/documents/OrderReceiptDocument.tsx", {
  "react-i18next": { useTranslation: () => ({ t }) },
  "./documents.utils": { formatDateTime: (value) => value, formatTime: (value) => value, formatMoney: (value) => String(value) },
});
const envelope = (overrides = {}) => ({
  branch: { timezone: "America/Sao_Paulo" },
  data: {
    ticketCode: "T-02",
    station: "Bar principal",
    table: "Mesa 4",
    orderCode: "P-53",
    attendant: "Ana",
    sentAt: "2026-10-17T12:30:00Z",
    itemCount: 1,
    items: [
      {
        quantity: 1,
        name: "Suco",
        modifiers: [{ group: "Gelo", name: "Sem gelo" }],
        notes: "Sem açúcar",
      },
    ],
    ...overrides,
  },
});

test("real ticket shows recorded author, origin, tab, customer and distinct order/item notes", async (context) => {
  const ui = await mount(TicketDocument, {
    envelope: envelope({
      origin: "INTERNAL",
      channelType: "DINE_IN",
      billCode: "C-74",
      customerName: "Maria",
      orderNotes: "Entregar juntos <script>alert(1)</script>",
    }),
  });
  context.after(() => ui.unmount());
  for (const text of [
    "Registrado por",
    "Ana",
    // O texto da termica (06/11/2026): "Equipe da loja".
    "Equipe da loja",
    "Salão",
    "C-74",
    "Maria",
    "Bar principal",
    "P-53",
    "Sem gelo",
    "Sem açúcar",
    "Entregar juntos",
  ])
    assert.ok(ui.element.textContent.includes(text), text);
  assert.equal(ui.element.querySelector("script"), null);
  assert.equal(
    ui.element.textContent.includes("Garçom"),
    false,
    "INTERNAL is not proof that a waiter authored the order",
  );
});

test("legacy document without provenance still renders without invented origin or empty metadata", async (context) => {
  const ui = await mount(TicketDocument, {
    envelope: envelope({ attendant: null }),
  });
  context.after(() => ui.unmount());
  assert.match(ui.element.textContent, /Mesa 4/);
  for (const text of [
    "Registrado por",
    "Origem",
    "Atendimento",
    "Observações do pedido",
  ])
    assert.equal(ui.element.textContent.includes(text), false, text);
});

test("manual service receipt maps its author and cashier destination without inventing a kitchen station", async (context) => {
  const document = envelope({ table: null, receiptCode: "CXP-53", registeredBy: "Bruno", origin: "INTERNAL", channelType: "COUNTER", items: [{ quantity: 1, name: "Embalagem adicional", modifiers: [], notes: null }] });
  delete document.data.attendant;
  delete document.data.ticketCode;
  delete document.data.station;
  const ui = await mount(OrderReceiptDocument, { envelope: document });
  context.after(() => ui.unmount());
  // Mesma ordem da termica (06/11/2026): balcao abre com "Balcao" e o codigo
  // do pedido, sem a linha "Sem mesa" que o papel termico nunca teve.
  for (const text of ["CXP-53", "Bruno", "Caixa", "Balcão", "P-53", "Embalagem adicional"]) assert.ok(ui.element.textContent.includes(text), text);
  assert.equal(ui.element.textContent.includes("Sem mesa"), false);
  assert.equal(ui.element.textContent.includes("Cozinha"), false);
});

test("retirada no navegador segue a ordem da termica: para quem, CLIENTE, quando, itens, valores", async (context) => {
  const ui = await mount(TicketDocument, {
    envelope: {
      ...envelope({
        origin: "INTERNAL",
        channelType: "TAKEAWAY",
        table: "#R-95D2E0",
        orderCode: "#R-95D2E0",
        customerName: "eloa",
        customerPhone: "(15) 99812-3344",
        promisedBy: "2026-11-06T23:27:00Z",
        orderNotes: "sem katchup",
        items: [{ quantity: 1, name: "Combo X-Burguer", modifiers: [], notes: null, totalCents: 3790 }],
        charge: {
          kind: "FULL",
          orderItemCount: 1,
          otherTicketItems: 0,
          subtotalCents: 3790,
          extras: [],
          discountCents: 0,
          discountLabel: null,
          totalCents: 3790,
          paidCents: 0,
          dueCents: 3790,
          status: "TO_CHARGE",
          paidLabel: null,
          paidMethods: [],
          method: "UNKNOWN",
          cashTenderedCents: null,
          cashChangeCents: null,
        },
      }),
      issuedAt: "2026-11-06T22:48:00Z",
    },
  });
  context.after(() => ui.unmount());
  const text = ui.element.textContent;
  const order = ["Retirada", "#R-95D2E0", "Cliente", "eloa", "Telefone: (15) 99812-3344", "Pedido feito", "Prazo do cliente", "Praça: Bar principal", "Observações do pedido", "Combo X-Burguer", "Valores e pagamento", "COBRAR 3790", "Impresso em"];
  let cursor = -1;
  for (const piece of order) {
    const at = text.indexOf(piece, cursor + 1);
    assert.ok(at > cursor, `${piece} fora de ordem`);
    cursor = at;
  }
  const name = ui.element.querySelector(".doc-ticket-customer-name");
  assert.equal(name?.textContent, "eloa");
  // Retirada nao vira "Mesa #R-95D2E0".
  assert.equal(text.includes("Mesa"), false);
});
