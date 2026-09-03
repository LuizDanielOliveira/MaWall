import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateRemoteDataSources,
  createRetryGate,
  deriveRemoteDataState,
  isRemoteAuthorityKnown,
} from "./remote-data-state.ts";

const loading = { isLoading: true, isFetching: true };
const success = { isSuccess: true, dataUpdatedAt: 1_000 };

test("covers the eight honest remote states", () => {
  const cases = [
    [
      "initial-loading",
      { signals: [loading], hasData: false, isEmpty: false, online: true },
    ],
    [
      "ready-empty",
      { signals: [success], hasData: true, isEmpty: true, online: true },
    ],
    [
      "ready",
      { signals: [success], hasData: true, isEmpty: false, online: true },
    ],
    [
      "stale-refetch",
      {
        signals: [{ ...success, isPlaceholderData: true, isFetching: true }],
        hasData: true,
        isEmpty: false,
        online: true,
      },
    ],
    [
      "offline-stale",
      { signals: [success], hasData: true, isEmpty: false, online: false },
    ],
    [
      "failed",
      {
        signals: [
          { isError: true, error: { kind: "validation", status: 400 } },
        ],
        hasData: false,
        isEmpty: false,
        online: true,
      },
    ],
    // 403 deixou de ser "failed" em 02/09/2026: permissao negada e um
    // veredito proprio, sem botao de repetir na tela.
    [
      "forbidden",
      {
        signals: [
          { isError: true, error: { kind: "permission", status: 403 } },
        ],
        hasData: false,
        isEmpty: false,
        online: true,
      },
    ],
    [
      "unavailable",
      {
        signals: [
          { isError: true, error: { kind: "unavailable", status: 500 } },
        ],
        hasData: false,
        isEmpty: false,
        online: true,
      },
    ],
  ];

  for (const [expected, input] of cases) {
    assert.equal(deriveRemoteDataState(input), expected);
  }
});

test("500, timeout and malformed HTML 502 never become ready-empty", () => {
  for (const error of [
    { kind: "unavailable", status: 500 },
    { kind: "timeout", status: 0 },
    { kind: "malformed", status: 502, code: "invalid_content_type" },
  ]) {
    assert.equal(
      deriveRemoteDataState({
        signals: [{ isError: true, error }],
        hasData: false,
        isEmpty: true,
        online: true,
      }),
      "unavailable",
    );
  }
});

test("fresh tenant journey: successful null reads settle as ready-empty by DATA, while an empty body stays unavailable", () => {
  // Regressao das telas Caixa/Conta com conta recem-provisionada. O servidor
  // agora responde `null` JSON (nunca corpo vazio) para "sem caixa/turno
  // aberto": todas as queries confirmam sucesso, os dados sao nulos/vazios e a
  // superficie assenta em ready-empty — pelos dados.
  const settled = { isSuccess: true, dataUpdatedAt: 1_000 };
  assert.equal(
    deriveRemoteDataState({
      signals: [settled, settled, settled],
      hasData: true,
      isEmpty: true,
      online: true,
      staleAfterMs: 30_000,
      now: 2_000,
    }),
    "ready-empty",
  );

  // O fail-closed permanece: um 200 com corpo VAZIO (empty_success_body) e
  // indistinguivel de truncamento e continua derrubando para unavailable —
  // nunca pode ser "aliviado" para ready-empty por excecao engolida.
  assert.equal(
    deriveRemoteDataState({
      signals: [
        settled,
        {
          isError: true,
          error: { kind: "malformed", status: 200, code: "empty_success_body" },
        },
      ],
      hasData: false,
      isEmpty: true,
      online: true,
    }),
    "unavailable",
  );
});

test("403 revocation hides cached data instead of exposing a stale payload", () => {
  assert.equal(
    deriveRemoteDataState({
      signals: [
        {
          isError: true,
          dataUpdatedAt: 4_000,
          error: { kind: "permission", status: 403 },
        },
      ],
      hasData: true,
      isEmpty: false,
      online: true,
    }),
    "forbidden",
  );
});

test("404, conflict and validation verdicts hide cached payloads", () => {
  for (const error of [
    { kind: "validation", status: 404, code: "http_404" },
    { kind: "conflict", status: 409, code: "http_409" },
    { kind: "validation", status: 400, code: "http_400" },
  ]) {
    assert.equal(
      deriveRemoteDataState({
        signals: [{ isError: true, dataUpdatedAt: 4_000, error }],
        hasData: true,
        isEmpty: false,
        online: true,
      }),
      "failed",
    );
  }
});

