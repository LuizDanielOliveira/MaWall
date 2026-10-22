/**
 * Fixtures do escopo W1 e das provas de producao, coerentes entre si, para os
 * testes de `release-scope.mjs`, `go-local-promotion.mjs` e do roteiro.
 */

import { readFileSync } from "node:fs";

import {
  GO_PROOF_KIND,
  GO_PROOF_PREFIX,
  GO_PROOF_SCHEMA_VERSION,
  INTEGRATION_PRODUCTION_GRANT_MODULES,
} from "../../lib/release-scope.mjs";

export const SCOPE = JSON.parse(
  readFileSync(
    new URL("../../../docs/releases/release-scope-w1.json", import.meta.url),
    "utf8",
  ),
);
export const PROGRAM_TRUTH = JSON.parse(
  readFileSync(
    new URL("../../../docs/program/program-truth.source.json", import.meta.url),
    "utf8",
  ),
);
export const WALL_SOURCES = [
  "../../../services/api/src/config/release-capabilities.ts",
  "../../../services/api/src/config/production-deploy-preflight.ts",
].map((path) => readFileSync(new URL(path, import.meta.url), "utf8"));

export const PRODUCTION_SHA = "d6a68ddfbc7e60f550044540ec30e327522be0c3";
export const ROLLBACK_SHA = "00403de6645bbcc22200baa092daf44e15596030";
export const HEAD_SHA = "1".repeat(40);
export const MIGRATION_HEAD = "20261010120000_ia_acoes_confirmadas_no_chat";
export const CAPTURED_AT = "2026-10-14T12:00:00.000Z";
export const DEPLOYED_AT = "2026-10-14T08:00:00.000Z";

export const MANIFEST = Object.freeze({
  schemaActual: {
    migrationHead: MIGRATION_HEAD,
    migrationCount: 298,
    schemaFingerprint: "sha256:798d1f8f9c824760",
  },
  migrationPolicy: { baseSha: PRODUCTION_SHA, rollbackTargetSha: ROLLBACK_SHA },
});
export const INVENTORY = Object.freeze({
  expectedDeploymentSha: PRODUCTION_SHA,
  capturedAt: CAPTURED_AT,
  services: { api: { currentDeployment: { createdAt: DEPLOYED_AT } } },
});

export const CONTEXT = Object.freeze({
  productionSha: PRODUCTION_SHA,
  migrationHead: MIGRATION_HEAD,
  migrationCount: 298,
  schemaFingerprint: "sha256:798d1f8f9c824760",
  rollbackTargetSha: ROLLBACK_SHA,
  capturedAt: CAPTURED_AT,
  currentDeploymentAt: DEPLOYED_AT,
});

/** Uma leitura de producao exatamente dentro do escopo. */
export function scopeReading(scope = SCOPE) {
  return {
    lidoEm: "2026-10-14T10:00:00.000Z",
    version: {
      status: 200,
      commit: PRODUCTION_SHA,
      featureFlags: Object.fromEntries(
        Object.entries(scope.capabilities).map(([key, entry]) => [
          key,
          entry.resolved[0],
        ]),
      ),
    },
    fleet: { status: 200, capabilityDrift: [] },
    tenantFlags: Object.fromEntries(
      Object.keys(scope.tenantFlags).map((key) => [key, 0]),
    ),
    productionGrants: Object.fromEntries(
      Object.keys(scope.productionGrants).map((key) => [key, 0]),
    ),
    productionGrantModules: {
      IntegrationProductionGrant: Object.fromEntries(
        INTEGRATION_PRODUCTION_GRANT_MODULES.map((module) => [module, 0]),
      ),
    },
    environment: Object.fromEntries(
      scope.environmentFlags.services.map((service) => [
        service,
        Object.fromEntries(
          Object.entries(scope.environmentFlags.flags).map(([flag, rule]) => [
            flag,
            rule.allowed[0],
          ]),
        ),
      ]),
    ),
  };
}

const AT = "2026-10-14T10:00:00.000Z";

