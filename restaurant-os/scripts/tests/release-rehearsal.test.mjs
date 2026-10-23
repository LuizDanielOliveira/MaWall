import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";
import test from "node:test";

import {
  BETA_PROFILE,
  BETA_PROFILE_CANARY_REVERSIBLE,
  FULL_CAPABILITY_SANDBOX_CAPABILITIES,
  RELEASE_SERVICES,
  candidateManifestProblems,
} from "../lib/release-candidate.mjs";
import {
  FIELD_FLOWS,
  REL00_REQUIRED_PHASES,
  RELEASE_SERVICE_DISPOSITIONS,
  RELEASE_SMOKE_SURFACES,
  byteEvidenceDigest,
  candidateTreeSourceProblems,
  canonicalEvidenceDigest,
  fieldRehearsalProblems,
  localPhaseArtifactProblems,
  releaseRehearsalProblems,
  restoreReportProblems,
  stagingRollbackAncestryProblems,
} from "../lib/release-rehearsal.mjs";
import { schemaIdentity } from "../lib/schema-identity.mjs";
import {
  bindInventoryVariablesToCandidate,
  completeRailwayInventoryV2,
  inventoryBytes,
  partialRailwayInventoryV2,
} from "./helpers/railway-inventory-v2.mjs";

const REPOSITORY_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const PROJECT_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SHA = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: REPOSITORY_ROOT,
  encoding: "utf8",
}).trim();
const TARGET_SHA = execFileSync("git", ["rev-parse", "HEAD^"], {
  cwd: REPOSITORY_ROOT,
  encoding: "utf8",
}).trim();
// A base da politica de migrations e o SHA que a producao ja aplicou (desde
// 10/10/2026 21:11 UTC, 00403de6); o manifesto beta e o template REL-01 a
// declaram.
const MIGRATION_BASE_SHA = "00403de6645bbcc22200baa092daf44e15596030";
const DIGEST = `sha256:${"c".repeat(64)}`;
/*
 * A identidade do schema e DERIVADA da arvore, nunca copiada.
 *
 * Ate 29/08/2026 estas tres constantes eram literais colados do manifesto
 * (`20260818050000_cartao_online_politica_e_trilho`, count 210). Isso criou uma
 * segunda verdade sobre o schema dentro do teste: quando o manifesto foi
 * recalculado a partir da arvore real — 233 migrations, head
 * `20260829130000_...` —, oito casos deste arquivo passaram a reprovar com
 * `RELEASE_LOCAL_EVIDENCE_*_MISMATCH` sem que defeito nenhum existisse. O teste
 * estava medindo a distancia entre duas copias, nao a verdade.
 *
 * Derivando de `schemaIdentity` sobre `services/api/prisma/migrations`, a
 * proxima migration nao quebra nada aqui, e os casos NEGATIVOS abaixo (que
 * trocam o head ou o fingerprint de proposito) continuam provando exatamente o
 * que precisam provar: divergencia REAL contra a arvore REAL.
 */
const TREE_SCHEMA = schemaIdentity(
  join(PROJECT_ROOT, "services/api/prisma/migrations"),
);
const MIGRATION_HEAD = TREE_SCHEMA.migrationHead;
const FINGERPRINT = TREE_SCHEMA.schemaFingerprint;
const DATAMODEL_FINGERPRINT = TREE_SCHEMA.datamodelFingerprint;

/*
 * O KILL-SWITCH DO CANÁRIO NÃO PODE CUSTAR EVIDÊNCIA — e as outras paredes não
 * podem ganhar essa folga junto.
 *
 * Este trio nasceu de uma revisão adversarial em 25/08/2026: ao virar
 * `PUBLIC_PIX_ONLINE` para "true" no perfil, desligar a variável em produção
 * (a forma mais rápida de abortar o canário) passaria a produzir
 * `RELEASE_FEATURE_FLAG_MISMATCH`. Um controle de segurança que custa caro
 * puxar é um controle que não se puxa.
 *
 * Os dois primeiros casos provam que o freio pode ser puxado — um por trilho
 * que saiu da parede de catálogo. O do cartão entrou em 26/08/2026, quando o
 * dono aprovou `BLK-CARD-001`: a decisão dele nomeia `PUBLIC_CARD_ONLINE=false`
 * na env como kill-switch rápido "que por desenho não invalida a evidência de
 * release", e essa frase precisa de um teste que a segure
 * (docs/releases/cartao-online-decisao-do-dono-2026-08-26.md).
 *
 * O ÚLTIMO É O QUE IMPEDE A FOLGA DE VIRAR BURACO, e ele PRECISOU trocar de
 * alvo. Até 26/08 o alvo era `PUBLIC_CARD_ONLINE` — exatamente a chave que
 * acabou de entrar no mapa de reversíveis, o que teria deixado o caso
 * vermelho. Apagá-lo teria removido a única prova de que a lista de reversíveis
 * é estreita; então ele passou a mirar `TERMINAL_PAYMENTS`, que continua atrás
 * de `BLK-TEF-001` (`BLOCKED_HARDWARE`) e é a última parede de dinheiro de pé.
 * Sem este caso, alguém acrescenta uma chave ao mapa e nenhum teste percebe.
 *
 * CUPOM E VALE ENTRARAM EM 24/09/2026 (tarefa 22), e o caso deles tem outra
 * forma: o dono decidiu "preparar tudo; eu ligo depois". O ambiente REAL passa
 * então por dois estados legítimos em sequência — publicado com as duas
 * desligadas, depois virado — e pode voltar ao primeiro pelo freio. O caso
 * abaixo percorre as quatro combinações contra o perfil e o manifesto
 * versionados; o seguinte prova que a folga aceita exatamente esses dois
 * valores e nenhum terceiro. `TERMINAL_PAYMENTS` continua sendo o alvo do caso
 * negativo: nenhuma das duas chaves novas é parede de dinheiro.
 */
test("ambiente com o canário do Pix revertido continua íntegro", () => {
  // O `assert.equal` NÃO é decoração. Sem ele o caso passa VAZIO: se alguém
  // devolver a capacidade a "false" no perfil, o spread já entrega "false" e a
  // igualdade exata basta — o teste ficaria verde sem exercitar folga nenhuma,
  // e a chave sobraria no mapa de reversíveis sem ninguém notar. Pinar o
  // estado DECLARADO é o que faz o caso medir a distância entre perfil e env.
  assert.equal(BETA_PROFILE.PUBLIC_PIX_ONLINE, "true");
  const report = releaseReport();
  report.featureFlags = { ...BETA_PROFILE, PUBLIC_PIX_ONLINE: "false" };
  assert.deepEqual(releaseProblems(report), []);
});

test("ambiente com o cartão revertido continua íntegro", () => {
  assert.equal(BETA_PROFILE.PUBLIC_CARD_ONLINE, "true");
  const report = releaseReport();
  report.featureFlags = { ...BETA_PROFILE, PUBLIC_CARD_ONLINE: "false" };
  assert.deepEqual(releaseProblems(report), []);
});

test("cupom e vale ligados ou desligados no ambiente não custam evidência", () => {
  // Mesmo pino do Pix: sem ele, devolver as duas a "false" no perfil deixaria
  // este caso verde sem exercitar folga nenhuma.
  assert.equal(BETA_PROFILE.PUBLIC_COUPON, "true");
  assert.equal(BETA_PROFILE.PUBLIC_VOUCHER_ON_DELIVERY, "true");
  for (const coupon of ["false", "true"]) {
    for (const voucher of ["false", "true"]) {
      const report = releaseReport();
      report.featureFlags = {
        ...BETA_PROFILE,
        PUBLIC_COUPON: coupon,
        PUBLIC_VOUCHER_ON_DELIVERY: voucher,
      };
      assert.deepEqual(
        releaseProblems(report),
        [],
        `PUBLIC_COUPON=${coupon} PUBLIC_VOUCHER_ON_DELIVERY=${voucher}`,
      );
    }
  }
});

test("cupom e vale com um terceiro valor continuam reprovando", () => {
  for (const key of ["PUBLIC_COUPON", "PUBLIC_VOUCHER_ON_DELIVERY"]) {
    for (const value of ["on", "TRUE", ""]) {
      const report = releaseReport();
      report.featureFlags = { ...BETA_PROFILE, [key]: value };
      const problems = releaseProblems(report);
      assert.ok(
        problems.includes(`RELEASE_FEATURE_FLAG_MISMATCH:${key}`),
        `${key}=${JSON.stringify(value)}: ${problems.join(", ")}`,
      );
      assert.ok(
        problems.includes("RELEASE_CANDIDATE_MANIFEST_FLAGS_MISMATCH"),
        `${key}=${JSON.stringify(value)}: ${problems.join(", ")}`,
      );
    }
  }
});

/*
 * OS PEDIDOS DO IFOOD ENTRARAM EM 25/09/2026, com a mesma forma de cupom e
 * vale: o ambiente REAL passa por "false" (publicado, sem loja autorizada) e
 * "true" (ligado depois do grant), e pode voltar pelo freio. As duas vizinhas
 * que continuam atrás de INT_01_NOT_CERTIFIED ficam no caso seguinte: ligar
 * qualquer uma delas continua reprovando.
 */
test("pedidos do iFood ligados ou desligados no ambiente não custam evidência", () => {
  // Mesmo pino do Pix: sem ele, devolver a chave a "false" no perfil deixaria
  // este caso verde sem exercitar folga nenhuma.
  assert.equal(BETA_PROFILE.IFOOD_ORDERS_ENABLED, "true");
  for (const value of ["false", "true"]) {
    const report = releaseReport();
    report.featureFlags = { ...BETA_PROFILE, IFOOD_ORDERS_ENABLED: value };
    assert.deepEqual(
      releaseProblems(report),
      [],
      `IFOOD_ORDERS_ENABLED=${value}`,
    );
  }
});

test("pedidos do iFood com terceiro valor, ou a parede INT-01 ligada, continuam reprovando", () => {
  for (const value of ["on", "TRUE", ""]) {
    const report = releaseReport();
    report.featureFlags = { ...BETA_PROFILE, IFOOD_ORDERS_ENABLED: value };
    const problems = releaseProblems(report);
    assert.ok(
      problems.includes("RELEASE_FEATURE_FLAG_MISMATCH:IFOOD_ORDERS_ENABLED"),
      `IFOOD_ORDERS_ENABLED=${JSON.stringify(value)}: ${problems.join(", ")}`,
    );
    assert.ok(
      problems.includes("RELEASE_CANDIDATE_MANIFEST_FLAGS_MISMATCH"),
      `IFOOD_ORDERS_ENABLED=${JSON.stringify(value)}: ${problems.join(", ")}`,
    );
  }
  for (const key of ["IFOOD_ENABLED", "INTEGRATION_WRITES_ENABLED"]) {
    const report = releaseReport();
    report.featureFlags = { ...BETA_PROFILE, [key]: "true" };
    assert.ok(
      releaseProblems(report).includes(`RELEASE_FEATURE_FLAG_MISMATCH:${key}`),
      key,
    );
  }
});

