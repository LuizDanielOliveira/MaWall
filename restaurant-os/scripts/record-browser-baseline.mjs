#!/usr/bin/env node
/**
 * Regrava as baselines da auditoria visual NO AMBIENTE DO CI.
 *
 * POR QUE A BASELINE PRECISA DE CONTAINER. Ela guarda geometria com tolerancia
 * de 8px em largura, e fonte renderiza diferente entre sistemas operacionais.
 * Uma baseline gravada no Windows reprova no ubuntu do CI em rotas que ninguem
 * alterou — aconteceu em 03/08/2026, em `mobile:/app/floor`: um elemento 20px
 * mais largo empurrava os de baixo 28px, e o CI ficou vermelho por dois dias sem
 * que a aplicacao tivesse mudado.
 *
 * O CI e a autoridade. Depois de rodar isto, `pnpm check:web:browser` FALHA no
 * Windows e PASSA no Linux — e e assim que tem de ser.
 *
 * POR QUE ISTO E .mjs E NAO .sh. Ate 15/08/2026 este atalho era
 * `bash ./scripts/record-browser-baseline.sh`, e no Windows ele estava MORTO: o
 * `bash` do PATH e `C:\WINDOWS\system32\bash.exe`, o lancador do WSL. O script
 * abria numa distribuicao Linux onde o Docker Desktop nao esta integrado e
 * morria com "The command 'docker' could not be found in this WSL 2 distro" —
 * ou seja, o atalho documentado nao funcionava justamente na maquina onde a
 * baseline mais precisa ser regravada, e a receita tinha de ser repetida a mao
 * no PowerShell. Node roda igual nos tres sistemas e chama o `docker` do host
 * direto, sem shell no meio: sem `bash`, sem conversao de caminho do MSYS, sem
 * politica de execucao do PowerShell.
 *
 * A imagem `mawall-gate:latest` continua sendo a autoridade da gravacao; a
 * receita dela vive em `scripts/Dockerfile.browser-gate` (ver o comentario de la
 * sobre por que ela nao pode voltar para dentro deste arquivo).
 *
 * Uso, a partir de restaurant-os/:
 *   pnpm check:web:browser:rebaseline
 *
 * Opcoes:
 *   --sem-build    nao reconstroi apps/web/dist (use so se acabou de buildar)
 *   --sem-verify   grava e nao roda as duas passadas de verificacao
 */

import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const IMAGEM = "mawall-gate:latest";
const RECEITA = "scripts/Dockerfile.browser-gate";
const DIST = resolve(root, "apps", "web", "dist", "index.html");

const semBuild = process.argv.includes("--sem-build");
const semVerify = process.argv.includes("--sem-verify");

function morrer(mensagem) {
  console.error(`\n[rebaseline] FALHA — ${mensagem}`);
  process.exit(1);
}

/**
 * `shell` so para `pnpm`, que no Windows e um `.cmd` e o Node se recusa a
 * executar sem shell desde a correcao de CVE-2024-27980. `docker` e um `.exe`
 * de verdade e roda sem shell — o que e o ponto deste arquivo: nenhum
 * interpretador entre nos e o daemon.
 */
function rodar(rotulo, comando, args) {
  console.log(`\n==> ${rotulo}`);
  const resultado = spawnSync(comando, args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32" && comando === "pnpm",
  });
  if (resultado.error?.code === "ENOENT") {
    morrer(
      `'${comando}' nao esta no PATH desta sessao. No Windows, abra o PowerShell (nao o Git Bash) com o Docker Desktop rodando.`,
    );
  }
  if (resultado.status !== 0) {
    morrer(`${rotulo} saiu com codigo ${resultado.status ?? "nulo"}.`);
  }
  return resultado;
}

// Falhar aqui, antes de qualquer minuto de build, quando o daemon esta parado.
// O erro nativo do `docker build` nessa situacao fala de pipe e de endpoint, e
// nao de "ligue o Docker Desktop".
const versao = spawnSync(
  "docker",
  ["version", "--format", "{{.Server.Version}}"],
  { encoding: "utf8" },
);
if (versao.error?.code === "ENOENT") {
  morrer(
    "'docker' nao esta no PATH desta sessao. Instale/abra o Docker Desktop e rode de novo pelo PowerShell.",
  );
}
if (versao.status !== 0) {
  morrer(
    `o daemon do Docker nao respondeu (${(versao.stderr ?? "").trim() || "sem stderr"}). Abra o Docker Desktop e espere ficar "Engine running".`,
  );
}
console.log(`[rebaseline] Docker Engine ${versao.stdout.trim()} respondendo.`);

/**
 * A baseline grava a geometria do que estiver NO DISCO, commitado ou nao.
 *
 * Isto mordeu na primeira execucao deste arquivo, em 15/08/2026: a gravacao
 * saiu com um unico `y` diferente (948 -> 936) e o culpado era um
 * `new-order-intake.css` ainda nao commitado de outra frente que trabalhava no
 * mesmo checkout. Uma baseline assim e pior do que estar desatualizada: ela vira
 * autoridade sobre um layout que nao existe em nenhum commit, e o vermelho
 * aparece depois, no CI, apontando para quem nao mexeu em nada.
 *
 * Nao bloqueia — regravar baseline logo DEPOIS de mexer em layout e o uso
 * normal, e ai a arvore esta suja por definicao. O que ele faz e nomear, no
 * comeco E no fim, exatamente quais arquivos nao commitados a baseline passou a
 * codificar, para a decisao ser consciente em vez de silenciosa.
 */
