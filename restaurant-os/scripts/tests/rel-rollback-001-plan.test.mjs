import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import { parseStrictJsonBytes } from "../lib/release-runner.mjs";
import {
  assessRollbackReadiness,
  classifyRollbackTargets,
} from "../lib/release-rollback-check.mjs";
import {
  CURRENT_SHA,
  PREVIOUS_SHA,
  completeRailwayInventoryV2,
} from "./helpers/railway-inventory-v2.mjs";

/*
 * REL-ROLLBACK-001 — "da para voltar, e para ONDE?"
 *
 * O planejador nunca fala com a Railway nem com o git diretamente: ele recebe
 * um inventario (evidence persistida) e um cliente git como PORTA
 * (`commitExists` / `isAncestor`). As provas abaixo passam um cliente falso
 * que REGISTRA cada consulta, e um inventario falso que representa a nuvem.
 */

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const HEAD_SHA = "e".repeat(40);
const NOW = "2026-08-20T12:00:00.000Z";
const VERSIONED_MANIFEST = JSON.parse(
  await readFile(
    resolve(REPO_ROOT, "docs/releases/rel-00-beta-candidate.json"),
    "utf8",
  ),
);

describe("REL-ROLLBACK-001 plano de rollback contra Railway falsa", () => {
  it("CONTRACT: o veredito tem shape fixo e so declara estrutura valida com todo alvo observado e ancestral do HEAD", async () => {
    const git = recordingGit();
    const manifest = manifestoCompleto();
    const inventory = inventarioExecutavel();
    const assessment = await assessRollbackReadiness(manifest, inventory, {
      headSha: HEAD_SHA,
      now: NOW,
      ...git.port,
    });

    assert.deepEqual(Object.keys(assessment).sort(), [
      "absentServices",
      "ancestry",
      "buildOnlyServices",
      "externalEvidenceAttestation",
      "headSha",
      "inventoryClaimsComplete",
      "inventoryState",
      "problems",
      "promotionDecision",
      "readyServices",
      "result",
      "retainedServices",
      "structureValid",
    ]);
    assert.equal(assessment.result, "ROLLBACK_STRUCTURE_VALID");
    // Estrutura valida NUNCA vira promocao: falta recibo externo autenticado.
    assert.equal(assessment.promotionDecision, "NO_GO");
    assert.equal(
      assessment.externalEvidenceAttestation,
      "UNVERIFIED_OPAQUE_REFERENCES",
    );
    assert.deepEqual(assessment.problems, []);
    assert.equal(assessment.ancestry.length, assessment.readyServices.length);
    for (const entry of assessment.ancestry) {
      const selectedRef = manifest.services[entry.service].rollback.targetRef;
      const selectedDeployment = inventory.services[entry.service][selectedRef];
      assert.equal(entry.ancestorOfHead, true);
      assert.match(entry.gitSha, /^[0-9a-f]{40}$/u);
      assert.equal(entry.targetRef, selectedRef);
      assert.equal(entry.gitSha, selectedDeployment.gitSha);
      assert.equal(entry.deploymentId, selectedDeployment.deploymentId);
    }
  });

  it("CONTRACT: alvos mistos preservam o deployment escolhido por servico, sem substituir previous pelo current", async () => {
    const manifest = manifestoCompleto();
    manifest.services.api.rollback.targetRef = "previousSuccessfulDeployment";
    manifest.services["kafka-consumer"].rollback.targetRef =
      "currentDeployment";
    const inventory = inventarioExecutavel();
    const git = recordingGit();
    const assessment = await assessRollbackReadiness(manifest, inventory, {
      headSha: HEAD_SHA,
      now: NOW,
      ...git.port,
    });

    assert.equal(assessment.result, "ROLLBACK_STRUCTURE_VALID");
    assert.equal(assessment.promotionDecision, "NO_GO");
    assert.deepEqual(assessment.problems, []);
    assert.deepEqual(
      assessment.ancestry.find((entry) => entry.service === "api"),
      {
        service: "api",
        targetRef: "previousSuccessfulDeployment",
        deploymentId:
          inventory.services.api.previousSuccessfulDeployment.deploymentId,
        gitSha: PREVIOUS_SHA,
        ancestorOfHead: true,
      },
    );
    assert.deepEqual(
      assessment.ancestry.find((entry) => entry.service === "kafka-consumer"),
      {
        service: "kafka-consumer",
        targetRef: "currentDeployment",
        deploymentId:
          inventory.services["kafka-consumer"].currentDeployment.deploymentId,
        gitSha: CURRENT_SHA,
        ancestorOfHead: true,
      },
    );
    assert.ok(
      git.calls.some(
        (call) => call.op === "isAncestor" && call.args[0] === PREVIOUS_SHA,
      ),
    );
    assert.ok(
      git.calls.some(
        (call) => call.op === "isAncestor" && call.args[0] === CURRENT_SHA,
      ),
    );
  });

  it("CONTRACT: alvo igual ao proprio HEAD e recusado — rollback no-op nao e rollback", async () => {
    // A nuvem esta servindo exatamente o candidato: voltar para ele nao volta
    // nada. O inventario declara a divergencia como achado, que e como a
    // captura real descreve esse estado.
    const inventory = inventarioExecutavel();
    inventory.services.api.currentDeployment.gitSha = HEAD_SHA;
    inventory.services.api.latestAttempt.gitSha = HEAD_SHA;
    inventory.state = "AUTHENTICATED_PARTIAL";
    inventory.findings = [
      {
        code: "DEPLOYMENT_SHA_DIVERGES",
        service: "api",
        detail: {
          actualSha: HEAD_SHA,
          expectedSha: inventory.expectedDeploymentSha,
        },
      },
    ];
    const manifest = manifestoCompleto();
    manifest.services.api.rollback.targetRef = "currentDeployment";
    manifest.railwayInventoryBinding.state = "AUTHENTICATED_PARTIAL";

    const assessment = await assessRollbackReadiness(manifest, inventory, {
      headSha: HEAD_SHA,
      now: NOW,
      ...recordingGit().port,
    });

    assert.equal(assessment.result, "NO_GO");
    assert.match(assessment.problems.join("\n"), /SHA candidato/u);
    assert.equal(assessment.structureValid, false);
    assert.equal(assessment.ancestry.length, 0);
  });

  it("FAKE_ADAPTER: o cliente git falso e consultado uma vez por alvo, so com SHA de 40 hex, e nada mais e chamado", async () => {
    const git = recordingGit();
    const assessment = await assessRollbackReadiness(
      manifestoCompleto(),
      inventarioExecutavel(),
      { headSha: HEAD_SHA, now: NOW, ...git.port },
    );

    const alvos = assessment.readyServices.length;
    assert.ok(alvos > 0);
    assert.equal(
      git.calls.filter((call) => call.op === "commitExists").length,
      alvos,
    );
    assert.equal(
      git.calls.filter((call) => call.op === "isAncestor").length,
      alvos,
    );
    for (const call of git.calls) {
      for (const argument of call.args) {
        assert.match(argument, /^[0-9a-f]{40}$/u);
      }
    }
    // Servico RETIDO nao tem deployment Git: consultar git por ele seria
    // inventar procedencia para uma peca que nao carrega commit.
    assert.deepEqual(assessment.retainedServices, ["redpanda"]);
    assert.equal(
      git.calls.some(
        (call) => call.args.includes(HEAD_SHA) && call.op === "commitExists",
      ),
      false,
      "o HEAD nao precisa ser reconferido; a pergunta e sobre o alvo",
    );
  });

  it("FAKE_ADAPTER: a classificacao dos alvos nao consulta git nenhuma vez", () => {
    const git = recordingGit();
    const classification = classifyRollbackTargets(
      manifestoCompleto(),
      inventarioExecutavel(),
      { candidateSha: HEAD_SHA },
    );

    assert.equal(git.calls.length, 0);
    assert.deepEqual(classification.problems, []);
    assert.equal(
      classification.targets.length,
      classification.readyServices.length,
    );
    assert.deepEqual(classification.buildOnlyServices, []);
    assert.deepEqual(classification.absentServices, []);
  });

  it("FAULT_INJECTION: git indisponivel propaga erro e nao produz veredito parcial", async () => {
    const falha = new Error("git: timeout");
    await assert.rejects(
      () =>
        assessRollbackReadiness(manifestoCompleto(), inventarioExecutavel(), {
          headSha: HEAD_SHA,
          now: NOW,
          commitExists: async () => {
            throw falha;
          },
          isAncestor: async () => true,
        }),
      (error) => {
        assert.equal(error, falha);
        return true;
      },
    );
  });

  it("FAULT_INJECTION: alvo inexistente, fora da ancestralidade ou inventario nao autenticado nunca viram estrutura valida", async () => {
    const cenarios = [
      {
        nome: "SHA inexistente",
        options: {
          commitExists: async () => false,
          isAncestor: async () => true,
        },
        inventory: inventarioExecutavel(),
        pattern: /SHA inexistente/u,
      },
      {
        nome: "fora da ancestralidade",
        options: {
          commitExists: async () => true,
          isAncestor: async () => false,
        },
        inventory: inventarioExecutavel(),
        pattern: /nao e ancestral do HEAD/u,
      },
      {
        nome: "inventario parcial",
        options: recordingGit().port,
        inventory: (() => {
          const inventory = inventarioExecutavel();
          inventory.state = "AUTHENTICATED_PARTIAL";
          return inventory;
        })(),
        pattern: /./u,
      },
    ];

    for (const cenario of cenarios) {
      const assessment = await assessRollbackReadiness(
        manifestoCompleto(),
        cenario.inventory,
        { headSha: HEAD_SHA, now: NOW, ...cenario.options },
      );
      assert.equal(assessment.result, "NO_GO", cenario.nome);
      assert.equal(assessment.structureValid, false, cenario.nome);
      assert.match(
        [...assessment.problems, assessment.inventoryState].join("\n"),
        cenario.pattern,
        cenario.nome,
      );
    }
  });

  it("FAULT_INJECTION: artefato de inventario corrompido vira erro nomeado, nunca objeto meia-boca", () => {
    assert.throws(
      () =>
        parseStrictJsonBytes(
          Buffer.from("{ nao e json", "utf8"),
          "railwayInventory",
        ),
      /railwayInventory: JSON invalido/u,
    );
    assert.throws(
      () =>
        parseStrictJsonBytes(
          Buffer.from([0xff, 0xfe, 0xfd]),
          "railwayInventory",
        ),
      /railwayInventory: UTF-8 invalido/u,
    );
    assert.throws(
      () => parseStrictJsonBytes("{}", "railwayInventory"),
      /fonte binaria obrigatoria/u,
    );
  });

  it("REPLAY_IDEMPOTENCY: planejar duas vezes o mesmo alvo da o mesmo veredito e nao muta manifesto nem inventario", async () => {
    const manifest = manifestoCompleto();
    const inventory = inventarioExecutavel();
    const manifestoAntes = structuredClone(manifest);
    const inventarioAntes = structuredClone(inventory);
    const primeiro = recordingGit();
    const segundo = recordingGit();

    const primeira = await assessRollbackReadiness(manifest, inventory, {
      headSha: HEAD_SHA,
      now: NOW,
      ...primeiro.port,
    });
    const segunda = await assessRollbackReadiness(manifest, inventory, {
      headSha: HEAD_SHA,
      now: NOW,
      ...segundo.port,
    });

    assert.deepEqual(segunda, primeira);
    assert.deepEqual(segundo.calls, primeiro.calls);
    assert.deepEqual(manifest, manifestoAntes);
    assert.deepEqual(inventory, inventarioAntes);
    // Repetir o plano preserva o deployment observado escolhido por servico.
    for (const entry of primeira.ancestry) {
      const selectedRef = manifest.services[entry.service].rollback.targetRef;
      const selected = inventory.services[entry.service][selectedRef];
      assert.equal(entry.targetRef, selectedRef);
      assert.equal(entry.gitSha, selected.gitSha);
      assert.equal(entry.deploymentId, selected.deploymentId);
      assert.notEqual(entry.gitSha, HEAD_SHA);
    }
  });

  it("REPLAY_IDEMPOTENCY: o comando release:rollback-check roda duas vezes com o mesmo veredito e recusa argumento", async () => {
    const primeira = await runRollbackCheck([]);
    const segunda = await runRollbackCheck([]);

    assert.equal(segunda.exitCode, primeira.exitCode);
    assert.equal(vereditoLinha(segunda.stderr), vereditoLinha(primeira.stderr));
    // O comando julga os artefatos versionados contra o HEAD; aceitar alvo por
    // argumento seria julgar outra coisa com o mesmo nome.
    const comArgumento = await runRollbackCheck(["--service=api"]);
    assert.equal(comArgumento.exitCode, 2);
    assert.match(comArgumento.stderr, /nao aceita argumentos/u);
  });
});

