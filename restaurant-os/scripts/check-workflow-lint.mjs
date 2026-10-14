#!/usr/bin/env node
/**
 * LINT DOS WORKFLOWS, LOCAL, SEM FALSO VERDE.
 *
 * POR QUE ESTE PORTAO EXISTE. Em 03/09/2026 um branch que mexia em
 * `.github/workflows/security.yml` passou no portao local e reprovou no CI
 * duas vezes seguidas — o portao local nao rodava o actionlint. Pior: rodado
 * a mao, o actionlint SEM shellcheck instalado pula a checagem de shell em
 * silencio e sai com sucesso. Foi diagnosticado como "falha de rede" na
 * primeira, e so o segundo vermelho identico levantou a suspeita. Instalado o
 * shellcheck, o defeito apareceu na hora (SC2016).
 *
 * A REGRA: "nao consegui medir" nunca sai como verde. Sem actionlint, sem
 * shellcheck, ou com actionlint numa versao diferente da que o CI pina, este
 * portao REPROVA com a instrucao de instalar — em vez de pular.
 *
 * Onde procura as ferramentas, nesta ordem: `ACTIONLINT_BIN` / `SHELLCHECK_BIN`
 * no ambiente; depois o PATH. `ACTIONLINT_BIN` apontando para um executavel
 * que responde `--version` e usado como esta e NADA e baixado; apontando para
 * algo que nao executa, reprova com a instrucao — nao cai para o PATH nem para
 * o download, porque a variavel foi escrita de proposito. A versao do
 * actionlint tem que ser a mesma de `.github/workflows/ci.yml`
 * (ACTIONLINT_VERSION), lida de la — para o portao local nao poder discordar do
 * CI por diferenca de release.
 *
 * SEM ACTIONLINT NO PATH, ELE BAIXA O QUE O CI PINA. O runner do GitHub nao
 * traz actionlint, e este portao roda dentro do `gate:local --required` em todo
 * pull_request: exigir instalacao manual ali seria reprovar o CI inteiro por
 * uma ferramenta ausente. Entao a ausencia vira download da MESMA release, num
 * cache em `node_modules/.cache`. O asset e escolhido pela plataforma e
 * arquitetura do Node (linux/darwin/windows x amd64/arm64) e o sha256 conferido
 * e o pinado POR ASSET em `scripts/lib/actionlint-asset.mjs`; o de
 * `linux_amd64` tem de ser o mesmo `ACTIONLINT_SHA256` de `ci.yml`, e essa
 * igualdade e conferida em toda plataforma. Download que falha, digest que nao
 * bate ou asset sem digest pinado reprova — nunca cai para "pula" nem para
 * "baixa sem conferir".
 *
 * EXTRACAO SEM `tar` NO WINDOWS. O `.tar.gz` de Linux/macOS sai pelo `tar` do
 * sistema, como no CI. O `.zip` do Windows e lido pelo leitor estrito do
 * proprio repositorio (`scripts/lib/strict-zip.mjs`, o mesmo que autentica os
 * artefatos de release): so `actionlint.exe` e gravado, sem depender do
 * `tar.exe` do Windows 10+ nem de PowerShell — os dois existem, mas um leitor
 * ja testado aqui e mais previsivel do que um binario cujo comportamento varia
 * por versao do sistema.
 *
 * shellcheck nao e baixado: o runner ja traz, e na maquina de quem desenvolve
 * a instalacao e do sistema. Ausente, reprova com a instrucao.
 */
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { actionlintAsset } from "./lib/actionlint-asset.mjs";
import { parseStrictZip } from "./lib/strict-zip.mjs";
import { workflowDockerLint } from "./lib/workflow-docker-lint.mjs";
import { workflowWslLint } from "./lib/workflow-wsl-lint.mjs";
import { runBounded } from "./lib/bounded-process.mjs";

const REPO = resolve(import.meta.dirname, "..", "..");
const WORKFLOWS = join(REPO, ".github", "workflows");
const CI = join(WORKFLOWS, "ci.yml");

function pinned() {
  const ci = readFileSync(CI, "utf8");
  const version = ci.match(/ACTIONLINT_VERSION:\s*([0-9]+\.[0-9]+\.[0-9]+)/u);
  const sha256 = ci.match(/ACTIONLINT_SHA256:\s*([0-9a-f]{64})/u);
  if (!version || !sha256) {
    process.stderr.write(
      `${CI}: nao achei ACTIONLINT_VERSION e ACTIONLINT_SHA256. Se o CI mudou de nome, atualize este portao.\n`,
    );
    process.exit(1);
  }
  return { version: version[1], sha256: sha256[1] };
}

