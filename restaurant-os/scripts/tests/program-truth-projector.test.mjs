import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import {
  BLOCKERS,
  CURRENT_STATE,
  README,
  SOURCE,
  checkProjection,
  projectProgramTruth,
  table,
  validateSource,
  wrap,
  writeProjection,
} from "../project-program-truth.mjs";
import { programTruthMetadata } from "../lib/program-truth-markdown.mjs";

const REAL_SCRIPTS = resolve(import.meta.dirname, "..");

/**
 * Repositorio git descartavel com o layout do monorepo (`restaurant-os/` dentro
 * da raiz do git), para que `git show <sha>:restaurant-os/docs/...` e o prefixo
 * sejam exercitados de verdade. Datas de commit fixas por variavel de ambiente:
 * `generated_at` tem que sair da data do COMMIT, e o teste so consegue provar
 * isso se a data nao for a de hoje.
 */
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "mawall-program-truth-"));
  const root = join(dir, "restaurant-os");
  mkdirSync(join(root, "docs", "program"), { recursive: true });
  mkdirSync(join(root, "scripts", "lib"), { recursive: true });

  const git = (args, date) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: date ?? "2026-01-01T12:00:00+00:00",
        GIT_COMMITTER_DATE: date ?? "2026-01-01T12:00:00+00:00",
      },
    }).trim();

  git(["init", "--initial-branch=main", "--quiet"]);
  git(["config", "user.email", "program-truth@example.invalid"]);
  git(["config", "user.name", "program-truth"]);
  git(["config", "commit.gpgsign", "false"]);
  git(["config", "core.autocrlf", "false"]);

  let counter = 0;
  const commit = (subject, date) => {
    counter += 1;
    writeFileSync(join(dir, `arquivo-${counter}.txt`), `${subject}\n`);
    git(["add", "-A"]);
    git(["commit", "--quiet", "-m", subject], date);
    return git(["rev-parse", "HEAD"]);
  };

  return { dir, root, git, commit };
}

