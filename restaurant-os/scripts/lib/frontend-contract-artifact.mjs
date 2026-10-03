import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

export function hashFiles(root, paths) {
  const digest = createHash('sha256');
  for (const path of [...new Set(paths)].sort()) {
    const bytes = readFileSync(join(root, path));
    digest.update(JSON.stringify([path, bytes.length]));
    digest.update(bytes);
  }
  return digest.digest('hex');
}

export function artifactHash(dist) {
  function walk(dir) {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isSymbolicLink()) throw new Error('FRONTEND_ARTIFACT_SYMLINK');
      return entry.isDirectory() ? walk(path) : [relative(dist, path)];
    });
  }
  return hashFiles(dist, walk(dist));
}

export function candidateInputs(root, app) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const commit = git('rev-parse', 'HEAD').trim();
  const scope = [
    `.gitattributes`, `restaurant-os/apps/${app}`, 'restaurant-os/packages',
    'restaurant-os/scripts', 'restaurant-os/package.json', 'restaurant-os/pnpm-lock.yaml',
    'restaurant-os/pnpm-workspace.yaml', ':(exclude)**/dist/**',
  ];
  /*
   * O HASH E DA ARVORE QUE O BUILD LE, e um arquivo apagado na arvore (mas
   * ainda no indice, porque a delecao nao foi para o `git add`) nao e entrada
   * de build nenhum. Antes desta linha ele era lido mesmo assim e o gate
   * morria com ENOENT antes de testar qualquer coisa — o portao parava em vez
   * de reprovar (onda R1/R2, 02/10/2026: telas apagadas de proposito). Todo
   * arquivo PRESENTE continua no hash; depois do `git add` a lista e a mesma.
   */
  const deleted = new Set(git('ls-files', '--deleted', '-z', '--', ...scope).split('\0').filter(Boolean));
  const paths = git('ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...scope)
    .split('\0').filter((path) => path && !deleted.has(path));
  return { commit, sourceHash: hashFiles(root, paths) };
}

export function assertArtifactReceipt({ receipt, candidate, manifest, digest, app }) {
  if (receipt?.schema !== 1 || receipt.app !== app) throw new Error('FRONTEND_BUILD_RECEIPT_MISSING');
  if (receipt.commit !== candidate.commit || manifest?.commit !== candidate.commit) {
    throw new Error('FRONTEND_ARTIFACT_WRONG_COMMIT');
  }
  if (receipt.sourceHash !== candidate.sourceHash) throw new Error('FRONTEND_ARTIFACT_STALE_SOURCE');
  if (manifest.service !== `restaurant-os-${app}` || receipt.artifactHash !== digest) {
    throw new Error('FRONTEND_ARTIFACT_CHANGED');
  }
}

export function assertNoSkippedTests(output) {
  const summaries = [...output.matchAll(/^# skipped (\d+)\s*$/gm)];
  if (summaries.length !== 1 || Number(summaries[0][1]) !== 0 || /# SKIP\b/i.test(output)) {
    throw new Error('FRONTEND_REQUIRED_TESTS_SKIPPED_OR_INCOMPLETE');
  }
}

export function runRequiredFrontend({ build, verify, test, buildOnly = false, testOnly = false }) {
  if (!testOnly) build(); // A failed build must never reach tests on an old dist.
  verify();
  if (!buildOnly) {
    const result = test();
    if (result.status !== 0) throw new Error(`FRONTEND_CONTRACT_TESTS_FAILED:${result.status}`);
    assertNoSkippedTests(result.output);
  }
}
