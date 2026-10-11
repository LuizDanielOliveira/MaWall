import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * PAINEL DE MFA — o que sobra como contrato de folha de estilo.
 *
 * Os oito achados da auditoria de 03/09/2026 (tela-auth.md) viraram
 * comportamento em `mfa-panel.behavior.test.mjs`, que monta o painel real
 * (auditoria de testes, item 12, fase 2, continuacao, 11/10/2026). O que nao
 * se prova montando e a FOLHA: o jsdom nao calcula cor, entao a classe de
 * perigo e o QR em preto sobre branco precisam ter regra no `mfa.css`.
 */
const css = readFileSync(
  new URL("../mfa.css", import.meta.url),
  "utf8",
).replace(/\r\n/g, "\n");

test("zero codigos tem tom proprio na folha", () => {
  assert.match(css, /\.mfa-settings-warning\.is-danger \{/);
});

test("o QR desenhado tem regra propria na folha", () => {
  assert.match(css, /\.mfa-qr-code \{/);
});
