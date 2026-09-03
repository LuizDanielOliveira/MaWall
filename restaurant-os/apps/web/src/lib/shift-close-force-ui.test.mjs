import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  SHIFT_FORCE_REASON_MIN_LENGTH,
  forceIsPossible,
  forceReasonIsUsable,
  readShiftCloseBlockers,
} from "./shift-close-blockers.ts";

/**
 * FECHAR O TURNO NAO PODE SER IMPOSSIVEL PELA TELA.
 *
 * O servidor recusa o fechamento com `SHIFT_CLOSE_BLOCKED` e a LISTA do que
 * falta, e oferece uma saida: `force` com motivo (>= 10 caracteres), que vai
 * para a auditoria e para a nota do turno. Ate 03/09/2026 essa saida existia
 * so na API: o unico chamador do painel era `api.closeShift(token, id)`, sem
 * `force` e sem campo de motivo. Fechar o turno e o que congela o relatorio do
 * dia — sem a saida na tela, uma pendencia herdada travava o dia inteiro.
 */

const cashCenter = await readFile(
  new URL("../components/cash/CashCenter.tsx", import.meta.url),
  "utf8",
);

test("a recusa com lista de bloqueios e lida do corpo, nao da mensagem", () => {
  const bloqueios = readShiftCloseBlockers({
    payload: {
      code: "SHIFT_CLOSE_BLOCKED",
      blockers: {
        openCashRegisters: 0,
        openTableSessions: 2,
        unsettledBills: 1,
        pendingKitchenTickets: 3,
        total: 6,
      },
    },
  });
  assert.deepEqual(bloqueios, {
    openCashRegisters: 0,
    openTableSessions: 2,
    unsettledBills: 1,
    pendingKitchenTickets: 3,
    total: 6,
  });

  // O 400 de motivo ausente traz a MESMA lista: a tela ja mostra o que falta
  // enquanto cobra o motivo.
  assert.equal(
    readShiftCloseBlockers({
      payload: { code: "SHIFT_FORCE_REASON_REQUIRED", blockers: { total: 1 } },
    })?.total,
    1,
  );
});

test("qualquer outro erro NAO vira lista de bloqueios inventada", () => {
  for (const erro of [
    null,
    undefined,
    new Error("rede caiu"),
    { payload: null },
    { payload: { code: "OUTRA_COISA", blockers: { total: 9 } } },
    { payload: { code: "SHIFT_CLOSE_BLOCKED" } },
    { payload: { code: "SHIFT_CLOSE_BLOCKED", blockers: "1" } },
  ]) {
    assert.equal(readShiftCloseBlockers(erro), null, String(erro));
  }
  // Contador adulterado conta ZERO em vez de virar NaN na tela.
  assert.deepEqual(
    readShiftCloseBlockers({
      payload: {
        code: "SHIFT_CLOSE_BLOCKED",
        blockers: { openTableSessions: "dois", total: -3 },
      },
    }),
    {
      openCashRegisters: 0,
      openTableSessions: 0,
      unsettledBills: 0,
      pendingKitchenTickets: 0,
      total: 0,
    },
  );
});

test("o motivo do force e cobrado na tela com o mesmo minimo da API", () => {
  assert.equal(SHIFT_FORCE_REASON_MIN_LENGTH, 10);
  assert.equal(forceReasonIsUsable("   "), false);
  assert.equal(forceReasonIsUsable("curto"), false);
  assert.equal(forceReasonIsUsable("   curto     "), false);
  assert.equal(forceReasonIsUsable("Queda de energia no salão."), true);
});

test("o painel envia force com motivo e lista os bloqueios ao operador", () => {
  // O caminho de `force` PRECISA existir na tela: o servidor so aceita
  // `{ force: true, forceReason }` juntos.
  assert.match(cashCenter, /api\.closeShift\(\s*token,\s*[^)]*?,\s*input/s);
  assert.match(cashCenter, /readShiftCloseBlockers/);
  assert.match(cashCenter, /forceReasonIsUsable/);
  assert.match(cashCenter, /force:\s*true/);
  assert.match(cashCenter, /forceReason:/);
  // Campo de motivo de verdade, com rotulo — nao um `confirm()`.
  assert.match(cashCenter, /cash\.shift\.forceReasonLabel/);
  assert.match(cashCenter, /cash\.shift\.forceClose/);
  // A lista do que falta, contador a contador.
  for (const chave of [
    "blockerCashRegisters",
    "blockerTableSessions",
    "blockerBills",
    "blockerTickets",
  ]) {
    assert.match(cashCenter, new RegExp(`cash\\.shift\\.${chave}`), chave);
  }
});

