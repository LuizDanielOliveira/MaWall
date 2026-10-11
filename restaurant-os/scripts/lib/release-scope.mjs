/**
 * ESCOPO DE RELEASE VERSIONADO E AVALIACAO DOS GATES SOBRE ELE (11/10/2026).
 *
 * POR QUE EXISTE. Ate 11/10/2026 o GO formal era impossivel por construcao:
 * `derivedPromotionBlockerCodes` acrescentava SEMPRE `PROGRAM_GATES_INCONCLUSIVE`
 * e `PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING`, e `BLK-RELEASE-SCOPE-001`
 * dizia que o escopo W1 nao era observavel (o control plane v4 que o carregaria
 * nunca foi versionado). Com o escopo implicito, toda capacidade contava —
 * inclusive as que estao DESLIGADAS em producao (TEF, NFC-e, iFood, WhatsApp).
 *
 * O QUE ESTE MODULO FAZ. Le `docs/releases/release-scope-w1.json` (decisao
 * delegada pelo dono em 11/10/2026), confere que ele classifica TODA parede do
 * Program Truth, TODA P0 e TODA capacidade do catalogo, e avalia os gates G-1
 * a G6 sobre esse escopo com as provas versionadas em
 * `docs/releases/evidence/go-w1/`. O resultado alimenta a derivacao dos
 * bloqueios do manifesto: `PROGRAM_GATES_INCONCLUSIVE` passa a sair da
 * avaliacao, nao de uma constante.
 *
 * O QUE ELE NAO FAZ. Nao declara GO (quem declara e o recibo assinado pelo
 * dono, `go-local-receipt.mjs`), nao fecha parede (as paredes OUT continuam
 * abertas no Program Truth; so deixam de contar para o W1 porque a capacidade
 * delas esta desligada e a leitura de producao prova isso), nao relaxa nada
 * quando o escopo falta (sem arquivo, a derivacao volta a regra antiga) e nao
 * le relogio: toda janela de frescor e medida contra o `capturedAt` do
 * inventario vinculado ao manifesto, entao o veredito e o mesmo para a mesma
 * arvore. O frescor contra o relogio e conferido na hora da promocao.
 *
 * As funcoes sao puras, exceto `loadScopeContextFromTree` e
 * `deployedInputsMatch`, que leem o git injetado.
 */

import { createHash } from "node:crypto";

import {
  BETA_PROFILE,
  FULL_CAPABILITY_REQUIRED_ADAPTERS,
} from "./release-candidate.mjs";
import { RAILWAY_RELEASE_SERVICE_DEFINITIONS } from "./railway-inventory.mjs";
import { parseStrictJson } from "./strict-json.mjs";

export const RELEASE_SCOPE_KIND = "mawall.release-scope";
export const RELEASE_SCOPE_SCHEMA_VERSION = 1;
export const RELEASE_SCOPE_REPO_PATH =
  "restaurant-os/docs/releases/release-scope-w1.json";
export const PROGRAM_TRUTH_SOURCE_REPO_PATH =
  "restaurant-os/docs/program/program-truth.source.json";
export const GO_PROOF_DIR = "restaurant-os/docs/releases/evidence/go-w1";
export const GO_PROOF_PREFIX = `${GO_PROOF_DIR}/`;
export const GO_PROOF_KIND = "mawall.go-w1.proof";
export const GO_PROOF_SCHEMA_VERSION = 1;
export const GO_PROOF_FILE_PATTERN =
  /^([a-z0-9][a-z0-9-]{1,63})\/(\d{8}T\d{6}Z)\.json$/u;
export const REPO_AUTHORITY_KIND = "REPO_VERSIONED_OWNER_SIGNED";
export const WALL_SOURCE_REPO_PATHS = Object.freeze([
  "restaurant-os/services/api/src/config/release-capabilities.ts",
  "restaurant-os/services/api/src/config/production-deploy-preflight.ts",
]);

export const PROGRAM_GATE_IDS = Object.freeze([
  "G-1",
  "G0",
  "G1",
  "G2",
  "G3",
  "G4",
  "G5",
  "G6",
]);

/** Condicoes conferidas na HORA da promocao (nao na arvore do manifesto). */
export const PROMOTION_CONDITION_IDS = Object.freeze([
  "gate-attestation",
  "security-local-todas",
  "release-preflight",
  "release-verify",
  "navegador-loja-w1",
  "programa-verdade",
  "inventario-fresco",
  "implantacao-equivalente",
  "assinatura-do-dono",
]);

/** Riscos residuais que a promocao local nunca pode omitir. */
export const MANDATORY_RESIDUAL_RISKS = Object.freeze([
  "CODEQL_SEM_EQUIVALENTE_LOCAL",
  "PROVENIENCIA_SEM_OIDC",
  "PROTECAO_DE_BRANCH_NO_CLIENTE",
]);

export const PROOF_KINDS = Object.freeze([
  "api-identity",
  "migration-ledger",
  "fleet",
  "scope-production",
  "release-smoke",
  "synthetic-canary",
  "watchdog-after-grace",
  "backups-three",
  "backup-verify",
  "restore",
  "rollback-rehearsal",
  "refund-disposition-closed",
  "pix-refund-confirmed",
  "super-admin-safe",
  "settlement-d1-preview",
]);

const ENFORCEMENT_PREFIXES = Object.freeze([
  "WALL_CODE:",
  "ENV:",
  "PRODUCTION_GRANT:",
  "RUNTIME_PREREQUISITE:",
  "TENANT_FLAG:",
  "READING:",
  "PROFILE:",
  "NO_PUBLIC_DISTRIBUTION:",
  "NO_CAPABILITY",
]);
const FULL_SHA = /^[0-9a-f]{40}$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/u;
const HOUR_MS = 60 * 60_000;
const BACKEND_SERVICES = Object.freeze(
  Object.entries(RAILWAY_RELEASE_SERVICE_DEFINITIONS)
    .filter(([, definition]) => definition.variables === "backend")
    .map(([name]) => name)
    .sort(),
);

// ─────────────────────────────────────────────────────────── utilidades ──

function plainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function exactKeys(value, keys, where, problems) {
  if (!plainObject(value)) {
    problems.push(`${where} deve ser um objeto`);
    return false;
  }
  const expected = [...keys].sort();
  const actual = Object.keys(value).sort();
  if (expected.join("\n") !== actual.join("\n")) {
    problems.push(
      `${where} deve ter exatamente as chaves ${JSON.stringify(expected)}; tem ${JSON.stringify(actual)}`,
    );
    return false;
  }
  return true;
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function stringArray(value) {
  return Array.isArray(value) && value.every((item) => nonEmptyString(item));
}

function validIso(value) {
  return (
    ISO_UTC.test(String(value ?? "")) && Number.isFinite(Date.parse(value))
  );
}

function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function programTruthBlockers(source) {
  return (source?.blockers?.groups ?? []).flatMap((group) =>
    (group?.blockers ?? []).map((blocker) => ({
      id: blocker.id,
      title: blocker.title,
      resolution: blocker.resolution ?? "OPEN",
      group: group.letter,
    })),
  );
}

// ──────────────────────────────────────────────────── forma do escopo ──

/**
 * Problemas de forma e de coerencia do escopo. Coerencia com o resto do
 * repositorio, nao so com ele mesmo: toda parede do Program Truth, toda P0 e
 * toda capacidade do catalogo precisam estar classificadas, e um escopo que
 * deixa uma de fora reprova (o que nao foi classificado nao pode sumir da
 * conta em silencio).
 *
 * `wallSources` sao os textos de `release-capabilities.ts` e
 * `production-deploy-preflight.ts`: um `WALL_CODE:<codigo>` precisa existir
 * de verdade numa das duas travas. Sem eles a checagem do codigo e pulada.
 */
export function releaseScopeProblems(
  scope,
  { programTruthSource, betaProfile = BETA_PROFILE, wallSources = null } = {},
) {
  const problems = [];
  if (
    !exactKeys(
      scope,
      [
        "basis",
        "capabilities",
        "decision",
        "environmentFlags",
        "gates",
        "kind",
        "p0",
        "productionGrants",
        "promotionConditions",
        "proofs",
        "residualRisks",
        "retainedVolumes",
        "sandboxAdapters",
        "schemaVersion",
        "scopeId",
        "state",
        "surfaces",
        "tenantFlags",
        "title",
        "walls",
      ],
      "escopo",
      problems,
    )
  ) {
    return problems;
  }
  if (scope.schemaVersion !== RELEASE_SCOPE_SCHEMA_VERSION) {
    problems.push(
      `escopo schemaVersion deve ser ${RELEASE_SCOPE_SCHEMA_VERSION}`,
    );
  }
  if (scope.kind !== RELEASE_SCOPE_KIND) {
    problems.push(`escopo kind deve ser "${RELEASE_SCOPE_KIND}"`);
  }
  if (!/^W\d+$/u.test(String(scope.scopeId ?? ""))) {
    problems.push("escopo scopeId deve ser W<n>");
  }
  if (scope.state !== "LIVE") {
    problems.push('escopo state deve ser "LIVE" (TEMPLATE nao promove)');
  }
  if (!nonEmptyString(scope.title)) problems.push("escopo title vazio");
  if (!stringArray(scope.basis) || scope.basis.length === 0) {
    problems.push("escopo basis deve listar de onde o escopo saiu");
  }
  if (
    exactKeys(
      scope.decision,
      ["date", "delegatedBy", "path"],
      "escopo decision",
      problems,
    )
  ) {
    if (
      !/^restaurant-os\/docs\/releases\/[^/]+\.md$/u.test(scope.decision.path)
    ) {
      problems.push(
        "escopo decision.path deve apontar para docs/releases/*.md",
      );
    }
    if (!/^\d{4}-\d{2}-\d{2}$/u.test(String(scope.decision.date ?? ""))) {
      problems.push("escopo decision.date deve ser AAAA-MM-DD");
    }
    if (!nonEmptyString(scope.decision.delegatedBy)) {
      problems.push("escopo decision.delegatedBy vazio");
    }
  }

  const blockers = programTruthBlockers(programTruthSource);
  const blockerIds = new Set(blockers.map((blocker) => blocker.id));
  if (blockerIds.size === 0) {
    problems.push(
      "escopo: Program Truth sem paredes; nao ha o que classificar",
    );
  }
  const proofIds = new Set(
    plainObject(scope.proofs) ? Object.keys(scope.proofs) : [],
  );
  const conditionIds = new Set(PROMOTION_CONDITION_IDS);
  const knownWalls = (walls, where) => {
    if (!Array.isArray(walls)) {
      problems.push(`${where} deve ser uma lista de paredes`);
      return;
    }
    for (const wall of walls) {
      if (!blockerIds.has(wall)) {
        problems.push(
          `${where} cita ${JSON.stringify(wall)}, que nao existe no Program Truth`,
        );
      }
    }
  };
  const knownProofs = (ids, where) => {
    if (!Array.isArray(ids)) {
      problems.push(`${where} deve ser uma lista de provas`);
      return;
    }
    for (const id of ids) {
      if (!proofIds.has(id))
        problems.push(
          `${where} cita a prova desconhecida ${JSON.stringify(id)}`,
        );
    }
  };
  const knownConditions = (ids, where) => {
    if (!Array.isArray(ids)) {
      problems.push(`${where} deve ser uma lista de condicoes de promocao`);
      return;
    }
    for (const id of ids) {
      if (!conditionIds.has(id)) {
        problems.push(
          `${where} cita a condicao desconhecida ${JSON.stringify(id)}`,
        );
      }
    }
  };
  const enforcementProblems = (list, where) => {
    if (!stringArray(list) || list.length === 0) {
      problems.push(`${where} deve dizer o que segura a capacidade desligada`);
      return;
    }
    for (const entry of list) {
      if (
        !ENFORCEMENT_PREFIXES.some(
          (prefix) => entry === prefix || entry.startsWith(prefix),
        )
      ) {
        problems.push(
          `${where} tem forma de parede desconhecida: ${JSON.stringify(entry)}`,
        );
        continue;
      }
      if (entry.startsWith("WALL_CODE:") && wallSources) {
        const code = entry.slice("WALL_CODE:".length);
        if (!wallSources.some((text) => text.includes(`'${code}'`))) {
          problems.push(
            `${where}: o codigo ${code} nao existe nas travas de producao`,
          );
        }
      }
    }
  };

  // Capacidades: exatamente as chaves do perfil beta (que o preflight ja prende
  // ao catalogo canonico do backend).
  const capabilityKeys = Object.keys(betaProfile);
  if (
    exactKeys(
      scope.capabilities,
      capabilityKeys,
      "escopo capabilities",
      problems,
    )
  ) {
    for (const key of capabilityKeys) {
      const entry = scope.capabilities[key];
      const where = `escopo capabilities.${key}`;
      if (!plainObject(entry)) {
        problems.push(`${where} deve ser um objeto`);
        continue;
      }
      const resolved = entry.resolved;
      if (
        !Array.isArray(resolved) ||
        resolved.length === 0 ||
        resolved.some(
          (value) => typeof value !== "boolean" && typeof value !== "string",
        ) ||
        new Set(resolved).size !== resolved.length
      ) {
        problems.push(
          `${where}.resolved deve listar os valores resolvidos aceitos`,
        );
        continue;
      }
      if (!nonEmptyString(entry.reason)) problems.push(`${where}.reason vazio`);
      const declared = betaProfile[key];
      if (entry.scope === "IN") {
        exactKeys(
          entry,
          ["reason", "resolved", "scope", "surface"],
          where,
          problems,
        );
        if (!nonEmptyString(entry.surface))
          problems.push(`${where}.surface vazio`);
        const expected = key === "AI_MODE" ? declared : declared === "true";
        if (resolved.length !== 1 || resolved[0] !== expected) {
          problems.push(
            `${where}: IN exige exatamente o valor do perfil beta (${JSON.stringify(expected)})`,
          );
        }
      } else if (entry.scope === "OUT") {
        exactKeys(
          entry,
          ["enforcement", "reason", "resolved", "scope", "walls"],
          where,
          problems,
        );
        enforcementProblems(entry.enforcement, `${where}.enforcement`);
        knownWalls(entry.walls, `${where}.walls`);
        if (declared === "true") {
          // A flag esta ligada no perfil: o que segura a capacidade nao e a
          // variavel, e tem de ser uma trava que nao seja a propria flag.
          const heldElsewhere = (entry.enforcement ?? []).some(
            (item) =>
              item.startsWith("PRODUCTION_GRANT:") ||
              item.startsWith("RUNTIME_PREREQUISITE:"),
          );
          if (!heldElsewhere) {
            problems.push(
              `${where}: OUT com o perfil beta em "true" exige trava PRODUCTION_GRANT ou RUNTIME_PREREQUISITE`,
            );
          }
        } else if (resolved.length !== 1 || resolved[0] !== false) {
          problems.push(
            `${where}: OUT com o perfil beta em "false" exige resolved [false]`,
          );
        }
      } else {
        problems.push(`${where}.scope deve ser IN ou OUT`);
      }
    }
  }

  if (!Array.isArray(scope.surfaces) || scope.surfaces.length === 0) {
    problems.push("escopo surfaces deve listar as superficies");
  } else {
    const seen = new Set();
    scope.surfaces.forEach((surface, index) => {
      const where = `escopo surfaces[${index}]`;
      if (!exactKeys(surface, ["id", "scope", "title"], where, problems))
        return;
      if (!/^[a-z0-9-]+$/u.test(String(surface.id ?? "")))
        problems.push(`${where}.id invalido`);
      if (seen.has(surface.id)) problems.push(`${where}.id repetido`);
      seen.add(surface.id);
      if (!["IN", "OUT"].includes(surface.scope))
        problems.push(`${where}.scope deve ser IN ou OUT`);
      if (!nonEmptyString(surface.title)) problems.push(`${where}.title vazio`);
    });
  }

  if (plainObject(scope.tenantFlags)) {
    for (const [flag, entry] of Object.entries(scope.tenantFlags)) {
      const where = `escopo tenantFlags.${flag}`;
      if (
        !exactKeys(
          entry,
          ["maxTenantsEnabled", "reason", "walls"],
          where,
          problems,
        )
      )
        continue;
      if (
        !Number.isInteger(entry.maxTenantsEnabled) ||
        entry.maxTenantsEnabled < 0
      ) {
        problems.push(`${where}.maxTenantsEnabled deve ser inteiro >= 0`);
      }
      knownWalls(entry.walls, `${where}.walls`);
    }
  } else {
    problems.push("escopo tenantFlags deve ser um objeto");
  }
  if (plainObject(scope.productionGrants)) {
    for (const [model, entry] of Object.entries(scope.productionGrants)) {
      const where = `escopo productionGrants.${model}`;
      if (!exactKeys(entry, ["maxActive", "reason", "walls"], where, problems))
        continue;
      if (!Number.isInteger(entry.maxActive) || entry.maxActive < 0) {
        problems.push(`${where}.maxActive deve ser inteiro >= 0`);
      }
      knownWalls(entry.walls, `${where}.walls`);
    }
  } else {
    problems.push("escopo productionGrants deve ser um objeto");
  }
  if (
    exactKeys(
      scope.environmentFlags,
      ["flags", "services"],
      "escopo environmentFlags",
      problems,
    )
  ) {
    const services = scope.environmentFlags.services;
    if (
      !Array.isArray(services) ||
      [...services].sort().join("\n") !== BACKEND_SERVICES.join("\n")
    ) {
      problems.push(
        `escopo environmentFlags.services deve ser exatamente os servicos de backend ${JSON.stringify(BACKEND_SERVICES)}`,
      );
    }
    if (!plainObject(scope.environmentFlags.flags)) {
      problems.push("escopo environmentFlags.flags deve ser um objeto");
    } else {
      for (const [flag, entry] of Object.entries(
        scope.environmentFlags.flags,
      )) {
        const where = `escopo environmentFlags.flags.${flag}`;
        if (!exactKeys(entry, ["allowed", "walls"], where, problems)) continue;
        if (
          !Array.isArray(entry.allowed) ||
          entry.allowed.length === 0 ||
          entry.allowed.some(
            (value) => value !== null && typeof value !== "string",
          )
        ) {
          problems.push(
            `${where}.allowed deve listar strings ou null (ausente)`,
          );
        }
        knownWalls(entry.walls, `${where}.walls`);
      }
    }
  }

  if (exactKeys(scope.proofs, [...proofIds], "escopo proofs", problems)) {
    for (const [id, proof] of Object.entries(scope.proofs)) {
      const where = `escopo proofs.${id}`;
      if (!/^[a-z0-9][a-z0-9-]{1,63}$/u.test(id))
        problems.push(`${where}: id invalido`);
      if (
        !exactKeys(
          proof,
          ["kind", "runbook", "stage", "window"],
          where,
          problems,
        )
      )
        continue;
      if (!PROOF_KINDS.includes(proof.kind))
        problems.push(`${where}.kind desconhecido`);
      if (!nonEmptyString(proof.stage)) problems.push(`${where}.stage vazio`);
      if (!nonEmptyString(proof.runbook))
        problems.push(`${where}.runbook vazio`);
      if (
        exactKeys(
          proof.window,
          ["afterCurrentDeployment", "maxHoursFromCapture"],
          `${where}.window`,
          problems,
        )
      ) {
        const hours = proof.window.maxHoursFromCapture;
        if (hours !== null && !(Number.isFinite(hours) && hours > 0)) {
          problems.push(
            `${where}.window.maxHoursFromCapture deve ser positivo ou null`,
          );
        }
        if (typeof proof.window.afterCurrentDeployment !== "boolean") {
          problems.push(
            `${where}.window.afterCurrentDeployment deve ser booleano`,
          );
        }
      }
    }
  }

  if (
    exactKeys(
      scope.promotionConditions,
      PROMOTION_CONDITION_IDS,
      "escopo promotionConditions",
      problems,
    )
  ) {
    for (const [id, text] of Object.entries(scope.promotionConditions)) {
      if (!nonEmptyString(text))
        problems.push(`escopo promotionConditions.${id} vazio`);
    }
  }

  // Paredes: TODAS as do Program Truth, nenhuma a mais.
  if (exactKeys(scope.walls, [...blockerIds], "escopo walls", problems)) {
    for (const [id, wall] of Object.entries(scope.walls)) {
      const where = `escopo walls.${id}`;
      if (!plainObject(wall)) {
        problems.push(`${where} deve ser um objeto`);
        continue;
      }
      if (!nonEmptyString(wall.reason)) problems.push(`${where}.reason vazio`);
      if (wall.ownerCheck !== undefined && !nonEmptyString(wall.ownerCheck)) {
        problems.push(`${where}.ownerCheck vazio`);
      }
      const optional = wall.ownerCheck === undefined ? [] : ["ownerCheck"];
      if (wall.classification === "IN_SCOPE") {
        exactKeys(
          wall,
          ["classification", "promotion", "proofs", "reason", ...optional],
          where,
          problems,
        );
        knownProofs(wall.proofs, `${where}.proofs`);
        knownConditions(wall.promotion, `${where}.promotion`);
        if ((wall.proofs?.length ?? 0) + (wall.promotion?.length ?? 0) === 0) {
          problems.push(
            `${where}: IN_SCOPE exige pelo menos uma prova ou condicao de promocao`,
          );
        }
      } else if (wall.classification === "OUT_OF_SCOPE") {
        exactKeys(
          wall,
          ["classification", "enforcement", "reason", ...optional],
          where,
          problems,
        );
        enforcementProblems(wall.enforcement, `${where}.enforcement`);
      } else {
        problems.push(
          `${where}.classification deve ser IN_SCOPE ou OUT_OF_SCOPE`,
        );
      }
    }
  }

  // P0: todas as do Program Truth, com o gate que ELE declara.
  const p0Rows = Array.isArray(programTruthSource?.p0)
    ? programTruthSource.p0
    : [];
  const p0Gate = new Map(p0Rows.map((row) => [row.id, row.gate]));
  if (exactKeys(scope.p0, [...p0Gate.keys()], "escopo p0", problems)) {
    for (const [id, entry] of Object.entries(scope.p0)) {
      const where = `escopo p0.${id}`;
      if (!plainObject(entry)) {
        problems.push(`${where} deve ser um objeto`);
        continue;
      }
      if (entry.scope === "IN") {
        exactKeys(entry, ["promotion", "proofs", "scope"], where, problems);
        knownProofs(entry.proofs, `${where}.proofs`);
        knownConditions(entry.promotion, `${where}.promotion`);
        if (
          (entry.proofs?.length ?? 0) + (entry.promotion?.length ?? 0) ===
          0
        ) {
          problems.push(
            `${where}: IN exige pelo menos uma prova ou condicao de promocao`,
          );
        }
      } else if (entry.scope === "OUT") {
        const keys = [
          "scope",
          "walls",
          ...(entry.reason === undefined ? [] : ["reason"]),
        ];
        exactKeys(entry, keys, where, problems);
        knownWalls(entry.walls, `${where}.walls`);
        if ((entry.walls?.length ?? 0) === 0 && !nonEmptyString(entry.reason)) {
          problems.push(`${where}: OUT exige parede ou motivo`);
        }
      } else {
        problems.push(`${where}.scope deve ser IN ou OUT`);
      }
    }
  }

  // Gates: G-1 a G6, aplicabilidade coerente com as P0 que o Program Truth
  // coloca em cada um.
  const outWalls = new Set(
    Object.entries(scope.walls ?? {})
      .filter(([, wall]) => wall?.classification === "OUT_OF_SCOPE")
      .map(([id]) => id),
  );
  if (exactKeys(scope.gates, PROGRAM_GATE_IDS, "escopo gates", problems)) {
    for (const id of PROGRAM_GATE_IDS) {
      const gate = scope.gates[id];
      const where = `escopo gates.${id}`;
      if (!plainObject(gate)) {
        problems.push(`${where} deve ser um objeto`);
        continue;
      }
      if (gate.applicable === true) {
        exactKeys(
          gate,
          ["applicable", "definition", "extraProofs", "name"],
          where,
          problems,
        );
        if (!nonEmptyString(gate.definition))
          problems.push(`${where}.definition vazio`);
        knownProofs(gate.extraProofs, `${where}.extraProofs`);
      } else if (gate.applicable === false) {
        exactKeys(
          gate,
          ["applicable", "name", "outOfScopeWalls", "reason"],
          where,
          problems,
        );
        if (!nonEmptyString(gate.reason))
          problems.push(`${where}.reason vazio`);
        knownWalls(gate.outOfScopeWalls, `${where}.outOfScopeWalls`);
        for (const wall of gate.outOfScopeWalls ?? []) {
          if (blockerIds.has(wall) && !outWalls.has(wall)) {
            problems.push(
              `${where}: ${wall} nao e OUT_OF_SCOPE e nao pode justificar gate nao aplicavel`,
            );
          }
        }
        for (const [p0Id, gateId] of p0Gate) {
          if (gateId === id && scope.p0?.[p0Id]?.scope === "IN") {
            problems.push(
              `${where}: nao aplicavel, mas a P0 ${p0Id} desse gate esta IN`,
            );
          }
        }
      } else {
        problems.push(`${where}.applicable deve ser booleano`);
      }
      if (!nonEmptyString(gate.name)) problems.push(`${where}.name vazio`);
    }
    for (const [p0Id, gateId] of p0Gate) {
      if (!PROGRAM_GATE_IDS.includes(gateId)) {
        problems.push(`P0 ${p0Id} declara o gate desconhecido ${gateId}`);
      }
    }
  }

  // Sandbox: as 14 do perfil integral, cada uma fora ou provada em producao.
  if (
    exactKeys(
      scope.sandboxAdapters,
      FULL_CAPABILITY_REQUIRED_ADAPTERS,
      "escopo sandboxAdapters",
      problems,
    )
  ) {
    for (const [adapter, entry] of Object.entries(scope.sandboxAdapters)) {
      const where = `escopo sandboxAdapters.${adapter}`;
      if (!plainObject(entry)) {
        problems.push(`${where} deve ser um objeto`);
        continue;
      }
      if (entry.scope === "OUT") {
        exactKeys(entry, ["scope", "walls"], where, problems);
        knownWalls(entry.walls, `${where}.walls`);
        if ((entry.walls?.length ?? 0) === 0)
          problems.push(`${where}: OUT exige parede`);
      } else if (entry.scope === "PRODUCTION_PROOF") {
        exactKeys(entry, ["proofs", "reason", "scope"], where, problems);
        knownProofs(entry.proofs, `${where}.proofs`);
        if ((entry.proofs?.length ?? 0) === 0)
          problems.push(`${where}: PRODUCTION_PROOF exige prova`);
        if (!nonEmptyString(entry.reason))
          problems.push(`${where}.reason vazio`);
      } else if (entry.scope === "SANDBOX_REQUIRED") {
        exactKeys(entry, ["reason", "scope"], where, problems);
      } else {
        problems.push(
          `${where}.scope deve ser OUT, PRODUCTION_PROOF ou SANDBOX_REQUIRED`,
        );
      }
    }
  }

  if (!Array.isArray(scope.retainedVolumes)) {
    problems.push("escopo retainedVolumes deve ser uma lista");
  } else {
    scope.retainedVolumes.forEach((volume, index) => {
      const where = `escopo retainedVolumes[${index}]`;
      if (!exactKeys(volume, ["decision", "name", "volumeId"], where, problems))
        return;
      if (!UUID.test(String(volume.volumeId ?? "")))
        problems.push(`${where}.volumeId invalido`);
      if (
        !/^restaurant-os\/docs\/releases\/[^/]+\.md$/u.test(
          String(volume.decision ?? ""),
        )
      ) {
        problems.push(
          `${where}.decision deve apontar para a decisao versionada em docs/releases/*.md`,
        );
      }
    });
  }
  if (!Array.isArray(scope.residualRisks)) {
    problems.push("escopo residualRisks deve ser uma lista");
  } else {
    const ids = new Set();
    scope.residualRisks.forEach((risk, index) => {
      const where = `escopo residualRisks[${index}]`;
      if (!exactKeys(risk, ["id", "text"], where, problems)) return;
      if (!/^[A-Z0-9_]+$/u.test(String(risk.id ?? "")))
        problems.push(`${where}.id invalido`);
      if (!nonEmptyString(risk.text)) problems.push(`${where}.text vazio`);
      ids.add(risk.id);
    });
    for (const id of MANDATORY_RESIDUAL_RISKS) {
      if (!ids.has(id))
        problems.push(`escopo residualRisks deve declarar ${id}`);
    }
  }

  // Cobertura: toda prova citada por parede IN ou adaptador provado em
  // producao precisa ser exigida por algum gate aplicavel — senao a falta dela
  // nao deixaria nenhum gate inconclusivo.
  if (problems.length === 0) {
    const required = new Set(
      Object.values(gateRequirements(scope, programTruthSource)).flat(),
    );
    for (const id of proofIds) {
      if (!required.has(id))
        problems.push(`prova ${id} nao e exigida por nenhum gate aplicavel`);
    }
    for (const [id, wall] of Object.entries(scope.walls)) {
      for (const proof of wall.proofs ?? []) {
        if (!required.has(proof))
          problems.push(
            `parede ${id}: prova ${proof} fora dos gates aplicaveis`,
          );
      }
    }
    for (const [adapter, entry] of Object.entries(scope.sandboxAdapters)) {
      for (const proof of entry.proofs ?? []) {
        if (!required.has(proof))
          problems.push(
            `adaptador ${adapter}: prova ${proof} fora dos gates aplicaveis`,
          );
      }
    }
  }
  return problems;
}

/**
 * As provas exigidas por gate aplicavel: as das P0 IN daquele gate (o gate de
 * cada P0 vem do Program Truth, nao do escopo) mais as `extraProofs`.
 */
export function gateRequirements(scope, programTruthSource) {
  const result = {};
  for (const id of PROGRAM_GATE_IDS) {
    const gate = scope?.gates?.[id];
    if (gate?.applicable !== true) continue;
    const proofs = new Set(gate.extraProofs ?? []);
    for (const row of programTruthSource?.p0 ?? []) {
      if (row.gate !== id) continue;
      const entry = scope?.p0?.[row.id];
      if (entry?.scope !== "IN") continue;
      for (const proof of entry.proofs ?? []) proofs.add(proof);
    }
    result[id] = [...proofs].sort();
  }
  return result;
}

/** A classificacao de cada parede, na ordem do Program Truth. */
export function wallClassification(scope, programTruthSource) {
  return programTruthBlockers(programTruthSource).map((blocker) => {
    const wall = scope?.walls?.[blocker.id] ?? null;
    return {
      id: blocker.id,
      title: blocker.title,
      resolution: blocker.resolution,
      group: blocker.group,
      classification: wall?.classification ?? "NAO_CLASSIFICADA",
      reason: wall?.reason ?? null,
      proofs: wall?.proofs ?? [],
      promotion: wall?.promotion ?? [],
      enforcement: wall?.enforcement ?? [],
      ownerCheck: wall?.ownerCheck ?? null,
    };
  });
}

// ───────────────────────────────────────────────────── contexto e provas ──

/**
 * O que as provas precisam provar, tirado do manifesto e do inventario
 * vinculado — nunca do envelope da prova.
 */
export function proofContext({ manifest, inventory }) {
  return {
    productionSha: inventory?.expectedDeploymentSha ?? null,
    migrationHead: manifest?.schemaActual?.migrationHead ?? null,
    migrationCount: manifest?.schemaActual?.migrationCount ?? null,
    schemaFingerprint: manifest?.schemaActual?.schemaFingerprint ?? null,
    rollbackTargetSha: manifest?.migrationPolicy?.rollbackTargetSha ?? null,
    capturedAt: inventory?.capturedAt ?? null,
    currentDeploymentAt:
      inventory?.services?.api?.currentDeployment?.createdAt ?? null,
  };
}

export function proofEnvelopeProblems(envelope) {
  const problems = [];
  if (
    !exactKeys(
      envelope,
      [
        "head",
        "kind",
        "observedAt",
        "payload",
        "productionSha",
        "proofId",
        "proofKind",
        "recordedAt",
        "schemaVersion",
        "stage",
      ],
      "prova",
      problems,
    )
  ) {
    return problems;
  }
  if (envelope.schemaVersion !== GO_PROOF_SCHEMA_VERSION)
    problems.push("prova schemaVersion invalido");
  if (envelope.kind !== GO_PROOF_KIND)
    problems.push(`prova kind deve ser "${GO_PROOF_KIND}"`);
  if (!PROOF_KINDS.includes(envelope.proofKind))
    problems.push("prova proofKind desconhecido");
  if (!nonEmptyString(envelope.proofId)) problems.push("prova proofId vazio");
  if (!nonEmptyString(envelope.stage)) problems.push("prova stage vazio");
  if (!validIso(envelope.observedAt))
    problems.push("prova observedAt invalido");
  if (!validIso(envelope.recordedAt))
    problems.push("prova recordedAt invalido");
  if (
    validIso(envelope.observedAt) &&
    validIso(envelope.recordedAt) &&
    Date.parse(envelope.observedAt) >
      Date.parse(envelope.recordedAt) + 5 * 60_000
  ) {
    problems.push("prova observada depois de registrada");
  }
  if (!FULL_SHA.test(String(envelope.head ?? "")))
    problems.push("prova head deve ser SHA completo");
  if (!FULL_SHA.test(String(envelope.productionSha ?? ""))) {
    problems.push("prova productionSha deve ser SHA completo");
  }
  if (!plainObject(envelope.payload))
    problems.push("prova payload deve ser um objeto");
  return problems;
}

const sameSha = (value, expected) =>
  FULL_SHA.test(String(expected ?? "")) && value === expected;

/**
 * Validadores por tipo de prova. Recalculam o veredito a partir da leitura
 * crua guardada no envelope: um "PASS" escrito a mao sobre uma leitura que
 * reprova continua reprovando. (Nao torna impossivel forjar a leitura inteira;
 * por isso a promocao e assinada pelo dono — ver a decisao.)
 */
export const PROOF_VALIDATORS = Object.freeze({
  "api-identity"(payload, context) {
    const problems = [];
    if (payload.status !== 200) problems.push(`HTTP ${payload.status}`);
    if (!sameSha(payload.commit, context.productionSha)) {
      problems.push(
        `commit ${payload.commit} != producao ${context.productionSha}`,
      );
    }
    if (payload.migrationHead !== context.migrationHead) {
      problems.push(
        `migrationHead ${payload.migrationHead} != ${context.migrationHead}`,
      );
    }
    if (payload.schemaFingerprint !== context.schemaFingerprint) {
      problems.push(
        `schemaFingerprint ${payload.schemaFingerprint} != ${context.schemaFingerprint}`,
      );
    }
    return problems;
  },
  "migration-ledger"(payload, context) {
    const problems = [];
    if (Number(payload.aplicadas) !== context.migrationCount) {
      problems.push(
        `aplicadas ${payload.aplicadas} != ${context.migrationCount}`,
      );
    }
    if (payload.head !== context.migrationHead)
      problems.push(`head ${payload.head} != ${context.migrationHead}`);
    if (Number(payload.pendentes) !== 0)
      problems.push(`falhadas sem resolucao ${payload.pendentes}`);
    if (Number(payload.semAplicacao) !== 0)
      problems.push(`migrations sem aplicacao ${payload.semAplicacao}`);
    return problems;
  },
  fleet(payload, context) {
    const problems = [];
    if (payload.status !== 200) problems.push(`HTTP ${payload.status}`);
    if (payload.ok !== true) problems.push("frota ok != true");
    if (
      !Array.isArray(payload.capabilityDrift) ||
      payload.capabilityDrift.length > 0
    ) {
      problems.push("capabilityDrift nao vazio");
    }
    if (!Array.isArray(payload.problems) || payload.problems.length > 0) {
      problems.push("frota com problemas");
    }
    if (!Array.isArray(payload.members) || payload.members.length === 0) {
      problems.push("membros da frota ausentes na leitura");
    } else {
      for (const member of payload.members) {
        const label = String(member?.component ?? "?");
        // A frota compara por prefixo (um processo pode conhecer so o curto);
        // menos de 7 hex nao identifica commit nenhum.
        const commit = typeof member?.commit === "string" ? member.commit : "";
        if (
          !/^[0-9a-f]{7,40}$/u.test(commit) ||
          !FULL_SHA.test(String(context.productionSha ?? "")) ||
          !context.productionSha.startsWith(commit)
        ) {
          problems.push(`${label}: commit ${member?.commit} != producao`);
        }
        if (member?.tenantGuardMode !== "enforce") {
          problems.push(
            `${label}: TENANT_GUARD_MODE ${member?.tenantGuardMode}`,
          );
        }
      }
    }
    return problems;
  },
  "scope-production"(payload, context, scope) {
    return scopeProductionReadingProblems(scope, payload, context);
  },
  "release-smoke"(payload, context) {
    const problems = [];
    if (payload.gate !== "release-smoke")
      problems.push("nao e o relatorio do release:smoke");
    if (payload.environment !== "production")
      problems.push(`ambiente ${payload.environment}`);
    if (!sameSha(payload.expectedSha, context.productionSha)) {
      problems.push(`expectedSha ${payload.expectedSha} != producao`);
    }
    if (payload.result !== "PASS") problems.push(`resultado ${payload.result}`);
    for (const surface of ["api", "admin", "menu"]) {
      if (payload.smoke?.[surface]?.result !== "PASS") {
        problems.push(
          `superficie ${surface}: ${payload.smoke?.[surface]?.result ?? "ausente"}`,
        );
      }
    }
    return problems;
  },
  "synthetic-canary"(payload, context) {
    const problems = [];
    if (payload.status !== "VERIFIED_TWO_RECENT_NATURAL_JOURNEYS") {
      problems.push(`status ${payload.status}`);
    }
    const recent = Array.isArray(payload.observations)
      ? payload.observations.slice(-2)
      : [];
    if (
      recent.length !== 2 ||
      recent.some((row) => row?.status !== "HEALTHY")
    ) {
      problems.push("as duas ultimas jornadas naturais nao sao HEALTHY");
    }
    if (
      validIso(context.currentDeploymentAt) &&
      recent.some(
        (row) =>
          !(
            Date.parse(row?.observedAt ?? row?.timestamp) >
            Date.parse(context.currentDeploymentAt)
          ),
      )
    ) {
      problems.push("jornada anterior ao deployment atual da API");
    }
    return problems;
  },
  "watchdog-after-grace"(payload, context) {
    const problems = [];
    if (payload.outcome !== "HEALTHY_EXACT_RELEASE_STATES_READ_AFTER_GRACE") {
      problems.push(`outcome ${payload.outcome}`);
    }
    if (!sameSha(payload.release, context.productionSha)) {
      problems.push(`release ${payload.release} != producao`);
    }
    return problems;
  },
  "backups-three"(payload, context) {
    const problems = [];
    if (payload.status !== "VERIFIED_THREE_MANIFESTS_AND_HEAD_ONLY")
      problems.push(`status ${payload.status}`);
    const backups = Array.isArray(payload.backups) ? payload.backups : [];
    if (backups.length !== 3)
      problems.push(`${backups.length} backups, esperado 3`);
    const days = new Set();
    for (const backup of backups) {
      if (backup?.retentionClass !== "daily")
        problems.push(
          `backup ${backup?.backupId}: classe ${backup?.retentionClass}`,
        );
      if (backup?.migrationHead !== context.migrationHead) {
        problems.push(
          `backup ${backup?.backupId}: head ${backup?.migrationHead}`,
        );
      }
      if (Number(backup?.migrationCountDeclared) !== context.migrationCount) {
        problems.push(
          `backup ${backup?.backupId}: ${backup?.migrationCountDeclared} migrations`,
        );
      }
      days.add(String(backup?.backupStartedAt ?? "").slice(0, 10));
    }
    if (days.size !== 3)
      problems.push("os tres backups nao sao de tres dias distintos");
    const newest = Math.max(
      ...backups.map((backup) => Date.parse(backup?.backupFinishedAt)),
    );
    if (
      validIso(context.capturedAt) &&
      !(Date.parse(context.capturedAt) - newest <= 30 * HOUR_MS)
    ) {
      problems.push(
        "backup mais novo com mais de 30 h na captura do inventario",
      );
    }
    return problems;
  },
  "backup-verify"(payload, context) {
    const problems = [];
    if (payload.status !== "VERIFIED")
      problems.push(`status ${payload.status}`);
    if (payload.environment !== "production")
      problems.push(`ambiente ${payload.environment}`);
    if (payload.migration !== context.migrationHead)
      problems.push(`migration ${payload.migration}`);
    if (!(Number(payload.ageHours) <= 30))
      problems.push(`ageHours ${payload.ageHours}`);
    return problems;
  },
  restore(payload, context) {
    const problems = [];
    if (payload.status !== "VERIFIED")
      problems.push(`status ${payload.status}`);
    if (payload.environment !== "production")
      problems.push(`ambiente ${payload.environment}`);
    if (payload.migration !== context.migrationHead)
      problems.push(`migration ${payload.migration}`);
    for (const field of [
      "migrationsMatch",
      "sentinelsMatch",
      "financialFingerprintMatch",
    ]) {
      if (payload[field] !== true) problems.push(`${field} ${payload[field]}`);
    }
    if (!(Number(payload.rtoSeconds) > 0)) problems.push("rtoSeconds ausente");
    if (!(Number(payload.rpoHours) >= 0)) problems.push("rpoHours ausente");
    return problems;
  },
  "rollback-rehearsal"(payload, context) {
    const problems = [];
    const legs = Array.isArray(payload.legs) ? payload.legs : [];
    const ida = legs.find((leg) => leg?.direction === "ida");
    const volta = legs.find((leg) => leg?.direction === "volta");
    if (legs.length !== 2 || !ida || !volta) {
      return ["o ensaio precisa de exatamente duas pernas: ida e volta"];
    }
    if (!sameSha(ida.target, context.rollbackTargetSha)) {
      problems.push(
        `ida para ${ida.target}, alvo de rollback do manifesto ${context.rollbackTargetSha}`,
      );
    }
    if (!sameSha(volta.target, context.productionSha)) {
      problems.push(
        `volta para ${volta.target}, producao ${context.productionSha}`,
      );
    }
    for (const leg of [ida, volta]) {
      if (!validIso(leg.startedAt) || !validIso(leg.finishedAt)) {
        problems.push(`${leg.direction}: horarios invalidos`);
        continue;
      }
      const rto =
        (Date.parse(leg.finishedAt) - Date.parse(leg.startedAt)) / 1000;
      if (!(rto > 0) || Math.abs(rto - Number(leg.rtoSeconds)) > 1) {
        problems.push(`${leg.direction}: rtoSeconds nao bate com os horarios`);
      }
      if (leg.observedCommit !== leg.target)
        problems.push(`${leg.direction}: API serviu ${leg.observedCommit}`);
      if (
        leg.smoke?.result !== "PASS" ||
        leg.smoke?.expectedSha !== leg.target
      ) {
        problems.push(
          `${leg.direction}: smoke ${leg.smoke?.result ?? "ausente"}`,
        );
      }
    }
    if (
      validIso(ida.finishedAt) &&
      validIso(volta.startedAt) &&
      Date.parse(volta.startedAt) < Date.parse(ida.finishedAt)
    ) {
      problems.push("a volta comecou antes de a ida terminar");
    }
    if (
      validIso(volta.finishedAt) &&
      validIso(context.capturedAt) &&
      Date.parse(volta.finishedAt) > Date.parse(context.capturedAt)
    ) {
      problems.push(
        "o inventario precisa ser capturado DEPOIS do ensaio (a volta muda o deployment atual)",
      );
    }
    return problems;
  },
  "refund-disposition-closed"(payload) {
    const problems = [];
    const resumo = payload.resumo;
    if (!plainObject(resumo)) return ["resumo da leitura ausente"];
    if (resumo.total !== 0)
      problems.push(`${resumo.total} estorno(s) ainda em DEAD_LETTER`);
    if ((resumo.exigemDecisao?.length ?? 0) > 0)
      problems.push("estornos que exigem decisao");
    return problems;
  },
  "pix-refund-confirmed"(payload) {
    const accepted = [
      "CONFIRMED_REFUNDED_ONCE",
      "PSP_REFUNDED_RECORDED_OUTSIDE_INTENT",
    ];
    return accepted.includes(payload.verdict)
      ? []
      : [`veredito ${payload.verdict}`];
  },
  "super-admin-safe"(payload) {
    const problems = [];
    if (payload.veredito !== "SEGURO")
      problems.push(`veredito ${payload.veredito}`);
    const contas = Array.isArray(payload.contas) ? payload.contas : [];
    if (contas.length === 0) problems.push("nenhuma conta de super-admin lida");
    for (const conta of contas) {
      if ((conta?.problemas?.length ?? 1) > 0)
        problems.push(`${conta?.email}: ${JSON.stringify(conta?.problemas)}`);
    }
    return problems;
  },
  "settlement-d1-preview"(payload) {
    const previa = payload.previa;
    if (!plainObject(previa)) return ["previa ausente"];
    const problems = [];
    if (previa.accepted !== true)
      problems.push(`arquivo recusado: ${previa.code ?? "?"}`);
    if (previa.balanceConsistent !== true)
      problems.push("saldo inicial + movimento != saldo final");
    return problems;
  },
});

/**
 * A leitura de producao contra o escopo: capacidades resolvidas na API, frota
 * sem divergencia, flags por conta, grants e variaveis dos cinco servicos.
 */
export function scopeProductionReadingProblems(scope, payload, context = {}) {
  const problems = [];
  if (!plainObject(payload)) return ["leitura ausente"];
  const version = payload.version;
  if (version?.status !== 200)
    problems.push(`/health/version HTTP ${version?.status}`);
  if (
    context.productionSha &&
    !sameSha(version?.commit, context.productionSha)
  ) {
    problems.push(`/health/version commit ${version?.commit} != producao`);
  }
  const flags = version?.featureFlags;
  if (!plainObject(flags)) {
    problems.push("featureFlags ausentes na leitura");
  } else {
    for (const [key, entry] of Object.entries(scope?.capabilities ?? {})) {
      if (!Object.hasOwn(flags, key)) {
        problems.push(`${key} ausente das featureFlags`);
      } else if (!entry.resolved.includes(flags[key])) {
        problems.push(
          `${key} resolve ${JSON.stringify(flags[key])} em producao; o escopo ${scope.scopeId} aceita ${JSON.stringify(entry.resolved)} (${entry.scope})`,
        );
      }
    }
  }
  const drift = payload.fleet?.capabilityDrift;
  if (payload.fleet?.status !== 200)
    problems.push(`/health/fleet HTTP ${payload.fleet?.status}`);
  if (!Array.isArray(drift) || drift.length > 0)
    problems.push("frota com capabilityDrift");
  for (const [flag, rule] of Object.entries(scope?.tenantFlags ?? {})) {
    const count = payload.tenantFlags?.[flag];
    if (!Number.isInteger(count)) {
      problems.push(`flag por conta ${flag} nao lida`);
    } else if (count > rule.maxTenantsEnabled) {
      problems.push(
        `${count} conta(s) com ${flag} ligada; o escopo aceita ${rule.maxTenantsEnabled}`,
      );
    }
  }
  for (const [model, rule] of Object.entries(scope?.productionGrants ?? {})) {
    const count = payload.productionGrants?.[model];
    if (!Number.isInteger(count)) {
      problems.push(`grants ${model} nao lidos`);
    } else if (count > rule.maxActive) {
      problems.push(
        `${count} grant(s) ativo(s) em ${model}; o escopo aceita ${rule.maxActive}`,
      );
    }
  }
  const environment = payload.environment;
  for (const service of scope?.environmentFlags?.services ?? []) {
    const values = environment?.[service];
    if (!plainObject(values)) {
      problems.push(`variaveis de ${service} nao lidas`);
      continue;
    }
    for (const [flag, rule] of Object.entries(scope.environmentFlags.flags)) {
      const value = Object.hasOwn(values, flag) ? values[flag] : undefined;
      if (value === undefined) {
        problems.push(
          `${service}: ${flag} nao lida (grave null quando a variavel nao existe)`,
        );
      } else if (!rule.allowed.includes(value)) {
        problems.push(
          `${service}: ${flag}=${JSON.stringify(value)} fora do escopo`,
        );
      }
    }
  }
  return problems;
}

function proofWindowProblems(proof, envelope, context) {
  const problems = [];
  const observed = Date.parse(envelope.observedAt);
  const hours = proof.window.maxHoursFromCapture;
  if (hours !== null) {
    if (!validIso(context.capturedAt)) {
      problems.push("sem captura de inventario para medir o frescor");
    } else if (
      Math.abs(Date.parse(context.capturedAt) - observed) >
      hours * HOUR_MS
    ) {
      problems.push(
        `observada a mais de ${hours} h da captura do inventario (${context.capturedAt})`,
      );
    }
  }
  if (proof.window.afterCurrentDeployment) {
    if (!validIso(context.currentDeploymentAt)) {
      problems.push("deployment atual da API desconhecido no inventario");
    } else if (!(observed > Date.parse(context.currentDeploymentAt))) {
      problems.push("observada antes do deployment atual da API");
    }
  }
  return problems;
}

/**
 * Avalia cada prova do catalogo com os envelopes versionados. `entries` sao
 * os arquivos de `docs/releases/evidence/go-w1/` ({path, bytes}). Para cada
 * prova vale o envelope VALIDO mais recente; sem nenhum, a prova sai AUSENTE
 * (nenhum arquivo) ou INVALIDA (arquivos, nenhum valido).
 */
export function evaluateProofs({ scope, entries = [], context }) {
  const directoryProblems = [];
  const byProof = new Map();
  for (const entry of entries) {
    const relative = String(entry.path ?? "").startsWith(GO_PROOF_PREFIX)
      ? entry.path.slice(GO_PROOF_PREFIX.length)
      : null;
    const match = relative ? relative.match(GO_PROOF_FILE_PATTERN) : null;
    if (!match || !Object.hasOwn(scope?.proofs ?? {}, match[1])) {
      directoryProblems.push(
        `arquivo fora do padrao em ${GO_PROOF_DIR}: ${entry.path}`,
      );
      continue;
    }
    if (entry.mode !== undefined && entry.mode !== "100644") {
      directoryProblems.push(`${entry.path}: modo ${entry.mode}`);
      continue;
    }
    const list = byProof.get(match[1]) ?? [];
    list.push({ ...entry, stamp: match[2] });
    byProof.set(match[1], list);
  }
  const results = [];
  for (const [id, proof] of Object.entries(scope?.proofs ?? {})) {
    const files = byProof.get(id) ?? [];
    const evaluated = files.map((file) => {
      let envelope = null;
      const problems = [];
      try {
        envelope = parseStrictJson(Buffer.from(file.bytes).toString("utf8"));
      } catch (error) {
        problems.push(`JSON invalido: ${error.message}`);
      }
      if (envelope) {
        problems.push(...proofEnvelopeProblems(envelope));
        if (problems.length === 0) {
          if (envelope.proofId !== id)
            problems.push(`proofId ${envelope.proofId} != ${id}`);
          if (envelope.proofKind !== proof.kind)
            problems.push(`proofKind ${envelope.proofKind} != ${proof.kind}`);
          if (!sameSha(envelope.productionSha, context.productionSha)) {
            problems.push(
              `envelope de producao ${envelope.productionSha}, inventario ${context.productionSha}`,
            );
          }
          const stamp = envelope.recordedAt
            .replace(/[-:]/gu, "")
            .replace(/\.\d+Z$/u, "Z");
          if (stamp !== file.stamp)
            problems.push(`nome do arquivo ${file.stamp} != recordedAt`);
          problems.push(...proofWindowProblems(proof, envelope, context));
          problems.push(
            ...PROOF_VALIDATORS[proof.kind](envelope.payload, context, scope),
          );
        }
      }
      return {
        path: file.path,
        sha256: sha256Hex(Buffer.from(file.bytes)),
        observedAt: envelope?.observedAt ?? null,
        problems,
      };
    });
    const valid = evaluated
      .filter((item) => item.problems.length === 0)
      .sort((a, b) => Date.parse(b.observedAt) - Date.parse(a.observedAt));
    const latest = [...evaluated].sort((a, b) =>
      b.path.localeCompare(a.path),
    )[0];
    results.push(
      valid[0]
        ? { id, kind: proof.kind, status: "PASS", ...valid[0] }
        : {
            id,
            kind: proof.kind,
            status: files.length === 0 ? "AUSENTE" : "INVALIDA",
            path: latest?.path ?? null,
            sha256: latest?.sha256 ?? null,
            observedAt: latest?.observedAt ?? null,
            problems: latest?.problems ?? [],
          },
    );
  }
  return { proofs: results, directoryProblems };
}

/**
 * G-1 a G6 sobre o escopo: gate aplicavel com toda prova exigida PASS sai
 * PASS; com qualquer prova AUSENTE/INVALIDA, INCONCLUSIVE; gate cujas P0 e
 * paredes estao todas fora do escopo sai NAO_APLICAVEL_<escopo>. Um problema
 * no diretorio de provas deixa todo gate aplicavel inconclusivo (falha
 * fechada: arquivo estranho ao lado das provas nao e ignorado).
 */
export function evaluateProgramGates({
  scope,
  programTruthSource,
  proofEvaluation,
}) {
  const requirements = gateRequirements(scope, programTruthSource);
  const status = new Map(
    (proofEvaluation?.proofs ?? []).map((proof) => [proof.id, proof]),
  );
  const directoryBroken = (proofEvaluation?.directoryProblems?.length ?? 0) > 0;
  const gates = PROGRAM_GATE_IDS.map((id) => {
    const gate = scope?.gates?.[id];
    if (gate?.applicable !== true) {
      return {
        id,
        name: gate?.name ?? null,
        applicable: false,
        status: `NAO_APLICAVEL_${scope?.scopeId ?? "ESCOPO"}`,
        requirements: [],
        missing: [],
        outOfScopeWalls: gate?.outOfScopeWalls ?? [],
      };
    }
    const required = requirements[id] ?? [];
    const missing = required.filter(
      (proof) => status.get(proof)?.status !== "PASS",
    );
    return {
      id,
      name: gate.name,
      applicable: true,
      status:
        missing.length === 0 && !directoryBroken ? "PASS" : "INCONCLUSIVE",
      requirements: required,
      missing,
      outOfScopeWalls: [],
    };
  });
  return {
    gates,
    inconclusive: gates.some((gate) => gate.status === "INCONCLUSIVE"),
    directoryProblems: proofEvaluation?.directoryProblems ?? [],
  };
}

// ─────────────────────────────────────────── autoridade do Program Truth ──

/**
 * A autoridade do Program Truth no lugar do "control plane v4 externo" que
 * nunca existiu: o source versionado declara REPO_VERSIONED_OWNER_SIGNED,
 * aponta para a decisao do dono e para ESTE escopo, e os dois existem na
 * arvore. Sem isso, `PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING` continua.
 */
export function programTruthAuthorityProblems({
  programTruthSource,
  scopePath,
  exists,
}) {
  const authority = programTruthSource?.controlPlane?.authority;
  const problems = [];
  if (!plainObject(authority))
    return ["controlPlane.authority ausente no source do Program Truth"];
  if (authority.kind !== REPO_AUTHORITY_KIND) {
    problems.push(
      `controlPlane.authority.kind deve ser ${REPO_AUTHORITY_KIND}`,
    );
  }
  if (authority.scope !== scopePath) {
    problems.push(
      `controlPlane.authority.scope ${authority.scope} != ${scopePath}`,
    );
  }
  for (const key of ["decision", "scope"]) {
    if (!nonEmptyString(authority[key])) {
      problems.push(`controlPlane.authority.${key} vazio`);
    } else if (typeof exists === "function" && !exists(authority[key])) {
      problems.push(
        `controlPlane.authority.${key} ${authority[key]} nao existe na arvore`,
      );
    }
  }
  return problems;
}

// ──────────────────────────────────────────── inventario e implantacao ──

/** `/restaurant-os/apps/menu/**` -> `restaurant-os/apps/menu` (pathspec git). */
export function watchPatternPathspecs(patterns) {
  return (Array.isArray(patterns) ? patterns : [])
    .map((pattern) =>
      String(pattern)
        .replace(/^\/+/u, "")
        .replace(/\/\*\*$/u, "")
        .trim(),
    )
    .filter(Boolean);
}

/**
 * O artefato que um servico roda (construido em `fromSha`) tem as MESMAS
 * entradas que `toSha` construiria? Prova mecanica: `fromSha` e ancestral de
 * `toSha` e `git diff fromSha toSha -- <watchPatterns>` e vazio. E a mesma
 * regra da Railway (um push que nao toca os padroes nao reconstroi o servico)
 * e da sonda de SHA publicado; aqui ela substitui a DECLARACAO de "inputs
 * iguais" que o Program Truth recusava como prova.
 */
export async function deployedInputsMatch({ git, service, fromSha, toSha }) {
  const definition = RAILWAY_RELEASE_SERVICE_DEFINITIONS[service];
  if (!definition)
    return { match: false, reason: `servico desconhecido ${service}` };
  if (
    !FULL_SHA.test(String(fromSha ?? "")) ||
    !FULL_SHA.test(String(toSha ?? ""))
  ) {
    return { match: false, reason: "SHA invalido" };
  }
  if (fromSha === toSha) return { match: true, reason: "mesmo commit" };
  if ((await git.exitCode(["cat-file", "-e", `${fromSha}^{commit}`])) !== 0) {
    return { match: false, reason: `${fromSha} ausente do clone` };
  }
  if (
    (await git.exitCode(["merge-base", "--is-ancestor", fromSha, toSha])) !== 0
  ) {
    return {
      match: false,
      reason: `${fromSha.slice(0, 8)} nao e ancestral de ${toSha.slice(0, 8)}`,
    };
  }
  let manifest;
  try {
    manifest = JSON.parse(
      await git(["show", `${toSha}:restaurant-os/${definition.manifestPath}`]),
    );
  } catch {
    return {
      match: false,
      reason: `manifesto ${definition.manifestPath} ilegivel em ${toSha.slice(0, 8)}`,
    };
  }
  const pathspecs = watchPatternPathspecs(manifest?.build?.watchPatterns);
  if (pathspecs.length === 0) {
    return {
      match: false,
      reason: `${service} sem watchPatterns: nao ha como provar igualdade`,
    };
  }
  const changed = (
    await git(["diff", "--name-only", fromSha, toSha, "--", ...pathspecs])
  ).trim();
  return changed
    ? {
        match: false,
        reason: `entradas de ${service} mudaram: ${changed.split("\n").slice(0, 5).join(", ")}`,
      }
    : {
        match: true,
        reason: `entradas de ${service} identicas entre ${fromSha.slice(0, 8)} e ${toSha.slice(0, 8)}`,
      };
}

/**
 * Cada finding do inventario PARCIAL, explicado ou nao. So duas classes tem
 * explicacao, e as duas sao conferidas, nao declaradas:
 *   - DEPLOYMENT_SHA_DIVERGES: o servico roda um commit cujas entradas sao
 *     identicas as do SHA esperado (`deployedInputsMatch`);
 *   - VOLUME_RETAINED_WITHOUT_OWNER: o volume esta em `retainedVolumes` do
 *     escopo com a decisao do dono versionada na arvore.
 * Qualquer outro finding (rollback nao provado, deployment nao reimplantavel,
 * variavel faltando...) fica sem explicacao e mantem o bloqueio.
 */
export async function explainInventoryFindings({
  inventory,
  scope,
  git,
  exists,
}) {
  const findings = Array.isArray(inventory?.findings) ? inventory.findings : [];
  const explained = [];
  for (const finding of findings) {
    let result = { explained: false, reason: "sem explicacao mecanica" };
    if (finding?.code === "DEPLOYMENT_SHA_DIVERGES" && git) {
      const proof = await deployedInputsMatch({
        git,
        service: finding.service,
        fromSha: finding.detail?.actualSha,
        toSha: finding.detail?.expectedSha,
      });
      result = { explained: proof.match, reason: proof.reason };
    } else if (finding?.code === "VOLUME_RETAINED_WITHOUT_OWNER") {
      const volume = (scope?.retainedVolumes ?? []).find(
        (item) => item.volumeId === finding.detail?.volumeId,
      );
      if (!volume) {
        result = {
          explained: false,
          reason: "volume sem decisao do dono no escopo",
        };
      } else if (typeof exists === "function" && !exists(volume.decision)) {
        result = {
          explained: false,
          reason: `decisao ${volume.decision} ausente da arvore`,
        };
      } else {
        result = {
          explained: true,
          reason: `mantido por decisao do dono (${volume.decision})`,
        };
      }
    }
    explained.push({
      code: finding?.code ?? null,
      service: finding?.service ?? null,
      ...result,
    });
  }
  return explained;
}

// ─────────────────────────────────────────────────── leitura da arvore ──

async function treeHas(git, sha, path) {
  return (await git.exitCode(["cat-file", "-e", `${sha}:${path}`])) === 0;
}

/**
 * Monta, a partir da ARVORE do candidato, tudo o que a derivacao com escopo
 * precisa. Sem o arquivo de escopo no commit, devolve null: a derivacao volta
 * a regra antiga (os dois bloqueios fixos), que e a direcao segura.
 */
export async function loadScopeContextFromTree({
  git,
  candidateSha,
  manifest,
  inventory,
}) {
  if (!(await treeHas(git, candidateSha, RELEASE_SCOPE_REPO_PATH))) return null;
  const read = async (path) =>
    Buffer.from(await git.bytes(["show", `${candidateSha}:${path}`]));
  const problems = [];
  let scope = null;
  let programTruthSource = null;
  try {
    scope = parseStrictJson(
      (await read(RELEASE_SCOPE_REPO_PATH)).toString("utf8"),
    );
  } catch (error) {
    problems.push(`escopo ilegivel: ${error.message}`);
  }
  try {
    programTruthSource = parseStrictJson(
      (await read(PROGRAM_TRUTH_SOURCE_REPO_PATH)).toString("utf8"),
    );
  } catch (error) {
    problems.push(`source do Program Truth ilegivel: ${error.message}`);
  }
  const wallSources = [];
  for (const path of WALL_SOURCE_REPO_PATHS) {
    wallSources.push((await read(path)).toString("utf8"));
  }
  const listed = (
    await git([
      "ls-tree",
      "-r",
      "--full-tree",
      candidateSha,
      "--",
      GO_PROOF_DIR,
    ])
  )
    .split("\n")
    .filter(Boolean);
  const pathsInTree = new Set();
  const existsCache = new Map();
  const existsSync = (path) => existsCache.get(path) ?? pathsInTree.has(path);
  if (scope) {
    problems.push(
      ...releaseScopeProblems(scope, { programTruthSource, wallSources }),
    );
    const referenced = [
      scope?.decision?.path,
      programTruthSource?.controlPlane?.authority?.decision,
      programTruthSource?.controlPlane?.authority?.scope,
      ...(scope?.retainedVolumes ?? []).map((volume) => volume.decision),
    ].filter((path) => typeof path === "string");
    for (const path of referenced) {
      existsCache.set(path, await treeHas(git, candidateSha, path));
    }
    if (scope?.decision?.path && !existsCache.get(scope.decision.path)) {
      problems.push(
        `decisao do escopo ${scope.decision.path} ausente da arvore`,
      );
    }
  }
  if (problems.length > 0) {
    return {
      scope,
      scopePath: RELEASE_SCOPE_REPO_PATH,
      problems,
      gateEvaluation: null,
      proofEvaluation: null,
      authorityProblems: [],
      inventoryFindings: [],
      wallClassification: [],
    };
  }
  const entries = [];
  for (const line of listed) {
    const [meta, path] = line.split("\t");
    const [mode] = meta.split(" ");
    pathsInTree.add(path);
    entries.push({ path, mode, bytes: await read(path) });
  }
  const context = proofContext({ manifest, inventory });
  const proofEvaluation = evaluateProofs({ scope, entries, context });
  const gateEvaluation = evaluateProgramGates({
    scope,
    programTruthSource,
    proofEvaluation,
  });
  return {
    scope,
    scopePath: RELEASE_SCOPE_REPO_PATH,
    problems,
    context,
    proofEvaluation,
    gateEvaluation,
    authorityProblems: programTruthAuthorityProblems({
      programTruthSource,
      scopePath: RELEASE_SCOPE_REPO_PATH,
      exists: existsSync,
    }),
    inventoryFindings: await explainInventoryFindings({
      inventory,
      scope,
      git,
      exists: existsSync,
    }),
    wallClassification: wallClassification(scope, programTruthSource),
  };
}

/**
 * O resumo legivel do contexto para evidencia e para o terminal: o que falta
 * por gate, quais findings ficaram sem explicacao.
 */
export function describeScopeContext(scopeContext) {
  if (!scopeContext)
    return ["escopo de release ausente: derivacao antiga (bloqueios fixos)"];
  if (scopeContext.problems.length > 0) {
    return [
      "escopo de release invalido:",
      ...scopeContext.problems.map((problem) => `  ${problem}`),
    ];
  }
  const lines = [];
  for (const gate of scopeContext.gateEvaluation.gates) {
    lines.push(
      `${gate.id.padEnd(4)} ${gate.status}${gate.missing.length ? ` — falta: ${gate.missing.join(", ")}` : ""}`,
    );
  }
  for (const problem of scopeContext.gateEvaluation.directoryProblems) {
    lines.push(`provas: ${problem}`);
  }
  for (const proof of scopeContext.proofEvaluation.proofs) {
    if (proof.status !== "PASS") {
      lines.push(
        `prova ${proof.id}: ${proof.status}${proof.problems.length ? ` (${proof.problems.join("; ")})` : ""}`,
      );
    }
  }
  for (const problem of scopeContext.authorityProblems)
    lines.push(`autoridade: ${problem}`);
  for (const finding of scopeContext.inventoryFindings) {
    if (!finding.explained)
      lines.push(
        `inventario: ${finding.code} ${finding.service} sem explicacao (${finding.reason})`,
      );
  }
  return lines;
}

/** Resumo serializavel do contexto, para a evidencia do preflight/verify. */
export function summarizeScopeContext(scopeContext) {
  if (!scopeContext) return null;
  return {
    path: scopeContext.scopePath,
    scopeId: scopeContext.scope?.scopeId ?? null,
    valid: scopeContext.problems.length === 0,
    problems: scopeContext.problems.slice(0, 50),
    gates: (scopeContext.gateEvaluation?.gates ?? []).map((gate) => ({
      id: gate.id,
      status: gate.status,
      missing: gate.missing,
    })),
    proofs: (scopeContext.proofEvaluation?.proofs ?? []).map((proof) => ({
      id: proof.id,
      status: proof.status,
      path: proof.path,
    })),
    authorityProblems: scopeContext.authorityProblems ?? [],
    unexplainedInventoryFindings: (scopeContext.inventoryFindings ?? [])
      .filter((finding) => !finding.explained)
      .map((finding) => `${finding.code}:${finding.service}`),
  };
}
