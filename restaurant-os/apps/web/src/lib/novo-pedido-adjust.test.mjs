import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * AJUSTES DO PEDIDO: O DINHEIRO, CASO A CASO (10/11/2026).
 *
 * Os casos sao os da bancada do designer (design-ajustes/bancada-aj.cjs) e as
 * decisoes do dono, com a resposta escrita a mao: centavos inteiros, % ao
 * centavo mais proximo com meio centavo para cima, desconto so sobre os
 * itens, desconto em R$ maior que os itens trava (nunca corta), R$ 50 ou mais
 * e do gerente, taxa e do gerente, tirar o servico e do caixa com motivo.
 */
const adj = loadComponent("features/novo-pedido/model/adjust.ts");

const CAIXA = { discount: true, discountHigh: false, fee: false, service: false };
const GERENTE = { discount: true, discountHigh: true, fee: true, service: true };
const SEM = { discount: false, discountHigh: false, fee: false, service: false };
const motivo = (code = "courtesy", other = "") => ({ code, other });
const aprovado = (upToCents) => ({ token: "tk", byId: "g1", byName: "Marcos", upToCents, at: 1 });

test("% arredonda ao centavo mais proximo, meio centavo sobe (12,5% de R$ 45,10 = R$ 5,64)", () => {
  assert.equal(adj.parsePct("12,5"), 125);
  assert.equal(adj.parsePct("12.5"), 125);
  assert.equal(adj.parsePct("10"), 100);
  assert.equal(adj.pctOf(4510, 125), 564); // 563,75
  assert.equal(adj.pctOf(4500, 125), 563); // 562,5 sobe
  assert.equal(adj.pctOf(4499, 125), 562); // 562,375
  assert.equal(adj.pctOf(1, 500), 1); // 0,5 centavo sobe
  assert.equal(adj.pctOf(19990, 100), 1999);
  assert.equal(adj.pctLabel(125), "12,5%");
  assert.equal(adj.pctLabel(100), "10%");
});

test("desconto aplicado: R$ 10 sobre os itens; o total cai R$ 10 e a taxa nao entra na base", () => {
  const t = adj.adjustedTotal({
    itemsCents: 6390,
    quotedFeeCents: 700,
    channel: "entrega",
    perms: CAIXA,
    adjust: { ...adj.NO_ADJUSTMENTS, discount: { mode: "brl", value: 1000, reason: motivo(), approval: null } },
  });
  assert.equal(t.discountCents, 1000);
  assert.equal(t.feeCents, 700);
  assert.equal(t.totalCents, 6390 - 1000 + 700);
  // O % tambem so olha os itens: 10% de R$ 63,90 = R$ 6,39 (nunca de R$ 70,90).
  const pct = adj.adjustedTotal({
    itemsCents: 6390,
    quotedFeeCents: 700,
    channel: "entrega",
    perms: CAIXA,
    adjust: { ...adj.NO_ADJUSTMENTS, discount: { mode: "pct", value: 100, reason: motivo(), approval: null } },
  });
  assert.equal(pct.discountCents, 639);
  assert.equal(pct.totalCents, 6390 - 639 + 700);
});

test("desconto maior que os itens: o editor recusa e diz a base", () => {
  const problem = adj.discountProblem({ mode: "brl", cents: 7000, raw: "70", baseCents: 6390, reason: motivo() });
  assert.equal(problem?.key, "overItems");
  assert.equal(problem?.cents, 6390);
  assert.equal(adj.discountProblem({ mode: "brl", cents: 0, raw: "0", baseCents: 6390, reason: motivo() })?.key, "positive");
  assert.equal(adj.discountProblem({ mode: "pct", cents: 0, raw: "101", baseCents: 6390, reason: motivo() })?.key, "pctMax");
  assert.equal(adj.discountProblem({ mode: "brl", cents: 1000, raw: "10", baseCents: 6390, reason: motivo(null) })?.key, "pickReason");
  assert.equal(adj.discountProblem({ mode: "brl", cents: 1000, raw: "10", baseCents: 6390, reason: motivo("other", "ab") })?.key, "writeReason");
  assert.ok(adj.discountProblem({ mode: "brl", cents: 1000, raw: "10", baseCents: 6390, reason: motivo("other", "aniversario") }) === null);
});

