import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";

import {
  CURSOR_PAGE_SCHEMA_ID,
  MalformedCursorPageError,
  parseCursorPage,
} from "./cursor-page.js";
import {
  deriveRemoteDataState,
  isRemoteAvailabilityError,
} from "./remote-data-state.ts";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const apiClient = read("./api.ts");
const serverCursor = read(
  "../../../../services/api/src/common/pagination/cursor-page.ts",
);

test("o envelope de cursor completo atravessa sem invencao", () => {
  const page = {
    items: [{ id: "order-1" }],
    nextCursor: "opaque-token",
    hasMore: true,
    asOf: "2026-08-15T05:00:00.000Z",
  };

  assert.deepEqual(parseCursorPage(page), page);
});

test("array e { data } legados viram UMA pagina, sem token de continuacao", () => {
  const items = [{ id: "run-1" }];
  const observedAt = "2026-08-15T05:00:00.000Z";

  assert.deepEqual(parseCursorPage(items, observedAt), {
    items,
    nextCursor: null,
    hasMore: false,
    asOf: observedAt,
  });
  assert.deepEqual(parseCursorPage({ data: items }, observedAt), {
    items,
    nextCursor: null,
    hasMore: false,
    asOf: observedAt,
  });
});

test("items vazio e pagina vazia legitima; items nao-array e defeito de contrato", () => {
  // A UNICA forma vazia que o servidor emite: `page()` monta items a partir de
  // rows.slice(0, limit) — array sempre, inclusive de comprimento zero.
  assert.match(serverCursor, /const items = rows\.slice\(0, request\.limit\)/);
  assert.deepEqual(
    parseCursorPage({ items: [], nextCursor: null, hasMore: false, asOf: "x" }),
    {
      items: [],
      nextCursor: null,
      hasMore: false,
      asOf: "x",
    },
  );

  // `items: null` NAO e pagina vazia: nenhuma rota do servidor pode emitir
  // isso, entao aceita-lo transformaria perda de dados em "nada por aqui".
  for (const broken of [
    { items: null },
    { items: { 0: "order-1" } },
    { items: "order-1" },
    { data: null },
    { unexpected: true },
    null,
    "texto",
  ]) {
    assert.throws(
      () => parseCursorPage(broken),
      MalformedCursorPageError,
      JSON.stringify(broken),
    );
  }
});

test("defeito de forma nao se disfarca de 502 do gateway", () => {
  let thrown;
  try {
    parseCursorPage({ items: null });
  } catch (error) {
    thrown = error;
  }

  assert.ok(thrown instanceof MalformedCursorPageError);
  // O status e o REAL da resposta: o servidor respondeu 200, o corpo e que
  // esta fora do contrato. 502 era fabricacao do cliente.
  assert.equal(thrown.status, 200);
  assert.notEqual(thrown.status, 502);
  assert.equal(thrown.kind, "malformed");
  assert.equal(thrown.code, "cursor_shape_mismatch");
  assert.equal(thrown.schemaId, CURSOR_PAGE_SCHEMA_ID);
  assert.deepEqual(thrown.payload, { items: null });
});

test("api.ts repassa kind/code/schemaId em vez de reconstruir um status", () => {
  // O 502 fabricado nao pode voltar: so o comentario que explica a troca pode
  // citar o literal antigo.
  assert.equal(
    apiClient.includes('throw new ApiError("Invalid cursor response"'),
    false,
  );
  const start = apiClient.indexOf("function normalizeCursorPage<T>(");
  assert.ok(start > 0, "normalizeCursorPage deve continuar em api.ts");
  const block = apiClient.slice(start, apiClient.indexOf("\n}\n", start));
  assert.match(block, /parseCursorPage<T>\(payload\)/);
  assert.match(block, /error instanceof MalformedCursorPageError/);
  assert.match(block, /i18n\.t\("api\.errors\.malformed"\)/);
  assert.match(
    block,
    /error\.status,\s*error\.payload,\s*error\.kind,\s*error\.code,\s*null,\s*error\.schemaId,/,
    "o ApiError deve herdar o status/kind/code/schemaId do defeito de forma",
  );
});

test("a chave de mensagem existe nos DOIS catalogos", () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const catalog = read(`../i18n/locales/${locale}.ts`);
    const errors = catalog.slice(
      catalog.indexOf("    errors: {", catalog.indexOf("  api: {")),
    );
    assert.match(errors, /malformed:/, locale);
  }
});

test("o estado remoto do defeito de forma nao piora com o status honesto", () => {
  // O kernel ja classifica "malformed" como falha de disponibilidade (a linha
  // "HTML 502" da matriz de UI-01). Trocar 502 por 200 nao muda a tela: muda
  // o DIAGNOSTICO — kind/code/schemaId apontam para o contrato quebrado em vez
  // de um gateway que nunca respondeu. A tela segue oferecendo Retry, agora
  // com o defeito nomeado no erro que o operador reporta.
  const malformed = {
    kind: "malformed",
    status: 200,
    code: "cursor_shape_mismatch",
  };
  assert.equal(isRemoteAvailabilityError(malformed), true);
  assert.equal(
    deriveRemoteDataState({
      signals: [{ isError: true, error: malformed }],
      hasData: false,
      isEmpty: false,
      online: true,
    }),
    "unavailable",
  );
  // E o essencial: NUNCA vira pagina vazia silenciosa.
  assert.notEqual(
    deriveRemoteDataState({
      signals: [{ isError: true, error: malformed }],
      hasData: false,
      isEmpty: false,
      online: true,
    }),
    "ready-empty",
  );
});