/** Source minimo, mas com todas as partes que o projetor e a catraca contam. */
function buildSource({ legacySha, snapshotSha, ledgerSha, evidenceSha }) {
  return {
    schema: "program-truth-source/1",
    candidate: { branch: "main" },
    decisions: {
      mergeGate: "BLOCKED_CI_EXACT_SHA",
      mergeSummary: "até CI integral verde no HEAD desta projeção",
      mergeReason: "Falta CI integral verde no HEAD final desta projeção.",
      publicGate: "NO_GO",
      promotionEligible: false,
      publicMissing: ["frota same-SHA", "três backups e restore"],
      publicNotes: ["Pix e cartão permanecem obrigatórios."],
    },
    gates: {
      current: { id: "G-1", name: "Program Truth" },
      next: { id: "G0", name: "Money, Data and Authority" },
    },
    controlPlane: {
      version: "UNVERIFIED",
      generation: "UNAVAILABLE_NOT_VERSIONED",
      liveLedgerEvents: "UNVERIFIED",
      liveEvidenceRecords: "UNVERIFIED",
      legacyClaimed: {
        ledgerEvents: 626,
        ledgerItems: 51,
        registryCapabilities: 119,
        blockersTotal: 3,
        blockersOpen: 2,
      },
      v3Snapshot: { sha: legacySha, manifestEntries: 105, filesObserved: 1422 },
      notes: [],
    },
    evidence: [
      {
        label: "CI exact-main",
        result: "`failure`",
        sha: evidenceSha,
        evidence: "[run 1](https://example.invalid/runs/1)",
        summary: "[run 1](https://example.invalid/runs/1) falhou",
      },
      {
        label: "Chromium exact-main",
        result: "`skipped`",
        sha: evidenceSha,
        evidence: "shards pulados",
        summary: null,
      },
    ],
    evidenceNotes: [
      "O `success` do workflow não transforma `skipped` em prova.",
    ],
    legacyCapabilities: [
      { id: "MNY-SEED-001", legacyProof: "ACCEPTED", sha: legacySha },
      { id: "TEN-GUARD-001", legacyProof: "CI_PROVEN", sha: legacySha },
    ],
    governance: {
      ruleset: {
        name: "main-required-gates",
        url: "https://example.invalid/rules/1",
      },
      requiredChecks: [
        "Static checks and test suites",
        "Portable Semgrep SAST",
      ],
      notes: [],
    },
    p0: [
      {
        id: "PGM-BOOT-001",
        candidateState: "UNPROVEN",
        gate: "G-1",
        historicalExecution: "READY",
        lastLedgerEvent: null,
        nextStep: "Executar validator e reconciliar o HEAD",
      },
      {
        id: "PGM-LEDGER-001",
        candidateState: "UNPROVEN",
        gate: "G-1",
        historicalExecution: "READY",
        lastLedgerEvent: { event: "EVIDENCE_ADDED", sha: ledgerSha },
        nextStep: "Popular ledger no SHA observado",
      },
      {
        id: "MNY-SEED-001",
        candidateState: "ACCEPTED",
        gate: "G0",
        historicalExecution: "READY",
        lastLedgerEvent: { event: "ACCEPTED", sha: legacySha },
        nextStep: "Aceita no source pelo humano; o projetor só conta",
      },
    ],
    blockers: {
      source: "legacy imported-state + conservative Git reanchor",
      snapshotSha,
      rereadDate: "29/08/2026",
      evaluatorSha: ledgerSha,
      preamble: ["Nenhum blocker fecha apenas com código."],
      groups: [
        {
          letter: "A",
          title: "Governança",
          blockers: [
            {
              id: "BLK-GITHUB-GOV-001",
              title: "Proteção de branch",
              resolution: "RESOLVED_PROVEN",
              resolutionNote: "`trusted_cleared: true` no evaluator de 29/08.",
              bullets: [
                [
                  "Estado/dono",
                  "`BLOCKED_AUTHORITY` · Repository Administrator",
                ],
                ["Destrava", "`CI-COVERAGE-001`; gate G1."],
              ],
            },
          ],
        },
        {
          letter: "B",
          title: "Pagamentos",
          blockers: [
            {
              id: "BLK-PIX-001",
              title: "Provider Pix, merchant e KYC",
              bullets: [
                ["Estado/dono", "`BLOCKED_EXTERNAL_TOKEN` · Owner/Finance"],
                [
                  "CONTRADIÇÃO MEDIDA, ainda aberta.",
                  "A fonte declara resolvido, mas o evaluator devolve `release_scope_id: null` e reprova `scoped capability requires a loaded LIVE release scope` no candidato.",
                ],
              ],
            },
            {
              id: "BLK-CARD-001",
              title: "Provider de cartão e escopo PCI",
              bullets: [["Estado/dono", "`BLOCKED_EXTERNAL_CONTRACT` · Owner"]],
            },
          ],
        },
      ],
    },
  };
}

/** Historico: prova legada, snapshot, ledger, evidencia e mais tres commits. */
function seed() {
  const repo = fixture();
  const legacySha = repo.commit("prova legada", "2026-01-10T10:00:00+00:00");
  const snapshotSha = repo.commit("snapshot v3", "2026-01-11T10:00:00+00:00");
  const ledgerSha = repo.commit(
    "evento no ledger",
    "2026-01-12T10:00:00+00:00",
  );
  const evidenceSha = repo.commit("run de CI", "2026-01-13T10:00:00+00:00");
  repo.commit("trabalho 1", "2026-01-14T10:00:00+00:00");
  repo.commit("trabalho 2", "2026-01-15T10:00:00+00:00");
  const source = buildSource({
    legacySha,
    snapshotSha,
    ledgerSha,
    evidenceSha,
  });
  writeFileSync(
    join(repo.root, SOURCE),
    `${JSON.stringify(source, null, 2)}\n`,
  );
  const head = repo.commit("source versionado", "2026-01-20T10:00:00+00:00");
  return {
    ...repo,
    source,
    legacySha,
    snapshotSha,
    ledgerSha,
    evidenceSha,
    head,
  };
}

/** Regex de uma frase que o projetor pode ter quebrado em varias linhas. */
const prose = (sentence) =>
  new RegExp(
    sentence.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/ /gu, "\\s+"),
    "u",
  );

const countBetween = (repo, from, to) =>
  Number(repo.git(["rev-list", "--count", `${from}..${to}`]));