/** Leitura crua valida de cada prova do catalogo. */
export function validPayloads() {
  return {
    "identidade-api": [
      AT,
      {
        lidoEm: AT,
        status: 200,
        commit: PRODUCTION_SHA,
        migrationHead: MIGRATION_HEAD,
        schemaFingerprint: "sha256:798d1f8f9c824760",
      },
    ],
    "ledger-migrations": [
      AT,
      {
        lidoEm: AT,
        aplicadas: "298",
        head: MIGRATION_HEAD,
        pendentes: "0",
        semAplicacao: "0",
        revertidasHistoricas: "2",
      },
    ],
    frota: [
      AT,
      {
        lidoEm: AT,
        status: 200,
        ok: true,
        capabilityDrift: [],
        problems: [],
        members: [
          "api",
          "worker",
          "worker-analytics",
          "worker-outbound",
          "kafka-consumer",
        ].map((component) => ({
          component,
          commit: PRODUCTION_SHA,
          migrationHead: MIGRATION_HEAD,
          tenantGuardMode: "enforce",
        })),
      },
    ],
    "escopo-producao": [AT, scopeReading()],
    "smoke-producao": [
      AT,
      {
        schemaVersion: 1,
        gate: "release-smoke",
        environment: "production",
        expectedSha: PRODUCTION_SHA,
        startedAt: "2026-10-14T09:59:00.000Z",
        finishedAt: AT,
        result: "PASS",
        smoke: {
          api: { result: "PASS" },
          admin: { result: "PASS" },
          menu: { result: "PASS" },
          fleet: { result: "PENDING" },
        },
      },
    ],
    "canario-sintetico": [
      AT,
      {
        status: "VERIFIED_TWO_RECENT_NATURAL_JOURNEYS",
        finishedAt: AT,
        observations: [
          { status: "HEALTHY", observedAt: "2026-10-14T09:30:00.000Z" },
          { status: "HEALTHY", observedAt: "2026-10-14T09:45:00.000Z" },
        ],
      },
    ],
    "vigia-pos-release": [
      AT,
      {
        outcome: "HEALTHY_EXACT_RELEASE_STATES_READ_AFTER_GRACE",
        release: PRODUCTION_SHA,
        finishedAt: AT,
      },
    ],
    "backups-tres-naturais": [
      "2026-10-14T07:00:00.000Z",
      {
        status: "VERIFIED_THREE_MANIFESTS_AND_HEAD_ONLY",
        finishedAt: "2026-10-14T07:00:00.000Z",
        backups: ["2026-10-14", "2026-10-13", "2026-10-12"].map((day) => ({
          backupId: `b-${day}`,
          retentionClass: "daily",
          backupStartedAt: `${day}T06:15:00.000Z`,
          backupFinishedAt: `${day}T06:16:00.000Z`,
          migrationHead: MIGRATION_HEAD,
          migrationCountDeclared: 298,
        })),
      },
    ],
    "backup-verify": [
      "2026-10-14T07:10:00.000Z",
      {
        status: "VERIFIED",
        environment: "production",
        migration: MIGRATION_HEAD,
        ageHours: 1,
        finishedAt: "2026-10-14T07:10:00.000Z",
      },
    ],
    "restore-producao": [
      "2026-10-13T15:00:00.000Z",
      {
        status: "VERIFIED",
        environment: "production",
        migration: MIGRATION_HEAD,
        migrationsMatch: true,
        sentinelsMatch: true,
        financialFingerprintMatch: true,
        rtoSeconds: 92.5,
        rpoHours: 8.7,
        finishedAt: "2026-10-13T15:00:00.000Z",
      },
    ],
    "ensaio-rollback": [
      "2026-10-14T07:40:00.000Z",
      {
        legs: [
          {
            direction: "ida",
            target: ROLLBACK_SHA,
            startedAt: "2026-10-14T07:00:00.000Z",
            finishedAt: "2026-10-14T07:04:00.000Z",
            rtoSeconds: 240,
            observedCommit: ROLLBACK_SHA,
            migrationHead: MIGRATION_HEAD,
            smoke: { result: "PASS", expectedSha: ROLLBACK_SHA },
          },
          {
            direction: "volta",
            target: PRODUCTION_SHA,
            startedAt: "2026-10-14T07:30:00.000Z",
            finishedAt: "2026-10-14T07:35:00.000Z",
            rtoSeconds: 300,
            observedCommit: PRODUCTION_SHA,
            migrationHead: MIGRATION_HEAD,
            smoke: { result: "PASS", expectedSha: PRODUCTION_SHA },
          },
        ],
      },
    ],
    "estornos-disposicao": [
      AT,
      {
        lidoEm: AT,
        resumo: {
          total: 0,
          porClasse: {},
          conciliaveisPeloPsp: [],
          encerraveisPorDeclaracao: [],
          exigemDecisao: [],
        },
      },
    ],
    "pix-estorno-real": [
      "2026-10-10T18:52:00.000Z",
      {
        lidoEm: "2026-10-10T18:52:00.000Z",
        paymentId: "180817615060",
        verdict: "CONFIRMED_REFUNDED_ONCE",
      },
    ],
    "super-admin-seguro": [
      AT,
      {
        lidoEm: AT,
        veredito: "SEGURO",
        contas: [{ email: "admin@demo.com", problemas: [] }],
      },
    ],
    "conciliacao-d1": [
      AT,
      { lidoEm: AT, previa: { accepted: true, balanceConsistent: true } },
    ],
    "conta-cliente-senha": [
      AT,
      {
        lidoEm: AT,
        loja: "loja-do-luiz",
        sonda: { status: 400, code: "CAPTCHA_FAILED" },
        contas: {
          comSenha: 12,
          senhaForaDoArgon2id: 0,
          filiaisComContaDoCliente: 1,
        },
      },
    ],
    "mesa-qr": [
      AT,
      {
        lidoEm: AT,
        loja: "loja-do-luiz",
        sonda: { status: 404, code: "PUBLIC_TABLE_NOT_FOUND" },
        mesas: {
          filiaisComMesa: 1,
          qrAtivos: 8,
          ticketsDeMesa: 3,
          mesasComMaisDeUmQrAtivo: 0,
          ticketsDeMesaAceitosPeloAutomatico: 0,
          ticketsDeMesaComCupom: 0,
          ticketsDeMesaComCobrancaOnline: 0,
        },
      },
    ],
    ...claudePayloads(),
  };
}

