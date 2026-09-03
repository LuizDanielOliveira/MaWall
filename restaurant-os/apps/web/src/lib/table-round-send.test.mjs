import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { decideRoundSend } from "./table-round-send.ts";

/**
 * "Enviar rodada" era um no-op silencioso durante a janela em que o rascunho
 * ainda nao tinha voltado do servidor, e ignorava a linha otimista que a fila
 * nao conseguiu gravar. Os dois desfechos agora tem NOME.
 */

test("sem rascunho na fonte da verdade, o envio avisa — nunca sai calado", () => {
  assert.deepEqual(decideRoundSend({ falhas: 0, rascunho: null }), {
    acao: "sem-rascunho",
  });
  assert.deepEqual(
    decideRoundSend({ falhas: 0, rascunho: { id: "o1", items: [] } }),
    { acao: "sem-rascunho" },
  );
  assert.deepEqual(
    decideRoundSend({ falhas: 0, rascunho: { id: "o1" } }),
    { acao: "sem-rascunho" },
  );
});

test("item otimista que falhou SEGURA a rodada: cozinha nao recebe pela metade", () => {
  assert.deepEqual(
    decideRoundSend({ falhas: 1, rascunho: { id: "o1", items: [{}, {}] } }),
    { acao: "bloqueado-por-falha", falhas: 1 },
  );
  assert.deepEqual(
    decideRoundSend({ falhas: 2, rascunho: null }),
    { acao: "bloqueado-por-falha", falhas: 2 },
    "a falha e a informacao mais urgente, mesmo sem rascunho",
  );
});

test("rascunho de verdade com item envia, e diz QUAL pedido", () => {
  assert.deepEqual(
    decideRoundSend({ falhas: 0, rascunho: { id: "order-9", items: [{}] } }),
    { acao: "enviar", orderId: "order-9" },
  );
});

// ---------------------------------------------------------------------------
// A fiacao na tela: a decisao acima so vale se o modal de fato a usar, e se
// parar de decidir pelo `draftOrder` capturado no render.

const modal = await readFile(
  new URL("../components/table-action/TableOperationModal.tsx", import.meta.url),
  "utf8",
).then((texto) => texto.replace(/\r\n/g, "\n"));

test("o envio nao decide mais pelo rascunho do render", () => {
  assert.doesNotMatch(
    modal,
    /if \(!draftOrder \|\| \(draftOrder\.items \?\? \[\]\)\.length === 0\) return;/,
    "esse era o no-op silencioso: sai sem toast, sem erro, sem mudar estado",
  );
  assert.match(
    modal,
    /async function relerRascunho\(\)[\s\S]*?queryClient\.fetchQuery\(\{[\s\S]*?queryKey: \["table-session-detail", tableSessionId\]/,
    "o rascunho e relido da fonte da verdade depois de a fila drenar",
  );
  assert.match(
    modal,
    /const decisao = decideRoundSend\(\{\s*\n?\s*falhas: falhasRef\.current\.size,\s*\n?\s*rascunho: rascunhoAtual,\s*\n?\s*\}\);/,
  );
  assert.match(modal, /tableOp\.toasts\.sendWithoutDraft/);
  assert.match(modal, /api\.sendOrder\(\s*\n?\s*token as string,\s*\n?\s*decisao\.orderId/);
});

test("item otimista falho e contado num ref, e o ref e limpo nos tres desfechos", () => {
  assert.match(modal, /falhasRef\.current\.add\(entrada\.key\)/);
  assert.match(modal, /falhasRef\.current\.delete\(entrada\.key\)/);
  // repetir, descartar e trocar de mesa nao podem deixar a guarda armada.
  assert.match(
    modal,
    /function repetirPendente\(key: string\)[\s\S]*?falhasRef\.current\.delete\(key\)/,
  );
  assert.match(
    modal,
    /function descartarPendente\(key: string\)[\s\S]*?falhasRef\.current\.delete\(key\)/,
  );
  assert.match(
    modal,
    /bufferRef\.current\.clear\(\);\s*\n\s*falhasRef\.current\.clear\(\);/,
  );
  assert.match(modal, /tableOp\.toasts\.sendBlockedByFailedItems/);
});

test("um envio por vez: dois toques nao fecham duas rodadas", () => {
  assert.match(
    modal,
    /if \(enviandoRef\.current\) return;\s*\n\s*enviandoRef\.current = true;/,
  );
});