test("gestao iFood exige true no release sem abrir a integracao generica", () => {
  assert.equal(BETA_PROFILE.IFOOD_MANAGEMENT_ENABLED, "true");
  assert.equal(BETA_PROFILE.IFOOD_ENABLED, "false");
  assert.equal(BETA_PROFILE.INTEGRATION_WRITES_ENABLED, "false");
  const report = releaseReport();
  report.featureFlags = { ...BETA_PROFILE };
  assert.deepEqual(releaseProblems(report), []);
  for (const value of ["false", "on", "TRUE", ""]) {
    const disabled = releaseReport();
    disabled.featureFlags = {
      ...BETA_PROFILE,
      IFOOD_MANAGEMENT_ENABLED: value,
    };
    assert.ok(
      releaseProblems(disabled).includes(
        "RELEASE_FEATURE_FLAG_MISMATCH:IFOOD_MANAGEMENT_ENABLED",
      ),
      `IFOOD_MANAGEMENT_ENABLED=${JSON.stringify(value)}`,
    );
  }
});

/*
 * A SMART PELA API DE ORDERS FOI ADIADA EM 17/10/2026. Producao e manifesto
 * exigem "false": a parede do catalogo nao aceita canario enquanto faltam
 * grant por filial e prova fisica. O sandbox de testes preserva "true".
 */
test("Smart pela API de Orders adiada exige false no ambiente de release; o legado continua reprovando", () => {
  assert.equal(BETA_PROFILE.TERMINAL_ORDERS, "false");
  assert.equal(
    Object.hasOwn(BETA_PROFILE_CANARY_REVERSIBLE, "TERMINAL_ORDERS"),
    false,
  );
  assert.equal(FULL_CAPABILITY_SANDBOX_CAPABILITIES.TERMINAL_ORDERS, "true");
  assert.deepEqual(releaseProblems(releaseReport()), []);
  for (const value of ["true", "on", "TRUE", ""]) {
    const report = releaseReport();
    report.featureFlags = { ...BETA_PROFILE, TERMINAL_ORDERS: value };
    const problems = releaseProblems(report);
    assert.ok(
      problems.includes("RELEASE_FEATURE_FLAG_MISMATCH:TERMINAL_ORDERS"),
      `TERMINAL_ORDERS=${JSON.stringify(value)}: ${problems.join(", ")}`,
    );
    assert.ok(
      problems.includes("RELEASE_CANDIDATE_MANIFEST_FLAGS_MISMATCH"),
      `TERMINAL_ORDERS=${JSON.stringify(value)}: ${problems.join(", ")}`,
    );
  }
  const report = releaseReport();
  report.featureFlags = {
    ...BETA_PROFILE,
    TERMINAL_ORDERS: "false",
    TERMINAL_PAYMENTS: "true",
  };
  assert.deepEqual(
    releaseProblems(report).filter((problem) =>
      problem.startsWith("RELEASE_FEATURE_FLAG_MISMATCH:"),
    ),
    ["RELEASE_FEATURE_FLAG_MISMATCH:TERMINAL_PAYMENTS"],
  );
});

test("manifesto beta recusa TERMINAL_ORDERS=true enquanto Orders estiver adiada", () => {
  const report = releaseReport();
  const { candidateManifest } = releaseBindings(report);
  assert.deepEqual(candidateManifestProblems(candidateManifest), []);
  candidateManifest.betaProfile.TERMINAL_ORDERS = "true";
  assert.ok(
    candidateManifestProblems(candidateManifest).includes(
      'betaProfile.TERMINAL_ORDERS deve ser "false"; recebido "true"',
    ),
  );
});

test("divergência em capacidade NÃO reversível continua reprovando", () => {
  const report = releaseReport();
  report.featureFlags = { ...BETA_PROFILE, TERMINAL_PAYMENTS: "true" };
  assert.ok(
    releaseProblems(report).includes(
      "RELEASE_FEATURE_FLAG_MISMATCH:TERMINAL_PAYMENTS",
    ),
  );
});

test("accepts a complete staging release and measured rollback", () => {
  const report = releaseReport();
  assert.deepEqual(releaseProblems(report), []);
  const publishedFingerprints = Object.values(report.services)
    .map((service) => service.configFingerprint)
    .filter((value) => value !== null);
  assert.equal(
    new Set(publishedFingerprints).size,
    publishedFingerprints.length,
  );
  assert.equal(report.services["db-backup"].configFingerprint, null);
  assert.equal(report.services.redpanda.disposition, "UNCHANGED");
});

test("refuses stale backup, missing service and secret-bearing evidence", () => {
  const report = releaseReport();
  report.backup.verifiedAt = "2026-08-18T00:00:00.000Z";
  report.backup.ageHours = 60;
  delete report.services.api;
  report.executedBy = "Bearer secret-value";

  const problems = releaseProblems(report);
  assert.ok(problems.includes("RELEASE_BACKUP_FRESHNESS_INVALID"));
  assert.ok(problems.includes("RELEASE_SERVICES_KEYS_INVALID"));
  assert.ok(problems.includes("RELEASE_PII_OR_SECRET_RISK"));
});

test("REL and FIELD timestamps require a strict ISO roundtrip", () => {
  const release = releaseReport();
  release.startedAt = "2026-09-31T12:00:00.000Z";
  release.finishedAt = "2026-10-01T13:00:00.000Z";
  assert.ok(releaseProblems(release).includes("RELEASE_WINDOW_INVALID"));

  const field = fieldReport();
  field.startedAt = "2026-09-31T14:00:00.000Z";
  field.completedAt = "2026-10-01T16:00:00.000Z";
  assert.ok(fieldProblems(field).includes("FIELD_WINDOW_INVALID"));
});

test("measured release metrics never coerce strings or booleans", () => {
  for (const value of ["1", true]) {
    const report = releaseReport();
    report.backup.ageHours = value;
    assert.ok(
      releaseProblems(report).includes("RELEASE_BACKUP_FRESHNESS_INVALID"),
      String(value),
    );
  }

  const rollback = releaseReport();
  rollback.rollback.rtoMs = "300000";
  assert.ok(releaseProblems(rollback).includes("RELEASE_ROLLBACK_RTO_INVALID"));

  for (const value of ["3", true]) {
    const field = fieldReport();
    field.criteria.backupAgeHours = value;
    const problems = fieldProblems(field);
    assert.ok(problems.includes("FIELD_BACKUP_AGE_INVALID"), String(value));
    assert.ok(
      problems.includes("FIELD_BACKUP_AGE_RELEASE_MISMATCH"),
      String(value),
    );
  }
});

test("REL and FIELD textual schema values reject arrays and objects", () => {
  const releaseCases = [
    [
      "approvedBy",
      (report) => {
        report.approvedBy = [report.approvedBy];
      },
      "RELEASE_APPROVER_INVALID",
    ],
    [
      "executedBy",
      (report) => {
        report.executedBy = { value: report.executedBy };
      },
      "RELEASE_EXECUTOR_INVALID",
    ],
    [
      "restoreDrillEvidenceRef",
      (report) => {
        report.backup.restoreDrillEvidenceRef = [
          report.backup.restoreDrillEvidenceRef,
        ];
      },
      "RELEASE_RESTORE_EVIDENCE_INVALID",
    ],
    [
      "localEvidenceRef",
      (report) => {
        report.evidence.localEvidenceRef = {
          value: report.evidence.localEvidenceRef,
        };
      },
      "RELEASE_EVIDENCE_REF_INVALID",
    ],
    [
      "service evidenceRef",
      (report) => {
        report.services.api.evidenceRef = [report.services.api.evidenceRef];
      },
      "RELEASE_SERVICE_EVIDENCE_INVALID:api",
    ],
    [
      "smoke evidenceRef",
      (report) => {
        report.smoke.api.evidenceRef = { value: report.smoke.api.evidenceRef };
      },
      "RELEASE_SMOKE_EVIDENCE_INVALID:api",
    ],
  ];
  for (const [label, mutate, expected] of releaseCases) {
    const report = releaseReport();
    mutate(report);
    assert.ok(releaseProblems(report).includes(expected), label);
  }

  const fieldCases = [
    [
      "operator",
      (report) => {
        report.operator = [report.operator];
      },
      "FIELD_OPERATOR_INVALID",
    ],
    [
      "flow evidenceRef",
      (report) => {
        report.flows[0].evidenceRef = { value: report.flows[0].evidenceRef };
      },
      `FIELD_FLOW_EVIDENCE_INVALID:${FIELD_FLOWS[0]}`,
    ],
    [
      "training operatorRole",
      (report) => {
        report.training.operatorRole = [report.training.operatorRole];
      },
      "FIELD_TRAINING_NOT_PASS",
    ],
    [
      "training evidenceRef",
      (report) => {
        report.training.evidenceRef = {
          value: report.training.evidenceRef,
        };
      },
      "FIELD_TRAINING_NOT_PASS",
    ],
    [
      "study evidenceRef",
      (report) => {
        report.moderatedStudy.evidenceRef = [report.moderatedStudy.evidenceRef];
      },
      "FIELD_MODERATED_STUDY_EVIDENCE_INVALID:evidenceRef",
    ],
  ];
  for (const [label, mutate, expected] of fieldCases) {
    const report = fieldReport();
    mutate(report);
    assert.ok(fieldProblems(report).includes(expected), label);
  }
});

test("rejects dispositions outside the versioned candidate plan", () => {
  const report = releaseReport();
  report.services.api.disposition = "UNCHANGED";
  report.services.api.afterDeploymentId =
    report.services.api.beforeDeploymentId;
  report.services.api.publishedSha = null;
  report.services.api.configFingerprint = null;
  report.services.redpanda.disposition = "DEPLOYED";
  report.services.redpanda.afterDeploymentId = "after-redpanda-forbidden";
  report.services.redpanda.publishedSha = SHA;

  const problems = releaseProblems(report);
  assert.ok(problems.includes("RELEASE_SERVICE_DISPOSITION_MISMATCH:api"));
  assert.ok(problems.includes("RELEASE_SERVICE_DISPOSITION_MISMATCH:redpanda"));
});

test("validates service-specific identity shapes instead of one global fingerprint", () => {
  const report = releaseReport();
  report.configFingerprint = FINGERPRINT;
  report.services.api.configFingerprint = "sha256:0123456789abcdef";
  report.services.web.configFingerprint = "0123456789abcdef";
  report.services["db-backup"].configFingerprint = "0123456789abcdef";
  report.services["db-backup"].publishedSha = TARGET_SHA;
  report.services.redpanda.publishedSha = SHA;
  report.services.redpanda.configFingerprint = "sha256:0123456789abcdef";

  const problems = releaseProblems(report);
  assert.ok(problems.includes("RELEASE_KEYS_INVALID"));
  assert.ok(problems.includes("RELEASE_SERVICE_FINGERPRINT_INVALID:api"));
  assert.ok(problems.includes("RELEASE_SERVICE_FINGERPRINT_INVALID:web"));
  assert.ok(problems.includes("RELEASE_SERVICE_FINGERPRINT_INVALID:db-backup"));
  assert.ok(problems.includes("RELEASE_PUBLISHED_SHA_MISMATCH:db-backup"));
  assert.ok(problems.includes("RELEASE_UNCHANGED_SHA_NOT_NULL:redpanda"));
  assert.ok(
    problems.includes("RELEASE_UNCHANGED_FINGERPRINT_NOT_NULL:redpanda"),
  );
});

