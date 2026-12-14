import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * NOVO PEDIDO: O QUE FAZER COM CADA ERRO DE ENVIO (W0, 08/11/2026).
 *
 * Rede, tempo esgotado, 5xx e comando ainda rodando = INCERTO (congela e
 * reenvia a mesma chave). 4xx = RECUSA, com a linha nomeada marcada. Sem
 * caixa aberto = pergunta da carteira, nunca erro vermelho.
 */
const { classifyError, linesNamedIn } = loadComponent("features/novo-pedido/model/refusal.ts");

const line = (key, name, summary = "") => ({
  key,
  productId: key,
  name,
  qty: 1,
  modifiers: [],
  summary,
  note: "",
  unitCents: 100,
  baseCents: 100,
});
const LINES = [
  line("smash", "Smash Duplo", "Ao ponto · 2x Bacon"),
  line("batata", "Batata"),
  line("trufada", "Batata Trufada"),
];
const apiError = (status, message, payload = null) => Object.assign(new Error(message), { status, payload });

test("sem resposta, 5xx, 408 e 429: incerto (o pedido pode ter sido gravado)", () => {
  assert.deepEqual(classifyError(apiError(0, "Sem conexao"), LINES), { kind: "unknown" });
  assert.deepEqual(classifyError(apiError(503, "Indisponivel"), LINES), { kind: "unknown" });
  assert.deepEqual(classifyError(apiError(408, "Tempo"), LINES), { kind: "unknown" });
  assert.deepEqual(classifyError(new TypeError("Failed to fetch"), LINES), { kind: "unknown" });
});

test("comando ainda rodando no servidor: incerto, repetir a mesma chave e o certo", () => {
  const pending = apiError(409, "Em execucao", { code: "IDEMPOTENCY_COMMAND_PENDING" });
  assert.deepEqual(classifyError(pending, LINES), { kind: "unknown" });
});

test("sem caixa aberto: a pergunta da carteira", () => {
  const closed = apiError(409, "Nao ha caixa aberto", { code: "CASH_REGISTER_REQUIRED" });
  assert.deepEqual(classifyError(closed, LINES), { kind: "wallet" });
});

test("recusa nomeando o produto marca a linha certa (o nome mais longo vence)", () => {
  const refused = classifyError(apiError(400, "Produto indisponível: Batata Trufada."), LINES);
  assert.equal(refused.kind, "refused");
  assert.equal(refused.message, "Produto indisponível: Batata Trufada.");
  assert.deepEqual(refused.lineKeys, ["trufada"]);
});

test("opcao pausada (frase com o nome da escolha) marca a linha que a usa", () => {
  assert.deepEqual(linesNamedIn("Bacon não está disponível agora.", LINES), ["smash"]);
});

test("recusa sem nome conhecido nao marca linha nenhuma, mas mostra a frase", () => {
  const refused = classifyError(apiError(422, "Filial sem estacao de cozinha."), LINES);
  assert.deepEqual(refused, { kind: "refused", message: "Filial sem estacao de cozinha.", lineKeys: [] });
});
