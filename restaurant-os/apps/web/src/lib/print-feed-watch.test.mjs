import assert from "node:assert/strict";
import test from "node:test";

import {
  PRINT_FEED_DEVICE_KEY,
  PRINT_FEED_FALLBACK_INTERVAL_MS,
  describePrintFeedWatch,
  printFeedHeartbeatInterval,
  readPrintFeedDeviceId,
} from "./print-feed-watch.js";

/**
 * A impressao automatica so funciona com a aba aberta — decisao registrada e do
 * dono. O que se prova aqui e o AVISO que faltava, e sobretudo a honestidade
 * dele: a tela nunca pode dizer "ninguem imprimindo" quando o que aconteceu foi
 * "nao consegui perguntar". Um alarme falso manda o operador conferir a
 * impressora que esta boa, e ensina ele a ignorar o proximo, que sera real.
 */

const NOW = Date.parse("2026-08-29T20:00:00.000Z");

function status(overrides = {}) {
  return {
    watchers: [],
    lastBeatAtMs: null,
    configured: true,
    error: null,
    attended: false,
    unattendedSinceMs: null,
    heartbeatIntervalMs: 45_000,
    ...overrides,
  };
}

test("sem retrato a tela nao afirma nada", () => {
  assert.equal(describePrintFeedWatch(null, "dev-1").tone, "unknown");
  assert.equal(describePrintFeedWatch(undefined, "dev-1").tone, "unknown");
});

test("ambiente sem espelho nao vira acusacao de impressao parada", () => {
  const reading = describePrintFeedWatch(
    status({ configured: false }),
    "dev-1",
  );

  assert.equal(reading.tone, "unknown");
  // Sem espelho NAO e falha: e um ambiente que so enxerga um processo.
  assert.equal(reading.degraded, false);
});

test("leitura degradada se declara degradada, e nao vazia", () => {
  const reading = describePrintFeedWatch(
    status({ error: "PRINT_FEED_WATCH_TIMEOUT" }),
    "dev-1",
  );

  assert.equal(reading.tone, "unknown");
  assert.equal(reading.degraded, true);
});

test("distingue este aparelho de outro aparelho imprimindo", () => {
  const comEste = status({
    watchers: [{ deviceId: "dev-1", atMs: NOW, watchingSinceMs: null }],
    attended: true,
  });
  assert.equal(describePrintFeedWatch(comEste, "dev-1").tone, "printing-here");

  // O caixa da frente precisa saber que NAO e ele quem esta imprimindo hoje.
  assert.equal(
    describePrintFeedWatch(comEste, "dev-2").tone,
    "printing-elsewhere",
  );
});

test("sem nenhum vigia a tela pede acao e diz desde quando", () => {
  const reading = describePrintFeedWatch(
    status({ unattendedSinceMs: NOW - 600_000 }),
    "dev-1",
  );

  assert.equal(reading.tone, "unattended");
  assert.equal(reading.unattendedSinceMs, NOW - 600_000);
});

test("a identidade do aparelho sobrevive a carga e serve ao servidor", () => {
  const store = new Map();
  const storage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  };

  const first = readPrintFeedDeviceId(storage);
  const second = readPrintFeedDeviceId(storage);

  assert.equal(first, second);
  assert.equal(store.get(PRINT_FEED_DEVICE_KEY), first);
  // O servidor recusa o que nao casa com este formato: gerar aqui e recusar la
  // deixaria o batimento morto sem ninguem perceber.
  assert.match(first, /^[A-Za-z0-9_-]{8,64}$/);
});

test("storage bloqueado nao derruba o batimento", () => {
  const hostil = {
    getItem() {
      throw new Error("storage bloqueado");
    },
    setItem() {
      throw new Error("storage bloqueado");
    },
  };

  const id = readPrintFeedDeviceId(hostil);

  assert.match(id, /^[A-Za-z0-9_-]{8,64}$/);
});

test("identidade corrompida no storage e trocada por uma valida", () => {
  const store = new Map([[PRINT_FEED_DEVICE_KEY, "tem:dois:pontos"]]);
  const storage = {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, value),
  };

  const id = readPrintFeedDeviceId(storage);

  assert.match(id, /^[A-Za-z0-9_-]{8,64}$/);
  assert.notEqual(id, "tem:dois:pontos");
});

test("o intervalo do batimento vem do servidor, com limites", () => {
  assert.equal(printFeedHeartbeatInterval(status()), 45_000);
  assert.equal(
    printFeedHeartbeatInterval(null),
    PRINT_FEED_FALLBACK_INTERVAL_MS,
  );
  // Nem tempestade de requisicao, nem batimento que morre por TTL antes da
  // proxima batida.
  assert.equal(printFeedHeartbeatInterval(status({ heartbeatIntervalMs: 5 })), 5_000);
  assert.equal(
    printFeedHeartbeatInterval(status({ heartbeatIntervalMs: 60 * 60_000 })),
    5 * 60_000,
  );
});
