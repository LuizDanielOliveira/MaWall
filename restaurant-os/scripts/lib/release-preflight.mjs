/**
 * `release:preflight` (§25.2): SOMENTE as fases de pre-condicao do
 * verificador REL-00, sem as ~40 fases pesadas de build/teste. O objetivo e
 * responder em segundos "este checkout PODE virar candidato?" com o MESMO
 * julgamento do `release:verify` — as validacoes vem de
 * `release-candidate.mjs` e a execucao compartilhada de `release-runner.mjs`;
 * nada aqui reimplementa regra.
 *
 * Fail-closed: a primeira fase reprovada encerra a execucao com NO_GO e
 * `failedPhase` preenchido. Nao existe "skip": fase que nao rodou simplesmente
 * nao aparece no evidence, e o resultado nunca e PASS sem todas as fases.
 *
 * O executor recebe as dependencias por injecao (`deps`) para que os testes
 * possam simular worktree suja, toolchain divergente ou pg_dump ausente sem
 * tocar no repositorio real. O CLI (`scripts/release-preflight.mjs`) liga as
 * implementacoes reais.
 */

import {
  candidateIdentityProblems,
  migrationPolicyFindings,
  parseExpectedToolchain,
  parseGitStatus,
  sanitizeEvidenceText,
  toolchainProblems,
  worktreeProblems,
} from "./release-candidate.mjs";

/**
 * Subconjunto ordenado de REL00_REQUIRED_PHASES que constitui pre-condicao.
 * A ordem relativa e a mesma do verificador completo; `program-truth` fecha a
 * lista porque e a unica fase que executa um processo externo.
 */
export const PREFLIGHT_PHASES = Object.freeze([
  "candidate-identity",
  "exact-toolchain",
  "clean-worktree",
  "versioned-candidate-manifest",
  "candidate-migration-policy",
  "program-truth",
]);

/**
 * Executa o preflight e devolve o evidence completo, sem efeitos de arquivo.
 *
 * deps:
 * - git(args): stdout ou excecao (runner de release-runner.mjs);
 * - pnpmVersion(): versao exata do pnpm em uso;
 * - packageJson: package.json raiz ja parseado (engines/packageManager);
 * - verifyManifest(): fase versioned-candidate-manifest compartilhada;
 * - migrationFiles({ baseSha, headSha }): janela de migrations base..candidate;
 * - runProgramTruth(): { code, stderr } do check-program-truth.mjs;
 * - pgClient(): registro { tool, source, version, reason } do cliente PostgreSQL;
 * - now/nodeVersion/platform/arch: injetaveis para teste.
 */
