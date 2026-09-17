import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  aggregateRemoteDataSources,
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
} from "./remote-data-state.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/*
 * SO O QUE O PROGRAMA FAZ, NAO O QUE ELE CONTA.
 *
 * O comentario que explica por que uma consulta MORREU precisa nomea-la, senao
 * ele nao explica nada — e uma assercao "esta consulta nao pode voltar" lida
 * sobre o texto cru reprovaria por causa da propria lapide. Comentario e
 * memoria; codigo e promessa. Este teste confere a promessa.
 */
const semComentarios = (texto) =>
  texto
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((linha) => !linha.trimStart().startsWith("//"))
    .join("\n");
const cash = read("../components/cash/CashCenter.tsx");
const billing = read("../components/billing/BillingCenter.tsx");
const boundary = read("../components/remote-data/RemoteDataBoundary.tsx");

const ok = { isSuccess: true, dataUpdatedAt: 1_000 };
const outage = {
  isError: true,
  error: { kind: "timeout", status: 0 },
};

/**
 * O mecanismo do beco sem saida: em "failed"/"unavailable" o boundary NAO
 * envolve os filhos, ele os SUBSTITUI. Por isso juntar fontes acessorias no
 * boundary principal apagava a acao principal da tela.
 */
test("o boundary substitui os filhos em estado terminal", () => {
  assert.match(
    boundary,
    /if \(state === "failed" \|\| state === "unavailable"\)/,
  );
});

test("uma fonte acessoria em outage nao pode mais decidir o painel principal", () => {
  const now = 2_000;
  const derive = (signals, hasData) =>
    deriveRemoteDataState({
      signals,
      hasData,
      isEmpty: false,
      online: true,
      staleAfterMs: 30_000,
      now,
    });

  // ANTES: as sete queries num unico derive. Caixa e historico respondidos,
  // carteira em timeout -> a tela inteira vira "unavailable" e o boundary
  // troca o painel NoOpenCash (unico botao de "Abrir caixa") pela caixa de
  // erro. O tenant novo fica sem caminho para comecar o dia.
  const aggregated = derive([ok, ok, ok, ok, outage, ok, ok], false);
  assert.equal(aggregated, "unavailable");
  assert.equal(isRemoteAuthorityKnown(aggregated), false);

  // DEPOIS: o principal sai so de currentQuery+historyQuery.
  const primary = derive([ok, ok], true);
  assert.equal(primary, "ready");
  assert.equal(isRemoteAuthorityKnown(primary), true);

  // E o acessorio continua contando a verdade sobre SI: nao vira painel vazio.
  const wallet = derive([outage], false);
  assert.equal(wallet, "unavailable");
  assert.notEqual(wallet, "ready-empty");
});

test("o sinal do AppShell continua reportando o pior painel, nao o melhor", () => {
  const shell = aggregateRemoteDataSources([
    { state: "ready", updatedAt: 5_000 },
    { state: "ready", updatedAt: 4_000 },
    { state: "unavailable", updatedAt: 0 },
    { state: "ready", updatedAt: 3_000 },
    { state: "failed", updatedAt: 0, enabled: false },
  ]);

  assert.equal(shell.state, "unavailable");
  // A confirmacao mais VELHA: nenhum painel pode alegar frescor alheio.
  assert.equal(shell.updatedAt, 3_000);
});

test("CashCenter: o estado principal deriva so do caixa e do historico", () => {
  const start = cash.indexOf("const cashSignals = [");
  const end = cash.indexOf("];", start);
  assert.ok(start >= 0 && end > start);
  const signals = cash.slice(start, end);

  assert.match(signals, /currentQuery/);
  assert.match(signals, /historyQuery/);
  for (const accessory of [
    "unlinkedPaymentsQuery",
    "pendingBillsQuery",
    "walletQuery",
    "currentShiftQuery",
    "shiftsQuery",
    "selectedQuery",
  ]) {
    assert.doesNotMatch(
      signals,
      new RegExp(accessory),
      `${accessory} nao pode voltar para o boundary principal`,
    );
  }

  assert.match(
    cash,
    /const cashHasData =\s*currentQuery\.dataUpdatedAt > 0 && historyQuery\.data !== undefined;/,
  );
  // O botao de abrir o primeiro caixa segue atras da autoridade do PROPRIO
  // caixa — nem mais frouxo, nem refem de um painel acessorio.
  assert.match(cash, /canManage=\{canManage && cashAuthorityKnown\}/);
});

