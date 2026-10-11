// Prova de leitura: roda a fase `versioned-candidate-manifest` do preflight (e
// a politica de migrations que vem depois) no commit desta branch, declarando a
// branch como `main`, que e o que o manifesto espera do candidato. Nada e
// escrito; serve para provar a reancoragem antes do merge.
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  candidateMigrationFiles,
  createGitRunner,
  verifyVersionedCandidateManifest,
} from "../../scripts/lib/release-runner.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const repositoryRoot = resolve(projectRoot, "..");
const git = createGitRunner({ cwd: repositoryRoot });
const candidateSha = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: repositoryRoot,
  encoding: "utf8",
}).trim();

try {
  const verified = await verifyVersionedCandidateManifest({
    candidateSha,
    candidateBranch: "main",
    git,
    projectRoot,
  });
  console.log(`versioned-candidate-manifest: PASS em ${candidateSha}`);
  const resumo = {};
  for (const [chave, valor] of Object.entries(verified ?? {})) {
    resumo[chave] =
      valor && typeof valor === "object"
        ? Array.isArray(valor)
          ? `[${valor.length} itens]`
          : `{${Object.keys(valor).slice(0, 8).join(", ")}}`
        : valor;
  }
  console.log(JSON.stringify(resumo, null, 1));
  const base = verified?.migrationPolicy?.baseSha ?? verified?.manifest?.migrationPolicy?.baseSha;
  if (base) {
    const arquivos = await candidateMigrationFiles({ baseSha: base, headSha: candidateSha, git });
    console.log(`migrations na janela ${base.slice(0, 8)}..${candidateSha.slice(0, 8)}: ${arquivos.length}`);
  }
} catch (erro) {
  console.log("versioned-candidate-manifest: FALHA");
  for (const linha of String(erro?.message ?? erro).split(/;\s*/)) console.log("  - " + linha.slice(0, 240));
  process.exitCode = 1;
}