/**
 * Baixa a release pinada para o cache e devolve o caminho do binario. Espelha
 * o passo do CI: mesma URL da release, digest conferido antes de extrair, e so
 * o executavel sai do arquivo.
 */
async function fetchPinnedActionlint({ version, sha256: ciSha256 }) {
  let asset;
  try {
    asset = actionlintAsset({
      version,
      platform: process.platform,
      arch: process.arch,
      ciSha256,
    });
  } catch (error) {
    process.stderr.write(
      `lint de workflows: ${error.message}\nSem a ferramenta nao ha medicao, e isso NAO e verde.\n`,
    );
    process.exit(1);
  }
  const dir = join(
    REPO,
    "restaurant-os",
    "node_modules",
    ".cache",
    "actionlint",
    version,
  );
  const bin = join(dir, asset.binary);
  if (existsSync(bin)) return bin;
  mkdirSync(dir, { recursive: true });
  const archive = join(dir, asset.name);
  const download = await runBounded(
    "curl",
    [
      "--proto",
      "=https",
      "--tlsv1.2",
      "--fail",
      "--silent",
      "--show-error",
      "--location",
      "--retry",
      "3",
      asset.url,
      "--output",
      archive,
    ],
    { timeoutMs: 120_000 },
  );
  if (download.status !== 0) {
    process.stderr.write(
      `lint de workflows: nao consegui baixar actionlint ${version} (${asset.url}): ${(download.stderr || download.error?.message || "").trim()}\n` +
        "Sem a ferramenta nao ha medicao, e isso NAO e verde. Instale e aponte ACTIONLINT_BIN.\n",
    );
    process.exit(1);
  }
  const bytes = readFileSync(archive);
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== asset.sha256) {
    process.stderr.write(
      `lint de workflows: ${asset.name} baixado tem sha256 ${digest}, o pinado para este asset e ${asset.sha256}. Recusado.\n`,
    );
    process.exit(1);
  }
  await extractActionlint({ archive, bytes, asset, dir, bin });
  if (!existsSync(bin)) {
    process.stderr.write(
      `lint de workflows: ${asset.binary} nao apareceu apos extrair ${asset.name}.\n`,
    );
    process.exit(1);
  }
  return bin;
}

/**
 * `.tar.gz` sai pelo `tar` do sistema (Linux/macOS). `.zip` do Windows e lido
 * pelo leitor estrito do repositorio: sem `tar.exe`, sem PowerShell.
 */
async function extractActionlint({ archive, bytes, asset, dir, bin }) {
  if (asset.extension === "zip") {
    let parsed;
    try {
      parsed = parseStrictZip(bytes);
    } catch (error) {
      process.stderr.write(
        `lint de workflows: ${asset.name} nao e um zip aceito pelo leitor estrito (${error.code ?? error.message}).\n`,
      );
      process.exit(1);
    }
    const executable = parsed.files.get(asset.binary);
    if (!executable) {
      process.stderr.write(
        `lint de workflows: ${asset.name} nao contem ${asset.binary} (entradas: ${[...parsed.files.keys()].join(", ")}).\n`,
      );
      process.exit(1);
    }
    writeFileSync(bin, executable);
    return;
  }
  const extract = await runBounded(
    "tar",
    ["-xzf", archive, "-C", dir, asset.binary],
    {
      timeoutMs: 30_000,
    },
  );
  if (extract.status !== 0) {
    process.stderr.write(
      `lint de workflows: falha ao extrair actionlint: ${(extract.stderr || extract.error?.message || "").trim()}\n`,
    );
    process.exit(1);
  }
}

async function executes(candidate) {
  const probe = await runBounded(candidate, ["--version"], {
    timeoutMs: 10_000,
  });
  if (probe.error && probe.error.code !== "ENOENT") {
    process.stderr.write(
      `lint de workflows: probe ${candidate}: ${probe.error.code} (${probe.durationMs} ms).\n`,
    );
  }
  return !probe.error && probe.status === 0;
}

async function locate(name, envVar) {
  // Um caminho apontado por env tambem e SONDADO: apontar para um binario que
  // nao existe nao pode virar "instalado".
  const candidate = process.env[envVar] || name;
  return (await executes(candidate)) ? candidate : null;
}

