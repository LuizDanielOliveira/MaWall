import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";

/**
 * Contrato de fonte do "desfazer" do KDS (E3, 02/09/2026): estado visual do
 * pendente, persistencia com expiracao (sobrevive a F5), baseline de chegada
 * ancorado em fila autoritativa (sem reimpressao em massa) e guarda de saida
 * no modo integrado. O teste montado do card prova a arvore; este prova que o
 * board e a folha usam o mesmo caminho.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const board = read("../kds/KdsBoard.tsx");
const card = read("../kds/KdsTicketCard.tsx");
const css = read("../kds/kds.css");
const section = read("../kds/KdsSection.tsx");

test("o pendente tem regra CSS propria e barra de progresso", () => {
  assert.match(css, /^\.kds-ticket\.is-pending \{/m);
  assert.match(css, /^\.kds-ticket-undo \{/m);
  assert.match(css, /^\.kds-ticket-undo-bar/m);
  assert.match(card, /className="kds-ticket-undo"/);
  assert.match(card, /role="status"/);
  assert.match(card, /undoProgress\(/);
});

test("o pendente e persistido com expiracao e restaurado contra a fila autoritativa", () => {
  assert.match(board, /savePendingActions\(/);
  assert.match(board, /loadPendingActions\(/);
  assert.match(board, /planPendingRestore\(/);
  // Vencido dentro da carencia: envia. Passou da carencia: avisa, nao envia.
  assert.match(board, /plan\.commitNow/);
  assert.match(board, /plan\.expired/);
  assert.match(board, /kds\.board\.pendingExpired/);
  // O numero da janela mora no modulo puro, nao duplicado no board.
  assert.doesNotMatch(board, /const UNDO_WINDOW_MS = /);
});

test("baseline de chegada so nasce de fila autoritativa (sem reimpressao em massa)", () => {
  assert.match(board, /resolveArrivals\(/);
  assert.match(board, /isRemoteDataRenderable\(remoteState\)/);
  assert.doesNotMatch(
    board,
    /if \(knownIds\.current === null\) \{\s*knownIds\.current = ids;\s*return;\s*\}/,
    "o baseline antigo, ancorado na primeira renderizacao, nao pode voltar",
  );
});

test("modo integrado protege a saida da pagina como o quiosque", () => {
  assert.match(section, /addEventListener\("beforeunload"/);
  assert.match(section, /pendingCount\.current > 0/);
});
