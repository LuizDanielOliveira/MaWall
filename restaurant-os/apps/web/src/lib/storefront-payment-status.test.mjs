import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  STOREFRONT_PAYMENT_CONFIG_KEYS,
  STOREFRONT_PAYMENT_METHODS,
  STOREFRONT_PAYMENT_STATES,
  storefrontPaymentState,
  storefrontPaymentStates,
  touchesStorefrontPayment,
} from "./storefront-payment-status.ts";
import ptBRSettings from "../i18n/locales/parts/pt-BR.settings.ts";
import enUSSettings from "../i18n/locales/parts/en-US.settings.ts";

/*
 * O AVISO DE PAGAMENTO VEM DO ESTADO PUBLICADO (relatorio 01/10/2026, X21).
 *
 * Os casos abaixo sao os da producao medida naquele dia, e nao exemplos
 * inventados: a loja Design com cartao e Pix na entrega DESLIGADOS (a frase
 * fixa dizia "sempre disponiveis") e uma loja com o cartao online OFERECIDO (a
 * frase fixa dizia "so aparece quando liberado").
 */
const config = (patch = {}) => ({
  enabled: true,
  slug: "design",
  onlinePixMode: "OFFERED",
  acceptsOnlineCard: true,
  acceptsVoucher: false,
  acceptsCashOnDelivery: true,
  acceptsCardOnDelivery: false,
  acceptsPixOnDelivery: false,
  ...patch,
});
const published = (patch = {}) => ({
  onlinePayment: {
    pix: "offered",
    card: { mode: "offered" },
    ...patch.onlinePayment,
  },
  onDeliveryPayment: {
    cash: true,
    card: false,
    pix: false,
    voucher: false,
    ...patch.onDeliveryPayment,
  },
});

test("a method switched off in the branch is off, whatever the store says", () => {
  const states = storefrontPaymentStates(config(), published());
  assert.equal(states.cardOnDelivery, "off");
  assert.equal(states.pixOnDelivery, "off");
  assert.equal(states.voucher, "off");
  assert.equal(
    storefrontPaymentState(
      "onlinePix",
      config({ onlinePixMode: "DISABLED" }),
      published(),
    ),
    "off",
  );
});

test("switched on and offered by the published store is active", () => {
  const states = storefrontPaymentStates(config(), published());
  assert.equal(states.onlinePix, "active");
  assert.equal(states.onlineCard, "active");
  assert.equal(states.cashOnDelivery, "active");
  assert.equal(
    storefrontPaymentState(
      "onlinePix",
      config({ onlinePixMode: "REQUIRED" }),
      published({ onlinePayment: { pix: "required" } }),
    ),
    "active",
  );
});

test("switched on but withheld by the other key is pending release", () => {
  // Pix sem conta Mercado Pago ou sem liberacao: o servidor publica `disabled`.
  assert.equal(
    storefrontPaymentState(
      "onlinePix",
      config(),
      published({ onlinePayment: { pix: "disabled" } }),
    ),
    "pending",
  );
  // Liberacao do cartao fechada: o contrato publica `card: null`.
  assert.equal(
    storefrontPaymentState(
      "onlineCard",
      config(),
      published({ onlinePayment: { card: null } }),
    ),
    "pending",
  );
  // Liberacao aberta, mas sem conta/chave publica: `mode: disabled`.
  assert.equal(
    storefrontPaymentState(
      "onlineCard",
      config(),
      published({ onlinePayment: { card: { mode: "disabled" } } }),
    ),
    "pending",
  );
  // Vale ligado na filial com a chave global da plataforma desligada.
  assert.equal(
    storefrontPaymentState(
      "voucher",
      config({ acceptsVoucher: true }),
      published(),
    ),
    "pending",
  );
});

test("a reading older than the last payment save never accuses a release wall, but keeps what is already live", () => {
  // Acabou de LIGAR o Pix: a leitura anterior ainda diz `disabled`.
  const stale = published({ onlinePayment: { pix: "disabled" } });
  assert.equal(
    storefrontPaymentState("onlinePix", config(), stale, { predatesSave: true }),
    "unverified",
  );
  assert.equal(storefrontPaymentState("onlinePix", config(), stale), "pending");
  assert.equal(
    storefrontPaymentState("onlineCard", config(), published(), { predatesSave: true }),
    "active",
  );
  assert.equal(
    storefrontPaymentState(
      "cardOnDelivery",
      config(),
      published(),
      { predatesSave: true },
    ),
    "off",
  );
});

