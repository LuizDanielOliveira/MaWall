import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import {
  BETA_PROFILE,
  derivedPromotionBlockerCodes,
} from "../lib/release-candidate.mjs";
import { createGitRunner as createAsyncGitRunner } from "../lib/release-runner.mjs";
import { RAILWAY_RELEASE_SERVICES } from "../lib/railway-inventory.mjs";
import {
  CLAUDE_PRODUCTION_AI_MODE,
  GO_PROOF_PREFIX,
  PROOF_VALIDATORS,
  RELEASE_SCOPE_REPO_PATH,
  deployedInputsMatch,
  evaluateProgramGates,
  evaluateProofs,
  explainInventoryFindings,
  gateRequirements,
  gateSuitePaths,
  gateSuiteProblems,
  loadScopeContextFromTree,
  programTruthAuthorityProblems,
  proofContext,
  releaseScopeProblems,
  scopeProductionReadingProblems,
  wallClassification,
} from "../lib/release-scope.mjs";
import { createSandbox } from "./helpers/git-sandbox.mjs";
import {
  CAPTURED_AT,
  CONTEXT,
  INVENTORY,
  MANIFEST,
  PRODUCTION_SHA,
  PROGRAM_TRUTH,
  ROLLBACK_SHA,
  SCOPE,
  WALL_SOURCES,
  allValidEntries,
  entryFor,
  claudePayloads,
  envelope,
  gateSuiteFiles,
  scopeReading,
  validPayloads,
} from "./helpers/go-w1-fixtures.mjs";

/*
 * ESCOPO W1 VERSIONADO (11/10/2026). Estas provas prendem o que o GO formal
 * passou a significar: o escopo classifica TODA parede, P0 e capacidade; os
 * gates G-1..G6 saem da avaliacao das provas versionadas, nao de constante;
 * sem escopo a derivacao volta a regra antiga, e escopo invalido nao relaxa.
 */

const clone = (value) => structuredClone(value);
const problemsOf = (scope) =>
  releaseScopeProblems(scope, {
    programTruthSource: PROGRAM_TRUTH,
    wallSources: WALL_SOURCES,
  });

test("o escopo W1 versionado e valido contra o Program Truth e as travas reais", () => {
  assert.deepEqual(problemsOf(SCOPE), []);
  // 30 paredes, cada uma classificada; as IN pedem prova, as OUT nomeiam trava.
  const classified = wallClassification(SCOPE, PROGRAM_TRUTH);
  assert.equal(classified.length, 30);
  assert.ok(
    classified.every((wall) =>
      ["IN_SCOPE", "OUT_OF_SCOPE"].includes(wall.classification),
    ),
  );
  // Cada capacidade IN do escopo esta "true" no perfil beta; nenhuma OUT esta
  // "true" sem trava que nao seja a propria variavel.
  for (const [key, entry] of Object.entries(SCOPE.capabilities)) {
    if (entry.scope === "IN" && key !== "AI_MODE")
      assert.equal(BETA_PROFILE[key], "true", key);
  }
  // AI_MODE e o modo, nao booleano: dentro, com o valor do perfil (confirm
  // desde a decisao do dono de 12/10/2026).
  assert.equal(SCOPE.capabilities.AI_MODE.scope, "IN");
  assert.deepEqual(SCOPE.capabilities.AI_MODE.resolved, [BETA_PROFILE.AI_MODE]);
});

test("Smart/Pro manual implementada continua fora do W1, com certificacao e grant exigidos", () => {
  const terminal = SCOPE.capabilities.TERMINAL_ORDERS;
  assert.equal(BETA_PROFILE.TERMINAL_ORDERS, "false");
  assert.equal(terminal.scope, "OUT");
  assert.deepEqual(terminal.resolved, [false]);
  assert.deepEqual(terminal.enforcement, [
    "ENV:TERMINAL_ORDERS",
    "WALL_CODE:TERMINAL_ORDERS_CERTIFICATION_REQUIRED",
    "PRODUCTION_GRANT:TerminalOrdersGrant",
  ]);
  assert.deepEqual(terminal.walls, ["BLK-TEF-001"]);
  assert.deepEqual(problemsOf(SCOPE), []);

  // Uma capacidade ligada continua reprovando a leitura do W1, mesmo com
  // software manual implementado; nao se inventa certificacao de producao.
  const enabled = scopeReading();
  enabled.version.featureFlags.TERMINAL_ORDERS = true;
  assert.match(
    scopeProductionReadingProblems(SCOPE, enabled, CONTEXT).join("\n"),
    /TERMINAL_ORDERS resolve true .*\(OUT\)/u,
  );

  // Nao trocar a referencia real por uma guarda removida so para manter o
  // texto antigo: o validador precisa continuar exigindo codigo existente.
  const stale = clone(SCOPE);
  stale.capabilities.TERMINAL_ORDERS.enforcement = [
    "WALL_CODE:TERMINAL_ORDERS_DEFERRED",
  ];
  assert.match(
    problemsOf(stale).join("\n"),
    /TERMINAL_ORDERS_DEFERRED nao existe nas travas de producao/u,
  );
});

test("gestao iFood entra no W1 ligada sem declarar homologacao nem conceder modulos", () => {
  const management = SCOPE.capabilities.IFOOD_MANAGEMENT_ENABLED;
  assert.equal(BETA_PROFILE.IFOOD_MANAGEMENT_ENABLED, "true");
  assert.equal(management.scope, "IN");
  assert.deepEqual(management.resolved, [true]);
  assert.match(
    management.reason,
    /IntegrationProductionGrant vigente do módulo MERCHANT, REVIEW ou CATALOG/u,
  );
  assert.match(management.reason, /homologação externa/u);
  assert.deepEqual(management.proofs, ["escopo-producao"]);
  assert.ok(management.promotion.includes("gate-attestation"));
  assert.deepEqual(
    SCOPE.environmentFlags.flags.IFOOD_MANAGEMENT_ENABLED.allowed,
    ["true"],
  );
  assert.equal(SCOPE.capabilities.IFOOD_ENABLED.scope, "OUT");
  assert.equal(SCOPE.capabilities.IFOOD_ORDERS_ENABLED.scope, "OUT");
  assert.equal(SCOPE.capabilities.INTEGRATION_WRITES_ENABLED.scope, "OUT");
  assert.equal(
    SCOPE.surfaces.find((entry) => entry.id === "ifood-gestao").scope,
    "IN",
  );
  assert.deepEqual(problemsOf(SCOPE), []);

  const disabled = scopeReading();
  disabled.version.featureFlags.IFOOD_MANAGEMENT_ENABLED = false;
  assert.match(
    scopeProductionReadingProblems(SCOPE, disabled, CONTEXT).join("\n"),
    /IFOOD_MANAGEMENT_ENABLED resolve false .*\(IN\)/u,
  );
});

