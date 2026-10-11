import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * O que sobrou do contrato do painel da maquininha (auditoria de testes, item
 * 12, fase 2, continuacao): so a FOLHA, que nao tem forma de executar aqui.
 *
 * O comportamento virou execucao: `point-terminal-panel.behavior` monta o
 * `PointTerminalPanel` real (troca da ativa com confirmacao, parede de release
 * que nao tranca a saida, discover que adota o retrato, recusas traduzidas,
 * teto do apelido, foco, radiogroup e progresso escopado), e o servidor fica
 * em `payment-terminals.reconcile.spec` (reconciliacao, 503 com o setimo
 * motivo no discover, no parear e no reativar, teto de 40 no DTO) e em
 * `payment-terminals.release-wall.spec`.
 */
const styles = readFileSync(
  new URL("../components/settings/point-terminal-panel.css", import.meta.url),
  "utf8",
);

test("a faixa da parede de release tem pintura propria, nao a de erro", () => {
  assert.match(styles, /\.ptp__notice \{/);
});