/** Copia projetor e catraca reais para dentro da fixture, com a lib deles. */
function installScripts(root) {
  for (const relative of [
    "project-program-truth.mjs",
    "check-program-truth.mjs",
    "lib/program-truth-markdown.mjs",
  ]) {
    copyFileSync(join(REAL_SCRIPTS, relative), join(root, "scripts", relative));
  }
}

const run = (root, script, args = []) =>
  spawnSync(process.execPath, [join("scripts", script), ...args], {
    cwd: root,
    encoding: "utf8",
  });

test("duas execucoes sobre o mesmo SHA produzem bytes identicos e generated_at e a data do commit alvo", () => {
  const repo = seed();
  try {
    const first = projectProgramTruth({ root: repo.root });
    const second = projectProgramTruth({ root: repo.root });
    assert.deepEqual(first, second);
    assert.equal(first.target, repo.head);

    // Data do commit, nao do relogio: a fixture foi commitada em 2026-01-20.
    assert.equal(first.generatedAt, "2026-01-20");
    assert.notEqual(first.generatedAt, new Date().toISOString().slice(0, 10));

    const currentState = first.files[CURRENT_STATE];
    const readme = first.files[README];
    const blockers = first.files[BLOCKERS];
    assert.equal(programTruthMetadata(currentState, "baseline_sha"), repo.head);
    assert.equal(
      programTruthMetadata(currentState, "baseline_short"),
      repo.head.slice(0, 8),
    );
    for (const content of [currentState, readme, blockers]) {
      assert.equal(programTruthMetadata(content, "generated_at"), "2026-01-20");
    }
    assert.match(first.digest, /^[0-9a-f]{16}$/u);
    assert.equal(
      programTruthMetadata(currentState, "derived_digest"),
      first.digest,
    );

    // Δ vem do git, nao do source.
    const legacyDelta = countBetween(repo, repo.legacySha, repo.head);
    assert.equal(legacyDelta, 6);
    assert.match(
      currentState,
      new RegExp(
        `\\| \`MNY-SEED-001\` +\\| ACCEPTED +\\| \`${repo.legacySha.slice(0, 8)}\` +\\| +${legacyDelta} \\| UNPROVEN +\\|`,
        "u",
      ),
    );
    assert.match(
      readme,
      new RegExp(
        `EVIDENCE_ADDED · \`${repo.ledgerSha.slice(0, 8)}\` · Δ${countBetween(repo, repo.ledgerSha, repo.head)}`,
        "u",
      ),
    );
    assert.equal(
      programTruthMetadata(blockers, "source_snapshot_drift"),
      String(countBetween(repo, repo.snapshotSha, repo.head)),
    );

    // Alegacoes legadas e decisoes sao copiadas, nunca decididas.
    assert.equal(
      programTruthMetadata(currentState, "legacy_claimed_ledger_events"),
      "626",
    );
    assert.equal(
      programTruthMetadata(currentState, "legacy_claimed_blockers_open"),
      "2",
    );
    assert.equal(
      programTruthMetadata(currentState, "control_plane_version"),
      "UNVERIFIED",
    );
    assert.match(currentState, /\*\*Gate público:\*\* `NO_GO`/u);
    assert.match(currentState, /`promotionEligible: false`/u);
    assert.match(readme, /`NO_GO`; `promotionEligible: false`/u);

    // Contagens que a catraca confere vem da propria tabela / dos blocos.
    assert.equal(programTruthMetadata(readme, "p0_total"), "3");
    assert.equal(programTruthMetadata(readme, "p0_open"), "2");
    assert.equal(programTruthMetadata(blockers, "blockers_total"), "3");
    assert.match(
      blockers,
      /^# Paredes externas — 3 blockers: 2 abertos, 1 `RESOLVED_PROVEN`$/mu,
    );
    assert.equal((blockers.match(/^### `BLK-[A-Z0-9-]+`/gmu) ?? []).length, 3);

    // Primeira projecao: nao ha baseline anterior no commit alvo.
    assert.equal(first.supersedes, null);
    assert.equal(programTruthMetadata(currentState, "supersedes_sha"), "none");
    assert.match(currentState, /primeira projeção versionada/u);
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("reancorar num commit posterior recalcula todo Δ, muda o digest e registra o baseline substituido", () => {
  const repo = seed();
  try {
    const first = projectProgramTruth({ root: repo.root });
    writeProjection(first, repo.root);
    repo.git(["add", "-A"]);
    repo.git(
      ["commit", "--quiet", "-m", "projecao 1"],
      "2026-01-21T10:00:00+00:00",
    );
    repo.commit("trabalho 3", "2026-01-22T10:00:00+00:00");
    const head2 = repo.commit("trabalho 4", "2026-01-23T10:00:00+00:00");

    const second = projectProgramTruth({ root: repo.root, sha: head2 });
    assert.equal(second.target, head2);
    assert.equal(second.generatedAt, "2026-01-23");
    assert.notEqual(second.digest, first.digest);
    assert.equal(second.supersedes, first.target);

    const currentState = second.files[CURRENT_STATE];
    assert.equal(
      programTruthMetadata(currentState, "supersedes_sha"),
      first.target,
    );
    // A prosa e quebrada em 80 colunas; a frase pode atravessar linhas.
    assert.match(
      currentState,
      prose(
        `substitui a ancorada em \`${first.target.slice(0, 8)}\`, 3 commits atrás na mesma linha de história`,
      ),
    );
    const legacyDelta = countBetween(repo, repo.legacySha, head2);
    assert.equal(legacyDelta, 9);
    assert.match(
      currentState,
      new RegExp(`\\| +${legacyDelta} \\| UNPROVEN +\\|`, "u"),
    );
    assert.match(currentState, prose(`está ${legacyDelta} commits atrás`));

    // Projetar de novo no MESMO alvo, com a projecao 1 ja committada, da o
    // mesmo resultado: o baseline substituido vem do commit alvo, nao do disco.
    assert.deepEqual(
      projectProgramTruth({ root: repo.root, sha: head2 }),
      second,
    );

    // So SHA completo; SHA inexistente nao vira projecao.
    assert.throws(
      () => projectProgramTruth({ root: repo.root, sha: head2.slice(0, 8) }),
      (error) => error.code === "SHA_INVALID",
    );
    assert.throws(
      () => projectProgramTruth({ root: repo.root, sha: "0".repeat(40) }),
      (error) => error.code === "COMMIT_MISSING",
    );
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("a catraca check-program-truth.mjs aprova a saida do projetor, e --check reprova edicao manual", () => {
  const repo = seed();
  try {
    installScripts(repo.root);

    const projected = run(repo.root, "project-program-truth.mjs");
    assert.equal(projected.status, 0, projected.stderr);
    assert.match(
      projected.stdout,
      /projetado em [0-9a-f]{8} \(commit de 2026-01-20\)/u,
    );
    for (const relative of [CURRENT_STATE, README, BLOCKERS]) {
      assert.equal(
        readFileSync(join(repo.root, relative), "utf8"),
        projectProgramTruth({ root: repo.root, sha: repo.head }).files[
          relative
        ],
      );
    }

    repo.git(["add", "-A"]);
    repo.git(
      ["commit", "--quiet", "-m", "projecao"],
      "2026-01-21T10:00:00+00:00",
    );

    const checked = run(repo.root, "check-program-truth.mjs");
    assert.equal(checked.status, 0, checked.stderr);
    assert.match(
      checked.stdout,
      /ancora OK — baseline [0-9a-f]{8}, 1 commit\(s\) atras/u,
    );
    assert.match(
      checked.stdout,
      /auto-consistencia OK — 3 P0 tabelados, 2 em aberto/u,
    );
    assert.match(checked.stdout, /auto-consistencia OK — 3 blockers escritos/u);
    assert.match(checked.stdout, /\[program-truth\] OK/u);

    // Reancorar pelo projetor no novo HEAD muda baseline E digest: a afirmacao
    // 4 da catraca (rederivacao) tem o que comparar e aprova.
    const reprojected = run(repo.root, "project-program-truth.mjs");
    assert.equal(reprojected.status, 0, reprojected.stderr);
    repo.git(["add", "-A"]);
    repo.git(
      ["commit", "--quiet", "-m", "projecao 2"],
      "2026-01-22T10:00:00+00:00",
    );
    const rechecked = run(repo.root, "check-program-truth.mjs");
    assert.equal(rechecked.status, 0, rechecked.stderr);
    assert.match(rechecked.stdout, /rederivacao OK — digest [0-9a-f]{16}/u);

    const clean = run(repo.root, "project-program-truth.mjs", ["--check"]);
    assert.equal(clean.status, 0, clean.stderr);
    assert.match(clean.stdout, /OK — docs\/program\/ e exatamente a projecao/u);

    // Um Δ "plausivel" digitado a mao passa na catraca, mas nao no --check.
    const path = join(repo.root, CURRENT_STATE);
    const edited = readFileSync(path, "utf8").replace(
      /\| +7 \| UNPROVEN/u,
      "|   6 | UNPROVEN",
    );
    assert.notEqual(edited, readFileSync(path, "utf8"));
    writeFileSync(path, edited);
    assert.deepEqual(checkProjection({ root: repo.root }).stale, [
      CURRENT_STATE,
    ]);
    const dirty = run(repo.root, "project-program-truth.mjs", ["--check"]);
    assert.equal(dirty.status, 1);
    assert.match(dirty.stderr, /nao e o que o projetor produz/u);

    const unknown = run(repo.root, "project-program-truth.mjs", ["--sha", "x"]);
    assert.equal(unknown.status, 2);
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("source invalido ou SHA citado inexistente falham fechado, sem escrever documento", () => {
  const repo = seed();
  try {
    const broken = structuredClone(repo.source);
    broken.blockers.groups[0].blockers[0].id = "GITHUB-GOV-001";
    assert.throws(
      () => validateSource(broken),
      (error) =>
        error.code === "SOURCE_INVALID" &&
        /BLK-\[A-Z0-9-\]\+/u.test(error.message),
    );

    const duplicated = structuredClone(repo.source);
    duplicated.p0.push({ ...duplicated.p0[0] });
    assert.throws(
      () => validateSource(duplicated),
      (error) =>
        error.code === "SOURCE_INVALID" && /repete o id/u.test(error.message),
    );

    const promoted = structuredClone(repo.source);
    promoted.decisions.promotionEligible = "true";
    assert.throws(
      () => validateSource(promoted),
      (error) => error.code === "SOURCE_INVALID",
    );

    const missing = structuredClone(repo.source);
    missing.legacyCapabilities[0].sha = "f".repeat(40);
    assert.throws(
      () => projectProgramTruth({ root: repo.root, source: missing }),
      (error) =>
        error.code === "COMMIT_MISSING" && /MNY-SEED-001/u.test(error.message),
    );

    rmSync(join(repo.root, SOURCE));
    assert.throws(
      () => projectProgramTruth({ root: repo.root }),
      (error) => error.code === "SOURCE_MISSING",
    );
  } finally {
    rmSync(repo.dir, { recursive: true, force: true });
  }
});

test("prosa quebra em 80 colunas sem partir codigo ou link e tabelas saem alinhadas como o prettier", () => {
  const long =
    "Texto com `um trecho de codigo que tem espacos` e um [link com espaco](https://example.invalid/a) " +
    "seguido de palavras suficientes para forcar mais de uma linha de saida - inclusive um hifen solto.";
  const lines = wrap(long, { first: "- ", rest: "  " });
  assert.ok(lines.length > 1);
  for (const line of lines) {
    assert.ok([...line].length <= 80, line);
    assert.doesNotMatch(line.slice(2), /^(?:[-+*#>|]|\d+[.)])(?:\s|$)/u, line);
  }
  const joined = lines.join("\n");
  assert.ok(joined.includes("`um trecho de codigo que tem espacos`"));
  assert.ok(joined.includes("[link com espaco](https://example.invalid/a)"));
  assert.equal(joined.replace(/\n {2}/gu, " "), `- ${long}`);

  assert.equal(
    table(
      ["Nome", "Δ"],
      [
        ["`a`", "7"],
        ["`abc`", "214"],
      ],
      [null, "right"],
    ),
    [
      "| Nome  |   Δ |",
      "| ----- | --: |",
      "| `a`   |   7 |",
      "| `abc` | 214 |",
    ].join("\n"),
  );
});
