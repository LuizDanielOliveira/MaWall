import assert from "node:assert/strict";
import test from "node:test";

import {
  OWNER_PRICE_KEYS,
  OWNER_PRICE_MAX_CENTS,
  applyShortcut,
  canSavePrice,
  formatPercent,
  pressKey,
  pressSave,
  priceDelta,
  priceStart,
  undoDecision,
  undoRefusal,
  writeFailure,
} from "./owner-price-model.js";

const type = (state, keys) => keys.reduce((current, key) => pressKey(current, key), state);

test("teclado em centavos: 5,1,9,0 vira R$ 51,90 (e nao 5190 reais)", () => {
  const state = type(priceStart(4790), ["5", "1", "9", "0"]);
  assert.ok(state.cents === 5190, String(state.cents));
});

test("o primeiro digito depois de abrir RECOMECA o valor (nao cola no preco de hoje)", () => {
  const state = pressKey(priceStart(4790), "3");
  assert.ok(state.cents === 3, String(state.cents));
  // O segundo ja continua.
  assert.ok(pressKey(state, "5").cents === 35);
});

test("00 acrescenta duas casas; 00 logo ao abrir zera em vez de virar 479000", () => {
  assert.ok(type(priceStart(0), ["4", "9", "00"]).cents === 4900);
  assert.ok(pressKey(priceStart(4790), "00").cents === 0);
});

test("apagar tira o ultimo digito e conta como digitacao (o proximo nao recomeca)", () => {
  const state = pressKey(priceStart(4790), "del");
  assert.ok(state.cents === 479 && state.fresh === false);
  assert.ok(pressKey(state, "5").cents === 4795);
  assert.ok(type(priceStart(7), ["del", "del"]).cents === 0);
});

test("teto de R$ 9.999,99: o digito que passaria disso e ignorado", () => {
  const full = type(priceStart(0), ["9", "9", "9", "9", "9", "9"]);
  assert.ok(full.cents === OWNER_PRICE_MAX_CENTS && OWNER_PRICE_MAX_CENTS === 999999);
  assert.ok(pressKey(full, "1").cents === 999999);
  assert.ok(pressKey(full, "00").cents === 999999);
});

test("depois de um atalho o proximo digito recomeca (o atalho e valor pronto)", () => {
  const after = applyShortcut(type(priceStart(4790), ["5", "0"]), "plus1");
  assert.ok(after.cents === 150 && after.fresh === true);
  assert.ok(pressKey(after, "8").cents === 8);
});

test("atalhos: - R$ 1 nao fica negativo; + 5% e + 10% arredondam para R$ 0,10", () => {
  assert.ok(applyShortcut({ cents: 4790 }, "minus1").cents === 4690);
  assert.ok(applyShortcut({ cents: 50 }, "minus1").cents === 0);
  assert.ok(applyShortcut({ cents: 4790 }, "plus1").cents === 4890);
  // 47,90 * 1,05 = 50,295 -> 50,30; * 1,10 = 52,69 -> 52,70
  assert.ok(applyShortcut({ cents: 4790 }, "plus5").cents === 5030);
  assert.ok(applyShortcut({ cents: 4790 }, "plus10").cents === 5270);
  // 9,99 * 1,05 = 10,4895 -> 10,50 (nunca 10,49)
  assert.ok(applyShortcut({ cents: 999 }, "plus5").cents === 1050);
  // O teto vale para os atalhos tambem.
  assert.ok(applyShortcut({ cents: 999999 }, "plus10").cents === 999999);
  assert.ok(applyShortcut({ cents: 999950 }, "plus1").cents === 999999);
});

test("diferenca em R$ e %, para cima e para baixo, e sem mudanca", () => {
  const up = priceDelta(4790, 5090);
  assert.ok(up.direction === "up" && up.diffCents === 300 && up.big === false);
  assert.ok(formatPercent(up.ratio, "pt-BR") === "6,3%", formatPercent(up.ratio, "pt-BR"));
  const down = priceDelta(4790, 4290);
  assert.ok(down.direction === "down" && down.diffCents === 500);
  const same = priceDelta(4790, 4790);
  assert.ok(same.direction === "same" && same.diffCents === 0 && same.big === false);
  assert.ok(formatPercent(0.1, "pt-BR") === "10%");
  assert.ok(formatPercent(null, "pt-BR") === null);
});

test("trava dos 30% nas DUAS direcoes e nos limites (29,9% passa, 30% trava)", () => {
  // 1000 -> 1299 = 29,9%: passa sem confirmar.
  assert.ok(priceDelta(1000, 1299).big === false);
  assert.ok(priceDelta(1000, 1300).big === true);
  assert.ok(priceDelta(1000, 701).big === false);
  assert.ok(priceDelta(1000, 700).big === true);
  // O caso do dono: R$ 39,90 digitado como 0,55 = queda de 98,6%.
  const typo = priceDelta(3990, 55);
  assert.ok(typo.big && typo.direction === "down");
  assert.ok(formatPercent(typo.ratio, "pt-BR") === "98,6%", formatPercent(typo.ratio, "pt-BR"));
  // Preco de hoje zero: qualquer valor novo pede confirmacao.
  assert.ok(priceDelta(0, 500).big === true && priceDelta(0, 500).ratio === null);
});

