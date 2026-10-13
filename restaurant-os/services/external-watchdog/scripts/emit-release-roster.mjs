#!/usr/bin/env node
/**
 * Emite o roster de release do commit publicado, para o passo seguinte
 * entrega-lo ao vigia em `wrangler deploy --var WATCHDOG_RELEASE_ROSTER:<linha>`.
 *
 * USO
 *   RELEASE_SHA=<40 hex> node scripts/emit-release-roster.mjs [--roster-stdout]
 *
 * SAIDAS
 *   stdout            tabela legivel; com --roster-stdout, somente a linha
 *   $GITHUB_OUTPUT    roster=<linha>  tag=<sha>
 *
 * ELE NAO TEM MODO SILENCIOSO. Qualquer duvida — manifesto ilegivel, clone raso
 * que nao prova a resposta, caminho sem commit — e saida nao-zero com a causa
 * dita. Um roster inventado nao e um roster incompleto: ele ABSOLVE o servico
 * que ficou para tras, que e exatamente o alarme que nao pode calar.
 */

import { appendFileSync } from "node:fs";

import {
  ROSTER_MANIFESTS,
  buildReleaseRoster,
  releaseRosterLine,
} from "./release-roster.mjs";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--roster-stdout")) {
  console.error(
    "Uso: RELEASE_SHA=<40 hex> node emit-release-roster.mjs [--roster-stdout]",
  );
  process.exit(1);
}
const machineOutput = args[0] === "--roster-stdout";
const release = (process.env.RELEASE_SHA ?? "").trim().toLowerCase();
if (!/^[a-f0-9]{40}$/u.test(release)) {
  console.error(
    `::error title=SHA de release ausente ou malformado::RELEASE_SHA="${release}" — ` +
      "o vigia so ativa com `--tag <sha completo>`; um tag fora do formato o " +
      "derruba com EXPECTED_RELEASE_SHA_INVALID.",
  );
  process.exit(1);
}

let services;
try {
  services = buildReleaseRoster(release);
} catch (error) {
  console.error(
    `::error title=Roster de release nao pode ser provado::${error.message} — ` +
      "o repositorio nao consegue afirmar qual commit este servico deveria " +
      "estar servindo. Um roster chutado absolve um servico atrasado; por isso " +
      "este passo para em vez de adivinhar. Clone raso? o job precisa de " +
      "fetch-depth: 0.",
  );
  process.exit(1);
}

const line = releaseRosterLine(release, services);

if (machineOutput) {
  console.log(line);
} else {
  console.log(`release  ${release}`);
  for (const [service, sha] of Object.entries(services)) {
    const marca =
      sha === release ? "subiu neste release" : "nao precisou subir";
    console.log(
      `${service.padEnd(20)} ${sha}  ${marca} (entradas: deploy/railway/${ROSTER_MANIFESTS[service]})`,
    );
  }
}

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `roster=${line}\ntag=${release}\n`,
    "utf8",
  );
}
if (process.env.GITHUB_STEP_SUMMARY) {
  const linhas = Object.entries(services).map(
    ([service, sha]) =>
      `| \`${service}\` | \`${sha.slice(0, 12)}\` | ${sha === release ? "subiu" : "nao precisou subir"} |`,
  );
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      `### Roster de release \`${release.slice(0, 12)}\``,
      "",
      "| servico | commit esperado | neste release |",
      "| --- | --- | --- |",
      ...linhas,
      "",
    ].join("\n"),
    "utf8",
  );
}
