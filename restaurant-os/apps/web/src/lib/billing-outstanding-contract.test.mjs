import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * "Falta entrar" e SALDO, nao recorte de periodo.
 *
 * Antes, o painel somava o restante das contas vivas DA LISTA DO PERIODO
 * (`createdAt >= hoje`, `limit: 200`): comanda aberta anteontem e ainda nao
 * paga ficava fora, e o numero afirmava menos do que se devia. Agora o saldo
 * vem inteiro do servidor, e a tela nunca volta a derivar da lista.
 *
 * O PAINEL MUDOU DE NOME EM 17/09/2026, E ESTE TESTE MUDOU DE ALVO COM ELE.
 * `BillingMetrics.tsx` era seis caixas iguais — cinco contando a lista do
 * periodo e uma com este saldo — e virou `BillingHero.tsx`, onde o saldo e a
 * resposta grande e as contagens saem da MESMA fonte dele (`counts`, do mesmo
 * endpoint). O alvo mudou; a regra que ele guarda, nao: nada nesta tela pode
 * voltar a somar dinheiro a partir da lista.
 */
const hero = readFileSync(
  new URL("../components/billing/BillingHero.tsx", import.meta.url),
  "utf8",
);
const center = readFileSync(
  new URL("../components/billing/BillingCenter.tsx", import.meta.url),
  "utf8",
);
const api = readFileSync(new URL("./api.ts", import.meta.url), "utf8");
const controller = readFileSync(
  new URL(
    "../../../../services/api/src/bills/bills.controller.ts",
    import.meta.url,
  ),
  "utf8",
);

test("o topo nao soma saldo a partir da lista e nao define 'hoje' pelo relogio do aparelho", () => {
  assert.doesNotMatch(hero, /getRemainingCents/);
  assert.doesNotMatch(hero, /setHours\(0, 0, 0, 0\)/);
  assert.doesNotMatch(hero, /closedToday/);
  /*
   * `bills` nem entra no componente: sem a lista em maos nao ha como derivar
   * dela. O painel antigo recebia 200 contas justamente para contar.
   */
  assert.doesNotMatch(hero, /bills[:.]/);
  assert.match(hero, /outstanding\.owedCents/);
  assert.match(
    hero,
    /billing\.hero\.unavailable/,
    "saldo ausente precisa dizer que esta ausente",
  );
});

test("as contagens do topo saem da MESMA fonte do dinheiro", () => {
  /*
   * Se um dia as contagens voltarem a ser calculadas da lista, o numero grande
   * e os contadores ao lado dele param de fechar entre si — e ninguem percebe,
   * porque os dois continuam "funcionando".
   */
  assert.match(hero, /outstanding\?\.counts/);
  assert.match(
    hero,
    /counts\.open \+ counts\.paymentRequested \+ counts\.partiallyPaid/,
  );
  assert.doesNotMatch(
    hero,
    /\.filter\(/,
    "contar e filtrar aqui e derivar da lista",
  );
});

test("BillingCenter le o saldo do servidor e o passa ao topo", () => {
  assert.match(center, /api\.billsOutstanding\(/);
  assert.match(center, /outstanding=\{outstandingQuery\.data \?\? null\}/);
  assert.match(center, /outstandingQuery\.refetch\(\)/);
});

test("o cliente chama /bills/outstanding e o servidor registra a rota antes de :id", () => {
  assert.match(api, /apiFetch<BillsOutstanding>\("\/bills\/outstanding"/);
  const outstanding = controller.indexOf("@Get('outstanding')");
  const byId = controller.indexOf("@Get(':id')");
  assert.notEqual(outstanding, -1);
  assert.notEqual(byId, -1);
  assert.ok(
    outstanding < byId,
    "'outstanding' depois de ':id' viraria id de conta",
  );
  const permission = controller.lastIndexOf(
    "@RequirePermissions('bill.view')",
    outstanding,
  );
  assert.ok(
    permission !== -1 && outstanding - permission < 120,
    "rota do saldo sem bill.view",
  );
});
