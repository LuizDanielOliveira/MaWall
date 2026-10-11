#!/usr/bin/env node
/**
 * Projetor deterministico do Program Truth (GO-TOOL-02).
 *
 * POR QUE EXISTE. `docs/program/` e uma projecao conservadora do git, e a
 * catraca `check-program-truth.mjs` reprova quando o `baseline_sha` fica mais
 * de MAX_DRIFT commits atras do HEAD ou quando `generated_at` fica mais de
 * MAX_AGE_DAYS antes da data do commit julgado. Ate 02/09/2026 a UNICA forma
 * de satisfazer a catraca era reescrever os tres markdown a mao: trocar o SHA,
 * redatar, recontar cada Δ e recalcular o digest. Foi esse trabalho manual que
 * fechou o PR #158 e derrubou o CI do #159 — e um gate cujo unico remedio e
 * digitacao vira, com o tempo, um gate que alguem desliga.
 *
 * O QUE ELE FAZ. Le DUAS fontes e so elas:
 *
 *   1. o git, no commit alvo (HEAD ou `--sha=<40 hex>`): data do commit,
 *      distancia em commits ate cada SHA citado (`git rev-list --count`),
 *      ancestralidade e a versao anterior de `current-state.md` para saber
 *      qual baseline esta sendo substituido;
 *   2. `docs/program/program-truth.source.json`, versionado e mantido a mao:
 *      capabilities legadas com a prova e o SHA de cada uma, as 26 P0, as
 *      paredes externas, as decisoes (gate de merge, `NO_GO`,
 *      `promotionEligible`) e as alegacoes `legacy_claimed_*`.
 *
 * E escreve os tres documentos que a catraca valida, exatamente na forma que
 * ela exige: bloco yaml com `baseline_sha`, `generated_at` e `derived_digest`;
 * `stale-table` e `p0-table` entre marcadores; `p0_total`/`p0_open` contados
 * da propria tabela; `blockers_total` contado dos cabecalhos `### \`BLK-\``.
 *
 * O QUE ELE NAO FAZ, de proposito. Nao decide GO, nao promove capability, nao
 * inventa evidencia e nao consulta rede. Tudo que so o control plane v4
 * externo saberia gerar (eventos vivos, evidencias vivas, validador) continua
 * `UNVERIFIED`; as contagens antigas continuam `legacy_claimed_*`. Para mudar
 * uma decisao ou registrar uma prova nova, edita-se o source e reprojeta-se —
 * a mudanca aparece no diff do source, revisavel, e nunca escondida numa
 * tabela regenerada.
 *
 * DETERMINISMO. `generated_at` e a data do COMMIT alvo (`git log -1
 * --format=%cs`), nunca o relogio de parede: duas execucoes sobre o mesmo SHA
 * produzem bytes identicos, hoje ou daqui a um mes, e o teste em
 * `scripts/tests/program-truth-projector.test.mjs` prova isso. O digest e
 * recalculado do conteudo com o MESMO algoritmo da catraca (sha256 das duas
 * tabelas canonicas, 16 hex), entao reancorar pelo projetor sempre muda o
 * digest — que e o que a afirmacao 4 da catraca exige.
 *
 * SAIDA JA NO FORMATO DO PRETTIER. As tabelas saem alinhadas coluna a coluna
 * como o prettier as deixaria e a prosa e quebrada em 80 colunas sem partir
 * trechos de codigo nem links; assim `prettier --check` sobre os tres
 * arquivos nao muda um byte e o commit e igual ao que o projetor produziu.
 *
 *   node scripts/project-program-truth.mjs                # reancora no HEAD
 *   node scripts/project-program-truth.mjs --sha=<40 hex> # num commit exato
 *   node scripts/project-program-truth.mjs --check        # reprojeta no
 *                                            baseline declarado e compara
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { programTruthMetadata } from "./lib/program-truth-markdown.mjs";

const ROOT = resolve(import.meta.dirname, "..");

export const SOURCE = "docs/program/program-truth.source.json";
export const CURRENT_STATE = "docs/program/current-state.md";
export const README = "docs/program/README.md";
export const BLOCKERS = "docs/program/blockers.md";
export const SOURCE_SCHEMA = "program-truth-source/1";

const FULL_SHA = /^[0-9a-f]{40}$/u;
const BLOCKER_ID = /^BLK-[A-Z0-9-]+$/u;

/** Largura da prosa; e a `printWidth` padrao do prettier. */
const WIDTH = 80;

export class ProgramTruthProjectionError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "ProgramTruthProjectionError";
    this.code = code;
  }
}

const fail = (code, message) => {
  throw new ProgramTruthProjectionError(message, code);
};

// ───────────────────────────────────────────────────────────────── git ──

