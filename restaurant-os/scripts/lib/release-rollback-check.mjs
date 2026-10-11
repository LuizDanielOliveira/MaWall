/**
 * Julga se o rollback descrito pelo candidato v2 e pelo inventario Railway
 * versionado e executavel. A base da policy de migrations nao participa deste
 * julgamento: rollback e resolvido por servico contra deployments observados.
 */

import {
  candidateInventoryBindingProblems,
  candidateManifestProblems,
  fullCapabilitySandboxProblems,
  railwayInventoryFreshnessProblems,
  railwayInventoryProblems,
  railwayRetainedServiceIsStable,
  railwayRollbackTargetProblems,
} from "./release-candidate.mjs";

const FULL_SHA = /^[0-9a-f]{40}$/u;

/**
 * Classifica cada servico sem tocar em git. BUILD_ONLY e ABSENT sao estados
 * validos do inventario, mas nunca contam como rollback executavel. RETAIN e
 * permitido somente para o Redpanda sem deployment Git.
 */
export function classifyRollbackTargets(
  manifest,
  inventory,
  {
    inventoryText = null,
    sandboxProfile = null,
    inventoryEnvironment = "production",
    redeployTargetRef = null,
    candidateSha = null,
    scopeContext = null,
  } = {},
) {
  const problems = [
    ...candidateManifestProblems(manifest),
    ...railwayInventoryProblems(inventory, {
      expectedEnvironment: inventoryEnvironment,
    }),
  ];
  if (inventoryText !== null && sandboxProfile !== null) {
    problems.push(...fullCapabilitySandboxProblems(sandboxProfile));
    problems.push(
      ...candidateInventoryBindingProblems({
        manifest,
        inventory,
        inventoryText,
        sandboxProfile,
        candidateSha,
        scopeContext,
      }),
    );
  }

  const readyServices = [];
  const buildOnlyServices = [];
  const retainedServices = [];
  const absentServices = [];
  const targets = [];

  if (problems.length === 0) {
    for (const [service, config] of Object.entries(manifest.services)) {
      const observed = inventory.services[service];
      const rollback = config.rollback;

      if (rollback.strategy === "RETAIN") {
        if (
          rollback.targetRef !== null ||
          service !== "redpanda" ||
          !railwayRetainedServiceIsStable(observed)
        ) {
          problems.push(
            `services.${service}.rollback RETAIN diverge do inventario Railway`,
          );
        } else {
          retainedServices.push(service);
        }
        continue;
      }

      if (observed.observationState === "BUILD_ONLY") {
        buildOnlyServices.push(service);
        continue;
      }
      if (observed.observationState === "ABSENT") {
        absentServices.push(service);
        continue;
      }
      if (observed.observationState !== "DEPLOYMENT_SUCCESS") {
        problems.push(
          `services.${service}.rollback exige deployment observado; estado=${observed.observationState}`,
        );
        continue;
      }

      const targetRef = redeployTargetRef ?? rollback.targetRef;
      const targetProblems = railwayRollbackTargetProblems({
        inventory,
        service,
        targetRef,
        candidateSha,
      });
      if (targetProblems.includes("targetRef invalido")) {
        problems.push(
          `services.${service}.rollback.targetRef efetivo e invalido`,
        );
        continue;
      }
      const target = observed[targetRef];
      if (!isRecord(target) || targetProblems.length > 0) {
        problems.push(
          `services.${service}.rollback.targetRef nao resolve deployment executavel: ${targetProblems.join(", ")}`,
        );
        continue;
      }
      readyServices.push(service);
      targets.push({
        service,
        targetRef,
        deploymentId: target.deploymentId,
        gitSha: target.gitSha,
      });
    }
  }

  return {
    problems,
    readyServices,
    buildOnlyServices,
    retainedServices,
    absentServices,
    targets,
  };
}

/**
 * Veredito local. Mesmo com todos os alvos de aplicacao ancestrais, este gate
 * nao autentica Railway nem prova a execucao: no maximo declara a estrutura
 * versionada valida e mantem a promocao em NO_GO ate um receipt externo.
 */
export async function assessRollbackReadiness(
  manifest,
  inventory,
  {
    headSha,
    commitExists,
    isAncestor,
    inventoryText = null,
    sandboxProfile = null,
    scopeContext = null,
    now = new Date().toISOString(),
  },
) {
  const classification = classifyRollbackTargets(manifest, inventory, {
    inventoryText,
    sandboxProfile,
    candidateSha: headSha,
    scopeContext,
  });
  const problems = [...classification.problems];
  problems.push(...railwayInventoryFreshnessProblems(inventory, { now }));
  const ancestry = [];

  if (!FULL_SHA.test(String(headSha ?? ""))) {
    problems.push("HEAD invalido: nao foi possivel resolver um SHA completo");
  } else if (classification.problems.length === 0) {
    for (const target of classification.targets) {
      if (target.gitSha === headSha) {
        problems.push(
          `rollback ${target.service} aponta para o proprio HEAD ${headSha}; rollback no-op e proibido`,
        );
        continue;
      }
      if (!(await commitExists(target.gitSha))) {
        problems.push(
          `rollback ${target.service} aponta para SHA inexistente ${target.gitSha}`,
        );
        continue;
      }
      if (!(await isAncestor(target.gitSha, headSha))) {
        problems.push(
          `rollback ${target.service} aponta para ${target.gitSha}, que nao e ancestral do HEAD ${headSha}`,
        );
        continue;
      }
      ancestry.push({ ...target, ancestorOfHead: true });
    }
  }

  const inventoryClaimsComplete = inventory?.state === "AUTHENTICATED_COMPLETE";
  const structureValid =
    problems.length === 0 &&
    inventoryClaimsComplete &&
    classification.buildOnlyServices.length === 0 &&
    classification.absentServices.length === 0 &&
    ancestry.length === classification.targets.length;
  const result = structureValid ? "ROLLBACK_STRUCTURE_VALID" : "NO_GO";

  return {
    result,
    promotionDecision: "NO_GO",
    headSha: FULL_SHA.test(String(headSha ?? "")) ? headSha : null,
    inventoryState: inventory?.state ?? null,
    inventoryClaimsComplete,
    externalEvidenceAttestation: "UNVERIFIED_OPAQUE_REFERENCES",
    structureValid,
    problems,
    readyServices: classification.readyServices,
    buildOnlyServices: classification.buildOnlyServices,
    retainedServices: classification.retainedServices,
    absentServices: classification.absentServices,
    ancestry,
  };
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
