#!/usr/bin/env node
/**
 * GUARDA DO BRACE-EXPANSION: cada copia no patch da sua linha, e so nela.
 *
 * POR QUE EXISTE. O bloco de overrides de `brace-expansion` em
 * `pnpm-workspace.yaml` cita esta guarda desde 02/08/2026 (`51e97c41`), mas o
 * arquivo nunca foi commitado: em 14/09 uma auditoria rodou o caminho e
 * recebeu MODULE_NOT_FOUND. A promessa ficou no comentario por dois meses sem
 * nada que a cumprisse.
 *
 * O QUE ELA PROVA, lendo so dois arquivos versionados (nada de node_modules,
 * rede ou relogio):
 *
 *  1. PISO POR LINHA. Toda copia de `brace-expansion` resolvida no
 *     `pnpm-lock.yaml` esta no patch da sua linha ou acima dele. A linha 4.x
 *     nao tem patch (ela so se corrige subindo para a 5.x), entao qualquer
 *     copia 4.x reprova. Linha que a guarda nao conhece tambem reprova: sem
 *     piso nao ha medicao, e isso nao e verde.
 *  2. O INCIDENTE DE 02/08. A partir da 4.x o pacote exporta `{ expand }` em
 *     vez da funcao. O `minimatch` anterior a 10 faz
 *     `var expand = require('brace-expansion')`; quando um override global o
 *     levou para a 5.x, o ESLint morreu com "expand is not a function", o CI
 *     caiu e a Railway pulou os deploys. Nenhum `minimatch` < 10 pode resolver
 *     `brace-expansion` >= 4.
 *  3. A FORMA DO OVERRIDE. So chave por linha (`brace-expansion@<major>`),
 *     cada uma apontando para a propria linha (a 4, para a 5) e nunca abaixo
 *     do piso. Chave global repete o incidente; chave por versao exata so
 *     casa aquela versao ja resolvida e nao protege nada (foi a primeira
 *     tentativa); a forma `pai>brace-expansion` a guarda nao sabe julgar.
 *
 * O QUE ELA NAO FAZ. Nao descobre advisory novo: isso e do `pnpm audit`, na
 * faixa de dependencias do `pnpm gate:attest`. Quando ele acusar um, suba o
 * override E o piso aqui na mesma mudanca. O piso e uma segunda chave de
 * proposito: se fosse lido do override, baixar o override baixaria a regua.
 *
 * ONDE RODA. `scripts/tests/brace-expansion-safety.test.mjs`, dentro da etapa
 * "contratos de recovery/release" do gate, e a mao:
 *
 *   node scripts/check-brace-expansion-safety.mjs
 *   node scripts/check-brace-expansion-safety.mjs --lockfile=<arquivo> --workspace=<arquivo>
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGE = "brace-expansion";

/**
 * Primeiro patch seguro de cada linha. 1.x, 2.x e 5.x: GHSA-6j4f-fj2g-mc7p,
 * GHSA-qhr7-859c-m2p7 e GHSA-q2hr-2g5m-vwhr (10/10/2026). 3.x: GHSA-mh99-v99m-4gvg,
 * que nenhum dos tres novos alcanca. 4.x: sem patch, ver LINE_WITHOUT_PATCH.
 */
export const PATCH_FLOORS = Object.freeze({
  1: "1.1.21",
  2: "2.1.7",
  3: "3.0.3",
  5: "5.0.12",
});

/** A linha que so se corrige mudando de linha, e para onde o override a leva. */
export const LINE_WITHOUT_PATCH = 4;
export const LINE_WITHOUT_PATCH_TARGET = 5;

/** Primeira linha que exporta `{ expand }` em vez da funcao. */
export const NAMED_EXPORT_SINCE = 4;
/** Primeiro `minimatch` que importa `{ expand }`. */
export const MINIMATCH_NAMED_IMPORT_SINCE = 10;

const VERSION = /^(\d+)\.(\d+)\.(\d+)/u;

function parseVersion(text) {
  const match = VERSION.exec(String(text).replace(/^[\^~]/u, ""));
  return match ? match.slice(1).map(Number) : null;
}

function isBelow(version, floor) {
  for (let index = 0; index < 3; index += 1) {
    if (version[index] !== floor[index]) return version[index] < floor[index];
  }
  return false;
}