function createGit(root) {
  const run = (args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const ok = (args) => {
    try {
      run(args);
      return true;
    } catch {
      return false;
    }
  };
  // Caminho do ROOT dentro do repositorio ("restaurant-os/" no monorepo,
  // vazio quando o ROOT e a propria raiz do git): `git show <sha>:<caminho>`
  // exige o caminho a partir da raiz.
  let prefix = null;
  return {
    head: () => run(["rev-parse", "--verify", "HEAD^{commit}"]),
    exists: (sha) => ok(["cat-file", "-e", `${sha}^{commit}`]),
    commitDate: (sha) => run(["log", "-1", "--format=%cs", sha]),
    countBetween: (from, to) =>
      Number(run(["rev-list", "--count", `${from}..${to}`])),
    isAncestor: (a, b) => ok(["merge-base", "--is-ancestor", a, b]),
    showAt(sha, relative) {
      prefix ??= run(["rev-parse", "--show-prefix"]);
      try {
        return execFileSync("git", ["show", `${sha}:${prefix}${relative}`], {
          cwd: root,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch {
        return null;
      }
    },
  };
}

// ────────────────────────────────────────────────────────────── source ──

function assertString(value, where) {
  if (typeof value !== "string" || value.length === 0) {
    fail("SOURCE_INVALID", `${SOURCE}: ${where} precisa ser texto nao vazio.`);
  }
}

function assertFullSha(value, where) {
  if (!FULL_SHA.test(value ?? "")) {
    fail(
      "SOURCE_INVALID",
      `${SOURCE}: ${where} = "${value}" nao e um SHA de 40 hex. Cite o commit inteiro (\`git rev-parse\`), nao a forma curta.`,
    );
  }
}

function assertArray(value, where) {
  if (!Array.isArray(value)) {
    fail("SOURCE_INVALID", `${SOURCE}: ${where} precisa ser uma lista.`);
  }
}

function assertUnique(ids, where) {
  const seen = new Set();
  for (const id of ids) {
    if (seen.has(id)) {
      fail("SOURCE_INVALID", `${SOURCE}: ${where} repete o id \`${id}\`.`);
    }
    seen.add(id);
  }
}

/**
 * Valida a forma do source antes de qualquer git. O projetor falha fechado:
 * um source capenga nao vira documento capenga com cara de projecao.
 */
export function validateSource(source) {
  if (source?.schema !== SOURCE_SCHEMA) {
    fail(
      "SOURCE_INVALID",
      `${SOURCE}: \`schema\` precisa ser "${SOURCE_SCHEMA}" (achei "${source?.schema}").`,
    );
  }
  assertString(source.candidate?.branch, "candidate.branch");

  const { decisions } = source;
  assertString(decisions?.mergeGate, "decisions.mergeGate");
  assertString(decisions.mergeSummary, "decisions.mergeSummary");
  assertString(decisions.mergeReason, "decisions.mergeReason");
  assertString(decisions.publicGate, "decisions.publicGate");
  if (typeof decisions.promotionEligible !== "boolean") {
    fail(
      "SOURCE_INVALID",
      `${SOURCE}: decisions.promotionEligible precisa ser booleano.`,
    );
  }
  assertArray(decisions.publicMissing, "decisions.publicMissing");
  assertArray(decisions.publicNotes, "decisions.publicNotes");

  assertString(source.gates?.current?.id, "gates.current.id");
  assertString(source.gates.current.name, "gates.current.name");
  assertString(source.gates.next?.id, "gates.next.id");
  assertString(source.gates.next.name, "gates.next.name");

  const cp = source.controlPlane;
  for (const key of [
    "version",
    "generation",
    "liveLedgerEvents",
    "liveEvidenceRecords",
  ]) {
    assertString(cp?.[key], `controlPlane.${key}`);
  }
  for (const key of [
    "ledgerEvents",
    "ledgerItems",
    "registryCapabilities",
    "blockersTotal",
    "blockersOpen",
  ]) {
    if (!Number.isInteger(cp.legacyClaimed?.[key])) {
      fail(
        "SOURCE_INVALID",
        `${SOURCE}: controlPlane.legacyClaimed.${key} precisa ser inteiro.`,
      );
    }
  }
  assertFullSha(cp.v3Snapshot?.sha, "controlPlane.v3Snapshot.sha");
  for (const key of ["manifestEntries", "filesObserved"]) {
    if (!Number.isInteger(cp.v3Snapshot[key])) {
      fail(
        "SOURCE_INVALID",
        `${SOURCE}: controlPlane.v3Snapshot.${key} precisa ser inteiro.`,
      );
    }
  }
  assertArray(cp.notes, "controlPlane.notes");
  if (cp.authority !== undefined) {
    // Autoridade do Program Truth (11/10/2026): o repositorio versionado mais o
    // recibo GO assinado pelo dono, no lugar do control plane v4 que nunca
    // foi versionado. O escopo apontado aqui e lido pelo projetor.
    assertString(cp.authority?.kind, "controlPlane.authority.kind");
    assertString(cp.authority.decision, "controlPlane.authority.decision");
    assertString(cp.authority.scope, "controlPlane.authority.scope");
  }

  assertArray(source.evidence, "evidence");
  source.evidence.forEach((row, index) => {
    assertString(row?.label, `evidence[${index}].label`);
    assertString(row.result, `evidence[${index}].result`);
    assertFullSha(row.sha, `evidence[${index}].sha`);
    assertString(row.evidence, `evidence[${index}].evidence`);
    if (row.summary !== null) {
      assertString(row.summary, `evidence[${index}].summary`);
    }
  });
  assertArray(source.evidenceNotes, "evidenceNotes");

  assertArray(source.legacyCapabilities, "legacyCapabilities");
  source.legacyCapabilities.forEach((row, index) => {
    assertString(row?.id, `legacyCapabilities[${index}].id`);
    assertString(row.legacyProof, `legacyCapabilities[${index}].legacyProof`);
    assertFullSha(row.sha, `legacyCapabilities[${index}].sha`);
  });
  assertUnique(
    source.legacyCapabilities.map((row) => row.id),
    "legacyCapabilities",
  );

  assertString(source.governance?.ruleset?.name, "governance.ruleset.name");
  assertString(source.governance.ruleset.url, "governance.ruleset.url");
  assertArray(source.governance.requiredChecks, "governance.requiredChecks");
  assertArray(source.governance.notes, "governance.notes");

  assertArray(source.p0, "p0");
  source.p0.forEach((row, index) => {
    assertString(row?.id, `p0[${index}].id`);
    assertString(row.candidateState, `p0[${index}].candidateState`);
    assertString(row.gate, `p0[${index}].gate`);
    assertString(row.historicalExecution, `p0[${index}].historicalExecution`);
    assertString(row.nextStep, `p0[${index}].nextStep`);
    if (row.lastLedgerEvent !== null) {
      assertString(
        row.lastLedgerEvent?.event,
        `p0[${index}].lastLedgerEvent.event`,
      );
      assertFullSha(
        row.lastLedgerEvent.sha,
        `p0[${index}].lastLedgerEvent.sha`,
      );
    }
  });
  assertUnique(
    source.p0.map((row) => row.id),
    "p0",
  );

  const blockers = source.blockers;
  assertString(blockers?.source, "blockers.source");
  assertFullSha(blockers.snapshotSha, "blockers.snapshotSha");
  assertString(blockers.rereadDate, "blockers.rereadDate");
  assertFullSha(blockers.evaluatorSha, "blockers.evaluatorSha");
  assertArray(blockers.preamble, "blockers.preamble");
  assertArray(blockers.groups, "blockers.groups");
  const ids = [];
  blockers.groups.forEach((group, g) => {
    assertString(group?.letter, `blockers.groups[${g}].letter`);
    assertString(group.title, `blockers.groups[${g}].title`);
    assertArray(group.blockers, `blockers.groups[${g}].blockers`);
    group.blockers.forEach((blocker, b) => {
      const where = `blockers.groups[${g}].blockers[${b}]`;
      assertString(blocker?.id, `${where}.id`);
      // A catraca conta `### \`BLK-...\``; um id fora do padrao sumiria da
      // contagem e derrubaria `blockers_total` sem que ninguem soubesse por que.
      if (!BLOCKER_ID.test(blocker.id)) {
        fail(
          "SOURCE_INVALID",
          `${SOURCE}: ${where}.id = "${blocker.id}" nao segue \`BLK-[A-Z0-9-]+\`, que e o que a catraca conta.`,
        );
      }
      assertString(blocker.title, `${where}.title`);
      if (blocker.resolution !== undefined) {
        assertString(blocker.resolution, `${where}.resolution`);
        assertString(blocker.resolutionNote, `${where}.resolutionNote`);
      }
      assertArray(blocker.bullets, `${where}.bullets`);
      blocker.bullets.forEach((bullet, i) => {
        if (!Array.isArray(bullet) || bullet.length !== 2) {
          fail(
            "SOURCE_INVALID",
            `${SOURCE}: ${where}.bullets[${i}] precisa ser [rotulo, texto].`,
          );
        }
        assertString(bullet[0], `${where}.bullets[${i}][0]`);
        assertString(bullet[1], `${where}.bullets[${i}][1]`);
      });
      ids.push(blocker.id);
    });
  });
  assertUnique(ids, "blockers");
  return source;
}

export function loadSource(root) {
  let raw;
  try {
    raw = readFileSync(resolve(root, SOURCE), "utf8");
  } catch {
    fail(
      "SOURCE_MISSING",
      `${SOURCE}: arquivo ausente. O projetor nao inventa fatos: sem o source versionado nao ha o que projetar.`,
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    fail("SOURCE_INVALID", `${SOURCE}: JSON invalido (${error.message}).`);
  }
  return validateSource(parsed);
}

/**
 * O escopo de release apontado por `controlPlane.authority.scope` (11/10/2026).
 *
 * O projetor le do escopo SO a classificacao de cada parede e a
 * aplicabilidade dos gates, para escrever ao lado de cada blocker se ele
 * conta para o escopo e com que prova. A validacao inteira do escopo (provas,
 * capacidades, P0, travas) e do avaliador do release
 * (`scripts/lib/release-scope.mjs`); aqui a regra e a mesma de sempre, falhar
 * fechado: uma parede do source sem classificacao reprova a projecao, porque
 * o que nao foi classificado nao pode sumir da conta em silencio.
 */
export function loadReleaseScope(root, source) {
  const authority = source.controlPlane?.authority;
  if (!authority) return null;
  const relative = authority.scope.replace(/^restaurant-os\//u, "");
  let raw;
  try {
    raw = readFileSync(resolve(root, relative), "utf8");
  } catch {
    fail(
      "SCOPE_MISSING",
      `${SOURCE}: controlPlane.authority.scope aponta para ${relative}, que nao existe.`,
    );
  }
  let scope;
  try {
    scope = JSON.parse(raw);
  } catch (error) {
    fail("SCOPE_INVALID", `${relative}: JSON invalido (${error.message}).`);
  }
  const ids = source.blockers.groups.flatMap((group) =>
    group.blockers.map((blocker) => blocker.id),
  );
  for (const id of ids) {
    const classification = scope?.walls?.[id]?.classification;
    if (!["IN_SCOPE", "OUT_OF_SCOPE"].includes(classification)) {
      fail(
        "SCOPE_INVALID",
        `${relative}: a parede ${id} nao esta classificada como IN_SCOPE ou OUT_OF_SCOPE.`,
      );
    }
  }
  for (const id of Object.keys(scope?.walls ?? {})) {
    if (!ids.includes(id)) {
      fail(
        "SCOPE_INVALID",
        `${relative}: classifica ${id}, que nao existe no source do Program Truth.`,
      );
    }
  }
  return { scope, relative, path: authority.scope };
}

/** `restaurant-os/docs/releases/x.md` -> `../releases/x.md` (de docs/program). */
const programLink = (repoPath) =>
  repoPath.startsWith("restaurant-os/docs/")
    ? `../${repoPath.slice("restaurant-os/docs/".length)}`
    : `../../../${repoPath}`;

/** As provas exigidas por gate aplicavel — a conta de `gateRequirements`. */
function scopeGateRows(source, releaseScope) {
  const { scope } = releaseScope;
  return Object.entries(scope.gates ?? {}).map(([id, gate]) => {
    if (gate.applicable !== true) {
      return [
        code(id),
        gate.name,
        `não aplicável ao ${scope.scopeId}`,
        gate.reason,
      ];
    }
    const proofs = new Set(gate.extraProofs ?? []);
    for (const row of source.p0) {
      if (row.gate !== id || scope.p0?.[row.id]?.scope !== "IN") continue;
      for (const proof of scope.p0[row.id].proofs ?? []) proofs.add(proof);
    }
    const list = [...proofs].sort().map(code).join(", ");
    return [
      code(id),
      gate.name,
      "aplicável",
      list ||
        "só condições da promoção (atestação, verify, Program Truth, assinatura)",
    ];
  });
}

function scopeBullets(releaseScope, id) {
  if (!releaseScope) return [];
  const wall = releaseScope.scope.walls[id];
  const scopeId = releaseScope.scope.scopeId;
  const list = (items) => items.map(code).join(", ");
  const detail =
    wall.classification === "IN_SCOPE"
      ? [
          wall.proofs?.length
            ? `Provas de produção: ${list(wall.proofs)}.`
            : "",
          wall.promotion?.length ? `Na promoção: ${list(wall.promotion)}.` : "",
          wall.gateSuites?.length
            ? `Suítes que a atestação do gate precisa rodar: ${wall.gateSuites.length} (lista no escopo).`
            : "",
        ]
      : [wall.enforcement?.length ? `Trava: ${list(wall.enforcement)}.` : ""];
  const lines = [
    bullet(
      [
        `**Escopo ${scopeId}:** ${code(wall.classification)} — ${wall.reason}`,
        ...detail,
      ]
        .filter(Boolean)
        .join(" "),
    ),
  ];
  if (wall.ownerCheck) {
    lines.push(bullet(`**O dono confere:** ${wall.ownerCheck}`));
  }
  return lines;
}

function scopeSummary(source, releaseScope) {
  const { scope } = releaseScope;
  const rows = ["IN_SCOPE", "OUT_OF_SCOPE"].map((classification) => {
    const walls = source.blockers.groups
      .flatMap((group) => group.blockers)
      .filter(
        (blocker) => scope.walls[blocker.id].classification === classification,
      );
    const open = walls.filter(
      (blocker) => blocker.resolution !== "RESOLVED_PROVEN",
    );
    return [code(classification), String(walls.length), String(open.length)];
  });
  return [
    `## Escopo ${scope.scopeId}`,
    paragraph(
      `O [escopo ${scope.scopeId}](${programLink(releaseScope.path)}) é o que está ligado em produção, e nada além (decisão delegada pelo dono em ${dateBr(scope.decision.date)}: [decisão](${programLink(scope.decision.path)})). Cada parede abaixo diz se conta para ele: ${code("IN_SCOPE")} exige a prova nomeada para o GO; ${code("OUT_OF_SCOPE")} não bloqueia o ${scope.scopeId} porque a capacidade dela está desligada e a trava nomeada a segura — e a leitura ${code("escopo-producao")} prova isso antes da promoção. Classificar não fecha parede: as ${code("OUT_OF_SCOPE")} continuam abertas para qualquer escopo que as ligue.`,
    ),
    table(["Classificação", "Paredes", "Abertas"], rows, [
      null,
      "right",
      "right",
    ]),
  ];
}

// ─────────────────────────────────────────────────── forma do markdown ──

/** Largura visivel; os documentos so usam caracteres de largura 1. */
const width = (text) => [...text].length;

const code = (text) => `\`${text}\``;
const short = (sha) => sha.slice(0, 8);

/** `2026-09-02` -> `02/09/2026`, a forma que o dono le. */
const dateBr = (iso) => iso.split("-").reverse().join("/");

/** `1422` -> `1.422`, sem depender do ICU da maquina. */
const ptNumber = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/gu, ".");

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Trechos que a quebra de linha nao pode partir: codigo inline e links.
const ATOMIC = /`[^`\n]*`|\[[^\]\n]*\]\([^)\s]*\)/gu;
// Palavra que, sozinha no inicio de uma linha, abriria um bloco markdown.
const BLOCK_START = /^(?:[-+*#>|]|\d+[.)])$/u;

/**
 * Quebra prosa em WIDTH colunas de forma deterministica e estavel sob o
 * prettier (proseWrap "preserve" mantem as quebras que ja existem). Nunca
 * parte um trecho de codigo ou um link, e nunca comeca uma linha com uma
 * palavra que o markdown leria como marcador de bloco.
 */
export function wrap(text, { first = "", rest = "" } = {}) {
  const protectedText = text.replace(ATOMIC, (span) =>
    span.replace(/ /gu, "\u0000"),
  );
  const words = protectedText
    .split(" ")
    .filter(Boolean)
    .map((word) => word.replace(/\u0000/gu, " "));
  const lines = [];
  let line = first;
  let hasWord = false;
  for (const word of words) {
    if (!hasWord) {
      line += word;
      hasWord = true;
      continue;
    }
    const candidate = `${line} ${word}`;
    if (width(candidate) <= WIDTH || BLOCK_START.test(word)) {
      line = candidate;
    } else {
      lines.push(line);
      line = rest + word;
    }
  }
  lines.push(line);
  return lines;
}

const paragraph = (text) => wrap(text).join("\n");
const bullet = (text) => wrap(text, { first: "- ", rest: "  " }).join("\n");
const quote = (text) => wrap(text, { first: "> ", rest: "> " }).join("\n");

/**
 * Tabela markdown ja alinhada como o prettier a deixaria: cada coluna com a
 * largura da maior celula, colunas `right` preenchidas a esquerda e separador
 * `---:`. Assim o commit e o byte que o projetor escreveu.
 */
export function table(headers, rows, aligns = []) {
  const all = [headers, ...rows];
  const widths = headers.map((_, i) =>
    Math.max(3, ...all.map((row) => width(row[i]))),
  );
  const cell = (text, i) => {
    const pad = " ".repeat(widths[i] - width(text));
    return aligns[i] === "right" ? pad + text : text + pad;
  };
  const line = (row) => `| ${row.map(cell).join(" | ")} |`;
  const separator = `| ${widths
    .map((w, i) =>
      aligns[i] === "right" ? `${"-".repeat(w - 1)}:` : "-".repeat(w),
    )
    .join(" | ")} |`;
  return [line(headers), separator, ...rows.map(line)].join("\n");
}

const yaml = (entries) =>
  ["```yaml", ...entries.map(([key, value]) => `${key}: ${value}`), "```"].join(
    "\n",
  );

const marked = (name, body) =>
  [`<!-- ${name}:start -->`, "", body, "", `<!-- ${name}:end -->`].join("\n");

const doc = (blocks) => `${blocks.filter(Boolean).join("\n\n")}\n`;

// ───────────────────────────────────────── digest (igual ao da catraca) ──

function canonical(text) {
  return text
    .split("\n")
    .map((line) => line.trim().replace(/\s*\|\s*/gu, "|"))
    .filter((line) => line.length > 0)
    .join("\n");
}

function digestOf(parts) {
  const hash = createHash("sha256");
  for (const [label, text] of parts) hash.update(`${label}\n${text}\n`);
  return hash.digest("hex").slice(0, 16);
}

// ─────────────────────────────────────────────────── fatos derivados ──

/**
 * Tudo que vem do git para um alvo: data, distancias e o baseline que esta
 * sendo substituido. Falha fechado quando um SHA citado nao existe no clone —
 * um Δ inventado seria pior que nenhum.
 */
function deriveFacts(git, source, target) {
  const deltas = new Map();
  const delta = (sha, where) => {
    if (!deltas.has(sha)) {
      if (!git.exists(sha)) {
        fail(
          "COMMIT_MISSING",
          `${where} cita o commit ${sha}, que nao existe neste clone. Use um clone completo (\`fetch-depth: 0\`) ou corrija o SHA no source.`,
        );
      }
      deltas.set(sha, {
        count: git.countBetween(sha, target),
        ancestor: git.isAncestor(sha, target),
      });
    }
    return deltas.get(sha);
  };

  const generatedAt = git.commitDate(target);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(generatedAt)) {
    fail(
      "GIT_DATE_INVALID",
      `git nao devolveu a data do commit ${target} em YYYY-MM-DD (achei "${generatedAt}").`,
    );
  }

  // O baseline substituido e o que o documento COMMITTADO no alvo declara —
  // funcao so do git e do alvo, o que mantem a saida identica entre execucoes.
  const committed = git.showAt(target, CURRENT_STATE);
  const previousBaseline = committed
    ? programTruthMetadata(committed, "baseline_sha")
    : null;
  let supersedes = null;
  if (previousBaseline && FULL_SHA.test(previousBaseline)) {
    const exists = git.exists(previousBaseline);
    const ancestor = exists && git.isAncestor(previousBaseline, target);
    supersedes = {
      sha: previousBaseline,
      exists,
      ancestor,
      distance: ancestor ? git.countBetween(previousBaseline, target) : null,
    };
  }

  return { target, generatedAt, supersedes, delta };
}

