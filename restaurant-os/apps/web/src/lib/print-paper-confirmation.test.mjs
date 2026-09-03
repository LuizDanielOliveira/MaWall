import assert from "node:assert/strict";
import test from "node:test";
import {
  nextPrintStage,
  paperConfirmed,
  shouldAskForPaper,
} from "./print-paper-confirmation.ts";

/**
 * O carimbo de "comanda impressa" nao pode nascer de um clique em Imprimir.
 * Ate 02/09/2026 nascia: a auditoria e o `printedOnce` eram gravados ANTES do
 * dialogo do sistema, e cancelar produzia o mesmo resultado que imprimir.
 */

function reproduzir(eventos) {
  return eventos.reduce(
    (estagio, evento) => nextPrintStage(estagio, evento),
    "idle",
  );
}

test("clicar em Imprimir NAO confirma papel: so abre o dialogo", () => {
  const estagio = reproduzir(["print-requested"]);
  assert.equal(estagio, "dialog");
  assert.equal(paperConfirmed(estagio), false);
  assert.equal(shouldAskForPaper(estagio), false);
});

test("afterprint pergunta, nao responde — ele dispara TAMBEM no cancelamento", () => {
  const estagio = reproduzir(["print-requested", "afterprint"]);
  assert.equal(estagio, "asking");
  assert.equal(shouldAskForPaper(estagio), true);
  assert.equal(
    paperConfirmed(estagio),
    false,
    "dialogo fechado nao e prova de papel",
  );
});

test("so o SIM do operador autoriza o carimbo permanente", () => {
  const confirmado = reproduzir([
    "print-requested",
    "afterprint",
    "paper-confirmed",
  ]);
  assert.equal(confirmado, "confirmed");
  assert.equal(paperConfirmed(confirmado), true);
});

test("cancelou no dialogo e disse que nao saiu: nada e carimbado", () => {
  const negado = reproduzir([
    "print-requested",
    "afterprint",
    "paper-denied",
  ]);
  assert.equal(negado, "denied");
  assert.equal(paperConfirmed(negado), false);
});

test("fechar a previa NAO apaga a pergunta: ela espera resposta", () => {
  // Ate 03/09/2026 fechar com a pergunta aberta voltava para "idle": a
  // pergunta sumia, nada era carimbado (correto) e o claim reoferecia a MESMA
  // comanda — o operador via a mesma folha de novo sem entender por que.
  const fechado = reproduzir([
    "print-requested",
    "afterprint",
    "preview-closed",
  ]);
  assert.equal(fechado, "asking");
  assert.equal(shouldAskForPaper(fechado), true);
  assert.equal(paperConfirmed(fechado), false);

  // Respondida, a previa fecha normalmente.
  assert.equal(nextPrintStage("denied", "preview-closed"), "idle");
  assert.equal(nextPrintStage("confirmed", "preview-closed"), "idle");
  assert.equal(nextPrintStage("dialog", "preview-closed"), "idle");
});

test("afterprint avulso (fora de um print deste botao) nao inventa pergunta", () => {
  assert.equal(nextPrintStage("idle", "afterprint"), "idle");
  assert.equal(nextPrintStage("confirmed", "afterprint"), "confirmed");
});

test("resposta fora de hora nao vira confirmacao", () => {
  assert.equal(nextPrintStage("dialog", "paper-confirmed"), "dialog");
  assert.equal(nextPrintStage("idle", "paper-confirmed"), "idle");
  assert.equal(paperConfirmed(nextPrintStage("idle", "paper-confirmed")), false);
});