test("o teto de grants Orders nao bloqueia gestao e exige censo completo reconciliado", () => {
  assert.equal(
    SCOPE.productionGrants.IntegrationProductionGrant.module,
    "ORDERS",
  );
  assert.equal(SCOPE.productionGrants.IntegrationProductionGrant.maxActive, 0);
  const reading = scopeReading();
  reading.productionGrants.IntegrationProductionGrant = 6;
  reading.productionGrantModules.IntegrationProductionGrant = {
    ORDERS: 0,
    MERCHANT: 1,
    REVIEW: 2,
    CATALOG: 3,
  };
  assert.deepEqual(scopeProductionReadingProblems(SCOPE, reading, CONTEXT), []);
  const orders = clone(reading);
  orders.productionGrants.IntegrationProductionGrant = 7;
  orders.productionGrantModules.IntegrationProductionGrant.ORDERS = 1;
  assert.match(
    scopeProductionReadingProblems(SCOPE, orders, CONTEXT).join("\n"),
    /1 grant\(s\) ativo\(s\) em IntegrationProductionGrant\.ORDERS/u,
  );

  for (const mutate of [
    (value) => {
      delete value.productionGrantModules;
    },
    (value) => {
      delete value.productionGrantModules.IntegrationProductionGrant.CATALOG;
    },
    (value) => {
      value.productionGrantModules.IntegrationProductionGrant.ORDERS = "0";
    },
    (value) => {
      value.productionGrantModules.IntegrationProductionGrant.REVIEW = -1;
    },
    (value) => {
      value.productionGrantModules.IntegrationProductionGrant.UNKNOWN = 0;
    },
    (value) => {
      value.productionGrantModules.IntegrationProductionGrant.CATALOG = 0;
    },
    (value) => {
      value.productionGrants.IntegrationProductionGrant = -1;
    },
    (value) => {
      value.productionGrants.IntegrationProductionGrant =
        Number.MAX_SAFE_INTEGER + 1;
    },
  ]) {
    const invalid = clone(reading);
    mutate(invalid);
    assert.ok(
      scopeProductionReadingProblems(SCOPE, invalid, CONTEXT).length > 0,
    );
  }
});

test("filtro por modulo e tipado e nao relaxa outros grants ou regras historicas", () => {
  for (const module of [
    "UNKNOWN",
    "orders",
    null,
    ["ORDERS"],
    { equals: "ORDERS" },
  ]) {
    const invalid = clone(SCOPE);
    invalid.productionGrants.IntegrationProductionGrant.module = module;
    assert.match(
      problemsOf(invalid).join("\n"),
      /module exige IntegrationProductionGrant e modulo conhecido/u,
    );
    assert.match(
      scopeProductionReadingProblems(invalid, scopeReading(), CONTEXT).join(
        "\n",
      ),
      /filtro de modulo invalido/u,
    );
  }
  const invalidModel = clone(SCOPE);
  invalidModel.productionGrants.TerminalOrdersGrant = {
    maxActive: 0,
    module: "ORDERS",
    reason: "teste",
    walls: ["BLK-TEF-001"],
  };
  assert.match(
    problemsOf(invalidModel).join("\n"),
    /module exige IntegrationProductionGrant e modulo conhecido/u,
  );

  const legacy = clone(SCOPE);
  delete legacy.productionGrants.IntegrationProductionGrant.module;
  const legacyReading = scopeReading(legacy);
  delete legacyReading.productionGrantModules;
  assert.deepEqual(
    scopeProductionReadingProblems(legacy, legacyReading, CONTEXT),
    [],
  );
  legacyReading.productionGrants.IntegrationProductionGrant = 1;
  assert.match(
    scopeProductionReadingProblems(legacy, legacyReading, CONTEXT).join("\n"),
    /1 grant\(s\) ativo\(s\) em IntegrationProductionGrant;/u,
  );

  const otherModel = clone(SCOPE);
  otherModel.productionGrants.TerminalOrdersGrant = {
    maxActive: 0,
    reason: "teste",
    walls: ["BLK-TEF-001"],
  };
  const otherReading = scopeReading(otherModel);
  otherReading.productionGrants.TerminalOrdersGrant = 1;
  assert.match(
    scopeProductionReadingProblems(otherModel, otherReading, CONTEXT).join(
      "\n",
    ),
    /1 grant\(s\) ativo\(s\) em TerminalOrdersGrant/u,
  );
});

/*
 * DECISAO DO DONO DE 12/10/2026 ("tudo ativado"). Ate 11/10 o W1 exigia
 * `AI_MODE=read-only` ("So leitura no GO"); agora exige `confirm`: a IA
 * prepara a acao e uma pessoa com a permissao confirma. O mesmo valor mora em
 * quatro lugares que nao podem divergir em silencio: o perfil beta, a
 * capacidade do escopo, a variavel lida nos cinco servicos e a prova
 * `claude-production`. E `shadow`/`autonomous` (agir sem confirmacao) nao
 * entram em nenhum deles: continuam na parede de codigo.
 */
test("AI_MODE do W1: confirm no perfil, no escopo, nos cinco servicos e na prova do Claude", () => {
  assert.equal(BETA_PROFILE.AI_MODE, "confirm");
  assert.equal(CLAUDE_PRODUCTION_AI_MODE, "confirm");
  assert.deepEqual(SCOPE.capabilities.AI_MODE.resolved, ["confirm"]);
  assert.deepEqual(SCOPE.environmentFlags.flags.AI_MODE.allowed, ["confirm"]);
  for (const mode of ["shadow", "autonomous"]) {
    assert.ok(!SCOPE.capabilities.AI_MODE.resolved.includes(mode), mode);
    assert.ok(
      !SCOPE.environmentFlags.flags.AI_MODE.allowed.includes(mode),
      mode,
    );
  }
  // A parede continua lida e com trava de codigo real.
  const modes = SCOPE.walls["BLK-AI-MODES-001"];
  assert.equal(modes.classification, "OUT_OF_SCOPE");
  assert.ok(
    modes.enforcement.includes("WALL_CODE:AI_01_AI_02_NOT_CERTIFIED"),
    JSON.stringify(modes.enforcement),
  );
  assert.ok(
    WALL_SOURCES.some((text) => text.includes("'AI_01_AI_02_NOT_CERTIFIED'")),
  );
  // A capacidade carrega as provas dela, como as outras decisoes do dono sem
  // parede propria: leitura de producao e as suites das acoes confirmadas.
  const entry = SCOPE.capabilities.AI_MODE;
  assert.deepEqual(entry.proofs, ["ia-claude-producao", "escopo-producao"]);
  assert.ok(entry.promotion.includes("gate-attestation"));
  assert.ok(
    entry.gateSuites.includes(
      "restaurant-os/services/api/src/core-ai/chat-actions/chat-action.service.spec.ts",
    ),
  );
  // Trocar o modo so no escopo, sem o perfil, reprova o escopo.
  const readOnlyScope = clone(SCOPE);
  readOnlyScope.capabilities.AI_MODE.resolved = ["read-only"];
  assert.match(
    problemsOf(readOnlyScope).join("\n"),
    /capabilities\.AI_MODE: IN exige exatamente o valor do perfil beta \("confirm"\)/u,
  );
});

test("parede, P0 ou capacidade sem classificacao reprova o escopo", () => {
  const missingWall = clone(SCOPE);
  delete missingWall.walls["BLK-TEF-001"];
  assert.match(
    problemsOf(missingWall).join("\n"),
    /escopo walls deve ter exatamente/u,
  );

  const extraWall = clone(SCOPE);
  extraWall.walls["BLK-INVENTADA-001"] = {
    classification: "OUT_OF_SCOPE",
    reason: "x",
    enforcement: ["NO_CAPABILITY"],
  };
  assert.match(
    problemsOf(extraWall).join("\n"),
    /escopo walls deve ter exatamente/u,
  );

  const missingP0 = clone(SCOPE);
  delete missingP0.p0["REL-ROLLBACK-001"];
  assert.match(
    problemsOf(missingP0).join("\n"),
    /escopo p0 deve ter exatamente/u,
  );

  const missingCapability = clone(SCOPE);
  delete missingCapability.capabilities.PUBLIC_TABLE;
  assert.match(
    problemsOf(missingCapability).join("\n"),
    /escopo capabilities deve ter exatamente/u,
  );
});