// ── adaptadores falsos ──────────────────────────────────────────────────────

/** Cliente git falso que registra cada consulta feita pelo planejador. */
function recordingGit({ exists = true, ancestor = true } = {}) {
  const calls = [];
  return {
    calls,
    port: {
      commitExists: async (sha) => {
        calls.push({ op: "commitExists", args: [sha] });
        return exists;
      },
      isAncestor: async (ancestorSha, descendantSha) => {
        calls.push({ op: "isAncestor", args: [ancestorSha, descendantSha] });
        return ancestor;
      },
    },
  };
}

function manifestoCompleto() {
  const manifest = structuredClone(VERSIONED_MANIFEST);
  manifest.railwayInventoryBinding.state = "AUTHENTICATED_COMPLETE";
  return manifest;
}

function inventarioExecutavel() {
  return completeRailwayInventoryV2();
}

function runRollbackCheck(args) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(
      process.execPath,
      [resolve(REPO_ROOT, "scripts/release-rollback-check.mjs"), ...args],
      { cwd: REPO_ROOT, env: process.env },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", rejectRun);
    child.on("close", (exitCode) => resolveRun({ exitCode, stdout, stderr }));
  });
}

/** A linha de veredito, sem as linhas por servico que descrevem o inventario. */
function vereditoLinha(stderr) {
  return (
    stderr
      .split("\n")
      .find(
        (line) =>
          line.includes("NO_GO") || line.includes("ROLLBACK_STRUCTURE_VALID"),
      ) ?? ""
  );
}
