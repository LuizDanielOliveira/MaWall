#!/usr/bin/env node
/**
 * `pnpm release:verify-go <rev>` — confere o GO local assinado pelo dono.
 *
 * Responde a uma pergunta: ESTE commit carrega um recibo GO valido? "Valido"
 * quer dizer, ao mesmo tempo:
 *   - o recibo esta em `docs/releases/evidence/go/<candidato>/receipt.json`,
 *     em JSON canonico (os bytes sao exatamente os que o dono assinou);
 *   - a assinatura SSHSIG (namespace `mawall-go-local`) confere contra a chave
 *     do principal em `docs/releases/go-local-allowed-signers` DO PROPRIO
 *     candidato — verificada em Node e, quando instalado, tambem pelo
 *     `ssh-keygen -Y verify`; os dois tem de concordar;
 *   - o sujeito GO deste commit (arvore sem `evidence/gate/` e
 *     `evidence/go/`) e o do candidato: nenhum byte de codigo, escopo, prova
 *     ou chave mudou depois da assinatura;
 *   - a avaliacao inteira da promocao (scripts/lib/go-local-promotion.mjs),
 *     refeita agora com o relogio parado no instante do recibo, passa e
 *     recalcula exatamente o que o recibo diz: gates, provas e seus sha256,
 *     manifesto, inventario, atestacao, preflight, verify, security:local,
 *     navegador e implantacao.
 *
 * Precisa de um checkout deste commit (ou de outro com o mesmo sujeito) com a
 * arvore limpa: a identidade do schema e o check-program-truth leem o disco.
 *
 * Uso (de `restaurant-os/`):
 *   pnpm release:verify-go [<rev>] [--json]
 * Saida 0 = GO verificado; 1 = nao verificado; 2 = uso invalido.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { createGitRunner, resolveCommit } from "./lib/gate-attestation.mjs";
import {
  ALLOWED_SIGNERS_PATH,
  GO_RECEIPT_PREFIX,
  computeGoSubject,
  goDirectoryProblems,
  parseAllowedSigners,
  receiptBytes,
  receiptShapeProblems,
  verifySshSignatureNative,
  verifyWithSshKeygen,
} from "./lib/go-local-receipt.mjs";
import {
  buildReceipt,
  evaluateGoPromotion,
  receiptMismatches,
} from "./lib/go-local-promotion.mjs";
import { parseStrictJson } from "./lib/strict-json.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = resolve(projectRoot, "..");

/**
 * Confere a assinatura e a forma de UM recibo lido da arvore. Sem rede, sem
 * relogio. Exportada para os testes.
 */