// ───────────────────────────────────────────────────────── renderers ──

const shaCell = (sha, { ancestor }) =>
  ancestor ? code(short(sha)) : `${code(short(sha))} (não ancestral)`;

function renderStaleTable(source, facts) {
  return table(
    ["Capability", "Prova legado", "SHA", "Δ", "Estado conservador"],
    source.legacyCapabilities.map((row) => {
      const d = facts.delta(row.sha, `legacyCapabilities \`${row.id}\``);
      // Sempre UNPROVEN: esta tabela existe para provas de OUTRO SHA. Uma prova
      // same-SHA entra em `evidence`, nao aqui — e quem a registra e o humano.
      return [
        code(row.id),
        row.legacyProof,
        shaCell(row.sha, d),
        String(d.count),
        "UNPROVEN",
      ];
    }),
    [null, null, null, "right", null],
  );
}

function renderP0Table(source, facts) {
  return table(
    [
      "Capability",
      "Estado no candidato",
      "Gate",
      "Execução histórica",
      "Último evento no ledger",
      "Parede declarada / próximo passo",
    ],
    source.p0.map((row) => {
      let ledger = "—";
      if (row.lastLedgerEvent) {
        const { event, sha } = row.lastLedgerEvent;
        const d = facts.delta(sha, `p0 \`${row.id}\` lastLedgerEvent`);
        ledger = `${event} · ${shaCell(sha, d)} · Δ${d.count}`;
      }
      return [
        code(row.id),
        row.candidateState,
        row.gate,
        row.historicalExecution,
        ledger,
        row.nextStep,
      ];
    }),
  );
}

