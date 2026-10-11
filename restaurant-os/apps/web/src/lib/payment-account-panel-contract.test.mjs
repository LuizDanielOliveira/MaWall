import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * O que sobrou do contrato do painel da conta que recebe (auditoria de testes,
 * item 12, fase 2, continuacao): so a FOLHA, que nao tem forma de executar
 * aqui — os dois crachas que nao podem ser verdes precisam de pintura propria.
 *
 * O comportamento virou execucao: `payment-account-panel.behavior` monta o
 * `PaymentAccountPanel` real (cracha de teste e de autorizacao vencida, Pix e
 * cartao que a loja nao oferece, troca com confirmacao, suspensa sem botao e
 * com a recusa traduzida, retorno do provedor cruzado com o status,
 * desvincular com foco e maquininha reconsultada, pendente cancelado direto,
 * renovacao e plural nos dois idiomas). O servidor fica em
 * `mercadopago-oauth.service.spec` (regua da vitrine, suspensa antes de
 * escrever, pendente apagado, e o controller devolvendo o codigo proprio).
 */
const css = readFileSync(
  new URL("../components/settings/payment-account-panel.css", import.meta.url),
  "utf8",
);

test("os crachas de conta de teste e de autorizacao vencida tem pintura propria", () => {
  assert.match(css, /\.pac__badge--vencida \{/);
  assert.match(css, /\.pac__badge--sandbox_linked \{/);
});