test("CashCenter: cada painel acessorio tem boundary e Retry proprios", () => {
  for (const surface of [
    "cash-unlinked-payments",
    "cash-pending-bills",
    "cash-wallet",
    "cash-shifts",
  ]) {
    assert.match(cash, new RegExp(`surface="${surface}"`), surface);
  }
  assert.match(cash, /onRetry=\{\(\) => unlinkedPaymentsQuery\.refetch\(\)\}/);
  assert.match(cash, /onRetry=\{\(\) => pendingBillsQuery\.refetch\(\)\}/);
  assert.match(cash, /onRetry=\{\(\) => walletQuery\.refetch\(\)\}/);
  assert.match(
    cash,
    /currentShiftQuery\.refetch\(\), shiftsQuery\.refetch\(\)/,
  );

  // O painel de turnos saiu de dentro do boundary do caixa: a aba Turnos nao
  // depende mais do endpoint do caixa para existir.
  assert.match(cash, /\{tab !== "shifts" && \(\s*<RemoteDataBoundary/);
  assert.match(
    cash,
    /\{tab === "shifts" && canViewShifts && \(\s*<RemoteDataBoundary/,
  );
});

test("CashCenter: cada comando pergunta a autoridade da fonte que ele usa", () => {
  // O gate continua existindo (e continua sendo chamado sem argumento para os
  // comandos do proprio caixa: abrir, movimentar, fechar).
  assert.match(cash, /requireCashAuthority\(\)/);
  assert.match(
    cash,
    /function requireCashAuthority\(known: boolean = cashAuthorityKnown\): boolean/,
  );

  const gates = [
    ["linkPayments", "unlinkedAuthorityKnown"],
    ["reviewOutside", "unlinkedAuthorityKnown"],
    ["ignorePayments", "unlinkedAuthorityKnown"],
    ["holdInWallet", "unlinkedAuthorityKnown"],
    ["settlePendingBill", "pendingBillsAuthorityKnown"],
    ["closePendingBill", "pendingBillsAuthorityKnown"],
    ["withdrawWallet", "walletAuthorityKnown"],
    ["openShift", "shiftsAuthorityKnown"],
    ["closeShift", "shiftsAuthorityKnown"],
  ];
  for (const [command, authority] of gates) {
    const start = cash.indexOf(`async function ${command}(`);
    assert.ok(start > 0, command);
    const body = cash.slice(start, start + 400);
    assert.match(
      body,
      new RegExp(`requireCashAuthority\\(${authority}\\)`),
      `${command} deve exigir ${authority}`,
    );
  }

  // A varredura da carteira escreve no caixa aberto: exige as DUAS.
  const settle = cash.slice(cash.indexOf("async function settleWallet("));
  assert.match(
    settle.slice(0, 400),
    /requireCashAuthority\(cashAuthorityKnown && walletAuthorityKnown\)/,
  );

  // E os paineis so oferecem o que a sua propria fonte confirma.
  assert.match(cash, /\{canManage && unlinkedAuthorityKnown && \(/);
  // Receipt and closure require their own operation permission plus fresh authority.
  assert.match(
    cash,
    /canReceive=\{canReceiveBill && pendingBillsAuthorityKnown\}/,
  );
  assert.match(cash, /canClose=\{canCloseBill && pendingBillsAuthorityKnown\}/);
  assert.match(cash, /canManage=\{canManage && walletAuthorityKnown\}/);
  assert.match(cash, /canRemoveCash=\{canWithdraw && walletAuthorityKnown\}/);
  assert.match(cash, /canManage=\{canManageShifts && shiftsAuthorityKnown\}/);
});

/*
 * A REGRA CRESCEU EM 17/09/2026, E ESTE TESTE CRESCEU COM ELA.
 *
 * Ele congelava `billingSignals = [listQuery, metricsQuery]`, porque em
 * 05/09/2026 o problema era o endpoint do caixa derrubando a Conta inteira e
 * a dupla lista+metricas era a correcao daquele dia.
 *
 * `metricsQuery` era uma segunda busca de ate 200 contas usada so para exibir
 * cinco contagens, e estar dentro deste conjunto lhe dava dois poderes que um
 * contador nao pode ter: FECHAR A TELA pelo boundary e derrubar
 * `billingAuthorityKnown`, o gate que bloqueia registrar pagamento. Um numero
 * decorativo que fica velho nao pode impedir o operador de receber dinheiro.
 *
 * A consulta morreu (as contagens vem de `/bills/outstanding`, sem janela e
 * sem pagina), e a assercao passa a guardar a regra em vez da lista: a
 * autoridade da Conta e a LISTA DE CONTAS, e nada alem dela. Afrouxar isto e
 * deixar uma leitura secundaria voltar a mandar na superficie de dinheiro.
 */
test("BillingCenter: so a lista de contas manda na superficie de dinheiro", () => {
  assert.match(billing, /const billingSignals = \[listQuery\];/);
  assert.match(
    billing,
    /const billingHasData = listQuery\.data !== undefined;/,
  );
  assert.doesNotMatch(
    semComentarios(billing),
    /metricsQuery/,
    "a consulta de 200 contas so para contar nao pode voltar",
  );
  const start = billing.indexOf("const billingHasData =");
  const end = billing.indexOf("const detailState", start);
  assert.ok(start >= 0 && end > start);
  assert.doesNotMatch(
    billing.slice(start, end).replace(/const cashNoticeState[\s\S]*/, ""),
    /currentCashQuery|outstandingQuery/,
    "nenhuma fonte auxiliar pode voltar para o hasData da Conta",
  );

  // O caixa vira fonte propria, com estado e Retry proprios.
  assert.match(billing, /const cashNoticeState = deriveRemoteDataState\(/);
  assert.match(billing, /surface="billing-cash-notice"/);
  assert.match(billing, /onRetry=\{\(\) => currentCashQuery\.refetch\(\)\}/);

  // O gate financeiro da Conta continua fail-closed sobre a SUA fonte.
  assert.match(billing, /if \(!billingAuthorityKnown\)/);
  assert.match(billing, /canRegisterPayment:\s+billingAuthorityKnown &&/);
});

test("os dois centros reportam ao AppShell o agregado, nao so o painel principal", () => {
  for (const [name, source] of [
    ["cash", cash],
    ["billing", billing],
  ]) {
    assert.match(source, /aggregateRemoteDataSources\(\[/, name);
    assert.match(
      source,
      /onRemoteStateChange\?\.\(shellRemoteState, shellUpdatedAt\)/,
      name,
    );
  }
  assert.match(
    billing,
    /state: cashNoticeState,[\s\S]{0,120}enabled: canViewCash/,
  );
  assert.match(cash, /state: shiftsState,[\s\S]{0,120}enabled: canViewShifts/);
});
