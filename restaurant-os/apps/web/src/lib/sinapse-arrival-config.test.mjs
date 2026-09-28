import assert from "node:assert/strict";
import test from "node:test";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * O PAINEL "SINAPSE CHEGADA" DAS CONFIGURACOES (Entregas V3 8.3) — a parte
 * PURA, chamada: o rascunho vem do servidor, o PUT leva so o que mudou, o
 * modo acima do teto nao e escolhivel, mudar o modo pede motivo, e a frase do
 * modo efetivo diz QUAL camada o segura.
 */
registerTsxHooks();

const {
  SINAPSE_NUMBER_RULES,
  arrivalIfMatch,
  buildArrivalBody,
  buildCourierCapacityBody,
  courierCapacityDraft,
  draftFromConfig,
  effectiveModeKey,
  modeSelectable,
} = await import("../components/settings/sinapse-arrival-config.ts");
const i18n = await initPtBrI18n();
const { default: ptBRSinapseConfig } =
  await import("../i18n/locales/parts/pt-BR.sinapseConfig.ts");
i18n.addResourceBundle("pt-BR", "translation", ptBRSinapseConfig, true, true);

const RULES = {
  waitAtStoreForReadyMaxSec: 900,
  serviceSec: 180,
  pickupSlackSec: 120,
  returnToStore: true,
  stationParallelism: 2,
  prepFallbackMinutes: 15,
  estimateSpeedKmh: 25,
  defaultCapacityUnits: 6,
  defaultMaxStops: 4,
};

function dto(over = {}) {
  return {
    revision: 3,
    source: "BRANCH",
    mode: {
      effective: "OBSERVE",
      limitedBy: "TENANT",
      env: "ASSIST",
      tenantAssist: false,
      branch: "OBSERVE",
      ceiling: "OBSERVE",
      ceilingLimitedBy: "TENANT",
      ...(over.mode ?? {}),
    },
    rules: { ...RULES, ...(over.rules ?? {}) },
    defaults: { ...RULES },
    updatedAt: null,
  };
}

test("rascunho do servidor: minutos na tela, segundos no fio; nada mudou -> nada a salvar", () => {
  const server = dto();
  const draft = draftFromConfig(server);
  assert.equal(draft.numbers.waitAtStoreForReadyMaxSec, "15");
  assert.equal(draft.numbers.serviceSec, "3");
  assert.equal(draft.numbers.stationParallelism, "2");
  assert.deepEqual(buildArrivalBody(server, draft), {
    body: null,
    problems: [],
  });
  assert.equal(arrivalIfMatch(server), '"3"');
  // Seis regras de espera (8.3) e o padrao de capacidade da filial (8.4).
  assert.equal(SINAPSE_NUMBER_RULES.length, 8);
  assert.equal(draft.numbers.defaultCapacityUnits, "6");
});

test("o PUT leva so o que mudou, na unidade do servidor", () => {
  const server = dto();
  const draft = draftFromConfig(server);
  draft.numbers.serviceSec = "4";
  draft.numbers.estimateSpeedKmh = "30";
  draft.returnToStore = false;
  assert.deepEqual(buildArrivalBody(server, draft), {
    body: { serviceSec: 240, estimateSpeedKmh: 30, returnToStore: false },
    problems: [],
  });
});

test("fora da faixa ou ilegivel: problema nomeado, nenhum corpo", () => {
  const server = dto();
  const draft = draftFromConfig(server);
  draft.numbers.serviceSec = "0,2";
  draft.numbers.stationParallelism = "dois";
  const { body, problems } = buildArrivalBody(server, draft);
  assert.equal(body, null);
  assert.deepEqual(
    problems.map((p) => [p.field, p.kind]),
    [
      ["serviceSec", "range"],
      ["stationParallelism", "invalid"],
    ],
  );
});

test("modo: ASSIST acima do teto nao e escolhivel; mudar o modo pede motivo", () => {
  const limited = dto();
  assert.equal(modeSelectable(limited, "ASSIST"), false);
  assert.equal(modeSelectable(limited, "OFF"), true);
  const draft = draftFromConfig(limited);
  draft.mode = "ASSIST";
  draft.reason = "ok";
  assert.deepEqual(
    buildArrivalBody(limited, draft).problems.map((p) => [p.field, p.kind]),
    [
      ["mode", "aboveCeiling"],
      ["reason", "required"],
    ],
  );
  const open = dto({
    mode: { ceiling: "ASSIST", ceilingLimitedBy: null, tenantAssist: true },
  });
  const ok = draftFromConfig(open);
  ok.mode = "ASSIST";
  ok.reason = "  piloto da doca  ";
  assert.deepEqual(buildArrivalBody(open, ok), {
    body: { mode: "ASSIST", reason: "piloto da doca" },
    problems: [],
  });
});

test("a frase do modo efetivo nomeia a camada que o segura", () => {
  const cases = [
    [{ effective: "ASSIST", limitedBy: null }, "A sugestão de saída aparece"],
    [
      { effective: "OFF", limitedBy: "ENV", env: "OFF" },
      "desligada pelo servidor",
    ],
    [
      { effective: "OBSERVE", limitedBy: "ENV", env: "OBSERVE" },
      "O servidor limita",
    ],
    [
      { effective: "OBSERVE", limitedBy: "TENANT" },
      "A empresa ainda não liberou",
    ],
    [{ effective: "OFF", limitedBy: "BRANCH" }, "desligada nesta filial"],
    [
      { effective: "OBSERVE", limitedBy: "BRANCH" },
      "Esta filial pediu só observar",
    ],
  ];
  for (const [mode, expected] of cases) {
    const line = i18n.t(effectiveModeKey(dto({ mode })));
    assert.ok(line.includes(expected), `${JSON.stringify(mode)} -> ${line}`);
  }
});

test("8.4 capacidade do entregador: vazio herda (null), o PATCH leva so o que mudou, fora da faixa nao sai", () => {
  const row = { id: "k1", name: "Ana", vehicle: "MOTO", isActive: true, capacityUnits: null, maxStops: 3 };
  const draft = courierCapacityDraft(row);
  assert.deepEqual(draft, { capacityUnits: "", maxStops: "3" });
  assert.deepEqual(buildCourierCapacityBody(row, draft), { body: null, problems: [] });
  assert.deepEqual(
    buildCourierCapacityBody(row, { capacityUnits: "8", maxStops: "3" }),
    { body: { capacityUnits: 8 }, problems: [] },
  );
  assert.deepEqual(
    buildCourierCapacityBody(row, { capacityUnits: "", maxStops: "" }),
    { body: { maxStops: null }, problems: [] },
  );
  assert.deepEqual(
    buildCourierCapacityBody(row, { capacityUnits: "51", maxStops: "0" }),
    { body: null, problems: ["capacityUnits", "maxStops"] },
  );
});