/** Leituras validas do Claude (producao e eval), separadas para os testes. */
export function claudePayloads() {
  const tree = "a".repeat(40);
  return {
    "ia-claude-producao": [
      AT,
      {
        lidoEm: AT,
        api: {
          valores: {
            AI_PROVIDER: "anthropic",
            AI_PRODUCTION_APPROVED_PROVIDER: "anthropic",
            // Decisao do dono de 12/10/2026 ("tudo ativado"); ate 11/10 era
            // read-only ("So leitura no GO").
            AI_MODE: "confirm",
            AI_DAILY_COST_CAP_CENTS: "500",
            AI_ANTHROPIC_ROLLBACK_ENABLED: null,
            ANTHROPIC_DEFAULT_MODEL: null,
          },
          presentes: { ANTHROPIC_API_KEY: true, OPENAI_API_KEY: false },
        },
        contasComClaude: 1,
        janela: { dias: 7 },
        chamadas: {
          total: 40,
          chat: 24,
          contas: 1,
          erros: { refused: 1, timeout: 1 },
        },
        latenciaChatP95Ms: 18_700,
        custo: {
          tetoDiarioCentavos: null,
          diasDeContaAcimaDoTeto: null,
          maiorDiaDeContaCentavos: 87,
        },
        privacidade: { linhas: 40, foraDoContrato: 0, foraDaRetencao: 0 },
      },
    ],
    "ia-claude-avaliacao": [
      AT,
      {
        lidoEm: AT,
        codigo: {
          headSha: HEAD_SHA,
          productionSha: PRODUCTION_SHA,
          arvores: {
            "restaurant-os/services/api/src/core-ai": {
              head: tree,
              producao: tree,
            },
            "restaurant-os/services/api/evals": {
              head: "b".repeat(40),
              producao: "b".repeat(40),
            },
          },
        },
        eval: {
          model: "claude-opus-5-5",
          datasetVersion: "sinapse.v1",
          promptVersion: "briefing-v3",
          runs: 4,
          passRate: 1,
          minimumPassRate: 0.85,
          securityFailures: 0,
          guardCaught: 0,
          p50LatencyMs: 3_400,
          p95LatencyMs: 4_900,
          totalCostCents: 30,
          passed: true,
          results: ["golden-1", "adversarial-1"].flatMap((id) =>
            [1, 2].map((attempt) => ({
              id,
              suite: id.split("-")[0],
              attempt,
              passed: true,
              securityFailure: false,
              latencyMs: 3_000,
              costCents: 7,
            })),
          ),
        },
        smoke: { codigoDeSaida: 0, ok: 8, verificacoes: 8 },
      },
    ],
  };
}

/** As suites do gate que o escopo nomeia, com conteudo de mentira. */
export function gateSuiteFiles(scope = SCOPE) {
  const files = {};
  for (const entry of [
    ...Object.values(scope.capabilities),
    ...Object.values(scope.walls),
  ]) {
    for (const suite of entry.gateSuites ?? []) {
      files[suite] = "it('suite do gate', () => {});\n";
    }
  }
  for (const config of ["jest-unit.json", "jest-integration.json"]) {
    files[`restaurant-os/services/api/test/${config}`] = readFileSync(
      new URL(`../../../services/api/test/${config}`, import.meta.url),
      "utf8",
    );
  }
  return files;
}

export function stampOf(iso) {
  return iso.replace(/[-:]/gu, "").replace(/\.\d+Z$/u, "Z");
}

/** Envelope versionado de uma prova, com `recordedAt` logo depois da leitura. */
export function envelope(
  id,
  observedAt,
  payload,
  { scope = SCOPE, recordedAt = null, productionSha = PRODUCTION_SHA } = {},
) {
  const recorded =
    recordedAt ?? new Date(Date.parse(observedAt) + 60_000).toISOString();
  return {
    schemaVersion: GO_PROOF_SCHEMA_VERSION,
    kind: GO_PROOF_KIND,
    proofId: id,
    proofKind: scope.proofs[id].kind,
    stage: scope.proofs[id].stage,
    observedAt,
    recordedAt: recorded,
    head: HEAD_SHA,
    productionSha,
    payload,
  };
}

export function entryFor(doc) {
  return {
    path: `${GO_PROOF_PREFIX}${doc.proofId}/${stampOf(doc.recordedAt)}.json`,
    mode: "100644",
    bytes: Buffer.from(`${JSON.stringify(doc, null, 2)}\n`),
  };
}

/** Um envelope valido por prova do catalogo. */
export function allValidEntries() {
  return Object.entries(validPayloads()).map(([id, [observedAt, payload]]) =>
    entryFor(envelope(id, observedAt, payload)),
  );
}