export async function executeReleasePreflight({
  candidateSha,
  candidateBranch,
  deps,
}) {
  const {
    git,
    pnpmVersion,
    packageJson,
    verifyManifest,
    migrationFiles,
    runProgramTruth,
    pgClient,
    now = () => new Date(),
    nodeVersion = process.versions.node,
    platform = process.platform,
    arch = process.arch,
  } = deps;

  const evidence = {
    schemaVersion: 2,
    gate: "REL-00-preflight",
    releaseId: null,
    candidate: {
      sha: candidateSha,
      branch: candidateBranch,
      migrationPolicyBaseSha: null,
      schema: null,
      railwayInventory: null,
    },
    validationScope: "LOCAL_PRECONDITIONS",
    promotion: null,
    startedAt: now().toISOString(),
    finishedAt: null,
    result: "RUNNING",
    failedPhase: null,
    runner: {
      node: nodeVersion,
      pnpm: null,
      platform,
      arch,
      // Registro informativo do cliente PostgreSQL da estacao. Ausencia NAO
      // reprova o preflight: version fica null e reason explica o porque.
      postgresClient: pgClient(),
    },
    phases: [],
  };

  let candidateManifest = null;

  const phaseActions = {
    "candidate-identity": async () => {
      const actualSha = (await git(["rev-parse", "HEAD"])).trim();
      const actualBranch = (await git(["branch", "--show-current"])).trim();
      assertNoProblems(
        candidateIdentityProblems({
          candidateSha,
          candidateBranch,
          actualSha,
          actualBranch,
        }),
      );
      return { sha: actualSha, branch: actualBranch };
    },
    "exact-toolchain": async () => {
      const expected = parseExpectedToolchain(packageJson);
      const actualPnpm = await pnpmVersion();
      evidence.runner.pnpm = actualPnpm;
      assertNoProblems(
        toolchainProblems({
          expected,
          actual: { node: nodeVersion, pnpm: actualPnpm },
        }),
      );
      return { expected, actual: { node: nodeVersion, pnpm: actualPnpm } };
    },
    "clean-worktree": async () => {
      const raw = await git([
        "-c",
        "core.quotePath=false",
        "status",
        "--porcelain=v1",
        "--untracked-files=all",
      ]);
      const entries = parseGitStatus(raw);
      assertNoProblems(worktreeProblems(entries));
      return {
        dirtyEntries: entries.length,
        allowlistedEntries: entries.map((entry) => ({
          status: entry.status,
          path: entry.paths[0],
        })),
      };
    },
    "versioned-candidate-manifest": async () => {
      const verified = await verifyManifest();
      candidateManifest = verified.candidateManifest;
      evidence.releaseId = candidateManifest.releaseId;
      evidence.candidate.migrationPolicyBaseSha =
        candidateManifest.migrationPolicy.baseSha;
      evidence.candidate.schema = verified.actualSchema;
      evidence.candidate.railwayInventory = {
        state: verified.railwayInventory.state,
        repositoryHead: verified.railwayInventory.repositoryHead,
        sha256: candidateManifest.railwayInventoryBinding.sha256,
      };
      evidence.promotion = {
        decision: candidateManifest.promotion.decision,
        promotionEligible: candidateManifest.promotion.promotionEligible,
        blockerCodes: candidateManifest.promotion.blockerCodes,
      };
      return {
        releaseId: candidateManifest.releaseId,
        schema: verified.actualSchema,
        betaFlags: Object.keys(candidateManifest.betaProfile).length,
        fullCapabilitySandbox: {
          status: verified.sandboxProfile.status,
          decision: verified.sandboxProfile.decision,
          blockingAdapters: verified.sandboxProfile.blockingAdapters,
        },
        railwayInventory: evidence.candidate.railwayInventory,
        promotion: evidence.promotion,
        rollbackTargets: Object.keys(candidateManifest.services).length,
      };
    },
    "candidate-migration-policy": async () => {
      const files = await migrationFiles({
        baseSha: candidateManifest.migrationPolicy.baseSha,
        headSha: candidateSha,
      });
      const findings = migrationPolicyFindings(files);
      if (findings.length > 0) {
        const summary = findings
          .map(
            (finding) =>
              `${finding.path} [${finding.rule}] ${finding.statementSha256.slice(0, 12)}`,
          )
          .join("; ");
        throw new Error(
          `${findings.length} migration finding(s) bloqueante(s): ${summary}`,
        );
      }
      return { filesInspected: files.map((file) => file.path), findings: 0 };
    },
    "program-truth": async () => {
      const result = await runProgramTruth();
      if (result.code !== 0) {
        throw new Error(
          `check-program-truth terminou com ${result.code}: ${String(
            result.stderr ?? "",
          ).trim()}`,
        );
      }
      return { exitCode: 0 };
    },
  };

  for (const name of PREFLIGHT_PHASES) {
    const record = {
      name,
      candidateSha,
      startedAt: now().toISOString(),
      finishedAt: null,
      status: "RUNNING",
      failure: null,
      summary: null,
    };
    evidence.phases.push(record);
    try {
      record.summary = (await phaseActions[name]()) ?? null;
      record.status = "PASS";
    } catch (error) {
      record.status = "FAIL";
      record.failure = sanitizeEvidenceText(
        error instanceof Error ? error.message : String(error),
      );
      evidence.failedPhase = name;
      break;
    } finally {
      record.finishedAt = now().toISOString();
    }
  }

  evidence.result = evidence.failedPhase === null ? "PASS" : "NO_GO";
  evidence.finishedAt = now().toISOString();
  return evidence;
}

function assertNoProblems(problems) {
  if (problems.length > 0) throw new Error(problems.join("; "));
}
