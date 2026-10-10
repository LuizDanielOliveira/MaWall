import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import {
  aggregateRemoteDataSources,
  deriveRemoteDataState,
} from "./remote-data-state.ts";
import {
  releaseCapabilityQueryPolicy,
  channelOrdersQueryPolicy,
  resolveEffectiveFeatureFlagsState,
} from "./effective-feature-flags.js";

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

/*
 * Contrato: modulo desligado por parede de release (guard 404 fail-closed no
 * servidor) = estado `unavailable` — a consulta NEM MONTA e o strip do shell
 * nunca conta a fonte como "Falharam". O gate so age quando o servidor DISSE
 * o estado da capability; resposta antiga sem `releaseCapabilities` preserva
 * o comportamento atual e mantem falha real visivel.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const dashboard = read("../pages/OperationalDashboard.tsx");
const salon = read("../components/floor-map/SalonView.tsx");
const orders = read("../components/orders/OrdersCenter.tsx");
const provider = read("../app/feature-flags-context.tsx");
const signals = read("../components/layout/ShellSignalStrip.tsx");

test("orders-only activation mounts order reads without granting broad integration writes", () => {
  for (const scoped of [undefined, false, "true", true]) {
    const state = resolveEffectiveFeatureFlagsState({
      authenticated: true,
      queryStatus: "success",
      response: {
        flags: {},
        releaseCapabilities: {
          IFOOD_ORDERS_ENABLED: scoped,
          INTEGRATION_WRITES_ENABLED: false,
        },
      },
    });
    assert.equal(
      channelOrdersQueryPolicy(state),
      scoped === true ? "mount" : "unavailable",
    );
    assert.equal(
      releaseCapabilityQueryPolicy(state, "INTEGRATION_WRITES_ENABLED"),
      "unavailable",
    );
  }
  const pending = resolveEffectiveFeatureFlagsState({
    authenticated: true,
    queryStatus: "pending",
  });
  assert.equal(channelOrdersQueryPolicy(pending), "hold");
  const broad = resolveEffectiveFeatureFlagsState({
    authenticated: true,
    queryStatus: "success",
    response: {
      flags: {},
      releaseCapabilities: { INTEGRATION_WRITES_ENABLED: true },
    },
  });
  assert.equal(channelOrdersQueryPolicy(broad), "mount");
});

const readyWith = (releaseCapabilities) =>
  resolveEffectiveFeatureFlagsState({
    authenticated: true,
    queryStatus: "success",
    response: { releaseCapabilities },
  });

test("provider exposes whether the capability map is server-known", () => {
  assert.match(provider, /releaseCapabilitiesKnown: boolean/);
  assert.match(
    provider,
    /releaseCapabilitiesKnown,\s*\n\s*releaseCapabilities,/,
  );
});

test("dashboard gates delivery and channel queries at the origin", () => {
  // Politicas derivadas do mapa efetivo, com os nomes canonicos do catalogo.
  assert.match(
    dashboard,
    /releaseCapabilityQueryPolicy\(\s*effectiveFlags,\s*"DELIVERY_ENABLED",?\s*\)/,
  );
  assert.match(dashboard, /channelOrdersQueryPolicy\(effectiveFlags\)/);

  // /delivery/overview: capability off => a query do dashboard nem monta.
  assert.match(
    dashboard,
    /const canQueryDelivery =\s*\n\s*deliveryReleasePolicy === "mount" &&/,
  );

  // A fonte "delivery" do overview reporta unavailable, nunca erro: a
  // capability desligada entra como `allowed: false` em `overviewSourceState`
  // (que devolve "unavailable" antes de olhar qualquer observer), e `hold`
  // vira "loading".
  assert.match(
    dashboard,
    /delivery: overviewSourceState\(\{[\s\S]{0,400}allowed:\s*deliveryReleasePolicy !== "unavailable" &&[\s\S]{0,200}hold: deliveryReleasePolicy === "hold",/,
  );

  // /channel-orders/awaiting da campainha: sem INTEGRATION_WRITES_ENABLED a
  // consulta de canal nao monta (o link publico continua operando).
  assert.match(
    dashboard,
    /canAcceptChannel=\{\s*channelReleasePolicy === "mount" &&/,
  );
});

test("salon AI sources mirror the exact server guard modes", () => {
  // A lista permitida e a MESMA do guard de /assistant e /brain.
  assert.match(
    salon,
    /releaseCapabilityQueryPolicy\(\s*effectiveFlags,\s*"AI_MODE",\s*\["read-only", "confirm", "autonomous"\],?\s*\)/,
  );
  assert.match(
    salon,
    /const canUseAi = can\("report\.view"\) && aiReleasePolicy === "mount"/,
  );
  // Fonte auxiliar de IA continua reportando o proprio enabled ao shell:
  // capability off => enabled false => fora da agregacao do strip.
  assert.match(salon, /unavailable: !aiSourceEnabled/);
  assert.match(
    salon,
    /\{\s*state: aiState,\s*updatedAt: aiUpdatedAt,\s*enabled: aiSourceEnabled,\s*\}/,
  );
});

test("orders center channel queries never mount with the capability off", () => {
  assert.match(
    orders,
    /const canQueryChannel = channelReleasePolicy === "mount"/,
  );
  assert.match(
    orders,
    /enabled: Boolean\(token && canView && canQueryChannel\)/,
  );
  assert.match(
    orders,
    /enabled: Boolean\(token && canView && canReview && canQueryChannel\)/,
  );
});

test("capability off yields unavailable end to end and never counts as failed", () => {
  const off = readyWith({
    DELIVERY_ENABLED: false,
    INTEGRATION_WRITES_ENABLED: false,
    AI_MODE: "off",
  });

  // 1. A consulta nao monta.
  for (const [key, allowed] of [
    ["DELIVERY_ENABLED", undefined],
    ["INTEGRATION_WRITES_ENABLED", undefined],
    ["AI_MODE", ["read-only", "autonomous"]],
  ]) {
    assert.equal(
      releaseCapabilityQueryPolicy(off, key, allowed),
      "unavailable",
      key,
    );
  }

  // 2. A fonte reporta `unavailable` no kernel de estados remotos: uma query
  // desabilitada nao tem sinal de erro nem de fetch.
  const disabledQuerySignal = { isLoading: false, isFetching: false };
  const sourceState = deriveRemoteDataState({
    signals: [disabledQuerySignal],
    hasData: false,
    isEmpty: false,
    online: true,
    unavailable: true,
  });
  assert.equal(sourceState, "unavailable");

  // 3. O strip do shell nao conta o modulo desligado: fonte disabled fica de
  // fora da agregacao e as fontes saudaveis continuam mandando.
  assert.deepEqual(
    aggregateRemoteDataSources([
      { state: "ready", updatedAt: 7 },
      { state: sourceState, enabled: false },
    ]),
    { state: "ready", updatedAt: 7 },
  );
  assert.equal(
    aggregateRemoteDataSources([{ state: sourceState, enabled: false }]),
    null,
  );

  // 4. O rotulo de unavailable e separado do de falha no strip.
  assert.match(signals, /failed: t\("shell\.signals\.dataFailed"\)/);
  assert.match(signals, /unavailable: t\("shell\.signals\.dataUnavailable"\)/);
});

test("capability on and legacy responses keep today's behavior intact", () => {
  const on = readyWith({
    DELIVERY_ENABLED: true,
    INTEGRATION_WRITES_ENABLED: true,
    AI_MODE: "read-only",
  });
  assert.equal(releaseCapabilityQueryPolicy(on, "DELIVERY_ENABLED"), "mount");
  assert.equal(
    releaseCapabilityQueryPolicy(on, "INTEGRATION_WRITES_ENABLED"),
    "mount",
  );
  assert.equal(
    releaseCapabilityQueryPolicy(on, "AI_MODE", ["read-only", "autonomous"]),
    "mount",
  );

  // API antiga: sem o mapa, a consulta monta como hoje...
  const legacy = resolveEffectiveFeatureFlagsState({
    authenticated: true,
    queryStatus: "success",
    response: { flags: {} },
  });
  assert.equal(
    releaseCapabilityQueryPolicy(legacy, "DELIVERY_ENABLED"),
    "mount",
  );

  // ...e um 404 do guard SEM capability conhecida continua falha visivel.
  assert.equal(
    deriveRemoteDataState({
      signals: [{ isError: true, error: { kind: "validation", status: 404 } }],
      hasData: false,
      isEmpty: false,
      online: true,
    }),
    "failed",
  );
});
