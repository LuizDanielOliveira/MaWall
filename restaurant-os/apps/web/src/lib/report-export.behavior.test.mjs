import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";
import { csvRow } from "./impact-cockpit.js";

registerTsxHooks();
const { flattenReportExport } = await import("../components/reports/report-export.ts");
const options = { currency: "BRL", unknown: "Não informado", yes: "Sim", no: "Não" };

function rowAt(rows, field) {
  const found = rows.filter(row => row[2] === field);
  assert.equal(found.length, 1, `exactly one row for ${field}`);
  return found[0];
}

test("a full export retains every section, array record and original metadata", () => {
  const data = {
    generatedAt: "2026-09-23T23:59:00Z", period: { from: "2026-09-01", to: "2026-09-23" },
    branch: { name: "Design" }, now: { observedAt: "2026-09-23T23:58:59Z", cashRegisterOpen: false },
    overview: { sales: { netSalesCents: 10000 } },
    payments: { totalCents: 9900, reversedCents: 100, methods: [{ method: "CARD_ONLINE", amountCents: 9900, reversedCents: 100 }] },
    products: { products: [{ name: "Água", quantitySold: 2, revenueCents: 1000, costCents: 200 }] },
    categories: { categories: [{ category: "Bebidas", quantitySold: 2 }] },
    cash: { registers: [{ id: "cash-1", differenceCents: -1 }] },
    reconciliation: { allOk: true, checks: [{ key: "refund", ok: true, note: null }] },
    production: { stations: [{ station: "BAR", avgMinutes: null }] },
    inventory: { consumption: [{ name: "Água", quantity: 2, costCents: 200 }] },
    customers: { customers: [{ name: "José", visits: 1 }] },
    reservations: { total: 0, noShowRate: 0 }, tables: { tables: [] },
  };
  const rows = flattenReportExport(data, options);
  for (const section of Object.keys(data).filter(key => !["generatedAt", "period", "branch"].includes(key))) {
    assert.ok(rows.some(row => row[0] === section), `section ${section} is exported`);
  }
  assert.deepEqual(rowAt(rows, "period.from"), ["metadata", "", "period.from", "2026-09-01", "date"]);
  assert.deepEqual(rowAt(rows, "generatedAt"), ["metadata", "", "generatedAt", data.generatedAt, "datetime"]);
  assert.equal(rowAt(rows, "now.observedAt")[3], data.now.observedAt);
  assert.deepEqual(rowAt(rows, "cash.registers[1].differenceCents"), ["cash", "cash.registers[1]", "cash.registers[1].differenceCents", "-0.01", "BRL"]);
  assert.equal(rowAt(rows, "reconciliation.allOk")[3], "Sim");
  assert.equal(rowAt(rows, "now.cashRegisterOpen")[3], "Não");
  assert.equal(rowAt(rows, "production.stations[1].avgMinutes")[3], "Não informado");
  assert.deepEqual(rowAt(rows, "tables.tables").slice(3), ["[]", "list"]);
  assert.equal(rowAt(rows, "payments.methods[1].reversedCents")[3], "1.00");
});

test("minor units convert exactly with negative refunds and no mixed cents/currency", () => {
  const rows = flattenReportExport({ totalCents: 123456789, reversedCents: 1, netCents: -101, zeroCents: 0, count: 17 }, options);
  assert.deepEqual(rowAt(rows, "totalCents").slice(3), ["1234567.89", "BRL"]);
  assert.deepEqual(rowAt(rows, "reversedCents").slice(3), ["0.01", "BRL"]);
  assert.deepEqual(rowAt(rows, "netCents").slice(3), ["-1.01", "BRL"]);
  assert.deepEqual(rowAt(rows, "zeroCents").slice(3), ["0.00", "BRL"]);
  assert.deepEqual(rowAt(rows, "count").slice(3), [17, "number"]);
  assert.equal(rowAt(flattenReportExport({ totalCents: Number.MAX_SAFE_INTEGER }, options), "totalCents")[3], "90071992547409.91");
});

test("missing and invalid money remain unknown rather than becoming zero", () => {
  const rows = flattenReportExport({ missingCents: null, invalidCents: NaN, fractionalCents: 1.5, unsafeCents: Number.MAX_SAFE_INTEGER + 1, unknown: undefined, invalidNumber: Infinity }, options);
  for (const row of rows) assert.equal(row[3], "Não informado");
  assert.equal(rowAt(rows, "missingCents")[4], "BRL");
});

test("nested arrays and duplicate values retain separate record identities", () => {
  const rows = flattenReportExport({ channels: [{ name: "iFood", checks: [{ ok: true }, { ok: false }] }, { name: "iFood", checks: [] }] }, options);
  assert.equal(rowAt(rows, "channels[1].checks[1].ok")[1], "channels[1].checks[1]");
  assert.equal(rowAt(rows, "channels[1].checks[2].ok")[3], "Não");
  assert.equal(rowAt(rows, "channels[2].name")[1], "channels[2]");
  assert.equal(rowAt(rows, "channels[2].checks")[3], "[]");
});

test("deterministic ordering preserves the payload and allows localized field labels", () => {
  const first = { summary: { z: 1, a: { b: 2, a: 3 } }, period: { to: "2026-09-23", from: "2026-09-01" } };
  const second = { period: { from: "2026-09-01", to: "2026-09-23" }, summary: { a: { a: 3, b: 2 }, z: 1 } };
  const before = JSON.stringify(first);
  assert.deepEqual(flattenReportExport(first, options), flattenReportExport(second, options));
  assert.equal(JSON.stringify(first), before);
  const localized = flattenReportExport({ totalCents: 100 }, { ...options, fieldLabel: path => path === "totalCents" ? "Recebido líquido" : path });
  assert.equal(localized[0][2], "Recebido líquido");
});

test("export includes empty objects and null payloads without fabricating timestamps", () => {
  assert.deepEqual(flattenReportExport({}, options), [["summary", "", "report", "{}", "object"]]);
  assert.deepEqual(flattenReportExport(null, options), [["summary", "", "report", "Não informado", "unknown"]]);
  const rows = flattenReportExport({ now: { openBills: 1 } }, options);
  assert.equal(rows.length, 1);
  assert.equal(rows[0][2], "now.openBills");
});

test("CSV serialization retains existing formula protection, quotes and newlines", () => {
  const rows = flattenReportExport({ customers: [{ name: '=HYPERLINK("https://example.test")', note: "first\nsecond; third" }] }, options);
  const serialized = rows.map(csvRow).join("\n");
  assert.ok(serialized.includes("\"'=HYPERLINK(\"\"https://example.test\"\")\""));
  assert.ok(serialized.includes('"first\nsecond; third"'));
});

test("shared objects export at both paths but circular payloads fail explicitly", () => {
  const shared = { amountCents: 100 };
  assert.equal(flattenReportExport({ first: shared, second: shared }, options).length, 2);
  const circular = { name: "circular" };
  circular.self = circular;
  assert.throws(() => flattenReportExport(circular, options), /circular reference/);
});
