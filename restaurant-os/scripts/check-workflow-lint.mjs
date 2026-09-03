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
 * no ambiente; depois o PATH. A versao do actionlint tem que ser a mesma de
 * `.github/workflows/ci.yml` (ACTIONLINT_VERSION), lida de la — para o portao
 * local nao poder discordar do CI por diferenca de release.
 *
 * SEM ACTIONLINT NO PATH, ELE BAIXA O QUE O CI PINA. O runner do GitHub nao
 * traz actionlint, e este portao roda dentro do `gate:local --required` em todo
 * pull_request: exigir instalacao manual ali seria reprovar o CI inteiro por
 * uma ferramenta ausente. Entao a ausencia vira download da MESMA release, com
 * o MESMO sha256 que o passo do CI confere (os dois lidos de `ci.yml`), num
 * cache em `node_modules/.cache`. Download que falha ou digest que nao bate
 * reprova — nunca cai para "pula".
 *
 * shellcheck nao e baixado: o runner ja traz, e na maquina de quem desenvolve
 * a instalacao e do sistema. Ausente, reprova com a instrucao.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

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
 * o passo do CI: mesma URL, mesmo digest, `tar` extraindo so o executavel.
 */
function fetchPinnedActionlint({ version, sha256 }) {
  const dir = join(
    REPO,
    "restaurant-os",
    "node_modules",
    ".cache",
    "actionlint",
    version,
  );
  const bin = join(dir, "actionlint");
  if (existsSync(bin)) return bin;
  mkdirSync(dir, { recursive: true });
  const archive = join(dir, `actionlint_${version}_linux_amd64.tar.gz`);
  const url = `https://github.com/rhysd/actionlint/releases/download/v${version}/actionlint_${version}_linux_amd64.tar.gz`;
  const download = spawnSync(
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
      url,
      "--output",
      archive,
    ],
    { encoding: "utf8" },
  );
  if (download.status !== 0) {
    process.stderr.write(
      `lint de workflows: nao consegui baixar actionlint ${version} (${url}): ${(download.stderr || download.error?.message || "").trim()}\n` +
        "Sem a ferramenta nao ha medicao, e isso NAO e verde. Instale e aponte ACTIONLINT_BIN.\n",
    );
    process.exit(1);
  }
  const digest = createHash("sha256")
    .update(readFileSync(archive))
    .digest("hex");
  if (digest !== sha256) {
    process.stderr.write(
      `lint de workflows: o arquivo baixado tem sha256 ${digest}, o CI pina ${sha256}. Recusado.\n`,
    );
    process.exit(1);
  }
  const extract = spawnSync("tar", ["-xzf", archive, "-C", dir, "actionlint"], {
    encoding: "utf8",
  });
  if (extract.status !== 0 || !existsSync(bin)) {
    process.stderr.write(
      `lint de workflows: falha ao extrair actionlint: ${(extract.stderr || "").trim()}\n`,
    );
    process.exit(1);
  }
  return bin;
}

function locate(name, envVar) {
  // Um caminho apontado por env tambem e SONDADO: apontar para um binario que
  // nao existe nao pode virar "instalado".
  const candidate = process.env[envVar] || name;
  const probe = spawnSync(candidate, ["--version"], { encoding: "utf8" });
  return probe.error ? null : candidate;
}

const pin = pinned();
const version = pin.version;
const actionlint =
  locate("actionlint", "ACTIONLINT_BIN") ?? fetchPinnedActionlint(pin);
const shellcheck = locate("shellcheck", "SHELLCHECK_BIN");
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

const versao = spawnSync(actionlint, ["-version"], { encoding: "utf8" });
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
const lint = spawnSync(actionlint, ["-shellcheck", shellcheck, ...arquivos], {
  encoding: "utf8",
  stdio: ["ignore", "pipe", "pipe"],
});
if (lint.error) {
  process.stderr.write(
    `lint de workflows: falha ao executar actionlint: ${lint.error.message}\n`,
  );
  process.exit(1);
}
process.stdout.write(lint.stdout ?? "");
process.stderr.write(lint.stderr ?? "");
if (lint.status !== 0) process.exit(lint.status ?? 1);
process.stdout.write(
  `lint de workflows: ${arquivos.length} arquivo(s), actionlint ${version} com shellcheck, sem achados\n`,
);
