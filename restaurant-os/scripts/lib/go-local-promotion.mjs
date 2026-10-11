/**
 * PROMOCAO GO LOCAL — a mesma avaliacao para quem PROMOVE e para quem CONFERE.
 *
 * `pnpm release:promote` (scripts/release-promote.mjs) roda esta avaliacao no
 * HEAD e, so se NADA reprovar, escreve o recibo canonico para o dono assinar.
 * `pnpm release:verify-go <sha>` (scripts/release-verify-go.mjs) roda a MESMA
 * avaliacao sobre a arvore que carrega o recibo, com o relogio parado no
 * instante da promocao, e exige que o recibo diga exatamente o que a
 * avaliacao recalcula — alem da assinatura do dono. Uma funcao, dois modos:
 * nao existem dois criterios de GO.
 *
 * O QUE E EXIGIDO, no mesmo sujeito GO do candidato (arvore sem os diretorios
 * de atestacao e de recibo):
 *   1. manifesto versionado valido contra inventario autenticado vinculado,
 *      convergencia do alvo de rollback e escopo (a fase
 *      `versioned-candidate-manifest`), com ZERO bloqueios e
 *      `PENDING_FINAL_GATES`;
 *   2. escopo carregado, todos os gates aplicaveis PASS, autoridade do Program
 *      Truth no repositorio, findings do inventario explicados;
 *   3. inventario capturado ha no maximo 24 h na hora da promocao;
 *   4. Program Truth PASS (`check-program-truth.mjs`);
 *   5. atestacao PASS do gate local (`verifyCommit`);
 *   6. `security:local --todas` com as quatro faixas PASS e CodeQL
 *      `SEM_EQUIVALENTE_LOCAL` (risco aceito, nunca PASS);
 *   7. `release:preflight` e `release:verify` PASS;
 *   8. `check:menu:browser` com os tres perfis condicionais da loja W1;
 *   9. o que cada servico roda tem as mesmas entradas que o candidato;
 *  10. ao menos uma chave do dono em `go-local-allowed-signers`.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

import {
  createGitRunner as createSyncGitRunner,
  verifyCommit,
} from "./gate-attestation.mjs";
import {
  createGitRunner as createAsyncGitRunner,
  verifyVersionedCandidateManifest,
  CANDIDATE_MANIFEST_REPO_PATH,
  RAILWAY_INVENTORY_REPO_PATH,
} from "./release-runner.mjs";
import {
  MANDATORY_RESIDUAL_RISKS,
  RELEASE_SCOPE_REPO_PATH,
  deployedInputsMatch,
  loadScopeContextFromTree,
} from "./release-scope.mjs";
import { RAILWAY_RELEASE_SERVICES } from "./railway-inventory.mjs";
import {
  ALLOWED_SIGNERS_PATH,
  GO_DECISION_PATH,
  GO_RECEIPT_DIR,
  GO_RECEIPT_KIND,
  GO_RECEIPT_SCHEMA_VERSION,
  GO_SIGNATURE_NAMESPACE,
  canonicalJson,
  computeGoSubject,
  goDirectoryProblems,
  parseAllowedSigners,
  sha256Hex,
} from "./go-local-receipt.mjs";
import { parseStrictJson } from "./strict-json.mjs";

export const INVENTORY_MAX_AGE_AT_PROMOTION_HOURS = 24;
const FULL_SHA = /^[0-9a-f]{40}$/u;
const PROGRAM_TRUTH_DOCS = Object.freeze([
  "restaurant-os/docs/program/current-state.md",
  "restaurant-os/docs/program/README.md",
  "restaurant-os/docs/program/blockers.md",
]);
const BROWSER_PROFILES = Object.freeze([
  "conditionalDelivery",
  "conditionalOnlinePayment",
  "publicLink",
]);
const SECURITY_LANES = Object.freeze([
  "programTruth",
  "semgrep",
  "dependencyAudit",
  "secretScan",
]);

// ────────────────────────────────────────── validadores de execucao local ──

export function preflightEvidenceProblems(doc) {
  const problems = [];
  if (doc?.gate !== "REL-00-preflight")
    problems.push("nao e evidencia do release:preflight");
  if (doc?.result !== "PASS")
    problems.push(`preflight ${doc?.result} (fase ${doc?.failedPhase})`);
  if ((doc?.promotion?.blockerCodes ?? ["?"]).length > 0) {
    problems.push(
      `preflight com bloqueios ${JSON.stringify(doc?.promotion?.blockerCodes)}`,
    );
  }
  if (doc?.promotion?.decision !== "PENDING_FINAL_GATES") {
    problems.push(`preflight com decision ${doc?.promotion?.decision}`);
  }
  return problems;
}

export function verifyEvidenceProblems(doc) {
  const problems = [];
  if (doc?.gate !== "REL-00-candidate-verification")
    problems.push("nao e evidencia do release:verify");
  if (doc?.result !== "PASS")
    problems.push(`verify ${doc?.result} (fase ${doc?.failedPhase})`);
  const phases = Array.isArray(doc?.phases) ? doc.phases : [];
  if (phases.length === 0 || phases.some((phase) => phase?.status !== "PASS")) {
    problems.push("verify com fase que nao passou");
  }
  if ((doc?.promotion?.blockerCodes ?? ["?"]).length > 0) {
    problems.push(
      `verify com bloqueios ${JSON.stringify(doc?.promotion?.blockerCodes)}`,
    );
  }
  return problems;
}

/** CodeQL entra como risco aceito: SEM_EQUIVALENTE_LOCAL, nunca PASS. */
export function securityEvidenceProblems(doc) {
  const problems = [];
  for (const lane of SECURITY_LANES) {
    const entry = doc?.lanes?.[lane];
    if (entry?.required !== true || entry?.status !== "PASS") {
      problems.push(
        `faixa ${lane}: ${entry?.status ?? "ausente"} (rode security:local -- --todas)`,
      );
    }
  }
  if (doc?.lanes?.codeql?.status !== "SEM_EQUIVALENTE_LOCAL") {
    problems.push("faixa codeql deve sair SEM_EQUIVALENTE_LOCAL");
  }
  return problems;
}

