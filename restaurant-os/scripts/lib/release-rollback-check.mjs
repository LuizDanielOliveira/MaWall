/**
 * `release:rollback-check` (§25.2): o candidato congelado
 * docs/releases/rel-00-beta-candidate.json descreve um rollback EXECUTAVEL?
 *
 * Tres julgamentos, todos fail-closed:
 * 1. estrutura — o manifesto continua sendo o snapshot congelado valido
 *    (reuso integral de candidateManifestProblems; nada revalidado a mao);
 * 2. alvos Git — cada services[*].rollbackTarget.gitSha existe neste
 *    repositorio e e ancestral do HEAD julgado;
 * 3. deployment IDs — `deploymentId` preenchido conta como pronto;
 *    `deploymentId=null` SO e aceitavel com
 *    `deploymentIdState=EXTERNAL_INVENTORY_PENDING` explicito, e nesse caso o
 *    veredito e NO_GO com a lista nominal dos servicos pendentes. Nunca PASS
 *    silencioso: um alvo de rollback sem ID real nao e um rollback, e uma
 *    intencao de rollback.
 */

import { candidateManifestProblems } from "./release-candidate.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/u;
const OPAQUE_REF = /^[A-Za-z0-9][A-Za-z0-9_.:-]{2,127}$/u;

/**
 * Classifica os rollbackTargets do manifesto sem tocar em git.
 *
 * A validacao estrutural reusa candidateManifestProblems sobre um clone com os
 * campos de deployment normalizados ao estado congelado: aquele validador
 * exige deliberadamente `deploymentId=null` (politica do snapshot versionado),
 * enquanto ESTE comando existe exatamente para julgar o preenchimento real.
 * Normalizar o clone preserva todo o resto da regra sem duplica-la.
 */
export function classifyRollbackTargets(manifest) {
  const normalized = structuredClone(manifest);
  if (isRecord(normalized?.services)) {
    for (const service of Object.values(normalized.services)) {
      if (isRecord(service?.rollbackTarget)) {
        service.rollbackTarget.deploymentId = null;
        service.rollbackTarget.deploymentIdState =
          "EXTERNAL_INVENTORY_PENDING";
      }
    }
  }
  const problems = [...candidateManifestProblems(normalized)];
  const pendingServices = [];
  const readyServices = [];
  if (problems.length === 0) {
    for (const [service, config] of Object.entries(manifest.services)) {
      const { deploymentId, deploymentIdState } = config.rollbackTarget;
      if (deploymentId === null) {
        if (deploymentIdState === "EXTERNAL_INVENTORY_PENDING") {
          pendingServices.push(service);
        } else {
          problems.push(
            `services.${service}.rollbackTarget sem deploymentId e sem EXTERNAL_INVENTORY_PENDING explicito`,
          );
        }
      } else if (
        typeof deploymentId === "string" &&
        OPAQUE_REF.test(deploymentId)
      ) {
        if (deploymentIdState === "EXTERNAL_INVENTORY_PENDING") {
          problems.push(
            `services.${service}.rollbackTarget declara EXTERNAL_INVENTORY_PENDING mas deploymentId esta preenchido`,
          );
        } else {
          readyServices.push(service);
        }
      } else {
        problems.push(
          `services.${service}.rollbackTarget.deploymentId tem formato invalido`,
        );
      }
    }
  }
  return { problems, pendingServices, readyServices };
}

/**
 * Veredito completo. `commitExists(sha)` e `isAncestor(ancestor, descendant)`
 * sao injetados (git real no CLI, fakes nos testes).
 *
 * Resultado:
 * - PASS: estrutura ok, todos os alvos Git reais/ancestrais e todos os
 *   deploymentIds preenchidos;
 * - NO_GO: qualquer problema OU inventario externo pendente (lista nominal).
 */
export async function assessRollbackReadiness(
  manifest,
  { headSha, commitExists, isAncestor },
) {
  const classification = classifyRollbackTargets(manifest);
  const problems = [...classification.problems];
  const ancestry = [];

  if (!FULL_SHA.test(String(headSha ?? ""))) {
    problems.push("HEAD invalido: nao foi possivel resolver um SHA completo");
  } else if (classification.problems.length === 0) {
    const targets = new Map();
    for (const [service, config] of Object.entries(manifest.services)) {
      const gitSha = config.rollbackTarget.gitSha;
      if (!targets.has(gitSha)) targets.set(gitSha, []);
      targets.get(gitSha).push(service);
    }
    for (const [gitSha, services] of targets) {
      if (!(await commitExists(gitSha))) {
        problems.push(
          `rollbackTarget.gitSha ${gitSha} (servicos: ${services.join(", ")}) nao existe neste repositorio`,
        );
        continue;
      }
      if (!(await isAncestor(gitSha, headSha))) {
        problems.push(
          `rollbackTarget.gitSha ${gitSha} (servicos: ${services.join(", ")}) nao e ancestral do HEAD ${headSha}`,
        );
        continue;
      }
      ancestry.push({ gitSha, services, ancestorOfHead: true });
    }
  }

  const result =
    problems.length > 0 || classification.pendingServices.length > 0
      ? "NO_GO"
      : "PASS";
  return {
    result,
    headSha: FULL_SHA.test(String(headSha ?? "")) ? headSha : null,
    problems,
    pendingServices: classification.pendingServices,
    readyServices: classification.readyServices,
    ancestry,
  };
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