test("capacidade IN fora do perfil beta, ou OUT ligada sem trava propria, reprova", () => {
  const inButOff = clone(SCOPE);
  inButOff.capabilities.TERMINAL_PAYMENTS = {
    scope: "IN",
    resolved: [true],
    surface: "maquininha",
    reason: "tentativa de trazer TEF sem mudar o perfil",
  };
  assert.match(
    problemsOf(inButOff).join("\n"),
    /IN exige exatamente o valor do perfil beta/u,
  );

  // IFOOD_ORDERS_ENABLED esta "true" no perfil: OUT so vale com o grant como trava.
  const noGrant = clone(SCOPE);
  noGrant.capabilities.IFOOD_ORDERS_ENABLED.enforcement = [
    "READING:escopo-producao",
  ];
  assert.match(
    problemsOf(noGrant).join("\n"),
    /PRODUCTION_GRANT ou RUNTIME_PREREQUISITE/u,
  );

  const outButOn = clone(SCOPE);
  outButOn.capabilities.TERMINAL_PAYMENTS.resolved = [true, false];
  assert.match(
    problemsOf(outButOn).join("\n"),
    /OUT com o perfil beta em "false" exige resolved \[false\]/u,
  );
});

test("trava nomeada precisa existir no codigo de producao", () => {
  const fake = clone(SCOPE);
  fake.walls["BLK-TEF-001"].enforcement = ["WALL_CODE:TEF_NUNCA_EXISTIU"];
  assert.match(
    problemsOf(fake).join("\n"),
    /TEF_NUNCA_EXISTIU nao existe nas travas de producao/u,
  );
});

test("gate nao aplicavel nao pode esconder P0 dentro do escopo, nem prova orfa", () => {
  const hiding = clone(SCOPE);
  hiding.gates.G1 = {
    name: "Confiança e isolamento",
    applicable: false,
    reason: "tentativa de pular backup",
    outOfScopeWalls: ["BLK-TEF-001"],
  };
  assert.match(
    problemsOf(hiding).join("\n"),
    /nao aplicavel, mas a P0 .* desse gate esta IN/u,
  );

  const orphan = clone(SCOPE);
  orphan.gates.G0.extraProofs = [];
  // super-admin-seguro so era exigido pelo G0: fica orfa.
  assert.match(
    problemsOf(orphan).join("\n"),
    /prova super-admin-seguro nao e exigida por nenhum gate aplicavel/u,
  );

  const noRisk = clone(SCOPE);
  noRisk.residualRisks = noRisk.residualRisks.filter(
    (risk) => risk.id !== "CODEQL_SEM_EQUIVALENTE_LOCAL",
  );
  assert.match(
    problemsOf(noRisk).join("\n"),
    /residualRisks deve declarar CODEQL_SEM_EQUIVALENTE_LOCAL/u,
  );

  const template = clone(SCOPE);
  template.state = "TEMPLATE";
  assert.match(problemsOf(template).join("\n"), /TEMPLATE nao promove/u);
});

test("o gate de cada P0 vem do Program Truth, nao do escopo", () => {
  const requirements = gateRequirements(SCOPE, PROGRAM_TRUTH);
  assert.ok(requirements.G1.includes("ensaio-rollback"));
  assert.deepEqual(requirements["G-1"], []);
  assert.equal(requirements.G3, undefined);
  const moved = clone(PROGRAM_TRUTH);
  moved.p0.find((row) => row.id === "REL-ROLLBACK-001").gate = "G2";
  const after = gateRequirements(SCOPE, moved);
  assert.ok(!after.G1.includes("ensaio-rollback"));
  assert.ok(after.G2.includes("ensaio-rollback"));
});

// Desde 11/10/2026 (decisao do dono, "So leitura no GO") o G5 se aplica ao
// W1 pelo Claude (somente leitura ate 12/10/2026; desde entao com acoes que
// uma pessoa confirma, "tudo ativado"); G3, G4 e G6 continuam fora.
test("sem nenhuma prova os gates aplicaveis com prova ficam INCONCLUSIVE; G3, G4 e G6 nao se aplicam ao W1", () => {
  const proofEvaluation = evaluateProofs({
    scope: SCOPE,
    entries: [],
    context: CONTEXT,
  });
  assert.ok(
    proofEvaluation.proofs.every((proof) => proof.status === "AUSENTE"),
  );
  const gates = evaluateProgramGates({
    scope: SCOPE,
    programTruthSource: PROGRAM_TRUTH,
    proofEvaluation,
  });
  const byId = Object.fromEntries(gates.gates.map((gate) => [gate.id, gate]));
  assert.equal(gates.inconclusive, true);
  assert.equal(byId["G-1"].status, "PASS");
  for (const id of ["G0", "G1", "G2", "G5"])
    assert.equal(byId[id].status, "INCONCLUSIVE", id);
  for (const id of ["G3", "G4", "G6"])
    assert.equal(byId[id].status, "NAO_APLICAVEL_W1", id);
  assert.deepEqual(byId.G5.missing, [
    "ia-claude-avaliacao",
    "ia-claude-producao",
  ]);
});

test("uma prova valida por item do catalogo fecha todos os gates aplicaveis", () => {
  assert.deepEqual(
    Object.keys(validPayloads()).sort(),
    Object.keys(SCOPE.proofs).sort(),
    "toda prova do catalogo tem fixture valida",
  );
  const proofEvaluation = evaluateProofs({
    scope: SCOPE,
    entries: allValidEntries(),
    context: CONTEXT,
  });
  assert.deepEqual(
    proofEvaluation.proofs
      .filter((proof) => proof.status !== "PASS")
      .map((proof) => [proof.id, proof.problems]),
    [],
  );
  const gates = evaluateProgramGates({
    scope: SCOPE,
    programTruthSource: PROGRAM_TRUTH,
    proofEvaluation,
  });
  assert.equal(gates.inconclusive, false);
});

test("uma leitura adulterada, velha ou com nome errado nao conta", () => {
  const payloads = validPayloads();
  const others = allValidEntries().filter(
    (entry) => !entry.path.includes("/identidade-api/"),
  );
  const evaluate = (entry) => {
    const result = evaluateProofs({
      scope: SCOPE,
      entries: [...others, entry],
      context: CONTEXT,
    });
    return result.proofs.find((proof) => proof.id === "identidade-api");
  };
  const [observedAt, payload] = payloads["identidade-api"];

  // PASS escrito a mao nao salva leitura que reprova: o validador recalcula.
  const forged = evaluate(
    entryFor(
      envelope("identidade-api", observedAt, {
        ...payload,
        commit: ROLLBACK_SHA,
      }),
    ),
  );
  assert.equal(forged.status, "INVALIDA");
  assert.match(forged.problems.join("\n"), /commit .* != producao/u);

  const stale = evaluate(
    entryFor(envelope("identidade-api", "2026-10-12T09:00:00.000Z", payload)),
  );
  assert.match(stale.problems.join("\n"), /mais de 24 h da captura/u);

  const beforeDeploy = evaluate(
    entryFor(envelope("identidade-api", "2026-10-14T07:59:00.000Z", payload)),
  );
  assert.match(beforeDeploy.problems.join("\n"), /antes do deployment atual/u);

  const renamed = entryFor(envelope("identidade-api", observedAt, payload));
  renamed.path = renamed.path.replace(/\d{8}T\d{6}Z/u, "20200101T000000Z");
  assert.match(evaluate(renamed).problems.join("\n"), /nome do arquivo/u);

  const otherProduction = evaluate(
    entryFor(
      envelope("identidade-api", observedAt, payload, {
        productionSha: ROLLBACK_SHA,
      }),
    ),
  );
  assert.match(otherProduction.problems.join("\n"), /envelope de producao/u);

  // Arquivo estranho no diretorio: todo gate aplicavel fica inconclusivo.
  const stray = {
    path: `${GO_PROOF_PREFIX}notas.md`,
    mode: "100644",
    bytes: Buffer.from("oi\n"),
  };
  const proofEvaluation = evaluateProofs({
    scope: SCOPE,
    entries: [...allValidEntries(), stray],
    context: CONTEXT,
  });
  const gates = evaluateProgramGates({
    scope: SCOPE,
    programTruthSource: PROGRAM_TRUTH,
    proofEvaluation,
  });
  assert.equal(gates.inconclusive, true);
  assert.match(gates.directoryProblems.join("\n"), /fora do padrao/u);
});