test("rejects deployment and rollback evidence that do not align", () => {
  const report = releaseReport();
  report.services.worker.afterDeploymentId =
    report.services.worker.beforeDeploymentId;
  report.rollback.services.api.deploymentId = "wrong-api-deployment";
  report.rollback.services.worker.disposition = "RETAINED";
  report.rollback.services.worker.deploymentId =
    report.services.worker.afterDeploymentId;
  report.rollback.services.redpanda.disposition = "ROLLED_BACK";
  report.rollback.services.redpanda.deploymentId = "wrong-redpanda-deployment";
  report.rollback.services.api.gitSha = SHA;

  const problems = releaseProblems(report);
  assert.ok(problems.includes("RELEASE_DEPLOYMENT_NOT_ADVANCED:worker"));
  assert.ok(problems.includes("RELEASE_ROLLBACK_DEPLOYMENT_MISMATCH:api"));
  assert.ok(problems.includes("RELEASE_ROLLBACK_SHA_NOT_N_MINUS_ONE:api"));
  assert.ok(problems.includes("RELEASE_ROLLBACK_DISPOSITION_MISMATCH:worker"));
  assert.ok(
    problems.includes("RELEASE_ROLLBACK_DISPOSITION_MISMATCH:redpanda"),
  );
  assert.ok(
    problems.includes("RELEASE_ROLLBACK_RETAIN_TARGET_INVALID:redpanda"),
  );
});

test("separa a base da policy de migrations dos rollbacks por servico", () => {
  const randomTarget = releaseReport();
  randomTarget.rollback.services.api.gitSha = "c".repeat(40);
  assert.ok(
    releaseProblems(randomTarget).includes(
      "RELEASE_ROLLBACK_DEPLOYMENT_MISMATCH:api",
    ),
  );

  const forgedBase = releaseReport();
  const forgedBindings = releaseBindings(forgedBase);
  // Logo depois de um squash na main, HEAD^ E a base declarada no manifesto
  // (foi assim em d6a68ddf, com base 00403de6): forjar a base com HEAD^ nao
  // forjava nada e o teste reprovava so na ponta da main. O valor forjado so
  // precisa ser um SHA diferente da base.
  forgedBase.migrationPolicyBaseSha =
    TARGET_SHA === MIGRATION_BASE_SHA ? "d".repeat(40) : TARGET_SHA;
  assert.ok(
    releaseRehearsalProblems(forgedBase, forgedBindings).includes(
      "RELEASE_CANDIDATE_MANIFEST_BASE_SHA_MISMATCH",
    ),
  );

  const candidateTarget = releaseReport();
  candidateTarget.rollback.services.api.gitSha = candidateTarget.candidateSha;
  const candidateProblems = releaseProblems(candidateTarget);
  assert.ok(
    candidateProblems.includes("RELEASE_ROLLBACK_DEPLOYMENT_MISMATCH:api"),
  );
  assert.ok(
    candidateProblems.includes("RELEASE_ROLLBACK_SHA_NOT_N_MINUS_ONE:api"),
  );
});