export function verifyReceiptSignature({
  git,
  target,
  receiptPath,
  sshKeygen = true,
}) {
  const problems = [];
  const bytes = git.buffer(["show", `${target}:${receiptPath}`]);
  let receipt;
  try {
    receipt = parseStrictJson(bytes.toString("utf8"));
  } catch (error) {
    return {
      receipt: null,
      problems: [`recibo ilegivel: ${error.message}`],
      signature: null,
    };
  }
  problems.push(...receiptShapeProblems(receipt));
  if (!receiptBytes(receipt).equals(bytes)) {
    problems.push(
      "o recibo nao esta em JSON canonico (bytes diferentes do que se assina)",
    );
  }
  let armored = null;
  try {
    armored = git.text(["show", `${target}:${receiptPath}.sig`]);
  } catch {
    problems.push(`${receiptPath}.sig ausente: o recibo nao foi assinado`);
  }
  let signersText = "";
  try {
    signersText = git
      .buffer(["show", `${target}:${ALLOWED_SIGNERS_PATH}`])
      .toString("utf8");
  } catch {
    problems.push(`${ALLOWED_SIGNERS_PATH} ausente`);
  }
  const signature = { native: null, sshKeygen: null };
  if (armored && problems.length === 0) {
    const allowedSigners = parseAllowedSigners(signersText);
    signature.native = verifySshSignatureNative({
      message: bytes,
      armored: `${armored}\n`,
      allowedSigners,
      principal: receipt.signer.principal,
    });
    if (!signature.native.valid)
      problems.push(
        ...signature.native.problems.map((item) => `assinatura: ${item}`),
      );
    if (sshKeygen) {
      const dir = mkdtempSync(join(tmpdir(), "mawall-verify-go-"));
      try {
        writeFileSync(join(dir, "allowed_signers"), signersText);
        writeFileSync(join(dir, "receipt.json.sig"), `${armored}\n`);
        signature.sshKeygen = verifyWithSshKeygen({
          message: bytes,
          signaturePath: join(dir, "receipt.json.sig"),
          allowedSignersPath: join(dir, "allowed_signers"),
          principal: receipt.signer.principal,
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      if (
        signature.sshKeygen.available &&
        signature.sshKeygen.valid !== signature.native.valid
      ) {
        problems.push(
          `ssh-keygen discorda da verificacao em Node: ${signature.sshKeygen.output}`,
        );
      }
    }
  }
  return { receipt, problems, signature };
}

/** Recibos versionados no alvo cujo candidato tem o mesmo sujeito GO. */
export function receiptsInTree(git, target) {
  const subject = computeGoSubject(git, target);
  const receipts = subject.excluded
    .filter(
      (entry) =>
        entry.path.startsWith(GO_RECEIPT_PREFIX) &&
        entry.path.endsWith("/receipt.json"),
    )
    .map((entry) => entry.path);
  return {
    subject,
    receipts,
    directoryProblems: goDirectoryProblems(subject.excluded),
  };
}

export async function verifyGo({ git, target, deps = {}, sshKeygen = true }) {
  const { subject, receipts, directoryProblems } = receiptsInTree(git, target);
  const attempts = [];
  for (const receiptPath of receipts) {
    const signed = verifyReceiptSignature({
      git,
      target,
      receiptPath,
      sshKeygen,
    });
    const problems = [...directoryProblems, ...signed.problems];
    if (
      signed.receipt &&
      signed.receipt.candidate?.subject?.digest !== subject.digest
    ) {
      problems.push(
        "o sujeito GO deste commit nao e o do recibo: algo mudou depois da assinatura",
      );
    }
    if (signed.receipt && problems.length === 0) {
      const evaluation = await evaluateGoPromotion({
        mode: "verify",
        repoRoot: deps.repoRoot ?? repoRoot,
        projectRoot: deps.projectRoot ?? projectRoot,
        target,
        now: signed.receipt.promotedAt,
        receiptCommit: signed.receipt.candidate.commit,
        deps,
      });
      problems.push(...evaluation.problems);
      if (evaluation.problems.length === 0) {
        problems.push(
          ...receiptMismatches(
            signed.receipt,
            buildReceipt({
              facts: evaluation.facts,
              principal: signed.receipt.signer.principal,
              promotedAt: signed.receipt.promotedAt,
            }),
          ),
        );
      }
    }
    attempts.push({
      receiptPath,
      receipt: signed.receipt,
      signature: signed.signature,
      problems,
    });
  }
  const accepted =
    attempts.find((attempt) => attempt.problems.length === 0) ?? null;
  return {
    target,
    subject: subject.digest,
    verified: accepted !== null,
    accepted,
    attempts,
  };
}

async function main() {
  const args = process.argv.slice(2).filter((argument) => argument !== "--");
  const positional = args.filter((argument) => !argument.startsWith("--"));
  const flags = args.filter((argument) => argument.startsWith("--"));
  if (positional.length > 1 || flags.some((flag) => flag !== "--json")) {
    console.error("uso: pnpm release:verify-go [<rev>] [--json]");
    process.exit(2);
  }
  const git = createGitRunner({ cwd: repoRoot });
  const target = resolveCommit(git, positional[0] ?? "HEAD");
  if (!target) {
    console.error(`[release:verify-go] revisao desconhecida: ${positional[0]}`);
    process.exit(2);
  }
  const head = resolveCommit(git, "HEAD");
  if (
    computeGoSubject(git, head).digest !== computeGoSubject(git, target).digest
  ) {
    console.error(
      `[release:verify-go] faca checkout de ${target.slice(0, 12)} (ou de um commit com o mesmo sujeito): a verificacao le o schema e o Program Truth do disco.`,
    );
    process.exit(2);
  }
  const result = await verifyGo({ git, target });
  if (flags.includes("--json")) {
    console.log(
      JSON.stringify(
        result,
        (key, value) => (key === "bytes" ? undefined : value),
        2,
      ),
    );
  } else if (result.verified) {
    const receipt = result.accepted.receipt;
    console.log(`[release:verify-go] GO VERIFICADO em ${target.slice(0, 12)}`);
    console.log(`  recibo: ${result.accepted.receiptPath}`);
    console.log(
      `  escopo ${receipt.scope.id}; producao ${receipt.production.sha.slice(0, 12)}; promovido em ${receipt.promotedAt} por ${receipt.signer.principal} (${result.accepted.signature.native.fingerprint})`,
    );
    console.log(
      `  ssh-keygen: ${result.accepted.signature.sshKeygen?.available ? "concorda" : "indisponivel nesta maquina; verificacao em Node"}`,
    );
    console.log(
      `  riscos residuais aceitos: ${receipt.residualRisks.join(", ")}`,
    );
  } else {
    console.error(
      `[release:verify-go] NAO VERIFICADO em ${target.slice(0, 12)}`,
    );
    if (result.attempts.length === 0) {
      console.error(
        "  nenhum recibo em docs/releases/evidence/go/ nesta arvore.",
      );
    }
    for (const attempt of result.attempts) {
      console.error(`  ${attempt.receiptPath}:`);
      for (const problem of attempt.problems) console.error(`    - ${problem}`);
    }
  }
  process.exit(result.verified ? 0 : 1);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  await main();
}
