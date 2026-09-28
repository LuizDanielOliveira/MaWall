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
  buildPackagingBody,
  buildRuleBody,
  courierCapacityDraft,
  draftFromConfig,
  effectiveModeKey,
  matrixStatusKey,
  modeSelectable,
  normalizeQualityTag,
  packagingDraft,
  parseQualityTags,
  qualityRowIfMatch,
  ruleDraft,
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

test("8.5 politicas: rascunho do servidor (servidor anterior vale WARN); o PUT leva so a politica que mudou", () => {
  const legacy = dto();
  const draft = draftFromConfig(legacy);
  assert.equal(draft.qualityLimitPolicy, "WARN");
  assert.equal(draft.loadCompatibilityPolicy, "WARN");
  assert.deepEqual(buildArrivalBody(legacy, draft), { body: null, problems: [] });
  const current = dto({
    rules: { qualityLimitPolicy: "WARN", loadCompatibilityPolicy: "WARN" },
  });
  assert.deepEqual(
    buildArrivalBody(current, {
      ...draftFromConfig(current),
      qualityLimitPolicy: "ENFORCE",
    }).body,
    { qualityLimitPolicy: "ENFORCE" },
  );
  assert.deepEqual(
    buildArrivalBody(current, {
      ...draftFromConfig(current),
      loadCompatibilityPolicy: "SEPARATE",
    }).body,
    { loadCompatibilityPolicy: "SEPARATE" },
  );
  assert.equal(
    i18n.t("settings.sinapseArrival.policies.WARN"),
    "só avisar na sugestão (o plano não muda)",
  );
});

test("8.5 marcas: a forma do servidor (sem acento, maiuscula, _); o que nao serve e dito", () => {
  assert.equal(normalizeQualityTag(" açaí gelado "), "ACAI_GELADO");
  assert.equal(normalizeQualityTag("80°C"), null);
  assert.deepEqual(parseQualityTags("quente, Frito; quente,, 80°C"), {
    tags: ["FRITO", "QUENTE"],
    invalid: ["80°C"],
  });
});

test("8.5 embalagem: POST com tudo; PUT so o que mudou; problemas antes de enviar", () => {
  const created = buildPackagingBody(null, {
    ...packagingDraft(null),
    name: "  Caixa   termica ",
    limit: "20",
    tags: "quente",
    incompatibleTags: "congelado",
  });
  assert.deepEqual(created, {
    body: {
      name: "Caixa termica",
      maxMinutesAfterReady: 20,
      tags: ["QUENTE"],
      incompatibleTags: ["CONGELADO"],
    },
    problems: [],
  });
  const row = {
    id: "p1",
    name: "Caixa termica",
    maxMinutesAfterReady: 20,
    tags: ["QUENTE"],
    incompatibleTags: ["CONGELADO"],
    isActive: true,
    revision: 4,
  };
  assert.deepEqual(buildPackagingBody(row, packagingDraft(row)), {
    body: null,
    problems: [],
  });
  assert.deepEqual(
    buildPackagingBody(row, { ...packagingDraft(row), limit: "", isActive: false })
      .body,
    { maxMinutesAfterReady: null, isActive: false },
  );
  assert.deepEqual(
    buildPackagingBody(row, {
      ...packagingDraft(row),
      name: "",
      limit: "241",
      incompatibleTags: "quente",
    }).problems,
    ["name", "limit", "conflict"],
  );
  assert.equal(qualityRowIfMatch(row), '"4"');
});

test("8.5 regra: alvo obrigatorio ao criar e imutavel depois; regra vazia nao sai", () => {
  assert.deepEqual(buildRuleBody(null, ruleDraft(null)).problems, [
    "target",
    "empty",
  ]);
  assert.deepEqual(
    buildRuleBody(null, {
      ...ruleDraft(null),
      targetType: "PRODUCT",
      targetId: "prod-1",
      limit: "8",
    }),
    {
      body: {
        targetType: "PRODUCT",
        targetId: "prod-1",
        packagingProfileId: null,
        maxMinutesAfterReady: 8,
        tags: [],
      },
      problems: [],
    },
  );
  const row = {
    id: "r1",
    targetType: "CATEGORY",
    targetId: "cat-1",
    targetName: "Pizzas",
    targetMissing: false,
    packagingProfileId: "p1",
    maxMinutesAfterReady: null,
    tags: [],
    isActive: true,
    revision: 2,
  };
  assert.deepEqual(
    buildRuleBody(row, { ...ruleDraft(row), packagingProfileId: "", limit: "12" })
      .body,
    { packagingProfileId: null, maxMinutesAfterReady: 12 },
  );
  assert.deepEqual(
    buildRuleBody(row, { ...ruleDraft(row), packagingProfileId: "" }).problems,
    ["empty"],
  );
});

test("8.5 textos da qualidade: regra da loja, nunca temperatura nem percentual", () => {
  const texts = JSON.stringify(ptBRSinapseConfig.settings.sinapseArrival.quality) +
    JSON.stringify(ptBRSinapseConfig.settings.sinapseArrival.policies);
  assert.doesNotMatch(texts, /°|temperatura|%/u);
  assert.match(texts, /depois de pronto/u);
});

test("8.6 roteirizador: MAPBOX sem orcamento nao sai; com orcamento, o PUT leva o que mudou; servidor anterior vale OFF e 0", () => {
  const legacy = dto();
  const draft = draftFromConfig(legacy);
  assert.equal(draft.matrixProvider, "OFF");
  assert.equal(draft.matrixBudget, "0");
  assert.deepEqual(buildArrivalBody(legacy, draft), { body: null, problems: [] });
  assert.deepEqual(
    buildArrivalBody(legacy, { ...draft, matrixProvider: "MAPBOX" }).problems,
    [{ field: "matrixBudget", kind: "requiredForProvider" }],
  );
  assert.deepEqual(
    buildArrivalBody(legacy, { ...draft, matrixBudget: "100001" }).problems,
    [{ field: "matrixBudget", kind: "range" }],
  );
  assert.deepEqual(
    buildArrivalBody(legacy, {
      ...draft,
      matrixProvider: "MAPBOX",
      matrixBudget: "500",
    }).body,
    { matrixDailyElementBudget: 500, matrixProvider: "MAPBOX" },
  );
});

test("8.6 roteirizador: a frase diz qual trava segura, sem prometer tempo medido", () => {
  const status = (over) => ({
    status: "DISABLED",
    disabledBy: "BRANCH",
    until: null,
    envElementsPerMinute: 0,
    tokenConfigured: false,
    usedToday: 0,
    profile: "driving",
    ...over,
  });
  const say = (matrix) => i18n.t(matrixStatusKey(matrix));
  assert.equal(say(null), "Sem informação do roteirizador neste servidor.");
  assert.equal(say(status({})), "Desligado nesta filial: a matriz é estimada.");
  assert.match(say(status({ disabledBy: "ENV" })), /teto por minuto zero/u);
  assert.match(say(status({ disabledBy: "TOKEN" })), /credencial/u);
  assert.match(
    say(status({ status: "QUOTA_EXHAUSTED", disabledBy: null })),
    /Orçamento do dia esgotado/u,
  );
  assert.equal(
    i18n.t("settings.sinapseArrival.router.usage", { used: 9, budget: 500 }),
    "Usados hoje: 9 de 500 elementos.",
  );
});