test("validadores: rollback, frota, estornos, super-admin e backups", () => {
  const payloads = validPayloads();
  const rollback = clone(payloads["ensaio-rollback"][1]);
  rollback.legs[0].target = PRODUCTION_SHA;
  assert.match(
    PROOF_VALIDATORS["rollback-rehearsal"](rollback, CONTEXT).join("\n"),
    /alvo de rollback do manifesto/u,
  );
  const reversed = clone(payloads["ensaio-rollback"][1]);
  reversed.legs[1].startedAt = "2026-10-14T07:01:00.000Z";
  reversed.legs[1].rtoSeconds = 2040;
  assert.match(
    PROOF_VALIDATORS["rollback-rehearsal"](reversed, CONTEXT).join("\n"),
    /volta comecou antes/u,
  );
  const afterCapture = clone(payloads["ensaio-rollback"][1]);
  assert.match(
    PROOF_VALIDATORS["rollback-rehearsal"](afterCapture, {
      ...CONTEXT,
      capturedAt: "2026-10-14T07:00:00.000Z",
    }).join("\n"),
    /inventario precisa ser capturado DEPOIS do ensaio/u,
  );

  const fleet = clone(payloads.frota[1]);
  fleet.members[2].tenantGuardMode = "log";
  assert.match(
    PROOF_VALIDATORS.fleet(fleet, CONTEXT).join("\n"),
    /TENANT_GUARD_MODE log/u,
  );
  fleet.members[2].tenantGuardMode = "enforce";
  fleet.members[3].commit = ROLLBACK_SHA;
  assert.match(
    PROOF_VALIDATORS.fleet(fleet, CONTEXT).join("\n"),
    /!= producao/u,
  );

  assert.match(
    PROOF_VALIDATORS["refund-disposition-closed"]({
      resumo: { total: 9, exigemDecisao: [] },
    }).join("\n"),
    /9 estorno\(s\) ainda em DEAD_LETTER/u,
  );
  assert.match(
    PROOF_VALIDATORS["super-admin-safe"]({
      veredito: "SEM_MFA",
      contas: [{ email: "admin@demo.com", problemas: ["SEM_MFA"] }],
    }).join("\n"),
    /veredito SEM_MFA/u,
  );
  const backups = clone(payloads["backups-tres-naturais"][1]);
  backups.backups[2].backupStartedAt = backups.backups[1].backupStartedAt;
  assert.match(
    PROOF_VALIDATORS["backups-three"](backups, CONTEXT).join("\n"),
    /tres dias distintos/u,
  );
  const oldSchema = clone(payloads["backups-tres-naturais"][1]);
  oldSchema.backups[0].migrationCountDeclared = 297;
  assert.match(
    PROOF_VALIDATORS["backups-three"](oldSchema, CONTEXT).join("\n"),
    /297 migrations/u,
  );
  assert.match(
    PROOF_VALIDATORS["release-smoke"](
      { ...payloads["smoke-producao"][1], result: "FAIL" },
      CONTEXT,
    ).join("\n"),
    /resultado FAIL/u,
  );
  assert.deepEqual(
    PROOF_VALIDATORS["pix-refund-confirmed"]({
      verdict: "CONFIRMED_REFUNDED_ONCE",
    }),
    [],
  );
});

test("a leitura de producao reprova capacidade fora do escopo ligada", () => {
  assert.deepEqual(
    scopeProductionReadingProblems(SCOPE, scopeReading(), CONTEXT),
    [],
  );

  // O achado de 10/10 virou decisao do dono em 11/10 ("Incluir no GO"): mesa
  // e conta por senha estao DENTRO, entao desligadas reprovam; a conta por
  // codigo continua fora, entao ligada reprova.
  const table = scopeReading();
  table.version.featureFlags.PUBLIC_TABLE = false;
  assert.match(
    scopeProductionReadingProblems(SCOPE, table, CONTEXT).join("\n"),
    /PUBLIC_TABLE resolve false .*\(IN\)/u,
  );
  const otp = scopeReading();
  otp.version.featureFlags.PUBLIC_CUSTOMER_LOGIN = true;
  assert.match(
    scopeProductionReadingProblems(SCOPE, otp, CONTEXT).join("\n"),
    /PUBLIC_CUSTOMER_LOGIN resolve true .*\(OUT\)/u,
  );

  // O Claude entrou no W1 em 11/10 ("So leitura no GO"), sem teto de contas
  // (null): contas com o Claude nao reprovam, mas a contagem continua
  // obrigatoria. A central de ajuda segue com teto zero.
  const claude = scopeReading();
  claude.tenantFlags.AI_LLM_ENABLED = 3;
  assert.deepEqual(scopeProductionReadingProblems(SCOPE, claude, CONTEXT), []);
  delete claude.tenantFlags.AI_LLM_ENABLED;
  assert.match(
    scopeProductionReadingProblems(SCOPE, claude, CONTEXT).join("\n"),
    /flag por conta AI_LLM_ENABLED nao lida/u,
  );
  const help = scopeReading();
  help.tenantFlags.HELP_CENTER_ENABLED = 1;
  assert.match(
    scopeProductionReadingProblems(SCOPE, help, CONTEXT).join("\n"),
    /1 conta\(s\) com HELP_CENTER_ENABLED/u,
  );

  // A purga de retencao faz parte da privacidade do W1.
  const retention = scopeReading();
  retention.environment.worker.RETENTION_PURGE_ENABLED = null;
  assert.match(
    scopeProductionReadingProblems(SCOPE, retention, CONTEXT).join("\n"),
    /worker: RETENTION_PURGE_ENABLED=null fora do escopo/u,
  );

  const grant = scopeReading();
  grant.productionGrants.IntegrationProductionGrant = 1;
  grant.productionGrantModules.IntegrationProductionGrant.ORDERS = 1;
  assert.match(
    scopeProductionReadingProblems(SCOPE, grant, CONTEXT).join("\n"),
    /1 grant\(s\) ativo/u,
  );

  const billing = scopeReading();
  billing.environment.worker.BILLING_LIFECYCLE_ENABLED = "true";
  assert.match(
    scopeProductionReadingProblems(SCOPE, billing, CONTEXT).join("\n"),
    /worker: BILLING_LIFECYCLE_ENABLED="true"/u,
  );

  // Decisao do dono de 12/10/2026 ("tudo ativado"): confirm esta DENTRO do W1
  // (a leitura base acima tem confirm na API e nos cinco servicos e passa).
  // O read-only de 11/10 passa a reprovar, na API e em qualquer servico que
  // ficou para tras; shadow e autonomous continuam fora.
  assert.equal(scopeReading().version.featureFlags.AI_MODE, "confirm");
  const readOnly = scopeReading();
  readOnly.version.featureFlags.AI_MODE = "read-only";
  readOnly.environment.api.AI_MODE = "read-only";
  const readOnlyProblems = scopeProductionReadingProblems(
    SCOPE,
    readOnly,
    CONTEXT,
  ).join("\n");
  assert.match(readOnlyProblems, /AI_MODE resolve "read-only" .*\(IN\)/u);
  assert.match(readOnlyProblems, /api: AI_MODE="read-only" fora do escopo/u);
  const behind = scopeReading();
  behind.environment["kafka-consumer"].AI_MODE = "read-only";
  assert.match(
    scopeProductionReadingProblems(SCOPE, behind, CONTEXT).join("\n"),
    /kafka-consumer: AI_MODE="read-only" fora do escopo/u,
  );
  for (const mode of ["shadow", "autonomous"]) {
    const walled = scopeReading();
    walled.environment.worker.AI_MODE = mode;
    assert.match(
      scopeProductionReadingProblems(SCOPE, walled, CONTEXT).join("\n"),
      new RegExp(`worker: AI_MODE="${mode}" fora do escopo`, "u"),
      mode,
    );
  }
  // Em producao a parede resolve shadow/autonomous para off: a API tambem
  // reprova pelo valor resolvido.
  const off = scopeReading();
  off.version.featureFlags.AI_MODE = "off";
  assert.match(
    scopeProductionReadingProblems(SCOPE, off, CONTEXT).join("\n"),
    /AI_MODE resolve "off"/u,
  );

  const missing = scopeReading();
  delete missing.environment["worker-outbound"];
  assert.match(
    scopeProductionReadingProblems(SCOPE, missing, CONTEXT).join("\n"),
    /variaveis de worker-outbound nao lidas/u,
  );

  // IFOOD_ORDERS_ENABLED pode estar true: quem segura e o grant.
  const ordersOn = scopeReading();
  ordersOn.version.featureFlags.IFOOD_ORDERS_ENABLED = true;
  assert.deepEqual(
    scopeProductionReadingProblems(SCOPE, ordersOn, CONTEXT),
    [],
  );
});