export function browserEvidenceProblems(doc) {
  const problems = [];
  if (doc?.gate !== "menu-browser-quality")
    problems.push("nao e relatorio do check:menu:browser");
  if (doc?.status !== "passed") problems.push(`navegador ${doc?.status}`);
  return problems;
}

export function browserProfilesCovered(docs) {
  const covered = new Set();
  for (const doc of docs) {
    for (const profile of BROWSER_PROFILES) {
      if (doc?.capabilityProfiles?.[profile]?.status === "requested")
        covered.add(profile);
    }
  }
  return BROWSER_PROFILES.filter((profile) => !covered.has(profile));
}

const runShaOf = {
  preflight: (doc) => doc?.candidate?.sha,
  verify: (doc) => doc?.candidate?.sha,
  security: (doc) => doc?.head,
  browser: (doc) => doc?.sourceSha,
};
const runValidators = {
  preflight: preflightEvidenceProblems,
  verify: verifyEvidenceProblems,
  security: securityEvidenceProblems,
  browser: browserEvidenceProblems,
};
const runTimeOf = (doc) =>
  Date.parse(doc?.finishedAt ?? doc?.startedAt ?? doc?.log?.finishedAt ?? 0) ||
  0;

/** Arquivos de execucao local candidatos, por tipo, em `artifacts/`. */
export function collectLocalRunFiles(projectRoot) {
  const files = { preflight: [], verify: [], security: [], browser: [] };
  const releaseDir = join(projectRoot, "artifacts", "release");
  if (existsSync(releaseDir)) {
    for (const sha of readdirSync(releaseDir).filter((name) =>
      FULL_SHA.test(name),
    )) {
      const pre = join(releaseDir, sha, "preflight-evidence.json");
      const ver = join(releaseDir, sha, "evidence.json");
      if (existsSync(pre)) files.preflight.push(pre);
      if (existsSync(ver)) files.verify.push(ver);
    }
  }
  const securityDir = join(projectRoot, "artifacts", "security-local");
  if (existsSync(securityDir)) {
    for (const sha of readdirSync(securityDir).filter((name) =>
      FULL_SHA.test(name),
    )) {
      for (const name of readdirSync(join(securityDir, sha)).filter((item) =>
        item.endsWith(".json"),
      )) {
        files.security.push(join(securityDir, sha, name));
      }
    }
  }
  const browserDir = join(projectRoot, "artifacts", "menu-browser-quality");
  if (existsSync(browserDir)) {
    for (const name of readdirSync(browserDir).filter((item) =>
      item.endsWith(".json"),
    )) {
      files.browser.push(join(browserDir, name));
    }
  }
  return files;
}