function renderCurrentState(
  source,
  facts,
  staleTable,
  digest,
  releaseScope = null,
) {
  const { target, generatedAt, supersedes } = facts;
  const t = short(target);
  const cp = source.controlPlane;
  const claimed = cp.legacyClaimed;
  const v3 = facts.delta(cp.v3Snapshot.sha, "controlPlane.v3Snapshot");

  let supersession;
  if (!supersedes) {
    supersession =
      "Esta é a primeira projeção versionada por este projetor; não há baseline anterior a substituir.";
  } else if (supersedes.ancestor) {
    supersession = `Esta projeção substitui a ancorada em ${code(short(supersedes.sha))}, ${plural(supersedes.distance, "commit", "commits")} atrás na mesma linha de história.`;
  } else if (supersedes.exists) {
    supersession = `Esta projeção substitui a ancorada em ${code(short(supersedes.sha))}. Esse commit existe, mas não é ancestral de ${code(t)}: outra linha de história (squash ou rebase). Por isso ${code(short(supersedes.sha))} não pode continuar como baseline.`;
  } else {
    supersession = `Esta projeção substitui a ancorada em ${code(short(supersedes.sha))}, que não existe neste clone.`;
  }

  const evidenceRows = source.evidence.map((row) => {
    const d = facts.delta(row.sha, `evidence "${row.label}"`);
    return [
      row.label,
      row.result,
      shaCell(row.sha, d),
      String(d.count),
      row.evidence,
    ];
  });

  return doc([
    "# Estado atual do programa — derivado",
    quote(
      `Projeção conservadora do Git para ${code(`${source.candidate.branch}@${t}`)}, gerada por ${code("scripts/project-program-truth.mjs")}. Não há fonte do Control Plane v4 disponível ou versionada; nenhum estado antigo é promovido sem prova atual no SHA exato.`,
    ),
    yaml([
      ["baseline_sha", target],
      ["baseline_short", t],
      ["generated_at", generatedAt],
      ["derived_digest", digest],
      ["supersedes_sha", supersedes ? supersedes.sha : "none"],
      ["control_plane_version", cp.version],
      ["control_plane_generation", cp.generation],
      ["live_ledger_events", cp.liveLedgerEvents],
      ["live_evidence_records", cp.liveEvidenceRecords],
      ["legacy_claimed_ledger_events", claimed.ledgerEvents],
      ["legacy_claimed_ledger_items", claimed.ledgerItems],
      ["legacy_claimed_registry_capabilities", claimed.registryCapabilities],
      ["legacy_claimed_blockers_total", claimed.blockersTotal],
      ["legacy_claimed_blockers_open", claimed.blockersOpen],
    ]),
    "## 0. Ancoragem e supersessão",
    [
      `- **Candidato reancorado:** ${code(target)}`,
      `- **Branch:** ${code(source.candidate.branch)}`,
      `- **Data do commit alvo:** ${generatedAt}`,
      `- **Projetor:** ${code(`node scripts/project-program-truth.mjs --sha=${target}`)}`,
      `- **Gate de merge:** ${code(source.decisions.mergeGate)}`,
      `- **Gate público:** ${code(source.decisions.publicGate)}`,
    ].join("\n"),
    paragraph(supersession),
    paragraph(
      "Os commits que contêm esta projeção ficam à frente do candidato técnico: um arquivo dentro de um commit não pode conter o próprio SHA. O CI deve rodar de novo no HEAD final da projeção antes do merge.",
    ),
    "## 1. Evidência same-SHA",
    table(["Prova", "Resultado", "SHA", "Δ", "Evidência"], evidenceRows, [
      null,
      null,
      null,
      "right",
      null,
    ]),
    ...source.evidenceNotes.map(paragraph),
    paragraph(
      `Δ é ${code(`git rev-list --count <sha>..${t}`)}: zero significa prova same-SHA; qualquer outro valor é evidência de outro SHA, ainda que de árvore equivalente, e não substitui a prova do candidato.`,
    ),
    "## 2. Control plane indisponível e legado não promovido",
    paragraph(
      `Não foi encontrada fonte v4 disponível ou versionada. O pacote v3 existe apenas fora do repositório, sem ${code(".git")}, e continua ancorado em ${code(short(cp.v3Snapshot.sha))}, ${plural(v3.count, "commit", "commits")} atrás de ${code(t)}. Seu ${code("MANIFEST.sha256")} valida ${ptNumber(cp.v3Snapshot.manifestEntries)} entradas, mas foram observados ${ptNumber(cp.v3Snapshot.filesObserved)} arquivos; logo ele não autentica o pacote inteiro nem permite projetar o estado atual de forma determinística. O validador do control plane (${code("validators/validate.py")}) também não está versionado: sua saída é ${code("UNVERIFIED")} aqui.`,
    ),
    ...cp.notes.map(paragraph),
    cp.authority && releaseScope
      ? paragraph(
          `**Autoridade:** ${code(cp.authority.kind)} — [decisão do dono](${programLink(cp.authority.decision)}) e [escopo ${releaseScope.scope.scopeId}](${programLink(releaseScope.path)}). O escopo classifica as ${source.blockers.groups.reduce((n, group) => n + group.blockers.length, 0)} paredes de ${code("blockers.md")}; o avaliador do release (${code("scripts/lib/release-scope.mjs")}) deriva dele e das provas de ${code("docs/releases/evidence/go-w1/")} os bloqueios ${code("PROGRAM_GATES_INCONCLUSIVE")} e ${code("PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING")}; o GO só existe com o recibo assinado pelo dono em ${code("docs/releases/evidence/go/")}.`,
        )
      : null,
    paragraph(
      `As alegações legadas — ${ptNumber(claimed.ledgerEvents)} eventos, ${ptNumber(claimed.ledgerItems)} itens, ${ptNumber(claimed.registryCapabilities)} capabilities, ${ptNumber(claimed.blockersTotal)} blockers e ${ptNumber(claimed.blockersOpen)} blockers abertos — permanecem identificadas como ${code("legacy_claimed_*")}, não como prova do candidato. Este projetor as copia do source; não as verifica.`,
    ),
    "## 3. Provas antigas e distância real",
    paragraph(
      `O snapshot operacional legado ${code(short(cp.v3Snapshot.sha))} está ${plural(v3.count, "commit", "commits")} atrás de ${code(t)}. Cada linha abaixo é uma prova de outro SHA; o estado conservador é sempre ${code("UNPROVEN")} até existir prova same-SHA registrada em ${code("evidence")}.`,
    ),
    marked("stale-table", staleTable),
    "## 4. Decisão por efeito",
    paragraph(
      `**Merge:** ${code(source.decisions.mergeGate)}. ${source.decisions.mergeReason}`,
    ),
    paragraph(
      `**Lançamento público:** ${code(source.decisions.publicGate)}, ${code(`promotionEligible: ${source.decisions.promotionEligible}`)}. Permanecem obrigatórias provas atuais de:`,
    ),
    source.decisions.publicMissing
      .map((item, index, list) =>
        bullet(`${item}${index === list.length - 1 ? "." : ";"}`),
      )
      .join("\n"),
    ...source.decisions.publicNotes.map(paragraph),
    paragraph(
      `Esta projeção não decide GO. O projetor só recalcula âncora, data, distâncias e digest a partir do git; as decisões acima vêm de ${code("program-truth.source.json")} e só mudam por edição revisável desse arquivo, com a prova same-SHA correspondente.`,
    ),
    "## 5. Como conferir",
    [
      "```bash",
      "node scripts/check-program-truth.mjs",
      "node scripts/project-program-truth.mjs --check",
      "```",
    ].join("\n"),
    paragraph(
      `A primeira linha é a catraca do CI (âncora, frescor, autoconsistência e rederivação). A segunda reprojeta os três documentos no ${code("baseline_sha")} declarado e reprova se algum deles foi editado à mão em vez de regenerado.`,
    ),
  ]);
}

