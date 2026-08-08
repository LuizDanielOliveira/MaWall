#!/usr/bin/env node
/**
 * Sonda de SHA PUBLICADO: pergunta as origens de producao qual artefato elas
 * estao servindo agora e compara com o commit que o CI esta avaliando.
 *
 * POR QUE ELA EXISTE. Em 07/08/2026 a auditoria mediu, e nao supos:
 * `restaurant-os.up.railway.app` servia `a65a8a70` enquanto
 * `storefront-production-aa20.up.railway.app` servia `5630e08b` — QUATRO
 * commits atras. A causa estrutural era uma linha faltando nos `watchPatterns`
 * do manifesto do menu, entao a marca de release passava por ele sem pedir
 * build. Nada no repositorio afirmava a igualdade, entao a deriva viveu
 * quatro commits sem produzir um unico sinal. A premissa que abriu aquela
 * auditoria — "producao = mesmo SHA" — era simplesmente falsa, e ninguem tinha
 * como saber.
 *
 * POR QUE ELA E INFORMATIVA E NAO BLOQUEIA O CI. O CI avalia um COMMIT; o
 * deploy e um fato sobre a NUVEM num instante posterior. Um commit em revisao
 * ainda nem foi publicado — e nem deve ser. Fazer o check vermelho por isso
 * seria reprovar codigo por causa de um estado que o codigo nao controla, e a
 * consequencia real seria pior que a lacuna: o Railway so promove com check
 * suite verde, entao uma sonda bloqueante transformaria QUALQUER deriva de
 * deploy num bloqueio de deploy — exatamente o oposto do conserto. Ela reporta,
 * alto, no log e no resumo do job; a decisao continua humana.
 *
 * `--strict` inverte isso para quem quiser usar a sonda como portao de
 * promocao (por exemplo, depois de um deploy deliberado): ali a deriva vira
 * saida nao-zero, e junto com ela o carimbo malformado e o desacordo entre
 * origens (ver `releasePromotionBlockers`).
 *
 * USO
 *   node scripts/check-published-sha.mjs [--sha=<40 hex>] [--strict] [--timeout=8000]
 *
 * O SHA esperado vem de `--sha=` ou de `PUBLISHED_SHA_EXPECTED` — e SO. Sem
 * nenhum dos dois a sonda ainda roda, relata o que esta publicado e afirma a
 * invariante que nao precisa de expectativa nenhuma: que as origens sirvam o
 * MESMO commit entre si. `GITHUB_SHA` aparece como contexto ("o CI esta
 * avaliando X") e nunca como expectativa: em `pull_request` ele e o commit de
 * MERGE, que jamais existiu em producao, e em `push` e um commit ainda nao
 * publicado — usa-lo acusaria deriva em toda execucao. Ver
 * `resolveExpectedCommit`.
 *
 * As origens vem de `PUBLISHED_WEB_ORIGIN` e `PUBLISHED_STOREFRONT_ORIGIN`,
 * com os enderecos de producao como padrao. Elas nao sao segredo: sao paginas
 * publicas, e `/version.json` e servido com `no-store` justamente para a sonda
 * nunca ler um carimbo congelado em cache (apps/*&#47;serve.mjs e o Caddyfile).
 */

import { appendFile } from "node:fs/promises";

import {
  NON_CONFORMING_STATUSES,
  crossOriginConsistency,
  publishedShaVerdict,
  releasePromotionBlockers,
  resolveExpectedCommit,
} from "./lib/release-identity.mjs";

const strict = process.argv.includes("--strict");
const expectation = resolveExpectedCommit({
  flag: argumentValue("--sha"),
  expectedEnv: process.env.PUBLISHED_SHA_EXPECTED,
  githubSha: process.env.GITHUB_SHA,
});
const expectedCommit = expectation.commit;
const timeoutMs = Number(argumentValue("--timeout") ?? 8_000);

const TARGETS = [
  {
    id: "admin",
    service: "restaurant-os-web",
    origin:
      process.env.PUBLISHED_WEB_ORIGIN ??
      "https://restaurant-os.up.railway.app",
  },
  {
    id: "storefront",
    service: "restaurant-os-menu",
    origin:
      process.env.PUBLISHED_STOREFRONT_ORIGIN ??
      "https://storefront-production-aa20.up.railway.app",
  },
];

const results = [];
for (const target of TARGETS) {
  const url = `${target.origin.replace(/\/+$/, "")}/version.json`;
  const fetched = await fetchManifest(url, timeoutMs);
  const verdict = publishedShaVerdict({
    expectedCommit,
    manifest: fetched.manifest,
    expectedService: target.service,
    error: fetched.error,
  });
  results.push({
    ...target,
    url,
    ...verdict,
    publishedCommit: fetched.manifest?.commit ?? null,
    publishedConfigFingerprint: fetched.manifest?.configFingerprint ?? null,
    publishedBuiltAt: fetched.manifest?.builtAt ?? null,
  });
}

const drifted = results.filter((result) =>
  NON_CONFORMING_STATUSES.includes(result.status),
);
// A pergunta que NAO precisa de expectativa — e a unica que reproduz o
// incidente por si so. Ver `crossOriginConsistency`.
const consistency = crossOriginConsistency(results);
const blockers = releasePromotionBlockers({ targets: results, consistency });

console.log(
  JSON.stringify(
    {
      probe: "published-sha",
      mode: strict ? "strict" : "informative",
      expectedCommit: expectedCommit || null,
      expectationSource: expectation.source,
      ciCommit: expectation.ciCommit || null,
      crossOriginConsistency: consistency,
      targets: results,
    },
    null,
    2,
  ),
);

