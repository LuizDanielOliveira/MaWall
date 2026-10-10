import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  PRODUCTION_EVIDENCE_DIRECTORIES,
  assessProductionEvidence,
  collectEvidenceDocuments,
} from "../check-recovery-readiness.mjs";

/**
 * O ROTEIRO E O AUDITOR PRECISAM OLHAR PARA A MESMA PASTA (09/10/2026).
 *
 * O roteiro do dono para fechar o BLK-BACKUP-001 manda versionar o relatorio
 * de restore de producao em `docs/releases/evidence/`. O auditor
 * (`pnpm db:drill:audit`) so lia `docs/releases/*.json` — nao a subpasta. O
 * dono podia fazer tudo certo e o auditor continuar dizendo "nenhum restore
 * exercitou o schema atual"; foi o que aconteceu com o restore VERIFIED de
 * producao de 23/09 (schema 256), que estava em `evidence/` e era ignorado em
 * favor do de 21/08, ja vencido.
 *
 * Estes testes amarram as duas pontas: todo caminho de evidencia JSON que o
 * roteiro manda gravar esta numa pasta que o auditor le, e o auditor de fato
 * escolhe um restore de producao gravado em `evidence/`.
 */

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const RUNBOOK = "docs/runbooks/blk-backup-001-fechamento.md";

test("todo JSON de evidencia que o roteiro manda gravar fica numa pasta que o auditor le", async () => {
  const runbook = await readFile(join(ROOT, RUNBOOK), "utf8");
  const paths = [...runbook.matchAll(/docs\/releases\/[^\s`"')]*\.json/gu)].map(
    ([path]) => path,
  );

  // O roteiro precisa citar pelo menos o restore e o verify de producao; se
  // ele deixar de citar, o teste nao pode passar por vacuidade.
  assert.ok(
    paths.some((path) => /restore-schema296-production-/u.test(path)),
    `o roteiro nao cita mais onde gravar o restore de producao: ${paths.join(", ")}`,
  );
  assert.ok(
    paths.some((path) => /backup-verify-production-/u.test(path)),
    `o roteiro nao cita mais onde gravar o verify de producao: ${paths.join(", ")}`,
  );

  for (const path of paths) {
    assert.ok(
      PRODUCTION_EVIDENCE_DIRECTORIES.includes(dirname(path)),
      `${RUNBOOK} manda gravar ${path}, mas o auditor so le ${PRODUCTION_EVIDENCE_DIRECTORIES.join(" e ")} (sem recursao).`,
    );
  }
  // A instrucao antiga ("copie byte a byte para docs/releases/rel-00-*")
  // existia so para contornar o auditor cego; com as pastas alinhadas, uma
  // segunda copia vira duas fontes que podem divergir.
  assert.doesNotMatch(runbook, /c[oó]pia byte a byte/iu);
});

test("o auditor escolhe o restore de producao gravado em evidence/ e ignora o ensaio local", async () => {
  const root = await mkdtemp(join(tmpdir(), "recovery-evidence-location-"));
  try {
    await mkdir(join(root, "docs/releases/evidence"), { recursive: true });
    const write = (path, data) =>
      writeFile(join(root, path), JSON.stringify(data));

    // Vencida, na raiz — o que o auditor antigo escolhia.
    await write("docs/releases/rel-00-restore-drill-20260821.json", {
      status: "VERIFIED",
      environment: "production",
      finishedAt: "2026-08-21T19:56:32.132Z",
      rpoHours: 13.68,
      rtoSeconds: 34.3,
      sentinels: { migrations: "210" },
      migrationsMatch: true,
      financialFingerprintMatch: true,
      financialMetricsCompared: 371,
    });
    // O que o roteiro manda gravar.
    await write(
      "docs/releases/evidence/restore-schema296-production-2026-10-12.json",
      {
        status: "VERIFIED",
        environment: "production",
        finishedAt: "2026-10-12T07:40:00.000Z",
        rpoHours: 1.4,
        rtoSeconds: 190.2,
        sentinels: { migrations: "296" },
        migrationsMatch: true,
        financialFingerprintMatch: true,
        financialMetricsCompared: 450,
      },
    );
    await write(
      "docs/releases/evidence/backup-verify-production-2026-10-12.json",
      {
        status: "VERIFIED",
        environment: "production",
        depth: "manifest",
        finishedAt: "2026-10-12T07:00:00.000Z",
        ageHours: 0.7,
        maxAgeHours: 30,
      },
    );
    // Ensaio LOCAL mais novo, na mesma pasta: grava `staging` e nao pode
    // virar RPO/RTO de producao.
    await write(
      "docs/releases/evidence/recovery-schema296-local-2026-10-13-restore.json",
      {
        status: "VERIFIED",
        environment: "staging",
        finishedAt: "2026-10-13T00:00:00.000Z",
        rpoHours: 0.01,
        rtoSeconds: 9.9,
        sentinels: { migrations: "296" },
        migrationsMatch: true,
        financialFingerprintMatch: true,
        financialMetricsCompared: 999,
      },
    );
    await writeFile(
      join(root, "docs/releases/evidence/quebrado.json"),
      "{ nao e json",
    );

    const warnings = [];
    const { documents, readable } = await collectEvidenceDocuments(
      root,
      PRODUCTION_EVIDENCE_DIRECTORIES,
      (message) => warnings.push(message),
    );
    assert.equal(readable, 2);
    assert.deepEqual(warnings, [
      "docs/releases/evidence/quebrado.json nao e JSON legivel; ignorado.",
    ]);

    const { restore, backupVerify, problems } = assessProductionEvidence(
      documents,
      Date.parse("2026-10-13T12:00:00.000Z"),
    );
    assert.deepEqual(problems, []);
    assert.equal(
      restore.file,
      "evidence/restore-schema296-production-2026-10-12.json",
    );
    assert.equal(restore.counts, true);
    assert.equal(restore.migrationsAtDrillTime, 296);
    assert.equal(restore.rtoMs, 190_200);
    assert.equal(
      backupVerify.file,
      "evidence/backup-verify-production-2026-10-12.json",
    );
    assert.equal(backupVerify.counts, true);

    // Sem a subpasta (o auditor antigo), sobrava so a evidencia vencida.
    const onlyRoot = await collectEvidenceDocuments(root, ["docs/releases"]);
    const old = assessProductionEvidence(
      onlyRoot.documents,
      Date.parse("2026-10-13T12:00:00.000Z"),
    );
    assert.equal(old.restore.file, "rel-00-restore-drill-20260821.json");
    assert.equal(old.restore.counts, false);
    assert.equal(old.restore.ageDays, 52);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