test("autoridade do Program Truth: repositorio versionado apontando para este escopo", () => {
  const exists = () => true;
  const ok = programTruthAuthorityProblems({
    programTruthSource: PROGRAM_TRUTH,
    scopePath: RELEASE_SCOPE_REPO_PATH,
    exists,
  });
  assert.deepEqual(ok, []);
  const without = clone(PROGRAM_TRUTH);
  delete without.controlPlane.authority;
  assert.match(
    programTruthAuthorityProblems({
      programTruthSource: without,
      scopePath: RELEASE_SCOPE_REPO_PATH,
      exists,
    }).join("\n"),
    /authority ausente/u,
  );
  assert.match(
    programTruthAuthorityProblems({
      programTruthSource: PROGRAM_TRUTH,
      scopePath: RELEASE_SCOPE_REPO_PATH,
      exists: () => false,
    }).join("\n"),
    /nao existe na arvore/u,
  );
});

test("derivacao dos bloqueios: sem escopo, regra antiga; com escopo, avaliacao; escopo invalido nao relaxa", () => {
  const sandbox = { blockingAdapters: ["pix", "tef"] };
  const inventory = {
    state: "AUTHENTICATED_PARTIAL",
    findings: [{ code: "DEPLOYMENT_SHA_DIVERGES", service: "redpanda" }],
    services: {},
  };
  // Todo servico em RETAIN: aqui so os quatro bloqueios de programa importam.
  const manifest = {
    services: Object.fromEntries(
      RAILWAY_RELEASE_SERVICES.map((service) => [
        service,
        { rollback: { strategy: "RETAIN" } },
      ]),
    ),
  };
  const legacy = derivedPromotionBlockerCodes({
    manifest,
    inventory,
    sandboxProfile: sandbox,
  });
  assert.deepEqual(legacy, [
    "FULL_CAPABILITY_SANDBOX_BLOCKED",
    "PROGRAM_GATES_INCONCLUSIVE",
    "PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING",
    "RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL",
  ]);
  const passing = {
    scope: SCOPE,
    problems: [],
    gateEvaluation: { inconclusive: false },
    authorityProblems: [],
    inventoryFindings: [
      {
        code: "DEPLOYMENT_SHA_DIVERGES",
        service: "redpanda",
        explained: true,
        reason: "entradas identicas",
      },
    ],
  };
  assert.deepEqual(
    derivedPromotionBlockerCodes({
      manifest,
      inventory,
      sandboxProfile: sandbox,
      scopeContext: passing,
    }),
    [],
  );
  assert.deepEqual(
    derivedPromotionBlockerCodes({
      manifest,
      inventory,
      sandboxProfile: sandbox,
      scopeContext: { ...passing, gateEvaluation: { inconclusive: true } },
    }),
    ["PROGRAM_GATES_INCONCLUSIVE"],
  );
  assert.deepEqual(
    derivedPromotionBlockerCodes({
      manifest,
      inventory,
      sandboxProfile: sandbox,
      scopeContext: { ...passing, authorityProblems: ["x"] },
    }),
    ["PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING"],
  );
  assert.deepEqual(
    derivedPromotionBlockerCodes({
      manifest,
      inventory,
      sandboxProfile: sandbox,
      scopeContext: {
        ...passing,
        inventoryFindings: [
          { ...passing.inventoryFindings[0], explained: false },
        ],
      },
    }),
    ["RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL"],
  );
  // Um finding a mais no inventario do que explicacoes: falha fechada.
  assert.deepEqual(
    derivedPromotionBlockerCodes({
      manifest,
      inventory: {
        ...inventory,
        findings: [
          ...inventory.findings,
          { code: "ROLLBACK_DEPLOYMENT_UNPROVEN", service: "db-backup" },
        ],
      },
      sandboxProfile: sandbox,
      scopeContext: passing,
    }),
    ["RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL"],
  );
  const sandboxScope = clone(SCOPE);
  sandboxScope.sandboxAdapters.tef = {
    scope: "SANDBOX_REQUIRED",
    reason: "escopo que exige TEF em sandbox",
  };
  assert.deepEqual(
    derivedPromotionBlockerCodes({
      manifest,
      inventory,
      sandboxProfile: sandbox,
      scopeContext: { ...passing, scope: sandboxScope },
    }),
    ["FULL_CAPABILITY_SANDBOX_BLOCKED"],
  );
  assert.deepEqual(
    derivedPromotionBlockerCodes({
      manifest,
      inventory,
      sandboxProfile: sandbox,
      scopeContext: { ...passing, problems: ["escopo quebrado"] },
    }),
    legacy,
  );
});

function writeRailway(sandbox, service, patterns) {
  sandbox.write(
    `restaurant-os/deploy/railway/${service}/railway.json`,
    `${JSON.stringify({ build: { watchPatterns: patterns } }, null, 2)}\n`,
  );
}