const unquote = (text) => text.trim().replace(/^(['"])(.*)\1$/u, "$2");

/** Linhas de uma secao de topo do YAML (ate a proxima chave sem recuo). */
function section(text, name) {
  const lines = text.split(/\r?\n/u);
  const start = lines.indexOf(`${name}:`);
  if (start < 0) return [];
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/u.test(line) && !line.startsWith("#")) break;
    body.push(line);
  }
  return body;
}

/** Nome e versao de um cabecalho `nome@versao(pares):` do lockfile. */
function lockEntry(line) {
  const match = /^ {2}(\S.*):$/u.exec(line);
  if (!match) return null;
  const id = unquote(match[1]).replace(/\(.*$/u, "");
  const at = id.lastIndexOf("@");
  return at > 0 ? { name: id.slice(0, at), version: id.slice(at + 1) } : null;
}

/** Versoes de `brace-expansion` que o lockfile manda instalar. */
export function resolvedVersions(lockText) {
  const versions = new Set();
  for (const line of section(lockText, "packages")) {
    const entry = lockEntry(line);
    if (entry?.name === PACKAGE) versions.add(entry.version);
  }
  return [...versions].sort();
}

/** Quem depende de `brace-expansion` no lockfile, e a versao que recebeu. */
export function consumers(lockText) {
  const found = [];
  let current = null;
  for (const line of section(lockText, "snapshots")) {
    const entry = lockEntry(line);
    if (entry) {
      current = entry;
      continue;
    }
    const dependency = /^ {6}(\S+): (.+)$/u.exec(line);
    if (current && dependency && unquote(dependency[1]) === PACKAGE) {
      found.push({ ...current, resolved: unquote(dependency[2]) });
    }
  }
  return found;
}

/** As chaves de override do `pnpm-workspace.yaml` que tocam o pacote. */
export function overrideEntries(workspaceText) {
  const entries = [];
  for (const line of section(workspaceText, "overrides")) {
    if (/^\s*(#|$)/u.test(line)) continue;
    const match = /^ {2}(\S.*?):\s+(.+)$/u.exec(line);
    if (!match) continue;
    const key = unquote(match[1]);
    const target = key.split(">").at(-1);
    if (target === PACKAGE || target.startsWith(`${PACKAGE}@`)) {
      entries.push({ key, value: unquote(match[2]) });
    }
  }
  return entries;
}

function floorProblem(label, version) {
  const [major] = version;
  if (major === LINE_WITHOUT_PATCH) {
    return `${label}: a linha ${LINE_WITHOUT_PATCH}.x nao tem patch; ela so se corrige na ${LINE_WITHOUT_PATCH_TARGET}.x`;
  }
  const floor = PATCH_FLOORS[major];
  if (!floor) {
    return `${label}: linha ${major}.x sem piso nesta guarda; confira os advisories e registre o piso em PATCH_FLOORS`;
  }
  if (isBelow(version, parseVersion(floor))) {
    return `${label}: abaixo do patch da linha ${major}.x (${floor})`;
  }
  return null;
}

/** Todos os problemas, ou lista vazia quando a arvore esta segura. */
export function braceExpansionProblems({ lockText, workspaceText }) {
  const problems = [];

  const versions = resolvedVersions(lockText);
  if (versions.length === 0) {
    problems.push(
      `nenhuma copia de ${PACKAGE} no lockfile: o formato mudou ou o pacote saiu, e nos dois casos esta guarda precisa ser revista`,
    );
  }
  for (const text of versions) {
    const version = parseVersion(text);
    const problem = version
      ? floorProblem(`copia ${PACKAGE}@${text}`, version)
      : `copia ${PACKAGE}@${text}: versao ilegivel`;
    if (problem) problems.push(problem);
  }

  for (const { name, version, resolved } of consumers(lockText)) {
    if (name !== "minimatch") continue;
    const consumer = parseVersion(version);
    const received = parseVersion(resolved);
    if (!consumer || !received) {
      problems.push(`minimatch@${version} -> ${PACKAGE} ${resolved}: ilegivel`);
    } else if (
      consumer[0] < MINIMATCH_NAMED_IMPORT_SINCE &&
      received[0] >= NAMED_EXPORT_SINCE
    ) {
      problems.push(
        `minimatch@${version} recebeu ${PACKAGE}@${resolved}: ele chama o pacote como funcao e a linha ${received[0]}.x exporta { expand } ("expand is not a function", o incidente de 02/08/2026)`,
      );
    }
  }

  for (const { key, value } of overrideEntries(workspaceText)) {
    const selector = /^brace-expansion@(\d+)$/u.exec(key);
    if (key === PACKAGE) {
      problems.push(
        `override global "${key}": leva todas as linhas para a mesma versao e quebra quem usa a API antiga; use uma chave por linha`,
      );
      continue;
    }
    if (!selector) {
      problems.push(
        `override "${key}": a guarda so entende chave por linha (${PACKAGE}@<major>); chave por versao exata so casa aquela versao ja resolvida`,
      );
      continue;
    }
    const line = Number(selector[1]);
    const target = parseVersion(value);
    if (!target) {
      problems.push(`override "${key}: ${value}": versao ilegivel`);
      continue;
    }
    const expected =
      line === LINE_WITHOUT_PATCH ? LINE_WITHOUT_PATCH_TARGET : line;
    if (target[0] !== expected) {
      problems.push(
        `override "${key}: ${value}": a linha ${line}.x deve ir para a ${expected}.x, nao para a ${target[0]}.x`,
      );
      continue;
    }
    const problem = floorProblem(`override "${key}: ${value}"`, target);
    if (problem) problems.push(problem);
  }

  return problems;
}

function option(name, fallback) {
  const prefix = `--${name}=`;
  const argument = process.argv.find((entry) => entry.startsWith(prefix));
  return argument ? resolve(argument.slice(prefix.length)) : fallback;
}

function main() {
  const lockfile = option("lockfile", resolve(ROOT, "pnpm-lock.yaml"));
  const workspace = option("workspace", resolve(ROOT, "pnpm-workspace.yaml"));
  const lockText = readFileSync(lockfile, "utf8");
  const problems = braceExpansionProblems({
    lockText,
    workspaceText: readFileSync(workspace, "utf8"),
  });
  if (problems.length > 0) {
    process.stderr.write(
      `[brace-expansion] ${problems.length} problema(s):\n${problems
        .map((problem) => `  - ${problem}`)
        .join("\n")}\n`,
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(
    `[brace-expansion] OK — copias ${resolvedVersions(lockText).join(", ")} no patch da propria linha; ${consumers(lockText).length} consumidor(es) conferido(s).\n`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
