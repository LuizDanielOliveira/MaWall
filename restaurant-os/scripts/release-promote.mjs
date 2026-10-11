#!/usr/bin/env node
/**
 * `pnpm release:promote` — a PROMOCAO GO LOCAL, assinada pelo dono.
 *
 * Decisao do dono de 11/10/2026: o GO formal nao depende do GitHub Actions
 * (docs/releases/go-local-sem-actions-decisao-do-dono-2026-10-11.md). Este
 * comando e o executor: ele RECUSA enquanto qualquer condicao falhar (ver
 * `scripts/lib/go-local-promotion.mjs`) e, so quando todas passam no HEAD,
 * escreve o recibo canonico em
 * `docs/releases/evidence/go/<HEAD>/receipt.json`, copia as evidencias locais
 * (preflight, verify, security:local, navegador) para o mesmo diretorio e,
 * com `--assinar`, chama `ssh-keygen -Y sign` com a chave do dono.
 *
 * Uso (de `restaurant-os/`, arvore limpa, HEAD = candidato):
 *   pnpm release:promote -- --status
 *        # so avalia: lista o que falta, nao escreve nada
 *   pnpm release:promote -- --principal=<id> [--assinar=<chave privada>]
 *        # escreve o recibo (e assina); o id e o de go-local-allowed-signers
 *
 * Saida 0 = recibo escrito (ou --status sem pendencia); 1 = recusado;
 * 2 = uso invalido. Nada aqui escreve em producao.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { createGitRunner } from "./lib/gate-attestation.mjs";
import {
  LOCAL_WORKTREE_ALLOWLIST,
  parseGitStatus,
  worktreeProblems,
} from "./lib/release-candidate.mjs";
import {
  ALLOWED_SIGNERS_PATH,
  GO_RECEIPT_DIR,
  receiptBytes,
  receiptShapeProblems,
  signWithSshKeygen,
} from "./lib/go-local-receipt.mjs";
import {
  bundleNames,
  buildReceipt,
  evaluateGoPromotion,
} from "./lib/go-local-promotion.mjs";
import { describeScopeContext } from "./lib/release-scope.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(projectRoot, "..");

function option(name) {
  const prefix = `--${name}=`;
  return process.argv
    .find((argument) => argument.startsWith(prefix))
    ?.slice(prefix.length);
}

/**
 * Escreve o pacote do recibo. Separado para os testes: recebe a avaliacao ja
 * feita e devolve os caminhos escritos.
 */
export function writeReceiptBundle({
  repoRoot: root,
  facts,
  principal,
  promotedAt,
}) {
  const receipt = buildReceipt({ facts, principal, promotedAt });
  const shape = receiptShapeProblems(receipt);
  if (shape.length > 0)
    throw new Error(`recibo malformado: ${shape.join("; ")}`);
  const dir = join(root, GO_RECEIPT_DIR, facts.candidate.commit);
  mkdirSync(dir, { recursive: true });
  const names = bundleNames(facts.runs);
  const written = [];
  for (const kind of ["preflight", "verify", "security"]) {
    const path = join(dir, names[kind]);
    writeFileSync(path, facts.runs[kind].bytes);
    written.push(path);
  }
  facts.runs.browser.forEach((item, index) => {
    const path = join(dir, names.browser[index]);
    writeFileSync(path, item.bytes);
    written.push(path);
  });
  const receiptPath = join(dir, "receipt.json");
  writeFileSync(receiptPath, receiptBytes(receipt));
  written.push(receiptPath);
  return { receipt, receiptPath, written };
}

async function main() {
  const allowed = new Set(["--status"]);
  for (const argument of process.argv
    .slice(2)
    .filter((item) => item !== "--")) {
    if (
      !allowed.has(argument) &&
      !argument.startsWith("--principal=") &&
      !argument.startsWith("--assinar=")
    ) {
      console.error(
        "uso: pnpm release:promote -- [--status] [--principal=<id>] [--assinar=<chave privada>]",
      );
      process.exit(2);
    }
  }
  const statusOnly = process.argv.includes("--status");
  const principal = option("principal");
  const keyPath = option("assinar");
  const git = createGitRunner({ cwd: repoRoot });
  const head = git.text(["rev-parse", "HEAD"]);
  const dirty = worktreeProblems(
    parseGitStatus(
      git.raw([
        "-c",
        "core.quotePath=false",
        "status",
        "--porcelain=v1",
        "--untracked-files=all",
      ]),
    ),
    LOCAL_WORKTREE_ALLOWLIST,
  );
  const now = new Date().toISOString();
  console.log(`[release:promote] candidato ${head} (${now})`);
  const { problems, facts } = await evaluateGoPromotion({
    mode: "promote",
    repoRoot,
    projectRoot,
    target: head,
    now,
  });
  if (dirty.length > 0)
    problems.unshift(...dirty.map((item) => `arvore suja: ${item}`));
  for (const line of describeScopeContext(facts.scopeContext)) {
    console.log(`[release:promote] ${line}`);
  }
  if (problems.length > 0) {
    console.error(
      `[release:promote] NO_GO — ${problems.length} condicao(oes) faltando:`,
    );
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error(
      "[release:promote] o que falta e como produzir: auditoria/go-formal-2026-10-11/falta-para-go.md",
    );
    process.exit(1);
  }
  if (statusOnly) {
    console.log(
      "[release:promote] todas as condicoes passam; rode sem --status, com --principal, para escrever o recibo.",
    );
    return;
  }
  const principals = facts.allowedSigners.parsed.entries.flatMap(
    (entry) => entry.principals,
  );
  if (!principal || !principals.includes(principal)) {
    console.error(
      `[release:promote] informe --principal=<id> que esteja em ${ALLOWED_SIGNERS_PATH} (${principals.join(", ") || "nenhum"}).`,
    );
    process.exit(2);
  }
  const { receiptPath, written } = writeReceiptBundle({
    repoRoot,
    facts,
    principal,
    promotedAt: now,
  });
  console.log(
    `[release:promote] recibo canonico: ${relative(projectRoot, receiptPath)}`,
  );
  for (const path of written)
    console.log(`  escrito: ${relative(repoRoot, path)}`);
  const signCommand = `ssh-keygen -Y sign -f <sua chave privada ed25519> -n mawall-go-local ${relative(projectRoot, receiptPath)}`;
  if (keyPath) {
    const signature = signWithSshKeygen({ keyPath, filePath: receiptPath });
    console.log(
      `[release:promote] assinatura: ${relative(projectRoot, signature)}`,
    );
  } else {
    console.log(`[release:promote] assine: ${signCommand}`);
  }
  console.log(
    "[release:promote] depois: git add docs/releases/evidence/go && git commit; gate:attest -- --commit no novo HEAD; pnpm release:verify-go HEAD",
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
