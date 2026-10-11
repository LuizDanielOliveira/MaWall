import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  BETA_PROFILE,
  derivedPromotionBlockerCodes,
} from "../lib/release-candidate.mjs";
import { createGitRunner as createAsyncGitRunner } from "../lib/release-runner.mjs";
import { RAILWAY_RELEASE_SERVICES } from "../lib/railway-inventory.mjs";
import {
  GO_PROOF_PREFIX,
  PROOF_VALIDATORS,
  RELEASE_SCOPE_REPO_PATH,
  deployedInputsMatch,
  evaluateProgramGates,
  evaluateProofs,
  explainInventoryFindings,
  gateRequirements,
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
  envelope,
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

test("sem nenhuma prova os gates aplicaveis com prova ficam INCONCLUSIVE; G3..G6 nao se aplicam ao W1", () => {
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
  for (const id of ["G0", "G1", "G2"])
    assert.equal(byId[id].status, "INCONCLUSIVE", id);
  for (const id of ["G3", "G4", "G5", "G6"])
    assert.equal(byId[id].status, "NAO_APLICAVEL_W1", id);
});

test("as 15 provas validas fecham G-1, G0, G1 e G2", () => {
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

  // O achado de 10/10: PUBLIC_TABLE e PUBLIC_CUSTOMER_PASSWORD_LOGIN true nas env.
  const table = scopeReading();
  table.version.featureFlags.PUBLIC_TABLE = true;
  assert.match(
    scopeProductionReadingProblems(SCOPE, table, CONTEXT).join("\n"),
    /PUBLIC_TABLE resolve true/u,
  );

  const claude = scopeReading();
  claude.tenantFlags.AI_LLM_ENABLED = 1;
  assert.match(
    scopeProductionReadingProblems(SCOPE, claude, CONTEXT).join("\n"),
    /1 conta\(s\) com AI_LLM_ENABLED/u,
  );

  const grant = scopeReading();
  grant.productionGrants.IntegrationProductionGrant = 1;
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

  const confirm = scopeReading();
  confirm.version.featureFlags.AI_MODE = "confirm";
  confirm.environment.api.AI_MODE = "confirm";
  assert.match(
    scopeProductionReadingProblems(SCOPE, confirm, CONTEXT).join("\n"),
    /AI_MODE resolve "confirm"/u,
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
  sandbox.commit("travas e program truth", {
    "restaurant-os/services/api/src/config/release-capabilities.ts": read(
      "../../services/api/src/config/release-capabilities.ts",
    ),
    "restaurant-os/services/api/src/config/production-deploy-preflight.ts":
      read("../../services/api/src/config/production-deploy-preflight.ts"),
    "restaurant-os/docs/program/program-truth.source.json": read(
      "../../docs/program/program-truth.source.json",
    ),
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
});
