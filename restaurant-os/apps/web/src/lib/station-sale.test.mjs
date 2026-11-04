import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { productIsSellable } from "../components/orders/direct-cart.js";
import { stationBlocksSale } from "./station-sale.js";
import { stationOffEffect } from "./station-off-effect.js";

/**
 * Vender, Pedido novo, garcom e mesa leem esta resposta. Cada caso espelha o que
 * `services/api/src/products/sale-availability.ts` faz com o mesmo produto: o que
 * aparece oferecido nao pode ser recusado depois por praca.
 */
const OWN = { type: "SIMPLE", kitchenStationId: "st-1" };
const FALLBACK = { id: "st-9", name: "Cozinha" };

test("praca propria ativa vende", () => {
  assert.equal(
    stationBlocksSale({ ...OWN, kitchenStation: { isActive: true } }),
    false,
  );
});

test("praca propria inativa trava, inclusive na Rua e no servico", () => {
  const product = { ...OWN, kitchenStation: { isActive: false } };
  assert.equal(stationBlocksSale(product), true);
  assert.equal(stationBlocksSale(product, { streetSale: true }), true);
  assert.equal(stationBlocksSale({ ...product, type: "SERVICE" }), true);
});

test("sem praca vende quando o servidor informa a padrao", () => {
  assert.equal(
    stationBlocksSale({
      type: "SIMPLE",
      kitchenStationId: null,
      fallbackStation: FALLBACK,
    }),
    false,
  );
});

test("sem praca e sem nenhuma ativa na filial trava, menos na Rua e no servico", () => {
  const product = {
    type: "SIMPLE",
    kitchenStationId: null,
    fallbackStation: null,
  };
  assert.equal(stationBlocksSale(product), true);
  assert.equal(stationBlocksSale(product, { streetSale: true }), false);
  assert.equal(stationBlocksSale({ ...product, type: "SERVICE" }), false);
});

test("quem nao informou nada nao e escondido: o servidor decide no envio", () => {
  assert.equal(
    stationBlocksSale({ type: "SIMPLE", kitchenStationId: null }),
    false,
  );
});

test("desligar a ultima ligada ou a padrao pede confirmacao; as outras nao", () => {
  const cozinha = { id: "c", isActive: true, isDefault: true };
  const bar = { id: "b", isActive: true };
  const velha = { id: "v", isActive: false };
  assert.equal(stationOffEffect(cozinha, [cozinha, bar, velha]), "DEFAULT");
  assert.equal(stationOffEffect(bar, [cozinha, bar, velha]), null);
  // A ultima ligada vence a padrao: o efeito dela e o maior.
  assert.equal(stationOffEffect(cozinha, [cozinha, velha]), "LAST_ACTIVE");
  assert.equal(stationOffEffect(bar, [bar, velha]), "LAST_ACTIVE");
  // Ligar nunca pergunta.
  assert.equal(stationOffEffect(velha, [cozinha, bar, velha]), null);
});

test("ligar ou desligar estacao atualiza o aviso de loja esgotada", () => {
  // O aviso le `storefront-v5-products`, com 60 s de validade: sem invalidar, o dono
  // liga a cozinha e continua lendo que a loja esta toda esgotada.
  const fonte = (caminho) => readFileSync(new URL(caminho, import.meta.url), "utf8");
  assert.match(
    fonte("../components/settings/StorefrontPanel.tsx"),
    /queryKey: \["storefront-v5-products", branchId\]/,
  );
  const estacoes = fonte("../components/menu/StationsCenter.tsx");
  assert.match(estacoes, /queryKey: \['storefront-v5-products'\]/);
  assert.match(
    estacoes,
    /const toggleActive = useMutation\(\{[\s\S]{0,160}onSuccess: invalidate,/,
  );
});

test("a venda direta usa a mesma resposta", () => {
  const onSale = { ...OWN, isActive: true, isAvailable: true };
  assert.equal(productIsSellable(onSale), true);
  assert.equal(
    productIsSellable({ ...onSale, kitchenStation: { isActive: false } }),
    false,
  );
  assert.equal(
    productIsSellable(
      { ...onSale, kitchenStationId: null, fallbackStation: null },
      { streetSale: true },
    ),
    true,
  );
  assert.equal(
    productIsSellable({
      ...onSale,
      kitchenStationId: null,
      fallbackStation: null,
    }),
    false,
  );
});