test("REL-01 template separa policy de migration e rollback observado", () => {
  const template = JSON.parse(
    readFileSync(
      new URL(
        "../../docs/releases/rel-01-rehearsal.template.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.equal(template.schemaVersion, 2);
  assert.equal(template.migrationPolicyBaseSha, MIGRATION_BASE_SHA);
  assert.equal(Object.hasOwn(template.rollback, "targetSha"), false);
  assert.deepEqual(template.runtimePrerequisites, {
    PUBLIC_STORE_ENABLED: "true",
  });
  assert.equal(template.evidence.candidateManifestSha256, null);
  assert.equal(template.evidence.fullCapabilitySandboxSha256, null);
  assert.equal(template.evidence.candidateRailwayInventorySha256, null);
  assert.equal(template.evidence.stagingRailwayInventorySha256, null);
  assert.equal(template.backup.restoreReportSha256, null);
  assert.equal(template.backup.restoreBindingSha256, null);
  assert.deepEqual(template.featureFlags, BETA_PROFILE);
  for (const service of RELEASE_SERVICES) {
    assert.equal(
      Object.hasOwn(template.services[service], "expectedConfigFingerprint"),
      true,
      service,
    );
    assert.equal(
      template.rollback.services[service].targetRef,
      service === "redpanda" ? null : "currentDeployment",
    );
  }
  assert.equal(template.rehearsalResult, "PENDING");
  assert.equal(template.promotion.decision, "NO_GO");
  assert.equal(template.promotion.promotionEligible, false);
  assert.ok(template.promotion.unresolvedBlockerCodes.length > 0);
});

test("accepts all FIELD-01 flows with zero violated invariants", () => {
  assert.deepEqual(fieldProblems(fieldReport()), []);
});

test("FIELD-01 template starts fail-closed with a training evidence slot", () => {
  const template = JSON.parse(
    readFileSync(
      new URL(
        "../../docs/field/field-01-rehearsal.template.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.equal(template.decision, "NO_GO");
  assert.equal(template.training.evidenceRef, null);
  assert.equal(template.moderatedStudy.participantCount, null);
});

test("FIELD-01 cannot claim GO with a duplicate effect or missing flow", () => {
  const report = fieldReport();
  report.criteria.duplicateEffects = 1;
  report.flows.pop();

  const problems = fieldProblems(report);
  assert.ok(problems.includes("FIELD_CRITERION_NONZERO:duplicateEffects"));
  assert.ok(problems.includes("FIELD_FLOW_COUNT_INVALID"));
});

test("REL-01 binds the exact REL-00 bytes, candidate SHA, branch and schema", () => {
  const report = releaseReport();
  const bindings = releaseBindings(report);

  report.evidence.localEvidenceSha256 = flipLastNibble(
    report.evidence.localEvidenceSha256,
  );
  assert.ok(
    releaseRehearsalProblems(report, bindings).includes(
      "RELEASE_LOCAL_EVIDENCE_DIGEST_MISMATCH",
    ),
  );

  const shaReport = releaseReport();
  const shaBindings = releaseBindings(shaReport);
  shaReport.candidateSha = TARGET_SHA;
  assert.ok(
    releaseRehearsalProblems(shaReport, shaBindings).includes(
      "RELEASE_LOCAL_EVIDENCE_CANDIDATE_SHA_MISMATCH",
    ),
  );

  const branchReport = releaseReport();
  const branchBindings = releaseBindings(branchReport);
  branchBindings.localEvidence.candidate.branch = "codex/forged-branch";
  refreshLocalEvidenceSource(branchReport, branchBindings);
  assert.ok(
    releaseRehearsalProblems(branchReport, branchBindings).includes(
      "RELEASE_LOCAL_EVIDENCE_BRANCH_MISMATCH",
    ),
  );

  const schemaReport = releaseReport();
  const schemaBindings = releaseBindings(schemaReport);
  schemaBindings.localEvidence.candidate.schema.migrationHead =
    "20260812045001_forged_head";
  refreshLocalEvidenceSource(schemaReport, schemaBindings);
  assert.ok(
    releaseRehearsalProblems(schemaReport, schemaBindings).includes(
      "RELEASE_LOCAL_EVIDENCE_MIGRATION_HEAD_MISMATCH",
    ),
  );

  const datamodelReport = releaseReport();
  const datamodelBindings = releaseBindings(datamodelReport);
  datamodelBindings.localEvidence.candidate.schema.datamodelFingerprint = `sha256:${"7".repeat(64)}`;
  refreshLocalEvidenceSource(datamodelReport, datamodelBindings);
  assert.ok(
    releaseRehearsalProblems(datamodelReport, datamodelBindings).includes(
      "RELEASE_LOCAL_EVIDENCE_DATAMODEL_FINGERPRINT_MISMATCH",
    ),
  );
});

test("REL-01 binds Program Truth and keeps every smoke inside the release window", () => {
  const truthReport = releaseReport();
  const truthBindings = releaseBindings(truthReport);
  truthBindings.localEvidence.programTruthDigest = `sha256:${"1".repeat(64)}`;
  refreshLocalEvidenceSource(truthReport, truthBindings);
  assert.ok(
    releaseRehearsalProblems(truthReport, truthBindings).includes(
      "RELEASE_PROGRAM_TRUTH_DIGEST_MISMATCH",
    ),
  );

  const smokeReport = releaseReport();
  smokeReport.smoke.api.observedAt = "2026-08-20T11:59:59.999Z";
  assert.ok(
    releaseProblems(smokeReport).includes("RELEASE_SMOKE_NOT_PASS:api"),
  );
});

test("REL-01 binds candidate bytes, release id, runtime prerequisites and expected config", () => {
  const digestReport = releaseReport();
  const digestBindings = releaseBindings(digestReport);
  digestReport.evidence.candidateManifestSha256 = flipLastNibble(
    digestReport.evidence.candidateManifestSha256,
  );
  assert.ok(
    releaseRehearsalProblems(digestReport, digestBindings).includes(
      "RELEASE_CANDIDATE_MANIFEST_DIGEST_MISMATCH",
    ),
  );

  const idReport = releaseReport();
  idReport.releaseId = "forged-release-id";
  assert.ok(
    releaseProblems(idReport).includes("RELEASE_ID_CANDIDATE_MISMATCH"),
  );

  const runtimeReport = releaseReport();
  runtimeReport.runtimePrerequisites.PUBLIC_STORE_ENABLED = "false";
  assert.ok(
    releaseProblems(runtimeReport).includes(
      "RELEASE_RUNTIME_PREREQUISITES_MISMATCH:PUBLIC_STORE_ENABLED",
    ),
  );
  assert.ok(
    releaseProblems(runtimeReport).includes(
      "RELEASE_RUNTIME_PREREQUISITES_MISMATCH",
    ),
  );

  const configReport = releaseReport();
  configReport.services.api.expectedConfigFingerprint = "ffffffffffffffff";
  assert.ok(
    releaseProblems(configReport).includes(
      "RELEASE_SERVICE_CONFIG_FINGERPRINT_MISMATCH:api",
    ),
  );
});

test("REL-01 exige snapshot staging fresco e anterior ao inicio", () => {
  const exactlyOneHour = releaseReport();
  const exactlyBindings = releaseBindings(exactlyOneHour);
  exactlyBindings.stagingRailwayInventory.capturedAt =
    "2026-08-20T11:00:00.000Z";
  refreshStagingInventorySource(exactlyOneHour, exactlyBindings);
  assert.deepEqual(
    releaseRehearsalProblems(exactlyOneHour, exactlyBindings),
    [],
  );

  const stale = releaseReport();
  const staleBindings = releaseBindings(stale);
  staleBindings.stagingRailwayInventory.capturedAt = "2026-08-20T10:59:59.999Z";
  refreshStagingInventorySource(stale, staleBindings);
  assert.ok(
    releaseRehearsalProblems(stale, staleBindings).includes(
      "RELEASE_STAGING_RAILWAY_INVENTORY_CAPTURE_INVALID",
    ),
  );

  const future = releaseReport();
  const futureBindings = releaseBindings(future);
  futureBindings.stagingRailwayInventory.capturedAt =
    "2026-08-20T12:00:00.001Z";
  refreshStagingInventorySource(future, futureBindings);
  assert.ok(
    releaseRehearsalProblems(future, futureBindings).includes(
      "RELEASE_STAGING_RAILWAY_INVENTORY_CAPTURE_INVALID",
    ),
  );
});

test("REL-01 exige candidate inventory em ate 24h do evidence local", () => {
  const exact = releaseReport();
  const exactBindings = releaseBindings(exact);
  replaceCandidateInventoryCapture(
    exact,
    exactBindings,
    "2026-08-19T10:00:00.000Z",
  );
  assert.deepEqual(
    releaseRehearsalProblems(exact, exactBindings, {
      now: "2026-08-20T13:00:00.000Z",
    }),
    [],
  );

  const stale = releaseReport();
  const staleBindings = releaseBindings(stale);
  replaceCandidateInventoryCapture(
    stale,
    staleBindings,
    "2026-08-19T09:59:59.999Z",
  );
  assert.ok(
    releaseRehearsalProblems(stale, staleBindings, {
      now: "2026-08-20T13:00:00.000Z",
    }).includes("RELEASE_CANDIDATE_RAILWAY_INVENTORY_CAPTURE_INVALID"),
  );
});

test("REL-01 recusa janela futura alem do clock skew", () => {
  const report = releaseReport();
  const bindings = releaseBindings(report);
  assert.deepEqual(
    releaseRehearsalProblems(report, bindings, {
      now: "2026-08-20T12:55:00.000Z",
    }),
    [],
  );
  assert.ok(
    releaseRehearsalProblems(report, bindings, {
      now: "2026-08-20T12:54:59.999Z",
    }).includes("RELEASE_WINDOW_FUTURE"),
  );
});

test("REL-01 exige bytes staging UTF-8 fatais e canonicamente exatos antes do digest", () => {
  const templateReport = releaseReport();
  const templateBindings = releaseBindings(templateReport);
  const canonical = templateBindings.stagingRailwayInventorySource;
  const canonicalText = canonical.toString("utf8");
  const secretMarker = "staging-shadow-secret-must-never-surface";
  const variants = [
    [
      "duplicate key with hidden secret",
      Buffer.from(
        canonicalText.replace(
          '  "collection": {',
          `  "collection": {"secretToken": ${JSON.stringify(secretMarker)}},\n  "collection": {`,
        ),
        "utf8",
      ),
    ],
    ["CRLF", Buffer.from(canonicalText.replaceAll("\n", "\r\n"), "utf8")],
    ["BOM", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), canonical])],
    ["invalid UTF-8", Buffer.concat([Buffer.from([0xff]), canonical])],
  ];

  for (const [name, source] of variants) {
    const report = releaseReport();
    const bindings = releaseBindings(report);
    bindings.stagingRailwayInventorySource = source;
    report.evidence.stagingRailwayInventorySha256 = byteEvidenceDigest(source);
    const problems = releaseRehearsalProblems(report, bindings);
    assert.ok(
      problems.includes(
        "RELEASE_STAGING_RAILWAY_INVENTORY_SOURCE_NON_CANONICAL",
      ),
      name,
    );
    assert.equal(
      problems.includes("RELEASE_STAGING_RAILWAY_INVENTORY_DIGEST_MISMATCH"),
      false,
      name,
    );
    assert.equal(problems.join("\n").includes(secretMarker), false, name);
  }
});

test("REL-01 usa staging-before mesmo se production selecionar outro targetRef", () => {
  const report = releaseReport();
  const bindings = releaseBindings(report);
  bindings.candidateManifest.services.api.rollback.targetRef =
    "previousSuccessfulDeployment";
  bindings.candidateManifestSource = jsonBytes(bindings.candidateManifest);
  report.evidence.candidateManifestSha256 = byteEvidenceDigest(
    bindings.candidateManifestSource,
  );
  assert.deepEqual(releaseRehearsalProblems(report, bindings), []);

  report.rollback.services.api.targetRef = "previousSuccessfulDeployment";
  report.rollback.services.api.deploymentId =
    bindings.stagingRailwayInventory.services.api.previousSuccessfulDeployment.deploymentId;
  report.rollback.services.api.gitSha =
    bindings.stagingRailwayInventory.services.api.previousSuccessfulDeployment.gitSha;
  assert.ok(
    releaseRehearsalProblems(report, bindings).includes(
      "RELEASE_ROLLBACK_DEPLOYMENT_MISMATCH:api",
    ),
  );
});

test("REL-01 prova existencia e ancestralidade dos SHAs de rollback staging", async () => {
  const report = releaseReport();
  const bindings = releaseBindings(report);
  assert.deepEqual(
    await stagingRollbackAncestryProblems(report, bindings, {
      commitExists: async () => true,
      isAncestor: async () => true,
    }),
    [],
  );
  assert.ok(
    (
      await stagingRollbackAncestryProblems(report, bindings, {
        commitExists: async () => false,
        isAncestor: async () => true,
      })
    ).includes("RELEASE_STAGING_ROLLBACK_SHA_NOT_FOUND:api"),
  );
  assert.ok(
    (
      await stagingRollbackAncestryProblems(report, bindings, {
        commitExists: async () => true,
        isAncestor: async () => false,
      })
    ).includes("RELEASE_STAGING_ROLLBACK_SHA_NOT_ANCESTOR:api"),
  );
});

test("REL-01 aceita somente artefatos vindos dos paths canonicos do candidate tree", async () => {
  const report = releaseReport();
  const bindings = releaseBindings(report);
  const byPath = new Map([
    [
      "restaurant-os/docs/releases/rel-00-beta-candidate.json",
      bindings.candidateManifestSource,
    ],
    [
      "restaurant-os/docs/releases/full-capability-sandbox.json",
      bindings.sandboxProfileSource,
    ],
    [
      "restaurant-os/docs/releases/rel-00-railway-inventory-2026-08-20.json",
      bindings.candidateRailwayInventorySource,
    ],
  ]);
  assert.deepEqual(
    await candidateTreeSourceProblems(report, bindings, {
      readBlob: async (_sha, path) => byPath.get(path),
    }),
    [],
  );
  assert.ok(
    (
      await candidateTreeSourceProblems(report, bindings, {
        readBlob: async (_sha, path) =>
          path.endsWith("rel-00-beta-candidate.json")
            ? Buffer.from("{}\n", "utf8")
            : byPath.get(path),
      })
    ).includes("RELEASE_CANDIDATE_MANIFEST_NOT_FROM_CANDIDATE_TREE"),
  );

  const candidatePath =
    "restaurant-os/docs/releases/rel-00-beta-candidate.json";
  const invalidUtf8TreeBytes = Buffer.from([
    0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d, 0x0a,
  ]);
  const normalizedReplacementBytes = Buffer.from([
    0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xef, 0xbf, 0xbd, 0x22, 0x7d, 0x0a,
  ]);
  const adversarialBindings = {
    ...bindings,
    candidateManifestSource: normalizedReplacementBytes,
  };
  assert.ok(
    (
      await candidateTreeSourceProblems(report, adversarialBindings, {
        readBlob: async (_sha, path) =>
          path === candidatePath ? invalidUtf8TreeBytes : byPath.get(path),
      })
    ).includes("RELEASE_CANDIDATE_MANIFEST_NOT_FROM_CANDIDATE_TREE"),
  );
  assert.ok(
    (
      await candidateTreeSourceProblems(report, bindings, {
        readBlob: async (_sha, path) => byPath.get(path).toString("utf8"),
      })
    ).includes("RELEASE_CANDIDATE_MANIFEST_NOT_FROM_CANDIDATE_TREE"),
  );
});

test("REL-00 evidence requires the exact ordered all-green phase catalog", () => {
  const missingReport = releaseReport();
  const missingBindings = releaseBindings(missingReport);
  missingBindings.localEvidence.phases.splice(4, 1);
  refreshLocalEvidenceSource(missingReport, missingBindings);
  assert.ok(
    releaseRehearsalProblems(missingReport, missingBindings).includes(
      "RELEASE_LOCAL_EVIDENCE_PHASE_CATALOG_INVALID",
    ),
  );

  const forgedReport = releaseReport();
  const forgedBindings = releaseBindings(forgedReport);
  const phase = forgedBindings.localEvidence.phases[6];
  phase.status = "PASS";
  phase.exitCode = 0;
  phase.candidateSha = TARGET_SHA;
  phase.tool.version = "Bearer definitely-not-a-version";
  phase.artifactSha256 = "sha256:bad";
  phase.logRef = "elsewhere.log";
  phase.testSummary = {
    status: "PASS",
    passed: 9,
    failed: 0,
    skipped: 1,
    total: 10,
  };
  phase.finishedAt = "2026-08-20T09:00:00.000Z";
  forgedBindings.localEvidence.unexpected = "person@example.com";
  refreshLocalEvidenceSource(forgedReport, forgedBindings);
  const problems = releaseRehearsalProblems(forgedReport, forgedBindings);
  for (const code of [
    `RELEASE_LOCAL_EVIDENCE_PHASE_NOT_PASS:${phase.name}`,
    `RELEASE_LOCAL_EVIDENCE_PHASE_TOOL_INVALID:${phase.name}`,
    `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_INVALID:${phase.name}`,
    `RELEASE_LOCAL_EVIDENCE_PHASE_LOG_INVALID:${phase.name}`,
    `RELEASE_LOCAL_EVIDENCE_PHASE_TEST_SUMMARY_INVALID:${phase.name}`,
    `RELEASE_LOCAL_EVIDENCE_PHASE_WINDOW_INVALID:${phase.name}`,
    "RELEASE_LOCAL_EVIDENCE_KEYS_INVALID",
    "RELEASE_LOCAL_EVIDENCE_PII_OR_SECRET_RISK",
  ]) {
    assert.ok(problems.includes(code), code);
  }
});

test("REL-00 reopens every canonical phase log and verifies its exact bytes", async () => {
  const report = releaseReport();
  const bindings = releaseBindings(report);
  const artifacts = new Map();
  for (const phase of bindings.localEvidence.phases) {
    const source = Buffer.from(`verified bytes for ${phase.name}\n`, "utf8");
    artifacts.set(phase.logRef, source);
    phase.artifactSha256 = byteEvidenceDigest(source);
  }
  const opened = [];
  const readArtifact = async (ref) => {
    opened.push(ref);
    if (!artifacts.has(ref)) throw new Error("missing phase artifact");
    return artifacts.get(ref);
  };

  assert.deepEqual(
    await localPhaseArtifactProblems(bindings.localEvidence, { readArtifact }),
    [],
  );
  assert.deepEqual(
    opened,
    bindings.localEvidence.phases.map(({ logRef }) => logRef),
  );

  const tamperedPhase = bindings.localEvidence.phases[4];
  artifacts.set(tamperedPhase.logRef, Buffer.from("tampered\n", "utf8"));
  assert.ok(
    (
      await localPhaseArtifactProblems(bindings.localEvidence, {
        readArtifact,
      })
    ).includes(
      `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_DIGEST_MISMATCH:${tamperedPhase.name}`,
    ),
  );

  artifacts.delete(bindings.localEvidence.phases[7].logRef);
  assert.ok(
    (
      await localPhaseArtifactProblems(bindings.localEvidence, {
        readArtifact,
      })
    ).includes(
      `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_MISSING:${bindings.localEvidence.phases[7].name}`,
    ),
  );

  const readsBeforeForgedRef = opened.length;
  bindings.localEvidence.phases[9].logRef = "../outside.log";
  assert.ok(
    (
      await localPhaseArtifactProblems(bindings.localEvidence, {
        readArtifact,
      })
    ).includes(
      `RELEASE_LOCAL_EVIDENCE_PHASE_ARTIFACT_PATH_INVALID:${bindings.localEvidence.phases[9].name}`,
    ),
  );
  assert.equal(
    opened.length,
    readsBeforeForgedRef + REL00_REQUIRED_PHASES.length - 1,
  );
});

test("FIELD-01 binds the exact validated REL manifest and candidate SHA", () => {
  const digestFixture = fieldFixture(fieldReport());
  digestFixture.report.releaseManifestSha256 = flipLastNibble(
    digestFixture.report.releaseManifestSha256,
  );
  assert.ok(
    fieldRehearsalProblems(
      digestFixture.report,
      digestFixture.bindings,
    ).includes("FIELD_RELEASE_MANIFEST_DIGEST_MISMATCH"),
  );

  const shaFixture = fieldFixture(fieldReport());
  shaFixture.report.releaseSha = TARGET_SHA;
  assert.ok(
    fieldRehearsalProblems(shaFixture.report, shaFixture.bindings).includes(
      "FIELD_RELEASE_SHA_MISMATCH",
    ),
  );

  const invalidReleaseFixture = fieldFixture(fieldReport());
  invalidReleaseFixture.bindings.releaseReport.rehearsalResult = "FAIL";
  refreshReleaseReportSource(
    invalidReleaseFixture.report,
    invalidReleaseFixture.bindings,
  );
  assert.ok(
    fieldRehearsalProblems(
      invalidReleaseFixture.report,
      invalidReleaseFixture.bindings,
    ).includes("FIELD_RELEASE_MANIFEST_NOT_VALIDATED"),
  );
});

test("FIELD-01 requires the moderated 8-12 person accessibility study", () => {
  const missing = fieldReport();
  delete missing.moderatedStudy;
  assert.ok(fieldProblems(missing).includes("FIELD_MODERATED_STUDY_REQUIRED"));

  const weak = fieldReport();
  weak.moderatedStudy.participantCount = 7;
  weak.moderatedStudy.cohorts.lowVision = 0;
  weak.moderatedStudy.taskCompletionRate = 0.89;
  weak.moderatedStudy.totalUnderstandingRate = 0.99;
  weak.moderatedStudy.financialOrPrivacyErrors = 1;
  weak.moderatedStudy.startedAt = "2026-08-20T13:59:00.000Z";
  const problems = fieldProblems(weak);
  assert.ok(
    problems.includes("FIELD_MODERATED_STUDY_PARTICIPANT_COUNT_INVALID"),
  );
  assert.ok(
    problems.includes("FIELD_MODERATED_STUDY_COHORT_INVALID:lowVision"),
  );
  assert.ok(problems.includes("FIELD_MODERATED_STUDY_COMPLETION_INVALID"));
  assert.ok(
    problems.includes(
      "FIELD_MODERATED_STUDY_RATE_NOT_TOTAL:totalUnderstandingRate",
    ),
  );
  assert.ok(
    problems.includes("FIELD_MODERATED_STUDY_NONZERO:financialOrPrivacyErrors"),
  );
  assert.ok(problems.includes("FIELD_MODERATED_STUDY_WINDOW_INVALID"));

  const overCapacity = fieldReport();
  overCapacity.moderatedStudy.participantCount = 13;
  overCapacity.moderatedStudy.operatorFailureVsEmptyRate = 0.99;
  overCapacity.moderatedStudy.accessibilityImpossibleTasks = 1;
  overCapacity.moderatedStudy.evidenceRef = "bad ref with spaces";
  const overCapacityProblems = fieldProblems(overCapacity);
  assert.ok(
    overCapacityProblems.includes(
      "FIELD_MODERATED_STUDY_PARTICIPANT_COUNT_INVALID",
    ),
  );
  assert.ok(
    overCapacityProblems.includes(
      "FIELD_MODERATED_STUDY_RATE_NOT_TOTAL:operatorFailureVsEmptyRate",
    ),
  );
  assert.ok(
    overCapacityProblems.includes(
      "FIELD_MODERATED_STUDY_NONZERO:accessibilityImpossibleTasks",
    ),
  );
  assert.ok(
    overCapacityProblems.includes(
      "FIELD_MODERATED_STUDY_EVIDENCE_INVALID:evidenceRef",
    ),
  );
});

test("FIELD-01 binds backup age and requires opaque training evidence", () => {
  const backup = fieldReport();
  backup.criteria.backupAgeHours = 1;
  assert.ok(
    fieldProblems(backup).includes("FIELD_BACKUP_AGE_RELEASE_MISMATCH"),
  );

  const training = fieldReport();
  training.training.evidenceRef = "";
  assert.ok(fieldProblems(training).includes("FIELD_TRAINING_NOT_PASS"));
});

test("REL cross-binds the exact schema-2 restore identity and byte digests", () => {
  const identityReport = releaseReport();
  const identityBindings = releaseBindings(identityReport);
  identityBindings.restoreEvidence.binding.candidateSha = TARGET_SHA;
  assert.ok(
    releaseRehearsalProblems(identityReport, identityBindings).includes(
      "RELEASE_RESTORE_EVIDENCE_IDENTITY_MISMATCH",
    ),
  );

  const digestReport = releaseReport();
  const digestBindings = releaseBindings(digestReport);
  digestReport.backup.restoreBindingSha256 = flipLastNibble(
    digestReport.backup.restoreBindingSha256,
  );
  assert.ok(
    releaseRehearsalProblems(digestReport, digestBindings).includes(
      "RELEASE_RESTORE_EVIDENCE_DIGEST_MISMATCH",
    ),
  );

  const timeReport = releaseReport();
  const timeBindings = releaseBindings(timeReport, {
    restoreAssessedAt: "2026-08-20T12:00:00.001Z",
  });
  assert.ok(
    releaseRehearsalProblems(timeReport, timeBindings).includes(
      "RELEASE_RESTORE_EVIDENCE_ASSESSMENT_TIME_INVALID",
    ),
  );
});

test("FIELD requires a new restore assessment at its own startedAt", () => {
  const report = fieldReport();
  const fixture = fieldFixture(report);
  fixture.bindings.releaseBindings.restoreEvidence.assessment.assessedAt =
    fixture.bindings.releaseReport.startedAt;

  assert.ok(
    fieldRehearsalProblems(fixture.report, fixture.bindings).includes(
      "FIELD_RESTORE_EVIDENCE_NOT_REASSESSED_AT_FIELD_START",
    ),
  );
});

test("REL and FIELD CLIs reject well-formed evidence not sourced from candidate tree", () => {
  const directory = mkdtempSync(join(tmpdir(), "mawall-rel-field-"));
  let cleanupPhaseArtifacts = () => {};
  try {
    const releaseManifest = releaseReport();
    const releaseBinding = releaseBindings(releaseManifest);
    cleanupPhaseArtifacts = materializePhaseArtifacts(
      releaseManifest,
      releaseBinding,
    );
    const releaseSource = jsonBytes(releaseManifest);
    const fieldEvidence = fieldReport();
    fieldEvidence.releaseManifestSha256 = byteEvidenceDigest(releaseSource);

    const releasePath = join(directory, "release.json");
    const localPath = join(directory, "rel00.json");
    const candidatePath = join(directory, "candidate.json");
    const candidateInventoryPath = join(
      directory,
      "candidate-railway-inventory.json",
    );
    const stagingInventoryPath = join(
      directory,
      "staging-railway-inventory.json",
    );
    const sandboxPath = join(directory, "full-capability-sandbox.json");
    const restoreReportPath = join(directory, "restore-report.json");
    const restoreBindingPath = join(directory, "restore-binding.json");
    const fieldPath = join(directory, "field.json");
    writeFileSync(releasePath, releaseSource);
    writeFileSync(localPath, releaseBinding.localEvidenceSource);
    writeFileSync(candidatePath, releaseBinding.candidateManifestSource);
    writeFileSync(
      candidateInventoryPath,
      releaseBinding.candidateRailwayInventorySource,
    );
    writeFileSync(
      stagingInventoryPath,
      releaseBinding.stagingRailwayInventorySource,
    );
    writeFileSync(sandboxPath, releaseBinding.sandboxProfileSource);
    writeFileSync(restoreReportPath, releaseBinding.restoreReportSource);
    writeFileSync(restoreBindingPath, releaseBinding.restoreBindingSource);
    writeFileSync(fieldPath, jsonBytes(fieldEvidence));

    const releaseResult = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("../release-manifest.mjs", import.meta.url)),
        "verify",
        releasePath,
        localPath,
        candidatePath,
        candidateInventoryPath,
        stagingInventoryPath,
        sandboxPath,
        restoreReportPath,
        restoreBindingPath,
      ],
      { encoding: "utf8" },
    );
    assert.equal(releaseResult.status, 1, releaseResult.stdout);
    const releaseOutput = JSON.parse(releaseResult.stderr);
    assert.equal(releaseOutput.status, "NO_GO");
    assert.ok(
      releaseOutput.problems.includes(
        "RELEASE_CANDIDATE_INVENTORY_NOT_FROM_CANDIDATE_TREE",
      ),
    );
    assert.ok(
      releaseOutput.problems.includes(
        "RELEASE_CANDIDATE_MANIFEST_NOT_FROM_CANDIDATE_TREE",
      ),
    );

    const fieldResult = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("../field-rehearsal.mjs", import.meta.url)),
        "verify",
        fieldPath,
        releasePath,
        localPath,
        candidatePath,
        candidateInventoryPath,
        stagingInventoryPath,
        sandboxPath,
        restoreReportPath,
        restoreBindingPath,
      ],
      { encoding: "utf8" },
    );
    assert.equal(fieldResult.status, 1, fieldResult.stdout);
    const fieldOutput = JSON.parse(fieldResult.stderr);
    assert.equal(fieldOutput.status, "NO_GO");
    assert.ok(
      fieldOutput.problems.includes(
        "FIELD_RELEASE_CANDIDATE_TREE_NOT_VALIDATED",
      ),
    );
  } finally {
    cleanupPhaseArtifacts();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("REL CLI fails closed on schema-1, non-canonical bytes and a linked parent", () => {
  const directory = mkdtempSync(join(tmpdir(), "mawall-rel-restore-"));
  try {
    const report = releaseReport();
    const bindings = releaseBindings(report);
    const paths = {
      release: join(directory, "release.json"),
      local: join(directory, "rel00.json"),
      candidate: join(directory, "candidate.json"),
      candidateInventory: join(directory, "candidate-inventory.json"),
      stagingInventory: join(directory, "staging-inventory.json"),
      sandbox: join(directory, "sandbox.json"),
      restore: join(directory, "restore-report.json"),
      binding: join(directory, "restore-binding.json"),
      field: join(directory, "field.json"),
    };
    writeFileSync(paths.release, jsonBytes(report));
    writeFileSync(paths.local, bindings.localEvidenceSource);
    writeFileSync(paths.candidate, bindings.candidateManifestSource);
    writeFileSync(
      paths.candidateInventory,
      bindings.candidateRailwayInventorySource,
    );
    writeFileSync(
      paths.stagingInventory,
      bindings.stagingRailwayInventorySource,
    );
    writeFileSync(paths.sandbox, bindings.sandboxProfileSource);
    writeFileSync(paths.restore, bindings.restoreReportSource);
    writeFileSync(paths.binding, bindings.restoreBindingSource);
    writeFileSync(paths.field, jsonBytes(fieldReport()));

    const invoke = (restorePath) =>
      spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL("../release-manifest.mjs", import.meta.url)),
          "verify",
          paths.release,
          paths.local,
          paths.candidate,
          paths.candidateInventory,
          paths.stagingInventory,
          paths.sandbox,
          restorePath,
          paths.binding,
        ],
        { encoding: "utf8" },
      );

    const secret = "Bearer-do-not-echo-this-value";
    const schemaOnePath = join(directory, "schema-one.json");
    writeFileSync(
      schemaOnePath,
      jsonBytes({ schemaVersion: 1, rawOutput: secret }),
    );
    const schemaOneResult = invoke(schemaOnePath);
    assert.equal(schemaOneResult.status, 1);
    const schemaOneOutput = JSON.parse(schemaOneResult.stderr);
    assert.equal(schemaOneOutput.status, "NO_GO");
    assert.ok(
      schemaOneOutput.problems.includes(
        "RELEASE_RESTORE_EVIDENCE_PROBLEM:RESTORE_REPORT_SCHEMA_INVALID",
      ),
    );
    assert.doesNotMatch(schemaOneResult.stderr, new RegExp(secret, "u"));
    assert.equal(schemaOneResult.stderr.includes(schemaOnePath), false);

    const crlfPath = join(directory, "restore-crlf.json");
    writeFileSync(
      crlfPath,
      Buffer.from(
        bindings.restoreReportSource.toString("utf8").replace(/\n/gu, "\r\n"),
        "utf8",
      ),
    );
    const crlfResult = invoke(crlfPath);
    assert.equal(crlfResult.status, 1);
    const crlfOutput = JSON.parse(crlfResult.stderr);
    assert.ok(
      crlfOutput.problems.includes(
        "RELEASE_RESTORE_EVIDENCE_PROBLEM:RESTORE_REPORT_ENCODING_NON_CANONICAL",
      ),
    );
    assert.equal(crlfResult.stderr.includes(crlfPath), false);

    const realDirectory = join(directory, "real-restore");
    const linkedDirectory = join(directory, "linked-restore");
    mkdirSync(realDirectory);
    writeFileSync(
      join(realDirectory, "restore.json"),
      bindings.restoreReportSource,
    );
    symlinkSync(
      realDirectory,
      linkedDirectory,
      process.platform === "win32" ? "junction" : "dir",
    );
    const linkedPath = join(linkedDirectory, "restore.json");
    const linkedResult = invoke(linkedPath);
    assert.equal(linkedResult.status, 1);
    assert.deepEqual(JSON.parse(linkedResult.stderr), {
      status: "NO_GO",
      code: "RELEASE_RESTORE_EVIDENCE_READ_FAILED",
      input: "restoreReport",
      reason: "RESTORE_REPORT_SYMLINK_FORBIDDEN",
    });
    assert.equal(linkedResult.stderr.includes(linkedPath), false);

    writeFileSync(paths.release, Buffer.from("null\n", "utf8"));
    const nullReleaseResult = invoke(paths.restore);
    assert.equal(nullReleaseResult.status, 1);
    assert.deepEqual(JSON.parse(nullReleaseResult.stderr), {
      status: "NO_GO",
      code: "RELEASE_INPUT_SCHEMA_INVALID",
      input: "releaseManifest",
    });
    assert.doesNotMatch(
      nullReleaseResult.stderr,
      /node:internal|at file:|release-manifest\.mjs:\d+/u,
    );
    assert.equal(nullReleaseResult.stderr.includes(paths.release), false);

    const fieldScript = fileURLToPath(
      new URL("../field-rehearsal.mjs", import.meta.url),
    );
    const invokeField = () =>
      spawnSync(
        process.execPath,
        [
          fieldScript,
          "verify",
          paths.field,
          paths.release,
          paths.local,
          paths.candidate,
          paths.candidateInventory,
          paths.stagingInventory,
          paths.sandbox,
          paths.restore,
          paths.binding,
        ],
        { encoding: "utf8" },
      );
    writeFileSync(paths.release, jsonBytes(report));
    writeFileSync(paths.field, Buffer.from("null\n", "utf8"));
    const nullFieldResult = invokeField();
    assert.equal(nullFieldResult.status, 1);
    assert.deepEqual(JSON.parse(nullFieldResult.stderr), {
      status: "NO_GO",
      code: "FIELD_INPUT_SCHEMA_INVALID",
      input: "fieldEvidence",
    });
    assert.doesNotMatch(
      nullFieldResult.stderr,
      /node:internal|at file:|field-rehearsal\.mjs:\d+/u,
    );
    assert.equal(nullFieldResult.stderr.includes(paths.field), false);

    writeFileSync(paths.field, jsonBytes(fieldReport()));
    writeFileSync(paths.release, Buffer.from("null\n", "utf8"));
    const nullNestedReleaseResult = invokeField();
    assert.equal(nullNestedReleaseResult.status, 1);
    assert.deepEqual(JSON.parse(nullNestedReleaseResult.stderr), {
      status: "NO_GO",
      code: "FIELD_INPUT_SCHEMA_INVALID",
      input: "releaseManifest",
    });
    assert.doesNotMatch(
      nullNestedReleaseResult.stderr,
      /node:internal|at file:|field-rehearsal\.mjs:\d+/u,
    );
    assert.equal(nullNestedReleaseResult.stderr.includes(paths.release), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("REL and FIELD CLIs report missing inputs as sanitized structured JSON", () => {
  const releaseResult = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("../release-manifest.mjs", import.meta.url)),
      "verify",
      "definitely-missing-release.json",
      "definitely-missing-rel00.json",
      "definitely-missing-candidate.json",
      "definitely-missing-candidate-inventory.json",
      "definitely-missing-staging-inventory.json",
      "definitely-missing-sandbox.json",
      "definitely-missing-restore-report.json",
      "definitely-missing-restore-binding.json",
    ],
    { encoding: "utf8" },
  );
  assert.equal(releaseResult.status, 1);
  assert.deepEqual(JSON.parse(releaseResult.stderr), {
    status: "NO_GO",
    code: "RELEASE_INPUT_READ_FAILED",
    input: "releaseManifest",
  });
  assert.doesNotMatch(releaseResult.stderr, /ENOENT|node:internal|at file:/u);

  const fieldResult = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("../field-rehearsal.mjs", import.meta.url)),
      "verify",
      "definitely-missing-field.json",
      "definitely-missing-release.json",
      "definitely-missing-rel00.json",
      "definitely-missing-candidate.json",
      "definitely-missing-candidate-inventory.json",
      "definitely-missing-staging-inventory.json",
      "definitely-missing-sandbox.json",
      "definitely-missing-restore-report.json",
      "definitely-missing-restore-binding.json",
    ],
    { encoding: "utf8" },
  );
  assert.equal(fieldResult.status, 1);
  assert.deepEqual(JSON.parse(fieldResult.stderr), {
    status: "NO_GO",
    code: "FIELD_INPUT_READ_FAILED",
    input: "fieldEvidence",
  });
  assert.doesNotMatch(fieldResult.stderr, /ENOENT|node:internal|at file:/u);
});