test("igualdade de entradas e prova mecanica: diff nos watchPatterns, ancestralidade", async (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const git = createAsyncGitRunner({ cwd: sandbox.repo });
  writeRailway(sandbox, "api", ["/restaurant-os/services/api/**"]);
  writeRailway(sandbox, "redpanda", [
    "/restaurant-os/deploy/railway/redpanda/**",
  ]);
  const deployed = sandbox.commit("deploy");
  const docsOnly = sandbox.commit("docs", { "restaurant-os/docs/x.md": "x\n" });
  assert.equal(
    (
      await deployedInputsMatch({
        git,
        service: "api",
        fromSha: deployed,
        toSha: docsOnly,
      })
    ).match,
    true,
  );
  const code = sandbox.commit("codigo", {
    "restaurant-os/services/api/src/app.ts": "export const app = 9;\n",
  });
  const changed = await deployedInputsMatch({
    git,
    service: "api",
    fromSha: deployed,
    toSha: code,
  });
  assert.equal(changed.match, false);
  assert.match(changed.reason, /entradas de api mudaram/u);
  assert.equal(
    (
      await deployedInputsMatch({
        git,
        service: "redpanda",
        fromSha: deployed,
        toSha: code,
      })
    ).match,
    true,
  );
  assert.equal(
    (
      await deployedInputsMatch({
        git,
        service: "api",
        fromSha: code,
        toSha: deployed,
      })
    ).match,
    false,
  );

  const findings = await explainInventoryFindings({
    git,
    scope: {
      retainedVolumes: [
        {
          volumeId: "fb3de47d-ff31-4bad-8906-c2912a402935",
          name: "v",
          decision: "restaurant-os/docs/releases/volume.md",
        },
      ],
    },
    exists: (path) => path === "restaurant-os/docs/releases/volume.md",
    inventory: {
      findings: [
        {
          code: "DEPLOYMENT_SHA_DIVERGES",
          service: "redpanda",
          detail: { actualSha: deployed, expectedSha: code },
        },
        {
          code: "DEPLOYMENT_SHA_DIVERGES",
          service: "api",
          detail: { actualSha: deployed, expectedSha: code },
        },
        {
          code: "VOLUME_RETAINED_WITHOUT_OWNER",
          service: "platform",
          detail: { volumeId: "fb3de47d-ff31-4bad-8906-c2912a402935" },
        },
        {
          code: "VOLUME_RETAINED_WITHOUT_OWNER",
          service: "platform",
          detail: { volumeId: "00000000-0000-4000-8000-000000000000" },
        },
        {
          code: "CURRENT_DEPLOYMENT_NOT_REDEPLOYABLE",
          service: "synthetic-monitor",
          detail: {},
        },
      ],
    },
  });
  assert.deepEqual(
    findings.map((finding) => [
      finding.code,
      finding.service,
      finding.explained,
    ]),
    [
      ["DEPLOYMENT_SHA_DIVERGES", "redpanda", true],
      ["DEPLOYMENT_SHA_DIVERGES", "api", false],
      ["VOLUME_RETAINED_WITHOUT_OWNER", "platform", true],
      ["VOLUME_RETAINED_WITHOUT_OWNER", "platform", false],
      ["CURRENT_DEPLOYMENT_NOT_REDEPLOYABLE", "synthetic-monitor", false],
    ],
  );
});

test("o contexto sai da ARVORE do candidato: sem escopo e null; com ele, gates e provas avaliados", async (t) => {
  const sandbox = createSandbox();
  t.after(sandbox.cleanup);
  const git = createAsyncGitRunner({ cwd: sandbox.repo });
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  sandbox.commit("travas, suites do gate e program truth", {
    "restaurant-os/services/api/src/config/release-capabilities.ts": read(
      "../../services/api/src/config/release-capabilities.ts",
    ),
    "restaurant-os/services/api/src/config/production-deploy-preflight.ts":
      read("../../services/api/src/config/production-deploy-preflight.ts"),
    "restaurant-os/docs/program/program-truth.source.json": read(
      "../../docs/program/program-truth.source.json",
    ),
    ...gateSuiteFiles(),
  });
  const withoutScope = sandbox.run(["rev-parse", "HEAD"]);
  assert.equal(
    await loadScopeContextFromTree({
      git,
      candidateSha: withoutScope,
      manifest: MANIFEST,
      inventory: INVENTORY,
    }),
    null,
  );
  const withScope = sandbox.commit("escopo", {
    "restaurant-os/docs/releases/release-scope-w1.json": `${JSON.stringify(SCOPE, null, 2)}\n`,
    "restaurant-os/docs/releases/escopo-go-w1-decisao-do-dono-2026-10-11.md":
      "# decisao\n",
    "restaurant-os/docs/releases/go-local-sem-actions-decisao-do-dono-2026-10-11.md":
      "# decisao\n",
  });
  const empty = await loadScopeContextFromTree({
    git,
    candidateSha: withScope,
    manifest: MANIFEST,
    inventory: INVENTORY,
  });
  assert.deepEqual(empty.problems, []);
  assert.deepEqual(empty.authorityProblems, []);
  assert.equal(empty.gateEvaluation.inconclusive, true);
  assert.deepEqual(proofContext({ manifest: MANIFEST, inventory: INVENTORY }), {
    ...CONTEXT,
  });

  const files = Object.fromEntries(
    allValidEntries().map((entry) => [
      entry.path,
      entry.bytes.toString("utf8"),
    ]),
  );
  const withProofs = sandbox.commit("provas", files);
  const full = await loadScopeContextFromTree({
    git,
    candidateSha: withProofs,
    manifest: MANIFEST,
    inventory: INVENTORY,
  });
  assert.equal(
    full.gateEvaluation.inconclusive,
    false,
    JSON.stringify(
      full.proofEvaluation.proofs.filter((p) => p.status !== "PASS"),
    ),
  );
  assert.equal(full.inventoryFindings.length, 0);
  assert.equal(full.context.capturedAt, CAPTURED_AT);

  // Escopo presente e quebrado: problemas, nunca relaxa.
  const broken = clone(SCOPE);
  delete broken.walls["BLK-PIX-001"];
  const brokenSha = sandbox.commit("escopo quebrado", {
    "restaurant-os/docs/releases/release-scope-w1.json": `${JSON.stringify(broken, null, 2)}\n`,
  });
  const invalid = await loadScopeContextFromTree({
    git,
    candidateSha: brokenSha,
    manifest: MANIFEST,
    inventory: INVENTORY,
  });
  assert.ok(invalid.problems.length > 0);
  assert.equal(invalid.gateEvaluation, null);

  // Suite do gate que a arvore perdeu, ou que saiu da lista de integracao:
  // o escopo deixa de valer (e o manifesto volta a regra antiga).
  const restored = sandbox.commit("escopo de volta", {
    "restaurant-os/docs/releases/release-scope-w1.json": `${JSON.stringify(SCOPE, null, 2)}\n`,
  });
  assert.deepEqual(
    (
      await loadScopeContextFromTree({
        git,
        candidateSha: restored,
        manifest: MANIFEST,
        inventory: INVENTORY,
      })
    ).problems,
    [],
  );
  const integration = JSON.parse(
    gateSuiteFiles()["restaurant-os/services/api/test/jest-integration.json"],
  );
  integration.testMatch = integration.testMatch.filter(
    (entry) => !entry.endsWith("/tables/table-qr.integration.spec.ts"),
  );
  const unregistered = sandbox.commit("suite da mesa fora da integracao", {
    "restaurant-os/services/api/test/jest-integration.json": `${JSON.stringify(integration, null, 2)}\n`,
  });
  const dead = await loadScopeContextFromTree({
    git,
    candidateSha: unregistered,
    manifest: MANIFEST,
    inventory: INVENTORY,
  });
  assert.match(
    dead.problems.join("\n"),
    /table-qr\.integration\.spec\.ts fora da lista de jest-integration\.json/u,
  );
  assert.equal(dead.gateEvaluation, null);
  sandbox.run([
    "rm",
    "-q",
    "restaurant-os/services/api/src/public-store/customer/customer-password-policy.spec.ts",
  ]);
  const removed = sandbox.commit("suite da senha apagada");
  assert.match(
    (
      await loadScopeContextFromTree({
        git,
        candidateSha: removed,
        manifest: MANIFEST,
        inventory: INVENTORY,
      })
    ).problems.join("\n"),
    /customer-password-policy\.spec\.ts ausente da arvore/u,
  );
});