test("only saves that touch payment or publication make the public reading stale", () => {
  // Cada chave que o selo le precisa invalidar a leitura anterior; as outras
  // (tema, horario, textos) nao podem fazer o motivo piscar.
  for (const key of STOREFRONT_PAYMENT_CONFIG_KEYS)
    assert.equal(touchesStorefrontPayment({ [key]: undefined }), true, key);
  assert.equal(touchesStorefrontPayment({ theme: "dark", tagline: "Nova" }), false);
  assert.equal(touchesStorefrontPayment({}), false);
  assert.deepEqual(
    [...STOREFRONT_PAYMENT_CONFIG_KEYS].sort(),
    [
      "acceptsCardOnDelivery",
      "acceptsCashOnDelivery",
      "acceptsOnlineCard",
      "acceptsPixOnDelivery",
      "acceptsVoucher",
      "enabled",
      "onlinePixMode",
      "slug",
    ],
    "the keys are exactly the ones storefrontPaymentState reads",
  );
});

test("without a public reading nothing is claimed active or pending", () => {
  assert.equal(
    storefrontPaymentState("onlinePix", config({ enabled: false }), published()),
    "unpublished",
  );
  assert.equal(
    storefrontPaymentState("onlinePix", config({ slug: null }), undefined),
    "unpublished",
  );
  // Carregando ou falhou.
  for (const reading of [undefined, null])
    assert.deepEqual(
      Object.values(storefrontPaymentStates(config(), reading)).filter(
        (state) => state === "active" || state === "pending",
      ),
      [],
    );
  // API anterior sem os blocos de pagamento: ausencia nao e "desligado".
  const legacy = {};
  assert.equal(storefrontPaymentState("onlineCard", config(), legacy), "unverified");
  assert.equal(storefrontPaymentState("cashOnDelivery", config(), legacy), "unverified");
  assert.equal(
    storefrontPaymentState("onlineCard", config(), { onlinePayment: { pix: "offered" } }),
    "unverified",
    "a payload without the card key is not a closed card release",
  );
});

test("every method and state has copy in both catalogs", () => {
  for (const [name, catalog] of [
    ["pt-BR", ptBRSettings],
    ["en-US", enUSSettings],
  ]) {
    const payment = catalog.settings.storefront.payment;
    for (const state of STOREFRONT_PAYMENT_STATES)
      assert.ok(payment.status[state], `${name}: status.${state}`);
    for (const method of STOREFRONT_PAYMENT_METHODS)
      assert.ok(payment.pending[method], `${name}: pending.${method}`);
  }
});

test("the three sentences that contradicted production are gone from both catalogs", () => {
  for (const file of ["pt-BR.settings.ts", "en-US.settings.ts"]) {
    const source = readFileSync(
      new URL(`../i18n/locales/parts/${file}`, import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(source, /sempre disponíveis|always available/);
    assert.doesNotMatch(
      source,
      /só aparece para o cliente quando o recurso for liberado|only shows up for customers once the feature is released/,
    );
    assert.doesNotMatch(source, /PagBank account/);
  }
});

/*
 * M-A (revisao de pagamento da R1+R2): com "Exigir Pix acima de" e o Pix
 * desligado na plataforma, o servidor recusa TODO pedido e publica
 * `onlinePayment.unavailable`. A aba dizia "Ativo na loja" em dinheiro e
 * cartao na porta — zero pedidos sem aviso. Agora toda forma LIGADA e
 * "blocked", a desligada continua "off", e os dois catalogos dizem isso.
 */
test("a store that refuses every order (Pix required, platform Pix off) never shows a method as active", () => {
  const blocked = published({ onlinePayment: { pix: "required", unavailable: true } });
  const states = storefrontPaymentStates(config({ onlinePixMode: "REQUIRED" }), blocked);
  assert.equal(states.onlinePix, "blocked");
  assert.equal(states.onlineCard, "blocked");
  assert.equal(states.cashOnDelivery, "blocked", "o dinheiro listado pela porta nao recebe pedido nenhum");
  assert.equal(states.cardOnDelivery, "off", "desligado continua desligado");
  assert.ok(STOREFRONT_PAYMENT_STATES.includes("blocked"));
  for (const catalog of [ptBRSettings, enUSSettings]) {
    const text = catalog.settings.storefront.payment.status.blocked;
    assert.ok(text && !/ativo|live/i.test(text), `selo de bloqueio: ${text}`);
  }
  // Sem a bandeira, o mesmo Pix exigido continua ativo como sempre.
  assert.equal(
    storefrontPaymentState("cashOnDelivery", config({ onlinePixMode: "REQUIRED" }), published({ onlinePayment: { pix: "required" } })),
    "active",
  );
});