test("REL and FIELD require both restore artifacts and reject receipt injection", () => {
  const releaseScript = fileURLToPath(
    new URL("../release-manifest.mjs", import.meta.url),
  );
  const fieldScript = fileURLToPath(
    new URL("../field-rehearsal.mjs", import.meta.url),
  );
  const releaseInputs = [
    "release",
    "rel00",
    "candidate",
    "candidate-inventory",
    "staging-inventory",
    "sandbox",
  ];
  const fieldInputs = ["field", ...releaseInputs];

  const releaseMissingReport = spawnSync(
    process.execPath,
    [releaseScript, "verify", ...releaseInputs],
    { encoding: "utf8" },
  );
  assert.deepEqual(JSON.parse(releaseMissingReport.stderr), {
    status: "NO_GO",
    code: "RESTORE_REPORT_PATH_REQUIRED",
  });

  const releaseMissingBinding = spawnSync(
    process.execPath,
    [releaseScript, "verify", ...releaseInputs, "restore-report"],
    { encoding: "utf8" },
  );
  assert.deepEqual(JSON.parse(releaseMissingBinding.stderr), {
    status: "NO_GO",
    code: "RESTORE_BINDING_PATH_REQUIRED",
  });

  const fieldMissingBinding = spawnSync(
    process.execPath,
    [fieldScript, "verify", ...fieldInputs, "restore-report"],
    { encoding: "utf8" },
  );
  assert.deepEqual(JSON.parse(fieldMissingBinding.stderr), {
    status: "NO_GO",
    code: "RESTORE_BINDING_PATH_REQUIRED",
  });

  const releaseReceiptInjection = spawnSync(
    process.execPath,
    [
      releaseScript,
      "verify",
      ...releaseInputs,
      "restore-report",
      "restore-binding",
      "opaque-receipt",
    ],
    { encoding: "utf8" },
  );
  assert.deepEqual(JSON.parse(releaseReceiptInjection.stderr), {
    status: "NO_GO",
    code: "RELEASE_ARGUMENT_COUNT_INVALID",
  });

  const fieldReceiptInjection = spawnSync(
    process.execPath,
    [
      fieldScript,
      "verify",
      ...fieldInputs,
      "restore-report",
      "restore-binding",
      "opaque-receipt",
    ],
    { encoding: "utf8" },
  );
  assert.deepEqual(JSON.parse(fieldReceiptInjection.stderr), {
    status: "NO_GO",
    code: "FIELD_ARGUMENT_COUNT_INVALID",
  });
});