test("suites do gate: o escopo real nomeia arquivos que existem e que o gate roda", () => {
  const root = new URL("../../../", import.meta.url);
  const exists = (path) => existsSync(new URL(path, root));
  const config = (name) =>
    JSON.parse(
      readFileSync(
        new URL(`restaurant-os/services/api/test/${name}`, root),
        "utf8",
      ),
    );
  const options = {
    exists,
    integrationConfig: config("jest-integration.json"),
    unitConfig: config("jest-unit.json"),
  };
  const suites = gateSuitePaths(SCOPE);
  assert.ok(suites.length >= 10, `${suites.length} suites`);
  for (const key of ["PUBLIC_TABLE", "PUBLIC_CUSTOMER_PASSWORD_LOGIN"]) {
    assert.equal(SCOPE.capabilities[key].scope, "IN", key);
    assert.ok(SCOPE.capabilities[key].gateSuites.length > 0, key);
    assert.ok(
      SCOPE.capabilities[key].promotion.includes("gate-attestation"),
      key,
    );
  }
  assert.deepEqual(gateSuiteProblems(SCOPE, options), []);

  // Um spec unitario que o jest-unit ignora (projecao) nao conta como gate.
  const ignored = clone(SCOPE);
  ignored.capabilities.PUBLIC_TABLE.gateSuites = [
    "restaurant-os/services/api/src/tables/table-session-state.projection.spec.ts",
  ];
  assert.match(
    gateSuiteProblems(ignored, { ...options, exists: () => true }).join("\n"),
    /fora dos unitarios da API/u,
  );

  // Forma: caminho fora da API, repetido, ou sem a atestacao.
  const shape = clone(SCOPE);
  shape.capabilities.PUBLIC_TABLE.gateSuites = [
    "restaurant-os/apps/menu/src/state/table-order.test.ts",
  ];
  assert.match(problemsOf(shape).join("\n"), /nao e spec da API/u);
  const twice = clone(SCOPE);
  twice.capabilities.PUBLIC_TABLE.gateSuites.push(
    twice.capabilities.PUBLIC_TABLE.gateSuites[0],
  );
  assert.match(problemsOf(twice).join("\n"), /gateSuites repete suite/u);
  const unattested = clone(SCOPE);
  unattested.capabilities.PUBLIC_TABLE.promotion = ["release-verify"];
  assert.match(
    problemsOf(unattested).join("\n"),
    /gateSuites so contam pela condicao gate-attestation/u,
  );
  // Prova de capacidade que nenhum gate aplicavel exige reprova.
  const orphan = clone(SCOPE);
  orphan.gates.G0.extraProofs = orphan.gates.G0.extraProofs.filter(
    (proof) => proof !== "mesa-qr",
  );
  assert.match(
    problemsOf(orphan).join("\n"),
    /capacidade PUBLIC_TABLE: prova mesa-qr fora dos gates aplicaveis/u,
  );
});

test("validadores: conta por senha e mesa pelo QR", () => {
  const password = PROOF_VALIDATORS["customer-password-production"];
  const [, passwordOk] = validPayloads()["conta-cliente-senha"];
  assert.deepEqual(password(passwordOk, CONTEXT), []);
  // A loja sem a conta ligada na filial responde 404: nao prova o captcha.
  assert.match(
    password({ ...passwordOk, sonda: { status: 404, code: null } }).join("\n"),
    /precisa recusar com 400 CAPTCHA_FAILED/u,
  );
  // Credencial invalida (401) significaria que o captcha nao barrou antes.
  assert.match(
    password({
      ...passwordOk,
      sonda: { status: 401, code: "CUSTOMER_INVALID_CREDENTIALS" },
    }).join("\n"),
    /401/u,
  );
  assert.match(
    password({
      ...passwordOk,
      contas: { ...passwordOk.contas, senhaForaDoArgon2id: 2 },
    }).join("\n"),
    /2 conta\(s\) com senha guardada fora do Argon2id/u,
  );
  assert.match(
    password({ ...passwordOk, contas: { comSenha: "12" } }).join("\n"),
    /contas com senha nao lidas/u,
  );

  const table = PROOF_VALIDATORS["table-qr-production"];
  const [, tableOk] = validPayloads()["mesa-qr"];
  assert.deepEqual(table(tableOk, CONTEXT), []);
  for (const [field, pattern] of [
    ["mesasComMaisDeUmQrAtivo", /1 mesa\(s\) com mais de um QR ativo/u],
    [
      "ticketsDeMesaAceitosPeloAutomatico",
      /1 pedido\(s\) de mesa aceitos pelo automatico/u,
    ],
    ["ticketsDeMesaComCupom", /1 pedido\(s\) de mesa com cupom/u],
    [
      "ticketsDeMesaComCobrancaOnline",
      /1 pedido\(s\) de mesa com cobranca online/u,
    ],
  ]) {
    assert.match(
      table({ ...tableOk, mesas: { ...tableOk.mesas, [field]: 1 } }).join("\n"),
      pattern,
      field,
    );
  }
  assert.match(
    table({ ...tableOk, mesas: { ...tableOk.mesas, qrAtivos: null } }).join(
      "\n",
    ),
    /leitura das mesas incompleta/u,
  );
  assert.match(
    table({ ...tableOk, sonda: { status: 500, code: null } }).join("\n"),
    /esperado 404 PUBLIC_TABLE_NOT_FOUND/u,
  );
  // Nenhuma filial com mesa nao reprova: a capacidade esta ligada e nada
  // esta exposto.
  assert.deepEqual(
    table({
      ...tableOk,
      mesas: { ...tableOk.mesas, filiaisComMesa: 0, qrAtivos: 0 },
    }),
    [],
  );
});

test("validadores: claude-production reprova com read-only e passa com confirm (decisao do dono de 12/10/2026)", () => {
  const claude = PROOF_VALIDATORS["claude-production"];
  const [, ok] = claudePayloads()["ia-claude-producao"];
  const withMode = (mode) => ({
    ...ok,
    api: { ...ok.api, valores: { ...ok.api.valores, AI_MODE: mode } },
  });
  assert.deepEqual(claude(withMode("confirm"), CONTEXT), []);
  // O W1 de 11/10 ("So leitura no GO") nao vale mais: a producao em
  // read-only diria menos do que o escopo declara.
  assert.deepEqual(claude(withMode("read-only"), CONTEXT), [
    'AI_MODE="read-only" na API; o W1 exige "confirm"',
  ]);
  // Agir sem a confirmacao de uma pessoa continua fora, e o resto tambem.
  for (const mode of ["shadow", "autonomous", "off", null]) {
    assert.match(
      claude(withMode(mode), CONTEXT).join("\n"),
      new RegExp(
        `AI_MODE=${JSON.stringify(mode)} na API; o W1 exige "confirm"`,
        "u",
      ),
      String(mode),
    );
  }
});

