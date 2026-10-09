#!/usr/bin/env node
/**
 * Auditoria da historia da `main` — `pnpm gate:audit-main`.
 *
 * O hook de pre-push e preventivo e do CLIENTE: `--no-verify`, um clone sem
 * `pnpm hooks:install` ou um merge pela interface do GitHub nao passam por
 * ele. Esta auditoria e o controle DETECTIVO que nao depende de nada disso:
 * percorre a primeira linha de pais da main (cada elemento e um estado que a
 * main teve — com PR por merge commit ou squash, um por merge) e classifica
 * cada commit:
 *
 *   ATESTADO        a arvore do proprio commit traz atestacao PASS valida
 *                   para ele: chegou a main com a prova junto;
 *   ATESTADO_DEPOIS so a ponta auditada traz a prova: chegou SEM prova e foi
 *                   atestado depois (violacao remediada, continua listada);
 *   SEM_ATESTACAO   nenhuma prova valida em lugar nenhum.
 *
 * Padrao: da entrada do protocolo (o commit da primeira linha que introduziu
 * `restaurant-os/scripts/gate-attest.mjs`, inclusive) ate `origin/main`. Use
 * `--since=<rev>` para medir antes disso (ex.: os 43 commits sem PR de
 * 29/09 e 07/10/2026), sabendo que eles sao anteriores ao protocolo.
 *
 * Saida 0 = todo commit auditado ATESTADO; 1 = ha violacao; 2 = uso invalido.
 */

import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  ATTESTATION_PREFIX,
  createGitRunner,
  firstParent,
  resolveCommit,
  verifyCommit,
} from "./lib/gate-attestation.mjs";
import { gitPlanner } from "./gate-verify-attestation.mjs";

export const PROTOCOL_ENTRY_PATH = "restaurant-os/scripts/gate-attest.mjs";

/** Primeiro commit da primeira linha de `ref` cuja arvore contem o protocolo. */
export function protocolEntry(git, ref) {
  const chain = git
    .text(["rev-list", "--first-parent", "--reverse", ref])
    .split("\n")
    .filter(Boolean);
  let low = 0;
  let high = chain.length - 1;
  let found = null;
  const has = (sha) =>
    git.ok(["cat-file", "-e", `${sha}:${PROTOCOL_ENTRY_PATH}`]);
  if (chain.length === 0 || !has(chain[high])) return null;
  // A presenca do arquivo e monotona na primeira linha enquanto ninguem o
  // apagar; busca binaria evita ler milhares de arvores.
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (has(chain[middle])) {
      found = chain[middle];
      high = middle - 1;
    } else {
      low = middle + 1;
    }
  }
  return found;
}

export function auditMain({
  git,
  ref = "origin/main",
  since = null,
  limit = 500,
  planFor,
}) {
  const tip = resolveCommit(git, ref);
  if (!tip) throw new Error(`ref desconhecida: ${ref}`);
  let range;
  let sinceSha = null;
  if (since) {
    sinceSha = resolveCommit(git, since);
    if (!sinceSha) throw new Error(`--since desconhecido: ${since}`);
    range = [tip, `^${sinceSha}`];
  } else {
    const entry = protocolEntry(git, tip);
    if (!entry)
      throw new Error(
        `${PROTOCOL_ENTRY_PATH} nao existe em ${ref}; use --since=<rev>`,
      );
    const parent = firstParent(git, entry);
    sinceSha = parent;
    range = parent ? [tip, `^${parent}`] : [tip];
  }
  const commits = git
    .text([
      "rev-list",
      "--first-parent",
      "--reverse",
      `--max-count=${limit + 1}`,
      ...range,
    ])
    .split("\n")
    .filter(Boolean);
  if (commits.length > limit) {
    throw new Error(
      `mais de ${limit} commits no intervalo; use --since ou --limit`,
    );
  }

  const subjectCache = new Map();
  const rows = commits.map((commit) => {
    const parent = firstParent(git, commit);
    const own = verifyCommit(git, commit, {
      contextBase: parent,
      planFor,
      subjectCache,
    });
    let status = "ATESTADO";
    let result = own;
    if (!own.verified) {
      const later = verifyCommit(git, commit, {
        contextBase: parent,
        sources: [tip],
        planFor,
        subjectCache,
      });
      status = later.verified ? "ATESTADO_DEPOIS" : "SEM_ATESTACAO";
      result = later;
    }
    const changed = parent
      ? git
          .text(["diff", "--name-only", "--no-renames", parent, commit])
          .split("\n")
          .filter(Boolean)
      : null;
    return {
      commit,
      title: git.text(["log", "-1", "--format=%s", commit]),
      date: git.text(["log", "-1", "--format=%cI", commit]),
      status,
      evidenceOnly: Boolean(
        changed &&
        changed.length > 0 &&
        changed.every((path) => path.startsWith(ATTESTATION_PREFIX)),
      ),
      attestation: result.accepted?.path ?? null,
      reasons: result.verified
        ? []
        : [
            ...result.directoryProblems,
            ...result.candidates
              .filter((entry) => entry.sameSubject)
              .flatMap((entry) => entry.problems),
          ],
    };
  });
  const count = (status) => rows.filter((row) => row.status === status).length;
  return {
    ref,
    tip,
    since: sinceSha,
    total: rows.length,
    attested: count("ATESTADO"),
    attestedLater: count("ATESTADO_DEPOIS"),
    unattested: count("SEM_ATESTACAO"),
    rows,
  };
}

function isDirectInvocation() {
  return (
    process.argv[1] !== undefined &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  );
}

if (isDirectInvocation()) {
  const args = process.argv.slice(2).filter((argument) => argument !== "--");
  const value = (name) =>
    args
      .find((argument) => argument.startsWith(`${name}=`))
      ?.slice(name.length + 1);
  const unknown = args.filter(
    (argument) =>
      argument !== "--json" && !/^--(?:ref|since|limit)=/u.test(argument),
  );
  if (unknown.length > 0) {
    console.error(
      "uso: pnpm gate:audit-main [--ref=origin/main] [--since=<rev>] [--limit=500] [--json]",
    );
    process.exit(2);
  }
  const git = createGitRunner({ cwd: process.cwd() });
  let report;
  try {
    report = auditMain({
      git,
      ref: value("--ref") ?? "origin/main",
      since: value("--since") ?? null,
      limit: Number(value("--limit") ?? 500),
      planFor: gitPlanner(git),
    });
  } catch (error) {
    console.error(`[gate:audit-main] ${error.message}`);
    process.exit(2);
  }
  if (args.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `[gate:audit-main] ${report.ref} (${report.tip.slice(0, 12)}), desde ${report.since?.slice(0, 12) ?? "a raiz"}: ${report.total} estado(s) da main.`,
    );
    for (const row of report.rows) {
      const marca = row.evidenceOnly ? " [so evidencia]" : "";
      console.log(
        `  ${row.status.padEnd(15)} ${row.commit.slice(0, 12)} ${row.date.slice(0, 10)} ${row.title}${marca}`,
      );
      for (const reason of row.reasons.slice(0, 4))
        console.log(`      - ${reason}`);
    }
    console.log(
      `[gate:audit-main] ATESTADO ${report.attested}, ATESTADO_DEPOIS ${report.attestedLater}, SEM_ATESTACAO ${report.unattested}.`,
    );
  }
  process.exit(report.attested === report.total ? 0 : 1);
}
