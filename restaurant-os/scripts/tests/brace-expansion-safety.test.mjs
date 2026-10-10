import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  PATCH_FLOORS,
  braceExpansionProblems,
  consumers,
  overrideEntries,
  resolvedVersions,
} from "../check-brace-expansion-safety.mjs";

/*
 * A GUARDA QUE O pnpm-workspace.yaml PROMETIA DESDE 02/08/2026 (10/10/2026).
 *
 * O comentario dos overrides de brace-expansion citava
 * scripts/check-brace-expansion-safety.mjs, que nunca existiu. Este arquivo e
 * o que poe a guarda dentro do gate (etapa "contratos de recovery/release").
 * Os casos vermelhos partem de um lockfile e de um workspace minimos, no
 * formato real, para que cada regra reprove sozinha.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SCRIPT = join(ROOT, "scripts", "check-brace-expansion-safety.mjs");

const lockfile = ({
  copies = ["1.1.21", "2.1.7", "5.0.12"],
  minimatch = { "10.2.5": "5.0.12", "3.1.5": "1.1.21", "9.0.9": "2.1.7" },
} = {}) =>
  [
    "lockfileVersion: '9.0'",
    "",
    "overrides:",
    "  brace-expansion@1: 1.1.21",
    "",
    "packages:",
    "",
    "  '@scope/outro@1.0.0':",
    "    resolution: {integrity: sha512-x}",
    "",
    ...copies.flatMap((version) => [
      `  brace-expansion@${version}:`,
      "    resolution: {integrity: sha512-x}",
      "",
    ]),
    "snapshots:",
    "",
    ...copies.flatMap((version) => [`  brace-expansion@${version}:`, ""]),
    ...Object.entries(minimatch).flatMap(([version, resolved]) => [
      `  minimatch@${version}:`,
      "    dependencies:",
      `      brace-expansion: ${resolved}`,
      "",
    ]),
    "  'outro-consumidor@2.0.0(peer@1.0.0)':",
    "    dependencies:",
    "      brace-expansion: 5.0.12",
    "",
  ].join("\n");

const workspace = (
  overrides = [
    "brace-expansion@1: 1.1.21",
    "brace-expansion@2: 2.1.7",
    "brace-expansion@3: 3.0.3",
    "brace-expansion@4: 5.0.12",
    "brace-expansion@5: ^5.0.12",
  ],
) =>
  [
    "packages:",
    '  - "apps/*"',
    "overrides:",
    '  "@hono/node-server": 2.0.10',
    "  # comentario no meio do bloco",
    ...overrides.map((line) => `  ${line}`),
    "  deepmerge-ts: 8.0.1",
    "allowBuilds:",
    "  # fora do bloco de overrides: nao pode ser lido como override",
    "  brace-expansion: false",
    "",
  ].join("\n");

const problems = (lockOptions, overrides) =>
  braceExpansionProblems({
    lockText: lockfile(lockOptions),
    workspaceText: workspace(overrides),
  });

test("a arvore de verdade passa — senao os casos vermelhos nao valem nada", () => {
  const lockText = readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8");
  const workspaceText = readFileSync(join(ROOT, "pnpm-workspace.yaml"), "utf8");
  assert.deepEqual(braceExpansionProblems({ lockText, workspaceText }), []);
  // A leitura achou o que existe: sem isto, um parser cego tambem daria verde.
  assert.ok(resolvedVersions(lockText).length >= 1);
  assert.ok(
    consumers(lockText).some(({ name }) => name === "minimatch"),
    "o lockfile real tem minimatch dependendo de brace-expansion",
  );
  assert.ok(overrideEntries(workspaceText).length >= 1);
});

test("os moldes minimos passam e sao lidos por inteiro", () => {
  assert.deepEqual(problems(), []);
  assert.deepEqual(resolvedVersions(lockfile()), ["1.1.21", "2.1.7", "5.0.12"]);
  assert.deepEqual(
    consumers(lockfile()).map(
      ({ name, version, resolved }) => `${name}@${version}>${resolved}`,
    ),
    [
      "minimatch@10.2.5>5.0.12",
      "minimatch@3.1.5>1.1.21",
      "minimatch@9.0.9>2.1.7",
      "outro-consumidor@2.0.0>5.0.12",
    ],
  );
  // Nem o override de outro pacote nem a chave homonima de allowBuilds entram.
  assert.deepEqual(
    overrideEntries(workspace()).map(({ key }) => key),
    [
      "brace-expansion@1",
      "brace-expansion@2",
      "brace-expansion@3",
      "brace-expansion@4",
      "brace-expansion@5",
    ],
  );
});

test("copia abaixo do patch da sua linha reprova, uma linha por vez", () => {
  for (const [line, floor] of Object.entries(PATCH_FLOORS)) {
    const [major, minor, patch] = floor.split(".").map(Number);
    const below = `${major}.${minor}.${patch - 1}`;
    const found = problems({ copies: [below] });
    assert.equal(found.length, 1, `${below}: ${found.join(" | ")}`);
    assert.match(found[0], new RegExp(`abaixo do patch da linha ${line}\\.x`));
    assert.deepEqual(problems({ copies: [floor] }), []);
  }
});

test("copia 4.x reprova: a linha nao tem patch", () => {
  const found = problems({ copies: ["4.0.1"] });
  assert.equal(found.length, 1);
  assert.match(found[0], /linha 4\.x nao tem patch/);
});

test("linha desconhecida reprova em vez de passar sem piso", () => {
  const found = problems({ copies: ["6.0.0"] });
  assert.equal(found.length, 1);
  assert.match(found[0], /linha 6\.x sem piso/);
});

test("lockfile sem nenhuma copia reprova: nao medir nao e verde", () => {
  const found = problems({ copies: [] });
  assert.equal(found.length, 1);
  assert.match(found[0], /nenhuma copia/);
});

test("O INCIDENTE DE 02/08: minimatch antigo recebendo a linha 5 reprova", () => {
  for (const version of ["3.1.5", "5.1.9", "9.0.9"]) {
    const found = problems({ minimatch: { [version]: "5.0.12" } });
    assert.equal(found.length, 1, found.join(" | "));
    assert.match(found[0], /expand is not a function/);
    assert.match(
      found[0],
      new RegExp(`minimatch@${version.replace(/\./g, "\\.")}`),
    );
  }
  // O minimatch 10 importa { expand }: a linha 5 e a dele.
  assert.deepEqual(problems({ minimatch: { "10.2.5": "5.0.12" } }), []);
});

test("override global reprova: foi ele que quebrou o ESLint", () => {
  const found = problems(undefined, ["brace-expansion: ^5.0.12"]);
  assert.equal(found.length, 1);
  assert.match(found[0], /override global/);
});

test("override por versao exata ou por pai reprova: a guarda nao o julga", () => {
  for (const line of [
    "brace-expansion@1.1.15: 1.1.21",
    '"minimatch@3>brace-expansion": 1.1.21',
  ]) {
    const found = problems(undefined, [line]);
    assert.equal(found.length, 1, found.join(" | "));
    assert.match(found[0], /so entende chave por linha/);
  }
});

test("override que troca de linha reprova, menos a 4 indo para a 5", () => {
  const crossed = problems(undefined, ["brace-expansion@2: 5.0.12"]);
  assert.equal(crossed.length, 1);
  assert.match(crossed[0], /a linha 2\.x deve ir para a 2\.x, nao para a 5\.x/);

  const stayed = problems(undefined, ["brace-expansion@4: 4.0.1"]);
  assert.equal(stayed.length, 1);
  assert.match(stayed[0], /a linha 4\.x deve ir para a 5\.x/);

  assert.deepEqual(problems(undefined, ["brace-expansion@4: 5.0.12"]), []);
});

test("override abaixo do piso reprova mesmo com o lockfile ainda certo", () => {
  const found = problems(undefined, ["brace-expansion@1: 1.1.18"]);
  assert.equal(found.length, 1);
  assert.match(found[0], /override "brace-expansion@1: 1\.1\.18"/);
  assert.match(found[0], /abaixo do patch da linha 1\.x \(1\.1\.21\)/);
});

test("pela linha de comando: 0 na arvore real, 1 com a lista num molde vermelho", () => {
  const real = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" });
  assert.equal(real.status, 0, real.stderr);
  assert.match(real.stdout, /\[brace-expansion\] OK/);

  const directory = mkdtempSync(join(tmpdir(), "mawall-brace-expansion-"));
  try {
    const lockPath = join(directory, "pnpm-lock.yaml");
    const workspacePath = join(directory, "pnpm-workspace.yaml");
    writeFileSync(lockPath, lockfile({ copies: ["1.1.18", "4.0.1"] }));
    writeFileSync(workspacePath, workspace(["brace-expansion: ^5.0.12"]));
    const red = spawnSync(
      process.execPath,
      [SCRIPT, `--lockfile=${lockPath}`, `--workspace=${workspacePath}`],
      { encoding: "utf8" },
    );
    assert.equal(red.status, 1, red.stdout);
    assert.match(red.stderr, /3 problema\(s\)/);
    assert.equal(red.stdout, "");
  } finally {
    rmSync(directory, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  }
});