/**
 * Escolhe, por tipo, a execucao valida mais recente cujo commit tem o MESMO
 * sujeito GO do candidato. `sources` e { tipo: [{ path, bytes }] }.
 */
export function selectRunEvidence({ sources, subjectDigest, subjectOf }) {
  const problems = [];
  const selected = {};
  for (const kind of ["preflight", "verify", "security", "browser"]) {
    const valid = [];
    const rejected = [];
    for (const file of sources[kind] ?? []) {
      let doc;
      try {
        doc = parseStrictJson(Buffer.from(file.bytes).toString("utf8"));
      } catch {
        rejected.push(`${file.path}: JSON invalido`);
        continue;
      }
      const sha = runShaOf[kind](doc);
      let sameSubject = false;
      try {
        sameSubject =
          FULL_SHA.test(String(sha ?? "")) && subjectOf(sha) === subjectDigest;
      } catch {
        sameSubject = false;
      }
      if (!sameSubject) continue;
      const fileProblems = runValidators[kind](doc);
      if (fileProblems.length > 0) {
        rejected.push(`${file.path}: ${fileProblems.join("; ")}`);
        continue;
      }
      valid.push({
        ...file,
        doc,
        sha,
        sha256: sha256Hex(Buffer.from(file.bytes)),
      });
    }
    valid.sort((a, b) => runTimeOf(b.doc) - runTimeOf(a.doc));
    if (kind === "browser") {
      // O menor conjunto (o mais novo primeiro) que cobre os tres perfis.
      const picked = [];
      for (const item of valid) {
        const before = browserProfilesCovered(
          picked.map((entry) => entry.doc),
        ).length;
        const after = browserProfilesCovered(
          [...picked, item].map((entry) => entry.doc),
        ).length;
        if (after < before) picked.push(item);
        if (after === 0) break;
      }
      const missing = browserProfilesCovered(picked.map((item) => item.doc));
      if (missing.length > 0) {
        problems.push(
          `navegador da loja W1: falta relatorio passed no mesmo sujeito com ${missing.join(", ")} (check:menu:browser --include-conditional-delivery --include-conditional-online-payment --include-conditional-public-link --report=...)`,
        );
        problems.push(...rejected.slice(0, 3));
      }
      selected.browser = picked;
    } else if (valid.length === 0) {
      problems.push(
        `${kind}: nenhuma execucao PASS no mesmo sujeito do candidato`,
      );
      problems.push(...rejected.slice(0, 3));
    } else {
      selected[kind] = valid[0];
    }
  }
  return { selected, problems };
}

// ───────────────────────────────────────────────────────── avaliacao ──

function programTruthDigest(git, commit) {
  // Mesma conta do `program-truth-attestation` do release:verify.
  const parts = PROGRAM_TRUTH_DOCS.map((path) => {
    const relative = path.slice("restaurant-os/".length);
    return [relative, git.buffer(["show", `${commit}:${path}`])];
  });
  const hash = sha256Hex(
    Buffer.concat(
      parts.flatMap(([relative, bytes]) => [
        Buffer.from(`${relative}\0`),
        bytes,
        Buffer.from("\0"),
      ]),
    ),
  );
  return `sha256:${hash}`;
}

function blob(git, commit, path) {
  const bytes = git.buffer(["show", `${commit}:${path}`]);
  return { path, sha256: sha256Hex(bytes), bytes };
}

