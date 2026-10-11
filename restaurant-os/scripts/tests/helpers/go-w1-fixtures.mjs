/**
 * Fixtures do escopo W1 e das provas de producao, coerentes entre si, para os
 * testes de `release-scope.mjs`, `go-local-promotion.mjs` e do roteiro.
 */

import { readFileSync } from "node:fs";

import {
  GO_PROOF_KIND,
  GO_PROOF_PREFIX,
  GO_PROOF_SCHEMA_VERSION,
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
  };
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

/** Os 15 envelopes validos. */
export function allValidEntries() {
  return Object.entries(validPayloads()).map(([id, [observedAt, payload]]) =>
    entryFor(envelope(id, observedAt, payload)),
  );
}