function renderReadme(source, facts, p0Table, releaseScope = null) {
  const { target, generatedAt } = facts;
  const t = short(target);
  const cp = source.controlPlane;
  const v3 = facts.delta(cp.v3Snapshot.sha, "controlPlane.v3Snapshot");
  const p0Total = source.p0.length;
  const p0Open = source.p0.filter(
    (row) => row.candidateState !== "ACCEPTED",
  ).length;
  const blockersTotal = source.blockers.groups.reduce(
    (n, group) => n + group.blockers.length,
    0,
  );

  const summaryRows = [
    [
      "Candidato reancorado",
      `${code(target)}, ${code(source.candidate.branch)}`,
    ],
    [
      "Control Plane v4",
      "indisponível e não versionado; nenhuma contagem viva promovida",
    ],
    [
      "Pacote v3",
      `externo, sem Git e parcial; ${code("MANIFEST.sha256")} cobre ${ptNumber(cp.v3Snapshot.manifestEntries)} de ${ptNumber(cp.v3Snapshot.filesObserved)} arquivos`,
    ],
    ...source.evidence
      .filter((row) => row.summary !== null)
      .map((row) => {
        const d = facts.delta(row.sha, `evidence "${row.label}"`);
        return [
          row.label,
          `${row.summary} (SHA ${shaCell(row.sha, d)}, Δ${d.count})`,
        ];
      }),
    [
      "Merge",
      `${code(source.decisions.mergeGate)} ${source.decisions.mergeSummary}`,
    ],
    [
      "Lançamento público",
      `${code(source.decisions.publicGate)}; ${code(`promotionEligible: ${source.decisions.promotionEligible}`)}`,
    ],
  ];

  const gates = source.gates;
  const governance = source.governance;
  const checks = governance.requiredChecks.map(code);
  const checksText =
    checks.length > 1
      ? `${checks.slice(0, -1).join(", ")} e ${checks.at(-1)}`
      : checks.join("");

  return doc([
    "# Verdade do programa — ponto de entrada único",
    quote(
      `Projeção conservadora do Git, gerada por ${code("scripts/project-program-truth.mjs")}. O Git decide o candidato; checks exact-SHA provam o código. O Control Plane v4 não está disponível nem versionado nesta reancoragem.`,
    ),
    yaml([
      ["baseline_sha", target],
      ["generated_at", generatedAt],
      ["p0_total", p0Total],
      ["p0_open", p0Open],
    ]),
    table(["Fonte", `Estado em ${dateBr(generatedAt)}`], summaryRows),
    paragraph(
      `Não existe fonte v4 local ou versionada que permita recalcular geração, eventos ou evidências. O v3 encontrado fora do repositório continua ancorado em ${code(short(cp.v3Snapshot.sha))}, hoje Δ${v3.count}; seu manifesto verifica somente ${ptNumber(cp.v3Snapshot.manifestEntries)} entradas entre ${ptNumber(cp.v3Snapshot.filesObserved)} arquivos observados. Esta projeção, portanto, conserva estados antigos como históricos e falha fechado em ${code("UNPROVEN")}; não inventa uma nova geração do control plane.`,
    ),
    "Os documentos deste diretório são:",
    [
      bullet(
        `[${code("current-state.md")}](./current-state.md): candidato, evidências e decisões;`,
      ),
      bullet(
        `[${code("blockers.md")}](./blockers.md): ${blockersTotal} paredes externas preservadas;`,
      ),
      bullet(
        `[${code("program-truth.source.json")}](./program-truth.source.json): os fatos mantidos à mão de que os três markdown derivam — edite aqui, nunca neles;`,
      ),
      bullet(
        `[${code("project-program-truth.mjs")}](../../scripts/project-program-truth.mjs): projetor determinístico que regenera os três markdown a partir do git e do source;`,
      ),
      bullet(
        `[${code("check-program-truth.mjs")}](../../scripts/check-program-truth.mjs): catraca de âncora, frescor, autoconsistência e rederivação.`,
      ),
    ].join("\n"),
    "## Governança do merge",
    paragraph(
      `O ruleset [${code(governance.ruleset.name)}](${governance.ruleset.url}) exige ${checksText}, com branch atualizada e threads resolvidas. ${governance.notes.join(" ")}`,
    ),
    paragraph(
      `A projeção versionada ficará alguns commits à frente de ${code(t)}. Isso é esperado: um commit não pode conter o próprio SHA. O merge só pode ocorrer depois de os checks repetirem no HEAD final e um receipt JIT vincular exatamente esse SHA.`,
    ),
    "## P0",
    paragraph(
      `Das ${p0Total} capabilities P0, ${p0Open} continuam abertas nesta projeção conservadora. As colunas de execução e de ledger abaixo são históricas: ${code("ACCEPTED")} em ${code(short(cp.v3Snapshot.sha))}, hoje Δ${v3.count}, não é aceitação do candidato.`,
    ),
    marked("p0-table", p0Table),
    "## Gates",
    paragraph(
      `**Gate corrente:** ${code(gates.current.id)} (${gates.current.name}). **Próximo:** ${code(gates.next.id)} (${gates.next.name}). Para o merge desta projeção, o code gate pode ficar verde sem promover G0–G6. Para o lançamento público, permanecem obrigatórias provas atuais de:`,
    ),
    source.decisions.publicMissing
      .map((item, index, list) =>
        bullet(`${item}${index === list.length - 1 ? "." : ";"}`),
      )
      .join("\n"),
    ...source.decisions.publicNotes.map(paragraph),
    "Por isso, **merge aprovado não significa deploy aprovado**.",
    ...(releaseScope
      ? [
          `### Gates sobre o escopo ${releaseScope.scope.scopeId}`,
          paragraph(
            `O [escopo ${releaseScope.scope.scopeId}](${programLink(releaseScope.path)}) é o que está ligado em produção. Gate aplicável sai ${code("PASS")} só com toda prova de produção exigida versionada e válida em ${code("docs/releases/evidence/go-w1/")}; a avaliação roda no preflight (${code("versioned-candidate-manifest")}) e em ${code("pnpm release:promote")}.`,
          ),
          table(
            [
              "Gate",
              "Nome",
              `Escopo ${releaseScope.scope.scopeId}`,
              "Provas de produção exigidas",
            ],
            scopeGateRows(source, releaseScope),
          ),
        ]
      : []),
    "## Como regenerar",
    paragraph(
      `A catraca ${code("check-program-truth.mjs")} reprova quando ${code("baseline_sha")} fica mais de ${code("MAX_DRIFT")} commits atrás do HEAD ou quando ${code("generated_at")} fica mais de ${code("MAX_AGE_DAYS")} dias antes da data do commit julgado. Antes de abrir (ou reexecutar o CI de) um PR que vai estourar um desses tetos, rode o projetor no HEAD da branch e commite os três markdown junto com o source:`,
    ),
    [
      "```bash",
      "pnpm project:program-truth                      # reancora no HEAD",
      "node scripts/project-program-truth.mjs --sha=<40 hex>   # num commit exato",
      "node scripts/check-program-truth.mjs            # confere a saída",
      "```",
    ].join("\n"),
    paragraph(
      `O projetor lê só o git e ${code("program-truth.source.json")}: ${code("generated_at")} é a data do commit alvo, cada Δ é ${code("git rev-list --count")}, e ${code("derived_digest")} é recalculado do conteúdo. Ele não decide GO, não promove capability e não inventa evidência — para registrar uma prova nova ou mudar uma decisão, edite o source e reprojete; a mudança aparece no diff do source. Duas execuções sobre o mesmo SHA produzem bytes idênticos, e ${code("--check")} reprojeta no baseline declarado e reprova qualquer edição manual dos três markdown.`,
    ),
    "## Como conferir",
    ["```bash", "node scripts/check-program-truth.mjs", "```"].join("\n"),
    "O gate é determinístico por commit e reprova reancoragem sem rederivação.",
  ]);
}