test("% depois de tirar item: o desconto acompanha os itens de agora", () => {
  const discount = { mode: "pct", value: 100, reason: motivo(), approval: null };
  assert.equal(adj.discountState(discount, 6390, CAIXA).cents, 639);
  assert.equal(adj.discountState(discount, 4290, CAIXA).cents, 429);
  assert.ok(adj.discountState(discount, 4290, CAIXA).ok);
});

test("R$ depois de tirar item: maior que os itens TRAVA (Falta: ajustar o desconto) e o total nao usa o desconto", () => {
  const discount = { mode: "brl", value: 3000, reason: motivo("houseError"), approval: null };
  const state = adj.discountState(discount, 2390, CAIXA);
  assert.ok(state.over);
  assert.ok(!state.ok);
  assert.equal(adj.adjustMissing(state), "adjustDiscount");
  const t = adj.adjustedTotal({ itemsCents: 2390, quotedFeeCents: null, channel: "balcao", perms: CAIXA, adjust: { ...adj.NO_ADJUSTMENTS, discount } });
  // Nunca corta para R$ 23,90 calado: o total fica sem o desconto e o envio trava.
  assert.equal(t.discountCents, 0);
  assert.equal(t.totalCents, 2390);
});

test("R$ 49,99 e do caixa; R$ 50 pede o gerente; aprovado ate R$ 55 vale ate R$ 55", () => {
  assert.ok(!adj.discountNeedsApproval(4999, CAIXA));
  assert.ok(adj.discountNeedsApproval(5000, CAIXA));
  assert.ok(!adj.discountNeedsApproval(5000, GERENTE));
  assert.ok(adj.discountNeedsApproval(100, SEM));
  const sem = { mode: "brl", value: 5500, reason: motivo(), approval: null };
  assert.equal(adj.adjustMissing(adj.discountState(sem, 9000, CAIXA)), "approveDiscount");
  const com = { ...sem, approval: aprovado(5500) };
  assert.ok(adj.discountState(com, 9000, CAIXA).ok);
  // % que cresce com os itens passa do aprovado: confirmar de novo.
  const pct = { mode: "pct", value: 500, reason: motivo(), approval: aprovado(5000) };
  assert.ok(adj.discountState(pct, 10000, CAIXA).ok); // 50,00
  assert.ok(adj.discountState(pct, 10100, CAIXA).reauth); // 50,50
});

test("limite da filial (20%): o editor diz o teto; o R$ que passa depois de tirar item trava", () => {
  // 20% de R$ 63,90 = R$ 12,78.
  assert.equal(adj.limitCents(6390, 20), 1278);
  const over = adj.discountProblem({ mode: "brl", cents: 1300, raw: "13", baseCents: 6390, reason: motivo(), limitPct: 20 });
  assert.equal(over?.key, "overLimit");
  assert.equal(over?.cents, 1278);
  assert.ok(adj.discountProblem({ mode: "brl", cents: 1278, raw: "12,78", baseCents: 6390, reason: motivo(), limitPct: 20 }) === null);
  const state = adj.discountState({ mode: "brl", value: 1200, reason: motivo(), approval: null }, 4490, CAIXA, 20);
  assert.ok(state.overLimit);
  assert.equal(adj.adjustMissing(state), "adjustDiscount");
});

test("troco depois do desconto: o total que conta e o com desconto", () => {
  const t = adj.adjustedTotal({
    itemsCents: 6390,
    quotedFeeCents: null,
    channel: "balcao",
    perms: CAIXA,
    adjust: { ...adj.NO_ADJUSTMENTS, discount: { mode: "brl", value: 1000, reason: motivo(), approval: null } },
  });
  assert.equal(t.totalCents, 5390);
  assert.equal(10000 - t.totalCents, 4610);
});