test("canonical evidence digest is independent of object insertion order", () => {
  assert.equal(
    canonicalEvidenceDigest({ a: 1, b: { c: true, d: 2 } }),
    canonicalEvidenceDigest({ b: { d: 2, c: true }, a: 1 }),
  );
});

test("REL refuses a legacy schema-1 restore report in place of schema-2 artifacts", () => {
  assert.deepEqual(restoreReportProblems({ schemaVersion: 1 }), [
    "BACKUP_REPORT_SCHEMA_INVALID",
  ]);
  const report = releaseReport();
  const bindings = releaseBindings(report);
  bindings.restoreEvidence.assessment.status = "STRUCTURE_INVALID";
  bindings.restoreEvidence.assessment.problems = [
    "RESTORE_REPORT_SCHEMA_INVALID",
  ];

  const problems = releaseRehearsalProblems(report, bindings);
  assert.ok(problems.includes("RELEASE_RESTORE_EVIDENCE_NOT_LOCALLY_VALID"));
  assert.ok(
    problems.includes(
      "RELEASE_RESTORE_EVIDENCE_PROBLEM:RESTORE_REPORT_SCHEMA_INVALID",
    ),
  );
});

function releaseProblems(report) {
  return releaseRehearsalProblems(report, releaseBindings(report));
}