test("as chaves do fechamento à força existem nos DOIS catálogos", async () => {
  // `cash` e uma PARTE lazy desde 03/09/2026 (LOCALE_PARTS em i18n/index.ts).
  for (const relativo of [
    "../i18n/locales/parts/pt-BR.cash.ts",
    "../i18n/locales/parts/en-US.cash.ts",
  ]) {
    const catalogo = await readFile(new URL(relativo, import.meta.url), "utf8");
    for (const chave of [
      "blockedTitle",
      "blockerCashRegisters_one",
      "blockerTableSessions_one",
      "blockerBills_one",
      "blockerTickets_one",
      "forceReasonLabel",
      "forceReasonPlaceholder",
      "forceReasonTooShort",
      "forceClose",
      "forceHint",
      "forceConfirm_one",
      "cashNotForceable_one",
    ]) {
      assert.match(
        catalogo,
        new RegExp(`\\n      ${chave}:`),
        `${relativo}: ${chave}`,
      );
    }
  }
});

/**
 * DINHEIRO NAO CONFERIDO NAO SAI POR UM CLIQUE.
 *
 * O painel passou a oferecer `force` — e `force` que valesse para os quatro
 * bloqueios juntos transformaria a contagem do dinheiro num aviso opcional:
 * dez caracteres de motivo e o turno fecharia com a gaveta aberta. O servidor
 * recusa caixa aberto com `SHIFT_CLOSE_CASH_OPEN`, que motivo nenhum derruba;
 * a tela tem de LER esse codigo e nao oferecer o campo de motivo ali.
 */
test("caixa aberto entra na lista mas NAO abre o caminho do force", () => {
  const comCaixa = readShiftCloseBlockers({
    payload: {
      code: "SHIFT_CLOSE_CASH_OPEN",
      blockers: {
        openCashRegisters: 1,
        openTableSessions: 2,
        unsettledBills: 0,
        pendingKitchenTickets: 0,
        total: 3,
      },
    },
  });
  // A lista aparece: o gerente precisa ver o caixa E o resto numa passada.
  assert.equal(comCaixa?.openCashRegisters, 1);
  assert.equal(comCaixa?.openTableSessions, 2);
  // Mas o gesto de forcar nao existe enquanto houver caixa aberto.
  assert.equal(forceIsPossible(comCaixa), false);

  assert.equal(
    forceIsPossible({
      openCashRegisters: 0,
      openTableSessions: 2,
      unsettledBills: 1,
      pendingKitchenTickets: 0,
      total: 3,
    }),
    true,
  );
  // Sem pendencia nenhuma nao ha o que forcar: o botao normal ja fecha.
  assert.equal(
    forceIsPossible({
      openCashRegisters: 0,
      openTableSessions: 0,
      unsettledBills: 0,
      pendingKitchenTickets: 0,
      total: 0,
    }),
    false,
  );
  assert.equal(forceIsPossible(null), false);
});

test("a tela esconde o force do caixa e exige confirmacao no resto", () => {
  // O painel decide pelo `forceIsPossible`, nao por `total > 0`.
  assert.match(cashCenter, /forceIsPossible/);
  // Caixa aberto ganha texto proprio dizendo que nao da para forcar.
  assert.match(cashCenter, /cash\.shift\.cashNotForceable/);
  // Confirmacao explicita ALEM do motivo: o botao nao acorda so por digitar.
  assert.match(cashCenter, /cash\.shift\.forceConfirm/);
  assert.match(
    cashCenter,
    /disabled=\{saving \|\| !motivoServe \|\| !confirmado\}/,
    "forcar exige motivo utilizavel E a confirmacao marcada",
  );
});
