import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * A VISAO GERAL EXPLICA O TOTAL QUE MOSTRA.
 *
 * `totals.grossPaymentsCents` e a soma de todos os metodos menos PENDING; a
 * lista logo abaixo era de 7 metodos fixos, e "Faturamento R$ X" nao fechava
 * com as linhas. A lista agora e o enum inteiro menos PENDING — e este
 * contrato prende as tres pontas: o enum do Prisma, o tipo do painel e a
 * lista da tela.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const schema = read("../../../../services/api/prisma/schema.prisma");
const api = read("./api.ts");
const overview = read("../features/overview/OverviewSection.tsx");
const ptBR = read("../i18n/locales/pt-BR.ts");
const enUS = read("../i18n/locales/en-US.ts");

function prismaEnum(name) {
  const block = schema.match(new RegExp(`enum ${name} \\{([\\s\\S]*?)\\n\\}`));
  assert.ok(block, `enum ${name}`);
  return block[1]
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^[A-Z_]+$/.test(line));
}

function webUnion() {
  const block = api.match(/export type PaymentMethod =([\s\S]*?);\n/);
  assert.ok(block, "PaymentMethod union");
  return [...block[1].matchAll(/\|\s*"([A-Z_]+)"/g)].map((m) => m[1]);
}

function overviewList() {
  const block = overview.match(/const OVERVIEW_PAYMENT_METHODS[\s\S]*?= \[([\s\S]*?)\n\];/);
  assert.ok(block, "OVERVIEW_PAYMENT_METHODS");
  return [...block[1].matchAll(/\["([A-Z_]+)", "([a-zA-Z.]+)"\]/g)].map((m) => ({
    method: m[1],
    key: m[2],
  }));
}

test("o tipo do painel conhece exatamente os metodos do enum do servidor", () => {
  assert.deepEqual([...webUnion()].sort(), [...prismaEnum("PaymentMethod")].sort());
});

test("a visao geral lista todo metodo do enum menos PENDING, sem lista fixa", () => {
  const listed = overviewList().map((row) => row.method);
  const expected = prismaEnum("PaymentMethod").filter((m) => m !== "PENDING");
  assert.deepEqual([...listed].sort(), [...expected].sort());
  assert.doesNotMatch(
    overview,
    /\["CASH", t\("overview\.payments\.cash"\)\]/,
    "a lista fixa de 7 metodos nao pode voltar",
  );
  assert.match(overview, /OVERVIEW_PAYMENT_METHODS\.map\(\(\[key, labelKey\]\)/);
});

test("cada linha da visao geral tem rotulo nos dois catalogos", () => {
  for (const { key } of overviewList()) {
    const leaf = key.replace("overview.payments.", "");
    for (const [name, source] of [["pt-BR", ptBR], ["en-US", enUS]]) {
      const block = source.slice(source.indexOf("\n    payments: {\n      cash:"));
      assert.match(block.slice(0, 900), new RegExp(`\\n      ${leaf}: "`), `${name} ${key}`);
    }
  }
});

test("os quatro mapas exaustivos do painel ganharam o pre-pago do marketplace", () => {
  for (const [file, ns] of [
    ["../components/cash/cash.utils.ts", "cash.paymentMethod"],
    ["../components/billing/billing.utils.ts", "billing.paymentMethod"],
    ["../components/documents/documents.utils.ts", "documents.payment"],
    ["./../ui/status.ts", "ui.status.paymentMethod"],
  ]) {
    const source = read(file);
    assert.match(source, new RegExp(`CHANNEL_PREPAID: ['"]${ns.replace(".", "\\.")}\\.channelPrepaid['"]`), file);
    for (const [name, locale] of [["pt-BR", ptBR], ["en-US", enUS]]) {
      assert.ok(locale.includes("channelPrepaid:"), `${name} channelPrepaid`);
    }
  }
});
