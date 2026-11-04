import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

const { brandElsewhere, remainingTime } = await import("./brand-elsewhere.ts");

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(SRC, path), "utf8");

test("sem marca ativa nao ha faixa: em Todas as marcas a lista ja mostra tudo", () => {
  assert.equal(
    brandElsewhere({
      activeBrandId: null,
      orders: [{ id: "a", brandId: "x" }],
      disputes: [],
    }),
    null,
  );
});

test("pedido da propria marca nao vira aviso, e o mais antigo das outras vem primeiro", () => {
  const notice = brandElsewhere({
    activeBrandId: "helena",
    orders: [
      { id: "minha", brandId: "helena" },
      { id: "vitorio", brandId: "vitorio" },
      { id: "principal", brandId: null },
    ],
    disputes: [{ disputeId: "d1", brandId: "helena" }],
  });
  assert.equal(notice.order.id, "vitorio");
  assert.equal(notice.orderCount, 2);
  assert.equal(notice.dispute, null);
  assert.equal(notice.disputeCount, 0);
});

test("dentro da loja principal, pedido sem marca e dela; o da marca e de outra", () => {
  const notice = brandElsewhere({
    activeBrandId: "none",
    orders: [
      { id: "principal", brandId: null },
      { id: "vitorio", brandId: "vitorio" },
    ],
    disputes: [],
  });
  assert.equal(notice.order.id, "vitorio");
  assert.equal(notice.orderCount, 1);
});

test("so disputa de outra marca tambem avisa", () => {
  const notice = brandElsewhere({
    activeBrandId: "helena",
    orders: [],
    disputes: [{ disputeId: "d1", brandId: "vitorio" }],
  });
  assert.equal(notice.order, null);
  assert.equal(notice.disputeCount, 1);
});

test("nada em outra marca: a faixa some", () => {
  assert.equal(
    brandElsewhere({
      activeBrandId: "helena",
      orders: [{ id: "minha", brandId: "helena" }],
      disputes: [],
    }),
    null,
  );
});

test("o prazo fala em minutos, depois em segundos, e nunca em zero", () => {
  assert.deepEqual(remainingTime(1_000 + 61_000, 1_000), {
    unit: "minutes",
    value: 2,
  });
  assert.deepEqual(remainingTime(1_000 + 60_000, 1_000), {
    unit: "minutes",
    value: 1,
  });
  assert.deepEqual(remainingTime(1_000 + 500, 1_000), {
    unit: "seconds",
    value: 1,
  });
  assert.deepEqual(remainingTime(1_000, 1_000), { unit: "late", value: 0 });
  assert.equal(remainingTime(null, 1_000), null);
});

test("a faixa aparece em qualquer aba, sai sem perder rascunho e fica fora do pacote inicial", () => {
  const layer = read("lib/BrandLensLayer.tsx");
  assert.match(layer, /<BrandElsewhereStrip token=\{token\} \/>/);
  const strip = read("components/layout/BrandElsewhereStrip.tsx");
  assert.match(strip, /askBrandSwitch\(\(\) => \{/);
  assert.match(strip, /#main-content > \.app-topbar/);
  // A faixa e pendurada: nao pode empurrar a tela sem rolagem.
  assert.match(
    read("components/layout/brand-elsewhere.css"),
    /position: absolute;\s+top: calc\(100% \+ 6px\)/,
  );
  // Usa as mesmas chaves de Pedidos, para aceitar aqui atualizar la.
  const center = read("components/orders/OrdersCenter.tsx");
  assert.match(
    center,
    /queryKey: \["channel-orders", "awaiting", "cursor-v1", "oldest", 100\]/,
  );
  assert.match(
    strip,
    /queryKey: \["channel-orders", "awaiting", "cursor-v1", "oldest", 100\]/,
  );
});