function renderBlockers(source, facts, releaseScope = null) {
  const { target, generatedAt } = facts;
  const t = short(target);
  const cp = source.controlPlane;
  const b = source.blockers;
  const snapshot = facts.delta(b.snapshotSha, "blockers.snapshotSha");

  const all = b.groups.flatMap((group) => group.blockers);
  const total = all.length;
  const resolved = all.filter(
    (blocker) => blocker.resolution === "RESOLVED_PROVEN",
  ).length;
  const open = total - resolved;

  const groupRows = b.groups.map((group) => {
    const groupResolved = group.blockers.filter(
      (blocker) => blocker.resolution === "RESOLVED_PROVEN",
    ).length;
    return [
      group.title,
      String(group.blockers.length),
      String(group.blockers.length - groupResolved),
      String(groupResolved),
    ];
  });

  const sections = b.groups.flatMap((group) => [
    `## ${group.letter} — ${group.title}`,
    ...group.blockers.flatMap((blocker) => [
      `### ${code(blocker.id)} · ${blocker.title}`,
      [
        ...(blocker.resolution
          ? [
              bullet(
                `**Resolução:** ${code(blocker.resolution)} — ${blocker.resolutionNote}`,
              ),
            ]
          : []),
        ...scopeBullets(releaseScope, blocker.id),
        ...blocker.bullets.map(([label, text]) =>
          // Rotulo que termina em "." e um paragrafo destacado, nao um campo.
          bullet(
            label.endsWith(".")
              ? `**${label}** ${text}`
              : `**${label}:** ${text}`,
          ),
        ),
      ].join("\n"),
    ]),
  ]);

  return doc([
    `# Paredes externas — ${total} blockers: ${open} abertos, ${resolved} ${code("RESOLVED_PROVEN")}`,
    yaml([
      ["baseline_sha", target],
      ["generated_at", generatedAt],
      ["blockers_total", total],
      ["source", b.source],
      ["source_snapshot_sha", b.snapshotSha],
      ["source_snapshot_drift", snapshot.count],
    ]),
    quote(
      `**Projeção, não fonte.** Os ${total} registros vieram do snapshot v3 e foram preservados aqui como legado. Não há fonte v4 disponível ou versionada. O v3 externo existe sem Git, e seu ${code("MANIFEST.sha256")} cobre ${ptNumber(cp.v3Snapshot.manifestEntries)} dos ${ptNumber(cp.v3Snapshot.filesObserved)} arquivos observados; por isso, nenhuma resolução histórica é promovida automaticamente. O snapshot está ${plural(snapshot.count, "commit", "commits")} atrás de ${code(t)}.`,
    ),
    ...b.preamble.map(paragraph),
    table(
      ["Grupo editorial", "Total", "Abertos", code("RESOLVED_PROVEN")],
      [
        ...groupRows,
        ["**Total**", `**${total}**`, `**${open}**`, `**${resolved}**`],
      ],
      [null, "right", "right", "right"],
    ),
    ...(releaseScope ? scopeSummary(source, releaseScope) : []),
    "---",
    ...sections,
    "---",
    "## Como regenerar esta projeção",
    [
      "```bash",
      "node scripts/project-program-truth.mjs",
      "node scripts/check-program-truth.mjs",
      "```",
    ].join("\n"),
    paragraph(
      `Os blocos acima vêm de ${code("program-truth.source.json")}: edite ids, estados, donos, capabilities e gates lá, nunca aqui. ${code("source_snapshot_sha")} continua identificando o legado; uma evidência nova deve ser acrescentada a uma fonte append-only disponível e versionada, nunca sobrescrever o snapshot.`,
    ),
  ]);
}