/**
 * actionlint: `ACTIONLINT_BIN` valido vence e nada e baixado; `ACTIONLINT_BIN`
 * escrito mas invalido reprova (a variavel foi posta de proposito — cair para
 * o download esconderia o erro de quem a escreveu); sem a variavel, PATH e
 * depois o download da release pinada.
 */
async function locateActionlint(pin) {
  const configured = process.env.ACTIONLINT_BIN;
  if (configured) {
    if (await executes(configured)) return configured;
    process.stderr.write(
      `lint de workflows: ACTIONLINT_BIN=${configured} nao executa (--version falhou). ` +
        "Corrija a variavel ou remova-a para o portao baixar a release pinada.\n",
    );
    process.exit(1);
  }
  if (await executes("actionlint")) return "actionlint";
  return fetchPinnedActionlint(pin);
}

const pin = pinned();
const version = pin.version;
if (process.env.WORKFLOW_LINT_WSL) {
  if (
    process.platform !== "win32" ||
    process.env.WORKFLOW_LINT_DOCKER === "1"
  ) {
    process.stderr.write(
      "WSL lint requires Windows and cannot be combined with Docker mode.\n",
    );
    process.exit(1);
  }
  const files = readdirSync(WORKFLOWS)
    .filter((name) => /\.ya?ml$/u.test(name))
    .map((name) => join(WORKFLOWS, name));
  const result = await workflowWslLint({
    repo: REPO,
    files,
    version,
    distro: process.env.WORKFLOW_LINT_WSL,
    actionlint: process.env.WSL_ACTIONLINT_BIN || "actionlint",
    shellcheck: process.env.WSL_SHELLCHECK_BIN || "shellcheck",
  });
  process.stdout.write(result.output);
  process.exit(result.status);
}
// Opt in only: the native path and the CI policy remain unchanged. Useful
// when native Windows subprocesses hang on a workflow but Linux can analyze
// the same file. Docker still requires both tools and the exact CI version.
if (process.env.WORKFLOW_LINT_DOCKER === "1") {
  const files = readdirSync(WORKFLOWS)
    .filter((name) => /\.ya?ml$/u.test(name))
    .map((name) => join(WORKFLOWS, name));
  const result = workflowDockerLint({ repo: REPO, files, version });
  process.stdout.write(result.output);
  process.exit(result.status);
}
const actionlint = await locateActionlint(pin);
const shellcheck = await locate("shellcheck", "SHELLCHECK_BIN");
const faltando = [];
if (!actionlint) {
  faltando.push(
    `actionlint ${version} nao encontrado (ACTIONLINT_BIN ou PATH) e o download falhou. ` +
      `Baixe: https://github.com/rhysd/actionlint/releases/tag/v${version}`,
  );
}
if (!shellcheck) {
  faltando.push(
    "shellcheck nao encontrado (SHELLCHECK_BIN ou PATH). Sem ele o actionlint " +
      "PULA a checagem de shell em silencio — por isso a ausencia reprova aqui.",
  );
}
if (faltando.length > 0) {
  process.stderr.write(
    `lint de workflows: nao consegui medir, e isso NAO e verde:\n${faltando
      .map((linha) => `  - ${linha}`)
      .join("\n")}\n`,
  );
  process.exit(1);
}

const versao = await runBounded(actionlint, ["-version"], {
  timeoutMs: 10_000,
});
const instalada = (versao.stdout ?? "").trim().split(/\s+/u)[0];
if (instalada !== version) {
  process.stderr.write(
    `lint de workflows: actionlint instalado e ${instalada || "desconhecido"}, ` +
      `o CI pina ${version}. Use a mesma versao para o portao local nao discordar do CI.\n`,
  );
  process.exit(1);
}

const arquivos = readdirSync(WORKFLOWS)
  .filter((nome) => /\.ya?ml$/u.test(nome))
  .map((nome) => join(WORKFLOWS, nome));
const lint = await runBounded(
  actionlint,
  ["-shellcheck", shellcheck, ...arquivos],
  { timeoutMs: 120_000 },
);
if (lint.error) {
  process.stderr.write(
    `lint de workflows: medicao indisponivel (${lint.error.code}) apos ${lint.durationMs} ms: ${lint.error.message}\n`,
  );
  process.exit(1);
}
process.stdout.write(lint.stdout ?? "");
process.stderr.write(lint.stderr ?? "");
if (lint.status !== 0) process.exit(lint.status ?? 1);
process.stdout.write(
  `lint de workflows: ${arquivos.length} arquivo(s), actionlint ${version} com shellcheck, sem achados\n`,
);