test("salvar bloqueado sem mudanca, com zero e acima do teto", () => {
  assert.ok(canSavePrice(4790, 4790) === false);
  assert.ok(canSavePrice(4790, 0) === false);
  assert.ok(canSavePrice(4790, 1_000_000) === false);
  assert.ok(canSavePrice(4790, 4890) === true);
  assert.ok(pressSave({ cents: 0, fresh: false, armed: false }, 4790).action === "none");
});

test("dois toques na mudanca grande: arma, qualquer tecla desarma, o segundo toque salva", () => {
  let state = type(priceStart(3990), ["5", "5"]);
  const first = pressSave(state, 3990);
  assert.ok(first.action === "arm" && first.state.armed === true);
  // Uma tecla depois de armar: desarma (a confirmacao era para o valor anterior).
  const touched = pressKey(first.state, "0");
  assert.ok(touched.armed === false && touched.cents === 550);
  const again = pressSave(touched, 3990);
  assert.ok(again.action === "arm", "o valor novo precisa de novo dos dois toques");
  // Atalho tambem desarma.
  assert.ok(applyShortcut(again.state, "plus1").armed === false);
  // Armado e sem mexer: o segundo toque salva.
  state = again.state;
  assert.ok(pressSave(state, 3990).action === "save");
});

test("mudanca pequena salva no primeiro toque (sem confirmacao a toa)", () => {
  const state = type(priceStart(4790), ["4", "9", "9", "0"]);
  assert.ok(pressSave(state, 4790).action === "save");
});

test("desfazer: so desfaz se o servidor ainda tem o preco salvo; mudou no meio, nao desfaz", () => {
  assert.ok(undoDecision({ savedCents: 5190, currentCents: 5190 }) === "undo");
  assert.ok(undoDecision({ savedCents: 5190, currentCents: 5490 }) === "changed");
  assert.ok(undoDecision({ savedCents: 5190, currentCents: null }) === "unknown");
});

test("falhas de escrita pelo status (403, 409, 400, rede)", () => {
  assert.ok(writeFailure(403) === "forbidden");
  assert.ok(writeFailure(409) === "conflict");
  assert.ok(writeFailure(400) === "invalid");
  assert.ok(writeFailure(0) === "network");
  assert.ok(writeFailure(500) === "server");
  assert.ok(writeFailure(404) === "missing");
});

test("a grade tem 12 teclas na ordem do prototipo", () => {
  assert.ok(OWNER_PRICE_KEYS.join(",") === "1,2,3,4,5,6,7,8,9,00,0,del");
});

test("Desfazer seguro: 409 PRICE_CHANGED traz o preco de agora (pega tela que desfaz por cima de outra pessoa)", () => {
  const out = undoRefusal(409, { code: "PRICE_CHANGED", message: "O preço já foi alterado", currentPriceCents: 3790 });
  assert.ok(out.kind === "changed" && out.currentCents === 3790, JSON.stringify(out));
  // Preco atual zero tambem e um preco (nao some como "sem preco").
  assert.ok(undoRefusal(409, { code: "PRICE_CHANGED", currentPriceCents: 0 }).kind === "changed");
});

test("Desfazer seguro: 409 generico ou PRICE_CHANGED sem preco NAO vira 'mudou para R$ ?' (pega numero inventado)", () => {
  const generic = undoRefusal(409, { message: "O produto mudou enquanto a alteração era aplicada." });
  assert.ok(generic.kind === "failed" && generic.reason === "conflict", JSON.stringify(generic));
  const noPrice = undoRefusal(409, { code: "PRICE_CHANGED" });
  assert.ok(noPrice.kind === "failed" && noPrice.reason === "conflict", JSON.stringify(noPrice));
  const textPrice = undoRefusal(409, { code: "PRICE_CHANGED", currentPriceCents: "3790" });
  assert.ok(textPrice.kind === "failed", JSON.stringify(textPrice));
});

test("Desfazer seguro: 400 do servidor ANTIGO volta ao caminho antigo; o 400 do servidor novo nao (pega laco de tentativa)", () => {
  // forbidNonWhitelisted: "property expectedPriceCents should not exist".
  assert.ok(undoRefusal(400, { message: ["property expectedPriceCents should not exist"], error: "Bad Request", statusCode: 400 }).kind === "legacy");
  assert.ok(undoRefusal(400, null).kind === "legacy");
  const fresh = undoRefusal(400, { code: "EXPECTED_PRICE_WITHOUT_PRICE", message: "Informe o preço novo" });
  assert.ok(fresh.kind === "failed" && fresh.reason === "invalid", JSON.stringify(fresh));
});

test("Desfazer seguro: 403, rede e 404 continuam falhas com a frase de sempre", () => {
  assert.ok(undoRefusal(403, { message: "Sem permissão" }).reason === "forbidden");
  assert.ok(undoRefusal(0, null).reason === "network");
  assert.ok(undoRefusal(404, {}).reason === "missing");
  assert.ok(undoRefusal(500, {}).reason === "server");
});