function pendenciasDoFront() {
  const resultado = spawnSync(
    "git",
    ["status", "--porcelain", "--", "apps/web", "packages"],
    { cwd: root, encoding: "utf8" },
  );
  if (resultado.status !== 0) return [];
  return resultado.stdout
    .split("\n")
    .map((linha) => linha.trim())
    .filter(Boolean);
}

const pendentes = pendenciasDoFront();
function avisarPendencias(momento) {
  if (pendentes.length === 0) return;
  console.warn(
    `\n[rebaseline] ATENCAO (${momento}): a baseline codifica ${pendentes.length} arquivo(s) NAO COMMITADO(s) do front:`,
  );
  for (const linha of pendentes) console.warn(`    ${linha}`);
  console.warn(
    "    Se algum deles nao e seu, a baseline vira autoridade sobre um layout que nao existe em commit nenhum.",
  );
}
avisarPendencias("antes de gravar");

// O gate le `apps/web/dist`. Gravar baseline em cima de um dist velho envenena o
// artefato de autoridade em silencio — a baseline fica coerente consigo mesma e
// errada em relacao ao codigo. Por isso o build e o padrao, e nao um passo do
// runbook que se esquece.
if (semBuild) {
  if (!existsSync(DIST)) {
    morrer(
      "apps/web/dist ausente e --sem-build pedido. Rode sem --sem-build, ou 'pnpm --filter @restaurant-os/web build' antes.",
    );
  }
  console.log("[rebaseline] --sem-build: usando o apps/web/dist que ja existe.");
} else {
  rodar("build do front (o gate le apps/web/dist)", "pnpm", [
    "--filter",
    "@restaurant-os/web",
    "build",
  ]);
}

rodar("construindo a imagem do ambiente do CI", "docker", [
  "build",
  "--tag",
  IMAGEM,
  "--file",
  RECEITA,
  ".",
]);

/**
 * As quatro passadas precisam ler O MESMO `dist`. Se outro processo do mesmo
 * checkout reconstruir o front no meio (dois agentes trabalhando na mesma pasta,
 * um `pnpm dev` esquecido, um watch), o container passa a servir um bundle
 * incoerente e TODAS as rotas param no splash "Preparando sua operacao" — 30
 * linhas de `WEB_READY_SELECTOR_TIMEOUT` que parecem regressao de layout e nao
 * sao. Aconteceu na primeira execucao deste arquivo, em 15/08/2026: o dist foi
 * reescrito as 11:18, no meio da ultima passada.
 *
 * A assinatura e conferida antes e depois de cada passada para que a causa
 * apareca em UMA linha, em vez de virar caca a fantasma.
 */
function assinaturaDoDist() {
  const info = statSync(DIST);
  return `${info.mtimeMs}:${info.size}`;
}

const assinaturaEsperada = assinaturaDoDist();

function exigirDistEstavel(rotulo, quando) {
  const atual = assinaturaDoDist();
  if (atual === assinaturaEsperada) return;
  morrer(
    `apps/web/dist mudou ${quando} "${rotulo}" — outro processo reconstruiu o front no meio da gravacao.\n` +
      `        Assinatura esperada ${assinaturaEsperada}, encontrada ${atual}.\n` +
      `        As passadas precisam ler o mesmo bundle; rode de novo com o checkout so para voce.`,
  );
}

/** O repositorio entra por bind mount: a imagem nao carrega copia do codigo. */
function noContainer(rotulo, argsDoGate) {
  exigirDistEstavel(rotulo, "antes de");
  console.log(`\n==> ${rotulo}`);
  const resultado = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--volume",
      `${root}:/repo`,
      "--workdir",
      "/repo",
      IMAGEM,
      "node",
      "scripts/check-web-browser-quality.mjs",
      ...argsDoGate,
    ],
    { cwd: root, stdio: "inherit" },
  );
  if (resultado.status !== 0) {
    // A conferencia vem ANTES da mensagem generica: quando a causa foi o dist
    // trocando por baixo, e ela que precisa aparecer, e nao "saiu com codigo 1".
    exigirDistEstavel(rotulo, "durante");
    morrer(`${rotulo} saiu com codigo ${resultado.status ?? "nulo"}.`);
  }
  // A gravacao reescreve as baselines, nunca o dist: qualquer mudanca aqui e
  // externa, e a proxima passada leria outro bundle.
  exigirDistEstavel(rotulo, "depois de");
}

noContainer("gravando baseline clara", ["--update-baseline"]);
noContainer("gravando baseline escura", ["--theme=dark", "--update-baseline"]);

if (semVerify) {
  console.log(
    "\n[rebaseline] --sem-verify: baselines gravadas SEM a passada de prova. Rode o gate no container antes de confiar nelas.",
  );
  avisarPendencias("o que ficou gravado");
  process.exit(0);
}

// Segunda passada contra a baseline recem-gravada: prova que a gravacao e
// deterministica. Uma baseline que nao reproduz a si mesma no mesmo container e
// ruido virando contrato.
noContainer("verificando a clara (prova de determinismo)", []);
noContainer("verificando a escura (prova de determinismo)", ["--theme=dark"]);

console.log(
  "\n[rebaseline] OK — baselines gravadas e verificadas no ambiente do CI.",
);
console.log(
  "[rebaseline] Lembrete: no Windows 'pnpm check:web:browser' agora FALHA de proposito. O Linux e a autoridade.",
);
avisarPendencias("o que ficou gravado");