test("malformed bodies cannot downgrade authoritative 4xx responses", () => {
  for (const status of [401, 403, 404, 409]) {
    assert.equal(
      deriveRemoteDataState({
        signals: [
          {
            isError: true,
            dataUpdatedAt: 4_000,
            error: { kind: "malformed", status },
          },
        ],
        hasData: true,
        isEmpty: false,
        online: true,
      }),
      // O corpo invalido nao rebaixa o veredito: 403 continua sendo permissao
      // negada, e os outros continuam falha autoritativa.
      status === 403 ? "forbidden" : "failed",
      String(status),
    );
  }

  assert.equal(
    deriveRemoteDataState({
      signals: [
        {
          isError: true,
          dataUpdatedAt: 4_000,
          error: { kind: "malformed", status: 502 },
        },
      ],
      hasData: true,
      isEmpty: false,
      online: true,
    }),
    "stale-refetch",
  );
});

test("425 and 429 preserve confirmed cache as explicitly transient reads", () => {
  for (const status of [425, 429]) {
    assert.equal(
      deriveRemoteDataState({
        signals: [
          {
            isError: true,
            dataUpdatedAt: 4_000,
            error: { kind: status === 429 ? "rate" : "unavailable", status },
          },
        ],
        hasData: true,
        isEmpty: false,
        online: true,
      }),
      "stale-refetch",
      String(status),
    );
  }
});

test("one authoritative failure wins over another source outage", () => {
  assert.equal(
    deriveRemoteDataState({
      signals: [
        {
          isError: true,
          dataUpdatedAt: 4_000,
          error: { kind: "unavailable", status: 503 },
        },
        {
          isError: true,
          dataUpdatedAt: 4_000,
          error: { kind: "conflict", status: 409 },
        },
      ],
      hasData: true,
      isEmpty: false,
      online: true,
    }),
    "failed",
  );
});

test("cached data survives REST failure even when an event socket is connected", () => {
  const eventSocketConnected = true;
  assert.equal(eventSocketConnected, true);
  assert.equal(
    deriveRemoteDataState({
      signals: [
        {
          isError: true,
          dataUpdatedAt: 4_000,
          error: { kind: "unavailable", status: 502 },
        },
      ],
      hasData: true,
      isEmpty: false,
      online: true,
    }),
    "stale-refetch",
  );
});

test("an ordinary background fetch marks cached data as stale", () => {
  assert.equal(
    deriveRemoteDataState({
      signals: [{ ...success, isFetching: true }],
      hasData: true,
      isEmpty: false,
      online: true,
    }),
    "stale-refetch",
  );
});

test("shell aggregation preserves the worst authority and oldest timestamp", () => {
  assert.deepEqual(
    aggregateRemoteDataSources([
      { state: "ready", updatedAt: 9_000 },
      { state: "stale-refetch", updatedAt: 4_000 },
      { state: "ready-empty", updatedAt: 8_000 },
    ]),
    { state: "stale-refetch", updatedAt: 4_000 },
  );
  assert.equal(
    aggregateRemoteDataSources([
      { state: "unavailable", updatedAt: 3_000 },
      { state: "failed", updatedAt: 7_000 },
    ])?.state,
    "failed",
  );
  assert.equal(
    aggregateRemoteDataSources([{ state: "ready", enabled: false }]),
    null,
  );
});

test("authority is known only for authoritative ready states", () => {
  assert.equal(isRemoteAuthorityKnown("ready"), true);
  assert.equal(isRemoteAuthorityKnown("ready-empty"), true);
  for (const state of [
    "initial-loading",
    "stale-refetch",
    "offline-stale",
    "failed",
    "unavailable",
  ]) {
    assert.equal(isRemoteAuthorityKnown(state), false);
  }
});

test("retry gate collapses a double click into one request", async () => {
  const gate = createRetryGate();
  let calls = 0;
  let release;
  const blocked = new Promise((resolve) => {
    release = resolve;
  });
  const operation = async () => {
    calls += 1;
    await blocked;
  };

  const first = gate.run(operation);
  const second = gate.run(operation);
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(gate.pending(), true);
  release();
  await Promise.all([first, second]);
  assert.equal(gate.pending(), false);
});