// ──────────────────────────────────────────────────────────── projecao ──

/**
 * Projeta os tres documentos para o commit alvo. Nao escreve nada: devolve o
 * conteudo, para que `--check` e os testes comparem sem tocar o disco.
 */
export function projectProgramTruth({
  root = ROOT,
  sha = null,
  source = null,
} = {}) {
  if (sha !== null && !FULL_SHA.test(sha)) {
    fail(
      "SHA_INVALID",
      `--sha="${sha}" nao e um SHA de 40 hex. Use a saida completa de \`git rev-parse\`; a catraca tambem recusa a forma curta.`,
    );
  }
  const data = source ? validateSource(source) : loadSource(root);
  const git = createGit(root);
  const target = sha ?? git.head();
  if (!git.exists(target)) {
    fail(
      "COMMIT_MISSING",
      `o commit ${target} nao existe neste clone; nao ha como projetar um estado para ele.`,
    );
  }

  const facts = deriveFacts(git, data, target);
  const releaseScope = loadReleaseScope(root, data);
  const staleTable = renderStaleTable(data, facts);
  const p0Table = renderP0Table(data, facts);
  const digest = digestOf([
    [`${CURRENT_STATE}#stale-table`, canonical(staleTable)],
    [`${README}#p0-table`, canonical(p0Table)],
  ]);

  return {
    target,
    generatedAt: facts.generatedAt,
    digest,
    supersedes: facts.supersedes ? facts.supersedes.sha : null,
    files: {
      [CURRENT_STATE]: renderCurrentState(
        data,
        facts,
        staleTable,
        digest,
        releaseScope,
      ),
      [README]: renderReadme(data, facts, p0Table, releaseScope),
      [BLOCKERS]: renderBlockers(data, facts, releaseScope),
    },
  };
}