for (const result of results) {
  const mark = result.status === "match" ? "OK  " : "NOTE";
  console.log(
    `${mark} ${result.id.padEnd(11)} ${result.status.padEnd(20)} ${result.detail}`,
  );
  // Formato do carimbo e um eixo SEPARADO do SHA: uma origem pode servir o
  // commit certo com um manifesto antigo (foi o estado das duas em 07/08/2026,
  // no dia em que `configFingerprint` nasceu). Reportado, nunca confundido com
  // deriva.
  for (const problem of result.manifestProblems) {
    console.log(`     ${" ".repeat(11)} carimbo: ${problem}`);
  }
}

const consistencyMark =
  consistency.status === "inconsistent"
    ? "FAIL"
    : consistency.status === "consistent"
      ? "OK  "
      : "NOTE";
console.log(
  `${consistencyMark} ${"entre origens".padEnd(11)} ${consistency.status.padEnd(20)} ${consistency.detail}`,
);
if (expectation.source === "none" && expectation.ciCommit) {
  console.log(
    `     ${" ".repeat(11)} contexto: o CI avalia ${expectation.ciCommit} — commit em avaliacao NAO e expectativa de publicacao`,
  );
}

// O resumo do job e onde um humano olha sem abrir log. Falhar em escrever nele
// nunca pode derrubar a sonda: e enfeite, nao evidencia.
await writeJobSummary(results, consistency).catch(() => {});

if (strict) {
  if (blockers.length === 0) {
    console.log(
      `\nPASS published SHA (strict): ${results.length} origem(ns) coerentes entre si e com o carimbo integro.`,
    );
    process.exit(0);
  }
  console.error(
    `\nFAIL published SHA (strict): ${blockers.length} bloqueio(s) de promocao\n- ${blockers.join("\n- ")}`,
  );
  process.exit(1);
}

// ─────────────────────────────────────────────────────────────────────────────
// MODO INFORMATIVO. A regra da anotacao amarela: so grita o que e VERDADE
// quando grita. Uma anotacao que aparece em toda execucao e treinamento para
// ignorar anotacoes — e era esse o modo de falha que deixou a deriva original
// viver quatro commits sem sinal.
//
// TRES CLASSES, TRES TRATAMENTOS:
//  1. desacordo entre origens: sempre real, nenhuma execucao saudavel produz.
//  2. carimbo ilegivel/sem procedencia: defeito do artefato publicado, nao
//     depende de expectativa nenhuma.
//  3. deriva contra um SHA esperado: so quando alguem informou o SHA DE
//     PROPOSITO. Nunca a partir do commit em avaliacao pelo CI.
if (consistency.status === "inconsistent") {
  console.log(
    `::warning title=Origens em desacordo::published SHA: ${consistency.detail}`,
  );
}

const unreadable = results.filter((result) =>
  ["malformed", "unstamped"].includes(result.status),
);
if (unreadable.length > 0) {
  console.log(
    `::warning title=Artefato publicado sem procedencia legivel::published SHA: ` +
      unreadable
        .map((result) => `${result.id}=${result.status} (${result.detail})`)
        .join("; "),
  );
}

const driftedFromExpectation = results.filter(
  (result) => result.status === "drifted",
);
if (driftedFromExpectation.length > 0 && expectation.source !== "none") {
  console.log(
    `::warning title=Deriva de deploy::published SHA: ${driftedFromExpectation.length} de ${results.length} origem(ns) fora de ${expectedCommit} — ` +
      driftedFromExpectation.map((result) => result.id).join(", "),
  );
}

if (drifted.length === 0 && consistency.status !== "inconsistent") {
  console.log(
    expectedCommit
      ? `\nPASS published SHA: ${results.length} origem(ns) servindo ${expectedCommit}.`
      : `\nINFO published SHA: ${results.length} origem(ns) consultadas; sem SHA esperado, a sonda afirma so a coerencia entre origens (${consistency.status}).`,
  );
  process.exit(0);
}

console.log(
  `\nNOTE published SHA: ${blockers.length} observacao(oes) — ${blockers.join("; ")}\n` +
    "Sonda informativa: o CI avalia um commit, o deploy e um fato sobre a nuvem. " +
    "Para usar como portao de promocao depois de um deploy deliberado, rode " +
    "`pnpm check:published-sha:strict --sha=<commit deployado>`.",
);
process.exit(0);

async function fetchManifest(url, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { accept: "application/json", "cache-control": "no-cache" },
    });
    if (!response.ok) {
      return { error: `HTTP ${response.status} em ${url}` };
    }
    return { manifest: await response.json() };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { error: `${reason} em ${url}` };
  } finally {
    clearTimeout(timer);
  }
}

async function writeJobSummary(rows, crossOrigin) {
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryFile) return;
  const lines = [
    "### SHA publicado por origem",
    "",
    `Origens concordam entre si: **${crossOrigin.status}** — ${crossOrigin.detail}`,
    "",
    `Commit esperado: \`${expectedCommit || "(nao informado)"}\`` +
      (expectedCommit ? ` (fonte: ${expectation.source})` : "") +
      (expectation.ciCommit
        ? ` · commit em avaliacao pelo CI: \`${expectation.ciCommit}\``
        : ""),
    "",
    "| origem | estado | publicado | configFingerprint |",
    "| --- | --- | --- | --- |",
    ...rows.map(
      (row) =>
        `| ${row.id} | ${row.status} | \`${row.publishedCommit ?? "—"}\` | \`${row.publishedConfigFingerprint ?? "—"}\` |`,
    ),
    "",
  ];
  await appendFile(summaryFile, `${lines.join("\n")}\n`, "utf8");
}

function argumentValue(flag) {
  const found = process.argv.find((value) => value.startsWith(`${flag}=`));
  return found ? found.slice(flag.length + 1) : undefined;
}
