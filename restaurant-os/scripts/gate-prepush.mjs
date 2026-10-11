#!/usr/bin/env node
/**
 * Guarda de push para `main` — chamada por `.githooks/pre-push`.
 *
 * O git entrega no stdin uma linha por ref empurrada:
 *   <ref local> <sha local> <ref remota> <sha remoto>
 * Para toda linha cujo destino e `refs/heads/main`:
 *
 *  - apagar `main` e proibido;
 *  - push nao fast-forward (force) para `main` e proibido;
 *  - a main antiga precisa estar na PRIMEIRA linha de pais da nova (merge
 *    "ao contrario", que poe a feature como primeiro pai, quebraria a
 *    auditoria da historia da main);
 *  - CADA commit novo da primeira linha de pais (normalmente um so: o merge)
 *    precisa de atestacao PASS valida para ele, lida da arvore dele ou da
 *    arvore da ponta empurrada.
 *
 * Push para qualquer outra ref passa sem verificacao. O hook e do cliente:
 * `git push --no-verify` o pula. Isso e violacao do protocolo e aparece na
 * auditoria (`pnpm gate:audit-main`), que le a historia da main e nao depende
 * de hook nenhum.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  commitExists,
  createGitRunner,
  describeVerification,
  firstParent,
  isAncestor,
  verifyCommit,
} from "./lib/gate-attestation.mjs";
import { gitPlanner } from "./gate-verify-attestation.mjs";

export const PROTECTED_REFS = Object.freeze(["refs/heads/main"]);
const ZERO = /^0{40}$/u;
const FULL_SHA = /^[0-9a-f]{40}$/u;

export function evaluatePrePush({
  input,
  git,
  planFor,
  protectedRefs = PROTECTED_REFS,
  maxCommits = 200,
}) {
  const messages = [];
  const checked = [];
  let blocked = false;
  const block = (line) => {
    blocked = true;
    messages.push(line);
  };
  const subjectCache = new Map();

  for (const rawLine of input.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line) continue;
    const [localRef, localSha, remoteRef, remoteSha] = line.split(/\s+/u);
    if (!protectedRefs.includes(remoteRef)) continue;
    if (!FULL_SHA.test(localSha ?? "") || !FULL_SHA.test(remoteSha ?? "")) {
      block(`linha de pre-push ilegivel: ${line}`);
      continue;
    }
    if (ZERO.test(localSha)) {
      block(`${remoteRef}: apagar a main e proibido.`);
      continue;
    }
    if (!commitExists(git, localSha)) {
      block(`${remoteRef}: commit local ${localSha} inexistente.`);
      continue;
    }

    let commits;
    if (ZERO.test(remoteSha)) {
      commits = [localSha];
    } else {
      if (localSha === remoteSha) continue;
      if (!commitExists(git, remoteSha)) {
        block(
          `${remoteRef}: a main remota (${remoteSha.slice(0, 12)}) nao existe neste clone; rode \`git fetch origin main\` e tente de novo.`,
        );
        continue;
      }
      if (!isAncestor(git, remoteSha, localSha)) {
        block(
          `${remoteRef}: push NAO fast-forward (reescreve a main publicada); proibido.`,
        );
        continue;
      }
      const list = git
        .text([
          "rev-list",
          "--first-parent",
          `--max-count=${maxCommits + 1}`,
          localSha,
          `^${remoteSha}`,
        ])
        .split("\n")
        .filter(Boolean);
      if (list.length > maxCommits) {
        block(
          `${remoteRef}: mais de ${maxCommits} commits novos na primeira linha da main; use uma PR com merge.`,
        );
        continue;
      }
      if (list.length > 0 && firstParent(git, list.at(-1)) !== remoteSha) {
        block(
          `${remoteRef}: a main antiga nao e o primeiro pai da nova historia (merge invertido). Faca o merge A PARTIR da main: \`git checkout main && git merge --no-ff <branch>\`.`,
        );
        continue;
      }
      commits = list.reverse();
    }

    for (const commit of commits) {
      const result = verifyCommit(git, commit, {
        contextBase: firstParent(git, commit),
        sources: [localSha],
        planFor,
        subjectCache,
      });
      checked.push(result);
      if (result.verified) {
        messages.push(...describeVerification(result));
      } else {
        blocked = true;
        messages.push(...describeVerification(result));
      }
    }
  }

  if (blocked) {
    messages.push(
      "",
      "Push para main BLOQUEADO: nada chega a main sem atestacao do gate local.",
      "  1. atualize a branch com a main (`git fetch origin && git merge origin/main`);",
      "  2. rode `pnpm gate:attest -- --commit` em restaurant-os/ com a arvore limpa;",
      "  3. faca o merge (PR ou `git merge --no-ff`) sem mudar a arvore e empurre de novo.",
      "Protocolo: CONTRIBUTING.md. Pular com --no-verify e violacao registrada pela auditoria (`pnpm gate:audit-main`).",
    );
  }
  return { blocked, messages, checked };
}

function isDirectInvocation() {
  return (
    process.argv[1] !== undefined &&
    resolve(process.argv[1]) === fileURLToPath(import.meta.url)
  );
}

if (isDirectInvocation()) {
  let input = "";
  try {
    input = readFileSync(0, "utf8");
  } catch {
    input = "";
  }
  const git = createGitRunner({ cwd: process.cwd() });
  try {
    const result = evaluatePrePush({ input, git, planFor: gitPlanner(git) });
    for (const line of result.messages) {
      (result.blocked ? console.error : console.log)(`[pre-push] ${line}`);
    }
    process.exit(result.blocked ? 1 : 0);
  } catch (error) {
    console.error(
      `[pre-push] erro ao verificar o push (fail-closed): ${error.message}`,
    );
    process.exit(1);
  }
}
