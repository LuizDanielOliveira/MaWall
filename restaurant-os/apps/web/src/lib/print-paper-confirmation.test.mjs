import assert from "node:assert/strict";
import test from "node:test";
import {
  nextPrintStage,
  printDialogOpen,
  printFinished,
} from "./print-paper-confirmation.ts";

/**
 * A previa nao pergunta mais se o papel saiu (decisao do dono, 07/11/2026):
 * o dialogo do sistema fechou, a impressao conta como feita. O que continua
 * proibido e o clique em Imprimir sozinho virar carimbo, e um `afterprint`
 * que este botao nao pediu virar impressao.
 */

function reproduzir(eventos) {
  return eventos.reduce(
    (estagio, evento) => nextPrintStage(estagio, evento),
    "idle",
  );
}

test("clicar em Imprimir nao conta como impresso: so abre o dialogo", () => {
  const estagio = reproduzir(["print-requested"]);
  assert.equal(estagio, "dialog");
  assert.equal(printDialogOpen(estagio), true);
  assert.equal(printFinished(estagio), false);
});

test("o dialogo fechou: impresso, sem pergunta", () => {
  const estagio = reproduzir(["print-requested", "afterprint"]);
  assert.equal(estagio, "printed");
  assert.equal(printFinished(estagio), true);
  assert.equal(printDialogOpen(estagio), false);
});

test("afterprint avulso (fora de um print deste botao) nao vira impressao", () => {
  assert.equal(reproduzir(["afterprint"]), "idle");
  assert.equal(printFinished(reproduzir(["afterprint"])), false);
});

test("fechar a previa sempre volta a ocioso: nada segura a previa", () => {
  assert.equal(reproduzir(["print-requested", "preview-closed"]), "idle");
  assert.equal(
    reproduzir(["print-requested", "afterprint", "preview-closed"]),
    "idle",
  );
});

test("imprimir de novo abre outro dialogo", () => {
  assert.equal(
    reproduzir(["print-requested", "afterprint", "print-requested"]),
    "dialog",
  );
});
