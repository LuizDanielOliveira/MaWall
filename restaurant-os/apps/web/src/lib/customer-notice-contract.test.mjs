import assert from "node:assert/strict";
import test from "node:test";

import {
  joinNoticeLines,
  normalizeWhatsAppPhone,
  storefrontTrackingUrl,
  whatsAppNoticeHref,
} from "../components/delivery/customer-notice.js";

/**
 * B4 camada 1. Cada caso aqui e uma mensagem que iria para o numero errado —
 * ou um link que abriria uma pagina de erro assinada pelo restaurante.
 */

test("telefone brasileiro com DDD ganha o DDI 55", () => {
  assert.equal(normalizeWhatsAppPhone("(11) 98765-4321"), "5511987654321");
  assert.equal(normalizeWhatsAppPhone("11 3987-6543"), "551139876543");
});

test("numero que ja tem DDI nao ganha um segundo 55", () => {
  assert.equal(normalizeWhatsAppPhone("+55 11 98765-4321"), "5511987654321");
  assert.equal(normalizeWhatsAppPhone("5511987654321"), "5511987654321");
});

test("DDD 55 (Santa Maria) nao e confundido com DDI ja presente", () => {
  // 11 digitos = DDD + numero. Sem esta regra o numero viraria "55987654321",
  // que e um celular de OUTRA pessoa em Sao Paulo.
  assert.equal(normalizeWhatsAppPhone("(55) 98765-4321"), "5555987654321");
});

test("numero sem DDD nao vira link — adivinhar o DDD manda para um estranho", () => {
  assert.equal(normalizeWhatsAppPhone("98765-4321"), null);
  assert.equal(normalizeWhatsAppPhone("3987-6543"), null);
  assert.equal(normalizeWhatsAppPhone(""), null);
  assert.equal(normalizeWhatsAppPhone(null), null);
  assert.equal(normalizeWhatsAppPhone("123"), null);
});

test("numero maior que E.164 nao vira link", () => {
  assert.equal(normalizeWhatsAppPhone("1234567890123456"), null);
});

test("link de acompanhamento usa o formato acordado com B1", () => {
  assert.equal(
    storefrontTrackingUrl({
      origin: "https://loja.exemplo.com",
      slug: "cantina-do-ze",
      token: "abc123",
    }),
    "https://loja.exemplo.com/pedir/cantina-do-ze/p/abc123",
  );
});

test("sem token o link cai para a loja, nunca para /p/undefined", () => {
  assert.equal(
    storefrontTrackingUrl({
      origin: "https://loja.exemplo.com/",
      slug: "cantina-do-ze",
      token: null,
    }),
    "https://loja.exemplo.com/pedir/cantina-do-ze",
  );
});

test("sem slug nao ha loja publica e nao ha link", () => {
  assert.equal(
    storefrontTrackingUrl({ origin: "https://loja.exemplo.com", slug: null }),
    null,
  );
  assert.equal(
    storefrontTrackingUrl({ origin: "", slug: "cantina-do-ze" }),
    null,
  );
});

test("a mensagem descarta as partes vazias em vez de deixar buracos", () => {
  assert.equal(
    joinNoticeLines(["Ola, Ana!", null, "Pedido D-12 a caminho.", "  "]),
    "Ola, Ana!\n\nPedido D-12 a caminho.",
  );
});

test("o href leva telefone normalizado e o texto pronto", () => {
  const href = whatsAppNoticeHref({
    phone: "(11) 98765-4321",
    message: "Pedido D-12 saiu para entrega.\n\nhttps://loja/pedir/x/p/tok",
  });
  assert.ok(href.startsWith("https://wa.me/5511987654321?text="));
  assert.ok(href.includes(encodeURIComponent("D-12")));
  assert.ok(href.includes(encodeURIComponent("/p/tok")));
});

test("telefone imprestavel nao produz href — o botao some, nao engana", () => {
  assert.equal(whatsAppNoticeHref({ phone: "1234", message: "oi" }), null);
});
