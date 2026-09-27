import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

const { queueReasons } =
  await import("../components/delivery/queue-readiness.ts");

/*
 * U04 — O MOTIVO DA FILA DE SAIDAS (27/09/2026), as decisoes puras.
 *
 * Nunca "pronto" por ausencia; hora ilegivel some; agendado so no futuro;
 * cozinha e reserva sao fatos independentes. A frase na tela (e o catalogo)
 * esta em `delivery-run-dock.behavior.test.mjs` (U04).
 */

const NOW = Date.parse("2026-09-27T15:00:00.000Z");
const at = (minutesFromNow) =>
  new Date(NOW + minutesFromNow * 60_000).toISOString();

test("os tres estados do servidor viram um motivo cada", () => {
  assert.deepEqual(
    queueReasons(
      { kitchenState: "READY", kitchenReadyAt: at(-4), scheduledFor: null },
      NOW,
    ),
    [{ kind: "ready", at: at(-4) }],
  );
  assert.deepEqual(
    queueReasons(
      { kitchenState: "READY", kitchenReadyAt: null, scheduledFor: null },
      NOW,
    ),
    [{ kind: "ready", at: null }],
  );
  assert.deepEqual(
    queueReasons(
      { kitchenState: "IN_KITCHEN", kitchenReadyAt: null, scheduledFor: null },
      NOW,
    ),
    [{ kind: "inKitchen" }],
  );
  assert.deepEqual(
    queueReasons(
      { kitchenState: null, kitchenReadyAt: null, scheduledFor: at(90) },
      NOW,
    ),
    [{ kind: "scheduled", at: at(90) }],
  );
});

test("nulo, servidor antigo, valor desconhecido e reserva vencida: nenhum motivo", () => {
  assert.deepEqual(
    queueReasons(
      { kitchenState: null, kitchenReadyAt: null, scheduledFor: null },
      NOW,
    ),
    [],
  );
  assert.deepEqual(
    queueReasons({}, NOW),
    [],
    "servidor antigo nao manda os campos",
  );
  assert.deepEqual(queueReasons({ kitchenState: "PLATING" }, NOW), []);
  assert.deepEqual(
    queueReasons({ scheduledFor: at(-1) }, NOW),
    [],
    "a reserva ja passou",
  );
  assert.deepEqual(
    queueReasons({ scheduledFor: at(0) }, NOW),
    [],
    "agora nao e futuro",
  );
});

test("hora ilegivel nao entra e nao derruba; cozinha e reserva aparecem juntas", () => {
  assert.deepEqual(
    queueReasons(
      { kitchenState: "READY", kitchenReadyAt: "ontem", scheduledFor: "logo" },
      NOW,
    ),
    [{ kind: "ready", at: null }],
  );
  assert.deepEqual(
    queueReasons({ kitchenState: "IN_KITCHEN", scheduledFor: at(45) }, NOW),
    [{ kind: "inKitchen" }, { kind: "scheduled", at: at(45) }],
  );
});