function defaultRunProgramTruth(projectRoot) {
  const result = spawnSync(
    process.execPath,
    ["scripts/check-program-truth.mjs"],
    {
      cwd: projectRoot,
      encoding: "utf8",
    },
  );
  return {
    code: result.status ?? 1,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

/**
 * A avaliacao completa. `mode` e "promote" (le `artifacts/`, relogio de
 * agora) ou "verify" (le o pacote versionado do recibo e o relogio do
 * recibo). Devolve { problems, facts }; NUNCA declara GO — quem declara e o
 * recibo assinado.
 */
export async function evaluateGoPromotion({
  mode,
  repoRoot,
  projectRoot = resolve(repoRoot, "restaurant-os"),
  target,
  now,
  receiptCommit = null,
  deps = {},
}) {
  const git = deps.syncGit ?? createSyncGitRunner({ cwd: repoRoot });
  const asyncGit = deps.asyncGit ?? createAsyncGitRunner({ cwd: repoRoot });
  const problems = [];
  const facts = { mode, target, now };
  const candidateCommit = mode === "verify" ? receiptCommit : target;
  if (!FULL_SHA.test(String(candidateCommit ?? ""))) {
    return { problems: ["commit candidato invalido"], facts };
  }

  // Sujeito GO do alvo e do candidato.
  const subject = computeGoSubject(git, target);
  facts.subject = { algorithm: subject.algorithm, digest: subject.digest };
  problems.push(...goDirectoryProblems(subject.excluded));
  const subjectCache = new Map([[target, subject.digest]]);
  const subjectOf = (sha) => {
    if (!subjectCache.has(sha))
      subjectCache.set(sha, computeGoSubject(git, sha).digest);
    return subjectCache.get(sha);
  };
  let candidateTree = null;
  try {
    candidateTree = git.text(["rev-parse", `${candidateCommit}^{tree}`]);
    if (subjectOf(candidateCommit) !== subject.digest) {
      problems.push(
        `o sujeito GO de ${target.slice(0, 12)} difere do candidato ${candidateCommit.slice(0, 12)}`,
      );
    }
  } catch {
    problems.push(`commit candidato ${candidateCommit} ausente do clone`);
  }
  facts.candidate = { commit: candidateCommit, tree: candidateTree };

  // 1-3. Manifesto, inventario, escopo e provas (a fase do preflight).
  let manifestBranch = null;
  try {
    manifestBranch = JSON.parse(
      git.text(["show", `${target}:${CANDIDATE_MANIFEST_REPO_PATH}`]),
    )?.candidate?.branch;
  } catch {
    problems.push("manifesto versionado ilegivel no alvo");
  }
  let verified = null;
  try {
    verified = await (
      deps.verifyManifest ??
      (() =>
        verifyVersionedCandidateManifest({
          candidateSha: target,
          candidateBranch: manifestBranch,
          git: asyncGit,
          projectRoot,
          now,
        }))
    )();
  } catch (error) {
    problems.push(
      `versioned-candidate-manifest: ${String(error?.message ?? error).slice(0, 2000)}`,
    );
  }
  let manifest = verified?.candidateManifest ?? null;
  let inventory = verified?.railwayInventory ?? null;
  let scopeContext = verified?.scopeContext ?? null;
  if (!verified) {
    // A fase reprovou (e ja esta na lista). Para dizer o que MAIS falta, le
    // manifesto, inventario e escopo direto da arvore — so para o relatorio:
    // sem a fase PASS nao ha recibo.
    try {
      manifest = JSON.parse(
        git.text(["show", `${target}:${CANDIDATE_MANIFEST_REPO_PATH}`]),
      );
      inventory = JSON.parse(
        git.text(["show", `${target}:${RAILWAY_INVENTORY_REPO_PATH}`]),
      );
      scopeContext = await (deps.loadScopeContext ?? loadScopeContextFromTree)({
        git: asyncGit,
        candidateSha: target,
        manifest,
        inventory,
      });
    } catch {
      // o problema da fase ja foi registrado
    }
  }
  if (manifest) {
    if ((manifest?.promotion?.blockerCodes ?? ["?"]).length > 0) {
      problems.push(
        `manifesto ainda com bloqueios ${JSON.stringify(manifest?.promotion?.blockerCodes)}`,
      );
    }
    if (manifest?.promotion?.decision !== "PENDING_FINAL_GATES") {
      problems.push(
        `manifesto com decision ${manifest?.promotion?.decision}; sem bloqueio ela tem de ser PENDING_FINAL_GATES`,
      );
    }
    if (!scopeContext) {
      problems.push(`escopo ausente da arvore (${RELEASE_SCOPE_REPO_PATH})`);
    } else if (scopeContext.problems.length > 0) {
      problems.push(
        ...scopeContext.problems.map((problem) => `escopo: ${problem}`),
      );
    } else {
      for (const gate of scopeContext.gateEvaluation.gates) {
        if (gate.applicable && gate.status !== "PASS") {
          problems.push(
            `gate ${gate.id} ${gate.status}: falta ${gate.missing.join(", ")}`,
          );
        }
      }
      problems.push(
        ...scopeContext.gateEvaluation.directoryProblems.map(
          (problem) => `provas: ${problem}`,
        ),
      );
      problems.push(
        ...scopeContext.authorityProblems.map(
          (problem) => `autoridade: ${problem}`,
        ),
      );
      for (const finding of scopeContext.inventoryFindings) {
        if (!finding.explained)
          problems.push(
            `inventario: ${finding.code} ${finding.service} sem explicacao (${finding.reason})`,
          );
      }
    }
  }
  const capturedAt = Date.parse(inventory?.capturedAt);
  const ageHours = Number.isFinite(capturedAt)
    ? (Date.parse(now) - capturedAt) / 3_600_000
    : null;
  if (
    ageHours === null ||
    ageHours < -5 / 60 ||
    ageHours > INVENTORY_MAX_AGE_AT_PROMOTION_HOURS
  ) {
    problems.push(
      `inventario capturado em ${inventory?.capturedAt ?? "?"}; na promocao ele precisa ter no maximo ${INVENTORY_MAX_AGE_AT_PROMOTION_HOURS} h`,
    );
  }

  // 4. Program Truth.
  const programTruth = (deps.runProgramTruth ?? defaultRunProgramTruth)(
    projectRoot,
  );
  if (programTruth.code !== 0) problems.push("check-program-truth reprovou");
  let ptDigest = null;
  let ptBaseline = null;
  try {
    ptDigest = programTruthDigest(git, target);
    ptBaseline =
      git
        .text(["show", `${target}:restaurant-os/docs/program/current-state.md`])
        .match(/^baseline_sha:\s*([0-9a-f]{40})$/mu)?.[1] ?? null;
  } catch {
    problems.push("documentos do Program Truth ilegiveis no alvo");
  }

  // 5. Atestacao do gate.
  let attestation = null;
  try {
    const result = await (
      deps.verifyGateAttestation ??
      ((commit, sources) => {
        // Importacao tardia: o verificador carrega o planner do gate.
        return import("../gate-verify-attestation.mjs").then(
          ({ defaultContextBase, gitPlanner }) =>
            verifyCommit(git, commit, {
              contextBase: defaultContextBase(git, commit),
              planFor: gitPlanner(git),
              sources,
            }),
        );
      })
    )(candidateCommit, mode === "verify" ? [target] : []);
    if (!result?.verified) {
      problems.push(
        `atestacao do gate ausente ou invalida para ${candidateCommit.slice(0, 12)}`,
      );
    } else {
      const path = result.accepted.path;
      let sha256 = null;
      try {
        sha256 = sha256Hex(git.buffer(["show", `${target}:${path}`]));
      } catch {
        problems.push(
          `atestacao ${path} nao esta versionada no alvo (commite com gate:attest -- --commit)`,
        );
      }
      attestation = {
        path,
        sha256,
        attestedCommit: result.accepted.attestedCommit,
      };
    }
  } catch (error) {
    problems.push(
      `atestacao: ${String(error?.message ?? error).slice(0, 500)}`,
    );
  }

  // 6-8. Execucoes locais no mesmo sujeito.
  const sources =
    deps.runSources ??
    (mode === "promote"
      ? Object.fromEntries(
          Object.entries(collectLocalRunFiles(projectRoot)).map(
            ([kind, paths]) => [
              kind,
              paths.map((path) => ({ path, bytes: readFileSync(path) })),
            ],
          ),
        )
      : bundleRunSources(git, target, candidateCommit));
  const runs = selectRunEvidence({
    sources,
    subjectDigest: subject.digest,
    subjectOf,
  });
  problems.push(...runs.problems);

  // 9. O que roda em producao tem as entradas do candidato.
  const deployed = [];
  for (const service of RAILWAY_RELEASE_SERVICES) {
    const observed = inventory?.services?.[service];
    const sha = observed?.currentDeployment?.gitSha ?? null;
    if (!sha) {
      const retain =
        manifest?.services?.[service]?.rollback?.strategy === "RETAIN";
      deployed.push({
        service,
        deployedSha: null,
        match: retain,
        reason: retain
          ? "RETAIN sem deployment Git"
          : "sem deployment Git observado",
      });
      if (!retain && inventory)
        problems.push(`${service}: sem deployment Git observado no inventario`);
      continue;
    }
    const result = await (deps.deployedInputsMatch ?? deployedInputsMatch)({
      git: asyncGit,
      service,
      fromSha: sha,
      toSha: target,
    });
    deployed.push({
      service,
      deployedSha: sha,
      match: result.match,
      reason: result.reason,
    });
    if (!result.match) problems.push(`implantacao: ${result.reason}`);
  }

  // 10. Chave do dono.
  let allowedSigners = null;
  try {
    const signers = blob(git, target, ALLOWED_SIGNERS_PATH);
    const parsed = parseAllowedSigners(signers.bytes.toString("utf8"));
    problems.push(
      ...parsed.problems.map((problem) => `allowed_signers: ${problem}`),
    );
    if (parsed.entries.length === 0) {
      problems.push(
        `${ALLOWED_SIGNERS_PATH} sem nenhuma chave do dono: acrescente a linha da sua chave publica ed25519 e commite (ver a decisao)`,
      );
    }
    allowedSigners = { path: signers.path, sha256: signers.sha256, parsed };
  } catch {
    problems.push(`${ALLOWED_SIGNERS_PATH} ausente do alvo`);
  }

  // Bytes versionados que o recibo prende.
  const pinned = {};
  for (const [key, path] of [
    ["scope", RELEASE_SCOPE_REPO_PATH],
    ["manifest", CANDIDATE_MANIFEST_REPO_PATH],
    ["inventory", RAILWAY_INVENTORY_REPO_PATH],
    ["goDecision", GO_DECISION_PATH],
    ["scopeDecision", scopeContext?.scope?.decision?.path ?? null],
  ]) {
    if (!path) continue;
    try {
      const { sha256 } = blob(git, target, path);
      pinned[key] = { path, sha256 };
    } catch {
      problems.push(`${path} ausente do alvo`);
    }
  }

  const residual = (scopeContext?.scope?.residualRisks ?? []).map(
    (risk) => risk.id,
  );
  for (const id of MANDATORY_RESIDUAL_RISKS) {
    if (!residual.includes(id))
      problems.push(`risco residual obrigatorio ausente do escopo: ${id}`);
  }

  Object.assign(facts, {
    manifest,
    inventory,
    scopeContext,
    inventoryAgeHours: ageHours === null ? null : Number(ageHours.toFixed(2)),
    programTruth: {
      digest: ptDigest,
      baselineSha: ptBaseline,
      check: programTruth.code === 0 ? "PASS" : "FAIL",
    },
    attestation,
    runs: runs.selected,
    deployed,
    allowedSigners,
    pinned,
    residualRisks: residual,
  });
  return { problems: [...new Set(problems)], facts };
}

/** Os arquivos de execucao versionados no pacote do recibo. */
export function bundleRunSources(git, target, candidateCommit) {
  const dir = `${GO_RECEIPT_DIR}/${candidateCommit}`;
  const read = (name) => {
    try {
      return [
        {
          path: `${dir}/${name}`,
          bytes: git.buffer(["show", `${target}:${dir}/${name}`]),
        },
      ];
    } catch {
      return [];
    }
  };
  return {
    preflight: read("release-preflight.json"),
    verify: read("release-verify.json"),
    security: read("security-local.json"),
    browser: [1, 2, 3].flatMap((index) => read(`navegador-loja-${index}.json`)),
  };
}

/** Nome do arquivo de cada execucao dentro do pacote. */
export function bundleNames(runs) {
  return {
    preflight: "release-preflight.json",
    verify: "release-verify.json",
    security: "security-local.json",
    browser: (runs.browser ?? []).map(
      (_, index) => `navegador-loja-${index + 1}.json`,
    ),
  };
}

/**
 * O recibo, sem `signer.principal` decidido aqui. Tudo que entra e recalculavel
 * por quem confere: a mesma funcao monta o "esperado" no `release:verify-go`.
 */
export function buildReceipt({ facts, principal, promotedAt }) {
  const dir = `${GO_RECEIPT_DIR}/${facts.candidate.commit}`;
  const names = bundleNames(facts.runs);
  const run = (kind) => {
    const item = facts.runs[kind];
    return {
      path: `${dir}/${names[kind]}`,
      sha256: item.sha256,
      sha: item.sha,
    };
  };
  const context = facts.scopeContext;
  return {
    schemaVersion: GO_RECEIPT_SCHEMA_VERSION,
    kind: GO_RECEIPT_KIND,
    decision: "GO",
    scope: {
      id: context.scope.scopeId,
      path: facts.pinned.scope.path,
      sha256: facts.pinned.scope.sha256,
    },
    decisions: [facts.pinned.scopeDecision, facts.pinned.goDecision],
    candidate: {
      commit: facts.candidate.commit,
      tree: facts.candidate.tree,
      subject: facts.subject,
    },
    production: {
      sha: context.context.productionSha,
      migrationHead: context.context.migrationHead,
      migrationCount: context.context.migrationCount,
      schemaFingerprint: context.context.schemaFingerprint,
      rollbackTargetSha: context.context.rollbackTargetSha,
      currentDeploymentAt: context.context.currentDeploymentAt,
    },
    manifest: {
      ...facts.pinned.manifest,
      decision: facts.manifest.promotion.decision,
      blockerCodes: facts.manifest.promotion.blockerCodes,
    },
    inventory: {
      ...facts.pinned.inventory,
      state: facts.inventory.state,
      capturedAt: facts.inventory.capturedAt,
      expectedDeploymentSha: facts.inventory.expectedDeploymentSha,
      ageHoursAtPromotion: facts.inventoryAgeHours,
      findings: context.inventoryFindings.map((finding) => ({
        code: finding.code,
        service: finding.service,
        explained: finding.explained,
        reason: finding.reason,
      })),
    },
    programTruth: {
      ...facts.programTruth,
      authority: "REPO_VERSIONED_OWNER_SIGNED",
    },
    gates: context.gateEvaluation.gates.map((gate) => ({
      id: gate.id,
      status: gate.status,
      requirements: gate.requirements,
    })),
    proofs: context.proofEvaluation.proofs.map((proof) => ({
      id: proof.id,
      kind: proof.kind,
      path: proof.path,
      sha256: proof.sha256,
      observedAt: proof.observedAt,
    })),
    promotion: {
      gateAttestation: facts.attestation,
      securityLocal: {
        ...run("security"),
        lanes: facts.runs.security.doc.lanes,
      },
      releasePreflight: run("preflight"),
      releaseVerify: {
        ...run("verify"),
        phases: facts.runs.verify.doc.phases.length,
      },
      browser: facts.runs.browser.map((item, index) => ({
        path: `${dir}/${names.browser[index]}`,
        sha256: item.sha256,
        sha: item.sha,
      })),
      deployedInputs: facts.deployed,
    },
    residualRisks: facts.residualRisks,
    signer: {
      namespace: GO_SIGNATURE_NAMESPACE,
      allowedSigners: {
        path: facts.allowedSigners.path,
        sha256: facts.allowedSigners.sha256,
      },
      principal,
    },
    promotedAt,
  };
}

/** Diferencas entre o recibo e o recalculado, chave a chave. */
export function receiptMismatches(receipt, expected) {
  const mismatches = [];
  for (const key of Object.keys(expected)) {
    if (
      canonicalJson(receipt?.[key] ?? null) !== canonicalJson(expected[key])
    ) {
      mismatches.push(`recibo.${key} diverge do recalculado`);
    }
  }
  return mismatches;
}