export function writeProjection(projection, root = ROOT) {
  for (const [relative, content] of Object.entries(projection.files)) {
    writeFileSync(resolve(root, relative), content, "utf8");
  }
}

/**
 * Reprojeta no `baseline_sha` declarado pelo documento em disco e compara.
 * Devolve a lista de arquivos que divergem — vazia quando os tres markdown
 * sao exatamente o que o projetor produziria.
 */
export function checkProjection({ root = ROOT } = {}) {
  let onDisk;
  try {
    onDisk = readFileSync(resolve(root, CURRENT_STATE), "utf8");
  } catch {
    fail("DOCUMENT_MISSING", `${CURRENT_STATE}: arquivo ausente.`);
  }
  const baseline = programTruthMetadata(onDisk, "baseline_sha");
  if (!baseline || !FULL_SHA.test(baseline)) {
    fail(
      "BASELINE_INVALID",
      `${CURRENT_STATE}: \`baseline_sha\` ausente ou malformado; nao ha alvo para reprojetar.`,
    );
  }
  const projection = projectProgramTruth({ root, sha: baseline });
  const stale = [];
  for (const [relative, expected] of Object.entries(projection.files)) {
    let actual = null;
    try {
      actual = readFileSync(resolve(root, relative), "utf8");
    } catch {
      // ausente conta como divergente
    }
    if (actual !== expected) stale.push(relative);
  }
  return { baseline, stale };
}

// ───────────────────────────────────────────────────────────────── cli ──

function argumentValue(flag) {
  const found = process.argv.find((value) => value.startsWith(`${flag}=`));
  return found ? found.slice(flag.length + 1) : null;
}

function main() {
  const known = new Set(["--check"]);
  for (const arg of process.argv.slice(2)) {
    if (!known.has(arg) && !arg.startsWith("--sha=")) {
      console.error(
        `[program-truth] argumento desconhecido: ${arg}. Uso: node scripts/project-program-truth.mjs [--sha=<40 hex>] [--check]`,
      );
      process.exit(2);
    }
  }

  try {
    if (process.argv.includes("--check")) {
      const { baseline, stale } = checkProjection();
      if (stale.length > 0) {
        console.error(
          `[program-truth] REPROVADO: ${stale.join(", ")} nao e o que o projetor produz para o baseline ${baseline.slice(0, 8)}. Rode \`node scripts/project-program-truth.mjs --sha=${baseline}\` (ou sem --sha para reancorar no HEAD) e commite; nunca edite os markdown a mao.`,
        );
        process.exit(1);
      }
      console.log(
        `[program-truth] OK — docs/program/ e exatamente a projecao do baseline ${baseline.slice(0, 8)}.`,
      );
      return;
    }

    const projection = projectProgramTruth({ sha: argumentValue("--sha") });
    writeProjection(projection);
    console.log(
      `[program-truth] projetado em ${projection.target.slice(0, 8)} (commit de ${projection.generatedAt}); digest ${projection.digest}; substitui ${projection.supersedes ? projection.supersedes.slice(0, 8) : "nenhum baseline anterior"}.`,
    );
    console.log(
      `[program-truth] escritos: ${Object.keys(projection.files).join(", ")}. Confira com \`node scripts/check-program-truth.mjs\` e commite os tres junto com ${SOURCE}.`,
    );
  } catch (error) {
    if (error instanceof ProgramTruthProjectionError) {
      console.error(
        `[program-truth] REPROVADO (${error.code}): ${error.message}`,
      );
      process.exit(1);
    }
    throw error;
  }
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  main();
}