test("taxa: so o gerente; Gratis e Metade; a taxa nao muda sozinha; mesma taxa recusa", () => {
  assert.equal(adj.halfFee(700), 350);
  assert.equal(adj.halfFee(725), 363);
  assert.equal(adj.effectiveFee(null, 700), 700);
  assert.equal(adj.effectiveFee({ feeCents: 0, reason: motivo("frequent"), approval: null }, 700), 0);
  assert.equal(adj.feeProblem({ raw: "7,00", feeCents: 700, quotedCents: 700, reason: motivo() })?.key, "sameFee");
  assert.ok(adj.feeProblem({ raw: "0,00", feeCents: 0, quotedCents: 700, reason: motivo("frequent") }) === null);
  // Gratis + desconto de R$ 10: itens - 10 (o desconto nunca come a taxa).
  const t = adj.adjustedTotal({
    itemsCents: 6390,
    quotedFeeCents: 700,
    channel: "entrega",
    perms: GERENTE,
    adjust: {
      ...adj.NO_ADJUSTMENTS,
      fee: { feeCents: 0, reason: motivo("frequent"), approval: null },
      discount: { mode: "brl", value: 1000, reason: motivo(), approval: null },
    },
  });
  assert.equal(t.totalCents, 5390);
});

test("servico da mesa: tirar os 10% e do caixa com motivo; outro % e do gerente; sem servico = conta", () => {
  assert.ok(!adj.serviceNeedsApproval("none", CAIXA));
  assert.ok(adj.serviceNeedsApproval("custom", CAIXA));
  assert.ok(!adj.serviceNeedsApproval("custom", GERENTE));
  assert.ok(adj.serviceNeedsApproval("none", SEM));
  assert.equal(adj.serviceProblem({ mode: "none", raw: "", reason: motivo(null) })?.key, "pickReason");
  assert.equal(adj.serviceProblem({ mode: "custom", raw: "25", reason: motivo() })?.key, "servicePct");
  assert.equal(adj.serviceProblem({ mode: "custom", raw: "12", reason: motivo() }), null);
  const casa = adj.tableBill({ subCents: 18450, housePct: 10, adjust: null, perms: CAIXA });
  assert.equal(casa.serviceCents, 1845);
  assert.equal(casa.totalCents, 20295);
  const sem = adj.tableBill({
    subCents: 18450,
    housePct: 10,
    perms: CAIXA,
    adjust: { ...adj.NO_ADJUSTMENTS, service: { mode: "none", pct: 0, reason: motivo("houseError"), approval: null } },
  });
  assert.equal(sem.serviceCents, 0);
  assert.equal(sem.totalCents, 18450);
  const doze = adj.tableBill({
    subCents: 18455,
    housePct: 10,
    perms: GERENTE,
    adjust: { ...adj.NO_ADJUSTMENTS, service: { mode: "custom", pct: 12, reason: motivo(), approval: null } },
  });
  assert.equal(doze.serviceCents, 2215); // 2214,6
});

test("acrescimo: ate R$ 50, um so, fora da mesa, com nome de 3 letras ou mais", () => {
  assert.equal(adj.surchargeProblem({ label: "Embalagem", raw: "2", cents: 200 }), null);
  assert.equal(adj.surchargeProblem({ label: "Embalagem", raw: "50,01", cents: 5001 })?.key, "surchargeMax");
  assert.equal(adj.surchargeProblem({ label: "ab", raw: "2", cents: 200 })?.key, "nameSurcharge");
  const t = adj.adjustedTotal({
    itemsCents: 6390,
    quotedFeeCents: null,
    channel: "balcao",
    perms: CAIXA,
    adjust: { ...adj.NO_ADJUSTMENTS, surcharge: { label: "Embalagem", cents: 200 } },
  });
  assert.equal(t.totalCents, 6590);
  const mesa = adj.adjustedTotal({
    itemsCents: 6390,
    quotedFeeCents: null,
    channel: "mesa",
    perms: CAIXA,
    adjust: { ...adj.NO_ADJUSTMENTS, surcharge: { label: "Embalagem", cents: 200 } },
  });
  assert.equal(mesa.totalCents, 6390);
  assert.equal(adj.adjustCount({ ...adj.NO_ADJUSTMENTS, surcharge: { label: "Embalagem", cents: 200 } }, "mesa"), 0);
});

test("comanda em ASCII maiusculo, como a termica", () => {
  assert.equal(adj.asciiUpper("Erro da casa"), "ERRO DA CASA");
  assert.equal(adj.asciiUpper("Acréscimo ção"), "ACRESCIMO CAO");
});