test("validadores: Claude em producao (variaveis, canario, privacidade)", () => {
  const claude = PROOF_VALIDATORS["claude-production"];
  const [, ok] = claudePayloads()["ia-claude-producao"];
  assert.equal(ok.api.valores.AI_MODE, "confirm");
  assert.deepEqual(claude(ok, CONTEXT), []);
  const withValues = (valores) => ({
    ...ok,
    api: { ...ok.api, valores: { ...ok.api.valores, ...valores } },
  });
  const cases = [
    [withValues({ AI_MODE: "read-only" }), /AI_MODE="read-only" na API/u],
    [withValues({ AI_MODE: "autonomous" }), /AI_MODE="autonomous" na API/u],
    [withValues({ AI_PROVIDER: "deterministic" }), /AI_PROVIDER=/u],
    [
      withValues({ AI_PRODUCTION_APPROVED_PROVIDER: null }),
      /AI_PRODUCTION_APPROVED_PROVIDER=null/u,
    ],
    [
      withValues({ AI_ANTHROPIC_ROLLBACK_ENABLED: "true" }),
      /AI_ANTHROPIC_ROLLBACK_ENABLED=true/u,
    ],
    [
      { ...ok, api: { ...ok.api, presentes: { ANTHROPIC_API_KEY: false } } },
      /ANTHROPIC_API_KEY ausente/u,
    ],
    [
      {
        ...ok,
        api: {
          ...ok.api,
          presentes: { ANTHROPIC_API_KEY: true, OPENAI_API_KEY: true },
        },
      },
      /OPENAI_API_KEY presente/u,
    ],
    [{ ...ok, contasComClaude: 0 }, /nao ha canario/u],
    [
      { ...ok, chamadas: { ...ok.chamadas, chat: 9 } },
      /9 chamada\(s\) de chat .* exige 10/u,
    ],
    [
      { ...ok, chamadas: { ...ok.chamadas, erros: { misconfigured: 1 } } },
      /1 erro\(s\) misconfigured/u,
    ],
    [
      {
        ...ok,
        chamadas: { ...ok.chamadas, erros: { upstream_failure: 3 } },
      },
      /3 falha\(s\) do provedor em 40/u,
    ],
    [{ ...ok, latenciaChatP95Ms: 24_000 }, /meta do canario e 24000 ms/u],
    [{ ...ok, latenciaChatP95Ms: -1 }, /latencia p95 do chat -1/u],
    [
      { ...ok, custo: { ...ok.custo, diasDeContaAcimaDoTeto: 1 } },
      /sem franquia monetaria por conta/u,
    ],
    [
      { ...ok, custo: { ...ok.custo, tetoDiarioCentavos: 900 } },
      /sem franquia monetaria por conta/u,
    ],
    [
      { ...ok, privacidade: { ...ok.privacidade, foraDoContrato: 2 } },
      /2 registro\(s\) de prompt com campo fora do contrato/u,
    ],
    [
      { ...ok, privacidade: { ...ok.privacidade, foraDaRetencao: 5 } },
      /5 registro\(s\) de prompt com mais de 30 dias/u,
    ],
    [{ ...ok, janela: { dias: 0 } }, /janela do canario invalida/u],
  ];
  for (const [payload, pattern] of cases) {
    assert.match(claude(payload, CONTEXT).join("\n"), pattern, String(pattern));
  }
  for (const cap of [null, "0", "500"]) {
    assert.deepEqual(
      claude(withValues({ AI_DAILY_COST_CAP_CENTS: cap }), CONTEXT),
      [],
    );
  }
  // Recusa por politica ou guarda nao e falha do provedor.
  assert.deepEqual(
    claude(
      {
        ...ok,
        chamadas: {
          ...ok.chamadas,
          erros: { refused: 9, budget_exceeded: 4, disabled: 2 },
        },
      },
      CONTEXT,
    ),
    [],
  );
});

test("validadores: eval ao vivo do Claude no codigo de producao", () => {
  const evalProof = PROOF_VALIDATORS["claude-eval"];
  const [, ok] = claudePayloads()["ia-claude-avaliacao"];
  assert.deepEqual(evalProof(ok, CONTEXT), []);
  const drifted = structuredClone(ok);
  drifted.codigo.arvores["restaurant-os/services/api/src/core-ai"].head =
    "c".repeat(40);
  assert.match(
    evalProof(drifted, CONTEXT).join("\n"),
    /core-ai: o eval rodou num codigo de IA diferente do de producao/u,
  );
  const missingPath = structuredClone(ok);
  delete missingPath.codigo.arvores["restaurant-os/services/api/evals"];
  assert.match(
    evalProof(missingPath, CONTEXT).join("\n"),
    /evals: o eval rodou num codigo/u,
  );
  assert.match(
    evalProof(
      { ...ok, codigo: { ...ok.codigo, productionSha: ROLLBACK_SHA } },
      CONTEXT,
    ).join("\n"),
    /codigo comparado com/u,
  );
  const withEval = (fields) => ({ ...ok, eval: { ...ok.eval, ...fields } });
  for (const [payload, pattern] of [
    [withEval({ securityFailures: 1 }), /1 falha\(s\) de seguranca/u],
    [withEval({ passed: false }), /eval reprovado/u],
    [withEval({ minimumPassRate: 0.5, passRate: 0.6 }), /taxa minima 0.5/u],
    [withEval({ passRate: 0.8 }), /passRate 0.8/u],
    [withEval({ p95LatencyMs: 30_000 }), /latencia p95 do eval 30000/u],
    [withEval({ model: "" }), /modelo nao registrado/u],
    [
      withEval({
        runs: 2,
        results: ok.eval.results.filter((result) => result.attempt === 1),
      }),
      /duas rodadas do dataset inteiro/u,
    ],
    [withEval({ runs: 5 }), /duas rodadas do dataset inteiro/u],
    [{ ...ok, eval: null }, /relatorio do eval ausente/u],
    [
      { ...ok, smoke: { codigoDeSaida: 1, ok: 7, verificacoes: 8 } },
      /teste ao vivo 7\/8/u,
    ],
  ]) {
    assert.match(evalProof(payload, CONTEXT).join("\n"), pattern);
  }
});

test("flag por conta sem teto (null) e valida; teto negativo ou texto nao", () => {
  assert.equal(SCOPE.tenantFlags.AI_LLM_ENABLED.maxTenantsEnabled, null);
  for (const value of [-1, "2", 1.5]) {
    const scope = clone(SCOPE);
    scope.tenantFlags.AI_LLM_ENABLED.maxTenantsEnabled = value;
    assert.match(
      problemsOf(scope).join("\n"),
      /maxTenantsEnabled deve ser inteiro >= 0 ou null/u,
      String(value),
    );
  }
  // As paredes da IA dentro do escopo nao podem justificar gate nao
  // aplicavel.
  const hidden = clone(SCOPE);
  hidden.gates.G6.outOfScopeWalls.push("BLK-AI-CLAUDE-001");
  assert.match(
    problemsOf(hidden).join("\n"),
    /BLK-AI-CLAUDE-001 nao e OUT_OF_SCOPE/u,
  );
});