function releaseBindings(
  report,
  { restoreAssessedAt = report.startedAt } = {},
) {
  const candidateManifest = JSON.parse(
    readFileSync(
      new URL(
        "../../docs/releases/rel-00-beta-candidate.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  // This in-memory fixture rehearses the current candidate, just like
  // releaseReport(). The versioned manifest is historical evidence: do not
  // rewrite it when the schema changes. Bind only this synthetic copy before
  // deriving its evidence bytes and digests; negative cases still diverge
  // against TREE_SCHEMA rather than copying their forged report values.
  candidateManifest.schemaActual = {
    source: "candidate-tree",
    ...TREE_SCHEMA,
  };
  const candidateRailwayInventory = partialRailwayInventoryV2({
    repositoryHead: report.candidateSha,
    expectedDeploymentSha: TARGET_SHA,
    capturedAt: "2026-08-20T09:30:00.000Z",
  });
  bindInventoryVariablesToCandidate(
    candidateManifest,
    candidateRailwayInventory,
  );
  const candidateRailwayInventorySource = inventoryBytes(
    candidateRailwayInventory,
  );
  candidateManifest.railwayInventoryBinding.sha256 = byteEvidenceDigest(
    candidateRailwayInventorySource,
  );
  candidateManifest.railwayInventoryBinding.state =
    candidateRailwayInventory.state;
  /*
   * O manifesto REAL e lido do repositorio, mas o inventario aqui e uma
   * FIXTURE parcial — e `promotion.blockerCodes` e derivado do inventario, nao
   * declarado livremente. `partialRailwayInventoryV2` existe justamente para
   * ter alvo de rollback nao executavel, entao ele deriva um codigo a mais que
   * o inventario real de producao.
   *
   * Ate 29/08/2026 isso ficava invisivel porque o manifesto real por acaso
   * listava `ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE`. Quando o manifesto foi
   * recalculado e o codigo saiu de la, quatro casos reprovaram com
   * `RELEASE_CANDIDATE_BINDINGS_INVALID` sem defeito nenhum: o teste dependia
   * de uma coincidencia entre fixture e producao. Declarar o delta aqui torna a
   * dependencia explicita e faz o teste medir a fixture que ele mesmo montou.
   */
  /*
   * O MESMO MOTIVO, DESDE 11/10/2026, para mais dois codigos. O manifesto real
   * passou a ser derivado COM o escopo W1 (`release-scope-w1.json` na arvore),
   * que tira `FULL_CAPABILITY_SANDBOX_BLOCKED` e
   * `PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING` quando o escopo prova que nao
   * se aplicam. O ensaio REL-01 (`release-rehearsal.mjs`), que e o caminho do
   * executor do Actions, nao carrega escopo e continua derivando pela regra
   * antiga — de proposito: o caminho do Actions segue conservador (ver
   * docs/releases/go-local-sem-actions-decisao-do-dono-2026-10-11.md). A
   * fixture declara o delta para medir o que o REL-01 deriva.
   */
  candidateManifest.promotion.blockerCodes = [
    ...new Set([
      ...candidateManifest.promotion.blockerCodes,
      "FULL_CAPABILITY_SANDBOX_BLOCKED",
      "PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING",
      "ROLLBACK_TARGETS_NOT_ALL_EXECUTABLE",
    ]),
  ].sort();
  report.promotion = {
    decision: candidateManifest.promotion.decision,
    promotionEligible: candidateManifest.promotion.promotionEligible,
    unresolvedBlockerCodes: [...candidateManifest.promotion.blockerCodes],
  };
  const stagingRailwayInventory = completeRailwayInventory(report, {
    environment: "staging",
    environmentId: "90000000-0000-4000-8000-000000000003",
  });
  const stagingRailwayInventorySource = inventoryBytes(stagingRailwayInventory);
  const sandboxProfile = JSON.parse(
    readFileSync(
      new URL(
        "../../docs/releases/full-capability-sandbox.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const sandboxProfileSource = jsonBytes(sandboxProfile);
  const restoreFixture = restoreEvidenceFixture(report, restoreAssessedAt);

  const localEvidence = {
    schemaVersion: 2,
    releaseId: candidateManifest.releaseId,
    gate: "REL-00-candidate-verification",
    candidate: {
      sha: report.candidateSha,
      branch: candidateManifest.candidate.branch,
      migrationPolicyBaseSha: report.migrationPolicyBaseSha,
      schema: {
        migrationHead: report.migrationHead,
        migrationCount: candidateManifest.schemaActual.migrationCount,
        schemaFingerprint: report.evidence.schemaFingerprint,
        datamodelFingerprint: report.evidence.datamodelFingerprint,
      },
      railwayInventory: {
        state: candidateRailwayInventory.state,
        repositoryHead: candidateRailwayInventory.repositoryHead,
        sha256: candidateManifest.railwayInventoryBinding.sha256,
      },
    },
    validationScope: "LOCAL_CANDIDATE_VERIFICATION",
    promotion: {
      decision: candidateManifest.promotion.decision,
      promotionEligible: candidateManifest.promotion.promotionEligible,
      blockerCodes: candidateManifest.promotion.blockerCodes,
    },
    startedAt: "2026-08-20T10:00:00.000Z",
    finishedAt: "2026-08-20T11:00:00.000Z",
    result: "PASS",
    failedPhase: null,
    programTruthDigest: report.evidence.programTruthDigest,
    runtimePrerequisites: { ...report.runtimePrerequisites },
    runner: {
      node: "22.23.3",
      pnpm: "11.26.0",
      platform: "win32",
      arch: "x64",
    },
    worktreeAllowlist: ["restaurant-os/.claude/settings.local.json"],
    manifest: "docs/releases/rel-00-beta-candidate.json",
    phases: localPhaseEvidence(report.candidateSha),
    coverage: {
      included: ["full local release battery"],
      deferred: ["external staging execution"],
      excluded: ["SITE-01 by owner decision"],
    },
  };
  const bindings = {
    candidateManifest,
    candidateManifestSource: jsonBytes(candidateManifest),
    candidateRailwayInventory,
    candidateRailwayInventorySource,
    stagingRailwayInventory,
    stagingRailwayInventorySource,
    sandboxProfile,
    sandboxProfileSource,
    localEvidence,
    localEvidenceSource: jsonBytes(localEvidence),
    ...restoreFixture,
  };
  report.evidence.localEvidenceSha256 = byteEvidenceDigest(
    bindings.localEvidenceSource,
  );
  report.evidence.candidateManifestSha256 = byteEvidenceDigest(
    bindings.candidateManifestSource,
  );
  report.evidence.fullCapabilitySandboxSha256 = byteEvidenceDigest(
    bindings.sandboxProfileSource,
  );
  report.evidence.candidateRailwayInventorySha256 = byteEvidenceDigest(
    bindings.candidateRailwayInventorySource,
  );
  report.evidence.stagingRailwayInventorySha256 = byteEvidenceDigest(
    bindings.stagingRailwayInventorySource,
  );
  return bindings;
}

function localPhaseEvidence(candidateSha) {
  return REL00_REQUIRED_PHASES.map((name, index) => {
    const startedAt = new Date(
      Date.parse("2026-08-20T10:00:00.000Z") + index * 60_000,
    ).toISOString();
    const finishedAt = new Date(Date.parse(startedAt) + 30_000).toISOString();
    return {
      name,
      candidateSha,
      startedAt,
      finishedAt,
      status: "PASS",
      exitCode: 0,
      tool: { name: "node", version: "22.23.3" },
      artifactSha256: `sha256:${String(index + 1).padStart(64, "0")}`,
      testSummary: {
        status: "NOT_APPLICABLE",
        passed: null,
        failed: null,
        skipped: null,
        total: null,
      },
      logRef: `artifacts/release/${candidateSha}/logs/${String(index + 1).padStart(2, "0")}-${name}.log`,
      failure: null,
    };
  });
}

function refreshLocalEvidenceSource(report, bindings) {
  bindings.localEvidenceSource = jsonBytes(bindings.localEvidence);
  report.evidence.localEvidenceSha256 = byteEvidenceDigest(
    bindings.localEvidenceSource,
  );
}

function materializePhaseArtifacts(report, bindings) {
  const releaseDirectory = join(
    PROJECT_ROOT,
    "artifacts",
    "release",
    report.candidateSha,
  );
  const releaseDirectoryExisted = existsSync(releaseDirectory);
  const createdFiles = [];
  for (const phase of bindings.localEvidence.phases) {
    const target = join(PROJECT_ROOT, ...phase.logRef.split("/"));
    let source;
    if (existsSync(target)) {
      source = readFileSync(target);
    } else {
      source = Buffer.from(`fixture log for ${phase.name}\n`, "utf8");
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, source);
      createdFiles.push(target);
    }
    phase.artifactSha256 = byteEvidenceDigest(source);
  }
  refreshLocalEvidenceSource(report, bindings);

  return () => {
    if (!releaseDirectoryExisted) {
      rmSync(releaseDirectory, { recursive: true, force: true });
      return;
    }
    for (const target of createdFiles) rmSync(target, { force: true });
  };
}

function refreshStagingInventorySource(report, bindings) {
  bindings.stagingRailwayInventorySource = inventoryBytes(
    bindings.stagingRailwayInventory,
  );
  report.evidence.stagingRailwayInventorySha256 = byteEvidenceDigest(
    bindings.stagingRailwayInventorySource,
  );
}

function refreshCandidateInventorySource(report, bindings) {
  bindings.candidateRailwayInventorySource = inventoryBytes(
    bindings.candidateRailwayInventory,
  );
  const digest = byteEvidenceDigest(bindings.candidateRailwayInventorySource);
  bindings.candidateManifest.railwayInventoryBinding.sha256 = digest;
  bindings.candidateManifest.railwayInventoryBinding.state =
    bindings.candidateRailwayInventory.state;
  bindings.candidateManifestSource = jsonBytes(bindings.candidateManifest);
  bindings.localEvidence.candidate.railwayInventory.sha256 = digest;
  bindings.localEvidence.candidate.railwayInventory.state =
    bindings.candidateRailwayInventory.state;
  bindings.localEvidence.candidate.railwayInventory.repositoryHead =
    bindings.candidateRailwayInventory.repositoryHead;
  refreshLocalEvidenceSource(report, bindings);
  report.evidence.candidateManifestSha256 = byteEvidenceDigest(
    bindings.candidateManifestSource,
  );
  report.evidence.candidateRailwayInventorySha256 = digest;
}

function replaceCandidateInventoryCapture(report, bindings, capturedAt) {
  const previous = bindings.candidateRailwayInventory;
  bindings.candidateRailwayInventory = partialRailwayInventoryV2({
    environment: previous.environment.name,
    environmentId: previous.environment.id,
    repositoryHead: previous.repositoryHead,
    expectedDeploymentSha: previous.expectedDeploymentSha,
    capturedAt,
  });
  bindInventoryVariablesToCandidate(
    bindings.candidateManifest,
    bindings.candidateRailwayInventory,
  );
  refreshCandidateInventorySource(report, bindings);
}

function fieldProblems(report) {
  const fixture = fieldFixture(report);
  return fieldRehearsalProblems(fixture.report, fixture.bindings);
}

function fieldFixture(report) {
  const releaseManifest = releaseReport();
  const releaseBindingsValue = releaseBindings(releaseManifest, {
    restoreAssessedAt: report.startedAt,
  });
  const bindings = {
    releaseReport: releaseManifest,
    releaseReportSource: jsonBytes(releaseManifest),
    releaseBindings: releaseBindingsValue,
  };
  report.releaseManifestSha256 = byteEvidenceDigest(
    bindings.releaseReportSource,
  );
  return { report, bindings };
}

function refreshReleaseReportSource(report, bindings) {
  bindings.releaseReportSource = jsonBytes(bindings.releaseReport);
  report.releaseManifestSha256 = byteEvidenceDigest(
    bindings.releaseReportSource,
  );
}

function jsonBytes(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function flipLastNibble(digest) {
  return `${digest.slice(0, -1)}${digest.endsWith("0") ? "1" : "0"}`;
}

function restoreEvidenceFixture(release, assessedAt) {
  const backupId = release.backup.backupId;
  const drillId = "badc0ffe-d00d-4ace-babe-cafebabefeed";
  const objectKey =
    `mawall-production/daily/2026/08/20260820T105900Z_` +
    `${release.candidateSha}_${backupId}.dump.age`;
  const restoreReport = {
    schemaVersion: 2,
    status: "VERIFIED",
    drillId,
    backupId,
    environment: "production",
    manifestKey: objectKey.replace(/\.dump\.age$/u, ".manifest.json"),
    manifestSha256: "f".repeat(64),
    storageAuthority: `sha256:${"0".repeat(64)}`,
    objectKey,
    backupStartedAt: "2026-08-20T10:59:00.000Z",
    backupFinishedAt: "2026-08-20T11:00:00.000Z",
    gitSha: release.candidateSha,
    migration: release.migrationHead,
    postgresServerVersion: "PostgreSQL 18.4",
    pgDumpVersion: "pg_dump (PostgreSQL) 18.6",
    recipientFingerprint: `sha256:${"a".repeat(24)}`,
    plaintextBytes: 1_234_567,
    encryptedBytes: 1_234_789,
    plaintextSha256: "b".repeat(64),
    encryptedSha256: "c".repeat(64),
    startedAt: "2026-08-20T11:05:00.000Z",
    dataRestoreStartedAt: "2026-08-20T11:10:00.000Z",
    dataRestoredAt: "2026-08-20T11:15:00.000Z",
    verifiedAt: "2026-08-20T11:30:00.000Z",
    finishedAt: "2026-08-20T11:30:00.000Z",
    rpoHours: 0.08,
    dataRestoreSeconds: 300,
    rtoSeconds: 1_500,
    totalDrillSeconds: 1_500,
    restoreListEntries: 42,
    sentinels: {
      migrations: "178",
      tenants: "2",
      users: "7",
      orders: "31",
      bills: "29",
      payments: "18",
      cashRegisters: "4",
      stockMovements: "63",
      outboxEvents: "5",
      auditLogs: "91",
    },
    migrationsMatch: true,
    sentinelsMatch: true,
    financialCatalogSha256: "d".repeat(64),
    financialFingerprintSha256: "e".repeat(64),
    financialMetricsCompared: 14,
    financialFingerprintMatch: true,
  };
  const restoreReportSource = jsonBytes(restoreReport);
  const reportSha256 = byteEvidenceDigest(restoreReportSource).slice(7);
  const restoreBinding = {
    schemaVersion: 2,
    reportSha256,
    candidateSha: restoreReport.gitSha,
    environment: restoreReport.environment,
    drillId: restoreReport.drillId,
    backupId: restoreReport.backupId,
    migration: restoreReport.migration,
    manifestKey: restoreReport.manifestKey,
    manifestSha256: restoreReport.manifestSha256,
    storageAuthority: restoreReport.storageAuthority,
    objectKey: restoreReport.objectKey,
    backupStartedAt: restoreReport.backupStartedAt,
    backupFinishedAt: restoreReport.backupFinishedAt,
    dataRestoreStartedAt: restoreReport.dataRestoreStartedAt,
    recipientFingerprint: restoreReport.recipientFingerprint,
    plaintextBytes: restoreReport.plaintextBytes,
    encryptedBytes: restoreReport.encryptedBytes,
    plaintextSha256: restoreReport.plaintextSha256,
    encryptedSha256: restoreReport.encryptedSha256,
    financialCatalogSha256: restoreReport.financialCatalogSha256,
    financialFingerprintSha256: restoreReport.financialFingerprintSha256,
  };
  const restoreBindingSource = jsonBytes(restoreBinding);
  const bindingSha256 = byteEvidenceDigest(restoreBindingSource).slice(7);
  release.backup.restoreReportSha256 = `sha256:${reportSha256}`;
  release.backup.restoreBindingSha256 = `sha256:${bindingSha256}`;

  return {
    restoreEvidence: {
      assessment: {
        schemaVersion: 1,
        status: "STRUCTURE_VALID",
        externalEvidenceAttestation: "ATTESTATION_UNVERIFIED",
        releaseDecision: "NO_GO",
        assessedAt,
        report: {
          sha256: reportSha256,
          bytes: restoreReportSource.byteLength,
          drillId,
          backupId,
          candidateSha: restoreReport.gitSha,
          migration: restoreReport.migration,
          backupStartedAt: restoreReport.backupStartedAt,
          backupFinishedAt: restoreReport.backupFinishedAt,
          startedAt: restoreReport.startedAt,
          dataRestoreStartedAt: restoreReport.dataRestoreStartedAt,
          finishedAt: restoreReport.finishedAt,
          rpoHours: restoreReport.rpoHours,
          rtoSeconds: restoreReport.rtoSeconds,
        },
        receipt: null,
        problems: [],
        attestationProblems: ["EXTERNAL_RECEIPT_MISSING"],
      },
      binding: restoreBinding,
      bindingDescriptor: {
        sha256: bindingSha256,
        bytes: restoreBindingSource.byteLength,
      },
    },
    restoreReportSource,
    restoreBindingSource,
  };
}

function releaseReport() {
  return {
    schemaVersion: 2,
    releaseId: "rel-00-beta-foundation",
    environment: "staging",
    candidateSha: SHA,
    migrationPolicyBaseSha: MIGRATION_BASE_SHA,
    migrationHead: MIGRATION_HEAD,
    featureFlags: { ...BETA_PROFILE },
    runtimePrerequisites: { PUBLIC_STORE_ENABLED: "true" },
    approvedBy: "release-approver",
    executedBy: "release-operator",
    startedAt: "2026-08-20T12:00:00.000Z",
    finishedAt: "2026-08-20T13:00:00.000Z",
    backup: {
      backupId: "a1b2c3d4-e5f6-4789-abcd-efabcdefabcd",
      manifestSha256: `sha256:${"f".repeat(64)}`,
      ciphertextSha256: `sha256:${"c".repeat(64)}`,
      verifiedAt: "2026-08-20T11:30:00.000Z",
      ageHours: 1,
      restoreDrillEvidenceRef: "EV-BKP-RESTORE-001",
      restoreReportSha256: `sha256:${"1".repeat(64)}`,
      restoreBindingSha256: `sha256:${"2".repeat(64)}`,
    },
    evidence: {
      localEvidenceSha256: `sha256:${"e".repeat(64)}`,
      localEvidenceRef: "EV-REL00-VERIFY-001",
      candidateManifestSha256: `sha256:${"8".repeat(64)}`,
      fullCapabilitySandboxSha256: `sha256:${"6".repeat(64)}`,
      candidateRailwayInventorySha256: `sha256:${"7".repeat(64)}`,
      stagingRailwayInventorySha256: `sha256:${"5".repeat(64)}`,
      programTruthDigest: `sha256:${"f".repeat(64)}`,
      schemaFingerprint: FINGERPRINT,
      datamodelFingerprint: DATAMODEL_FINGERPRINT,
    },
    services: serviceEvidence(),
    smoke: Object.fromEntries(
      RELEASE_SMOKE_SURFACES.map((surface, index) => [
        surface,
        {
          result: "PASS",
          observedAt: `2026-08-20T12:${String(index + 10).padStart(2, "0")}:00.000Z`,
          evidenceRef: `EV-SMOKE-${surface.toUpperCase()}`,
        },
      ]),
    ),
    rollback: {
      services: rollbackEvidence(),
      nMinusOneSchemaCompatible: true,
      startedAt: "2026-08-20T12:40:00.000Z",
      finishedAt: "2026-08-20T12:45:00.000Z",
      rtoMs: 300_000,
      publishedShaVerified: true,
      smokeVerified: true,
      result: "PASS",
    },
    rehearsalResult: "PASS",
    promotion: {
      decision: "NO_GO",
      promotionEligible: false,
      unresolvedBlockerCodes: [],
    },
  };
}

function serviceEvidence() {
  return Object.fromEntries(
    RELEASE_SERVICES.map((service, index) => {
      const disposition = RELEASE_SERVICE_DISPOSITIONS[service];
      const beforeDeploymentId = uuidFor(1, index);
      return [
        service,
        {
          disposition,
          beforeDeploymentId,
          afterDeploymentId:
            disposition === "DEPLOYED" ? uuidFor(2, index) : beforeDeploymentId,
          publishedSha: disposition === "DEPLOYED" ? SHA : null,
          expectedConfigFingerprint: serviceFingerprint(service, index),
          configFingerprint: serviceFingerprint(service, index),
          health: "PASS",
          evidenceRef: `EV-SERVICE-${String(index + 1).padStart(2, "0")}`,
        },
      ];
    }),
  );
}

function rollbackEvidence() {
  const services = serviceEvidence();
  return Object.fromEntries(
    RELEASE_SERVICES.map((service) => {
      const deployed = RELEASE_SERVICE_DISPOSITIONS[service] === "DEPLOYED";
      return [
        service,
        {
          disposition: deployed ? "ROLLED_BACK" : "RETAINED",
          deploymentId: deployed ? services[service].beforeDeploymentId : null,
          gitSha: deployed ? TARGET_SHA : null,
          targetRef: deployed ? "currentDeployment" : null,
        },
      ];
    }),
  );
}

function completeRailwayInventory(
  report,
  {
    environment = "staging",
    environmentId = "90000000-0000-4000-8000-000000000003",
  } = {},
) {
  const inventory = completeRailwayInventoryV2({
    environment,
    environmentId,
    repositoryHead: report.candidateSha,
    expectedDeploymentSha: TARGET_SHA,
    capturedAt: "2026-08-20T11:30:00.000Z",
  });
  for (const service of RELEASE_SERVICES) {
    if (service === "redpanda") continue;
    inventory.services[service].currentDeployment.deploymentId =
      report.services[service]?.beforeDeploymentId ??
      serviceEvidence()[service].beforeDeploymentId;
    inventory.services[service].latestAttempt.deploymentId =
      inventory.services[service].currentDeployment.deploymentId;
  }
  return inventory;
}

function uuidFor(prefix, index) {
  return `${prefix}0000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
}

function serviceFingerprint(service, index) {
  if (
    [
      "db-backup",
      "db-backup-watchdog",
      "redpanda",
      "synthetic-monitor",
    ].includes(service)
  ) {
    return null;
  }
  const fingerprint = String(index + 1).padStart(16, "0");
  return ["menu", "web"].includes(service)
    ? `sha256:${fingerprint}`
    : fingerprint;
}

function fieldReport() {
  return {
    schemaVersion: 1,
    environment: "staging",
    releaseSha: SHA,
    releaseManifestSha256: DIGEST,
    startedAt: "2026-08-20T14:00:00.000Z",
    completedAt: "2026-08-20T16:00:00.000Z",
    operator: "pilot-operator",
    flows: FIELD_FLOWS.map((id, index) => ({
      id,
      result: "PASS",
      observedAt: `2026-08-20T15:${String(index).padStart(2, "0")}:00.000Z`,
      evidenceRef: `EV-FIELD-${String(index + 1).padStart(2, "0")}`,
    })),
    criteria: {
      crossTenantLeaks: 0,
      duplicateEffects: 0,
      totalDivergences: 0,
      unknownFinancialStates: 0,
      falseNormalEmptyStates: 0,
      openUnconditionalP0: 0,
      alertsReceived: true,
      rollbackExecutable: true,
      restoreVerified: true,
      backupAgeHours: 3,
    },
    training: {
      operatorRole: "restaurant-shift-lead",
      completedAt: "2026-08-20T15:30:00.000Z",
      comprehensionChecked: true,
      emergencyChannelTested: true,
      evidenceRef: "EV-TRAINING-001",
    },
    moderatedStudy: {
      participantCount: 10,
      cohorts: {
        age60Plus: 2,
        lowDigitalFamiliarity: 2,
        lowVision: 1,
        assistiveTechnologyOrKeyboard: 1,
        motorLimitation: 1,
        basicAndroidMobileNetwork: 1,
      },
      startedAt: "2026-08-20T14:15:00.000Z",
      completedAt: "2026-08-20T15:45:00.000Z",
      taskCompletionRate: 0.9,
      totalUnderstandingRate: 1,
      operatorFailureVsEmptyRate: 1,
      financialOrPrivacyErrors: 0,
      accessibilityImpossibleTasks: 0,
      evidenceRef: "EV-STUDY-AGGREGATE-001",
      abandonmentEvidenceRef: "EV-STUDY-ABANDONMENT-001",
    },
    decision: "GO",
  };
}
