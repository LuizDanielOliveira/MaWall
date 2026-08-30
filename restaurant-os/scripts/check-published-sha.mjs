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
 * invariante que nao precisa de expectativa nenhuma: que cada origem sirva o
 * ULTIMO COMMIT QUE TOCOU AS ENTRADAS DELA (os `watchPatterns` do manifesto da
 * Railway — ver `ultimoCommitDasEntradas`). Nao e "todas no mesmo SHA": em
 * 09/08/2026 essa versao mais crua produziu um FAIL falso contra o storefront,
 * que estava servindo exatamente o artefato certo. `GITHUB_SHA` aparece como contexto ("o CI esta
 * avaliando X") e nunca como expectativa: em `pull_request` ele e o commit de
 * MERGE, que jamais existiu em producao, e em `push` e um commit ainda nao
 * publicado — usa-lo acusaria deriva em toda execucao. Ver
 * `resolveExpectedCommit`.
 *
 * As origens vem de `PUBLISHED_WEB_ORIGIN` e `PUBLISHED_STOREFRONT_ORIGIN`,
 * com os enderecos de producao como padrao. Elas nao sao segredo: sao paginas
 * publicas, e `/version.json` e servido com `no-store` justamente para a sonda
 * nunca ler um carimbo congelado em cache (apps/*&#47;serve.mjs e o Caddyfile).
 *
 * A FROTA — a metade que faltava. As duas origens acima sao os dois contêineres
 * que servem estatico. Os outros CINCO processos (API e os quatro workers) nao
 * tem dominio publico: a porta de health deles so existe na rede privada da
 * Railway. Ate 08/08/2026 isso significava que "producao inteira no mesmo SHA"
 * so podia ser afirmado por alguem abrindo o painel e olhando servico por
 * servico — e a reauditoria registrou, com razao, que conferencia manual nao e
 * prova. Agora cada processo escreve sua identidade num registro com TTL curto
 * e a API publica a leitura agregada em `/health/fleet`; a sonda le essa rota
 * com `PUBLISHED_API_ORIGIN` + `METRICS_TOKEN` e cobre os sete de uma vez.
 * Sem o token ela NAO cala: reporta `unconfigured`, porque uma execucao que
 * olhou 2 de 7 processos nao pode imprimir o mesmo PASS de uma que olhou 7.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { appendFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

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
    // Diretorio do manifesto da Railway. E dele que sai a resposta para "qual
    // commit ESTE servico deveria estar servindo": o ultimo que tocou os
    // `watchPatterns` dele. Ver `ultimoCommitDasEntradas`.
    manifesto: "web",
    origin:
      process.env.PUBLISHED_WEB_ORIGIN ??
      "https://restaurant-os.up.railway.app",
  },
  {
    id: "storefront",
    service: "restaurant-os-menu",
    manifesto: "menu",
    origin:
      process.env.PUBLISHED_STOREFRONT_ORIGIN ??
      "https://storefront-production-aa20.up.railway.app",
  },
];

const results = [];
for (const target of TARGETS) {
  const url = `${target.origin.replace(/\/+$/, "")}/version.json`;
  const fetched = await fetchManifest(url, timeoutMs);
  const esperado = ultimoCommitDasEntradas(target.manifesto);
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
    expectedFromInputs: esperado,
    // Servir um commit MAIS NOVO que a ultima mudanca de entrada e normal, nao
    // atraso. Quem decide isso e a ancestralidade, nao a igualdade.
    inputsIncluded: contemAsEntradas(esperado, fetched.manifest?.commit),
  });
}

const drifted = results.filter((result) =>
  NON_CONFORMING_STATUSES.includes(result.status),
);
// A pergunta que NAO precisa de expectativa — e a unica que reproduz o
// incidente por si so. Ver `crossOriginConsistency`.
const consistency = crossOriginConsistency(results);
const blockers = releasePromotionBlockers({ targets: results, consistency });

// ─────────────────────────────────────────────────────────────────────────────
// A FROTA. As duas origens acima sao os dois contêineres que servem estatico;
// os outros CINCO processos (API e os quatro workers) nao tem dominio publico,
// e ate 08/08/2026 a unica forma de saber o commit deles era abrir o painel da
// Railway e olhar servico por servico. `/health/fleet` agrega o registro que
// cada processo escreve de si (services/api/src/observability/fleet-registry.ts)
// e responde pelos cinco de uma vez.
//
// EXIGE METRICS_TOKEN, e a ausencia dele NAO e verde: e "frota nao consultada",
// dito em voz alta. Uma sonda que ficasse silenciosa sem o token daria a
// aparencia de cobertura completa justamente onde a cobertura some.
const fleet = await probeFleet();
if (fleet.status === "drifted" || fleet.status === "incomplete") {
  blockers.push(`frota: ${fleet.detail}`);
} else if (strict && fleet.status !== "aligned") {
  // Em `--strict` a sonda e portao de PROMOCAO, e ali "nao olhei" nao pode
  // valer como "esta tudo bem": promover sem ter visto 5 dos 7 processos e
  // exatamente o buraco que este bloco fecha. No modo informativo a mesma
  // situacao vira aviso, porque la a sonda descreve, nao decide.
  blockers.push(
    `frota: ${fleet.detail} — em --strict, frota nao verificada bloqueia a promocao`,
  );
}

// A MESMA REGRA VALE PARA AS ORIGENS, e ela faltava. Uma origem que nao
// respondeu (`unreachable`) nao afirma deriva — por isso ela nao entra em
// `NON_CONFORMING_STATUSES` nem vira anotacao amarela no modo informativo. Mas
// numa PROMOCAO "nao consegui olhar" nao pode imprimir o mesmo PASS de "olhei e
// esta certo": com uma das duas origens fora do ar, o acordo entre elas cai
// para `insufficient` e o gate aprovava dizendo "2 origem(ns) coerentes entre
// si" tendo lido uma. E o buraco que o bloco da frota logo acima ja fechava do
// outro lado.
if (strict) {
  for (const result of results) {
    if (result.status === "unreachable") {
      blockers.push(
        `${result.id}: ${result.status} (${result.detail}) — em --strict, origem nao consultada bloqueia a promocao`,
      );
    }
  }
  if (consistency.status === "insufficient") {
    blockers.push(
      `origens: ${consistency.detail} — em --strict, acordo nao verificado bloqueia a promocao`,
    );
  }
}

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
      fleet,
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
    : consistency.status === "consistent" ||
        consistency.status === "consistent-by-inputs"
      ? "OK  "
      : "NOTE";
console.log(
  `${consistencyMark} ${"entre origens".padEnd(11)} ${consistency.status.padEnd(20)} ${consistency.detail}`,
);
const fleetMark =
  fleet.status === "drifted" || fleet.status === "incomplete"
    ? "FAIL"
    : fleet.status === "aligned"
      ? "OK  "
      : "NOTE";
console.log(
  `${fleetMark} ${"frota".padEnd(11)} ${fleet.status.padEnd(20)} ${fleet.detail}`,
);
for (const member of fleet.members) {
  console.log(
    `     ${" ".repeat(11)} ${member.component.padEnd(17)} ${(member.commit ?? "sem-commit").padEnd(14)} visto ${member.seenAt}`,
  );
}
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
      `\nPASS published SHA (strict): ${results.length} origem(ns) coerentes entre si e com o carimbo integro; frota=${fleet.status} (${fleet.members.length} processo(s) de backend).`,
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

const fleetReprova =
  fleet.status === "drifted" || fleet.status === "incomplete";
if (fleetReprova) {
  console.log(
    `::warning title=Frota fora do mesmo SHA::published SHA: ${fleet.detail}`,
  );
} else if (fleet.status === "unconfigured" || fleet.status === "no-registry") {
  // Cobertura PARCIAL dita em voz alta. Sem esta linha, uma execucao que olhou
  // 2 de 7 processos e uma que olhou os 7 imprimem exatamente o mesmo PASS.
  console.log(
    `::notice title=Frota fora desta execucao::published SHA: ${fleet.detail}`,
  );
}

if (
  drifted.length === 0 &&
  consistency.status !== "inconsistent" &&
  !fleetReprova
) {
  const cobertura =
    fleet.status === "aligned"
      ? `${results.length} origem(ns) + ${fleet.members.length} processo(s) de backend`
      : `${results.length} origem(ns) (frota: ${fleet.status})`;
  console.log(
    expectedCommit
      ? `\nPASS published SHA: ${cobertura} servindo ${expectedCommit}.`
      : `\nINFO published SHA: ${cobertura} consultada(s); sem SHA esperado, a sonda afirma so a coerencia entre origens (${consistency.status}) e dentro da frota (${fleet.status}).`,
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

/**
 * O ultimo commit que tocou as ENTRADAS de um servico — isto e, os
 * `watchPatterns` do manifesto dele. E a resposta para "qual commit este
 * servico DEVERIA estar servindo agora".
 *
 * POR QUE ISTO PRECISOU EXISTIR. A sonda comparava as origens entre si por
 * igualdade crua de SHA. Em 09/08/2026 isso produziu um FAIL falso: `admin` em
 * f25f9af2 e `storefront` em 9dbe043c, com NENHUM dos commits do intervalo
 * tocando um so dos padroes do menu. O storefront servia o artefato certo — a
 * Railway simplesmente nao reconstruiu o que nao mudou, que e o proposito dos
 * `watchPatterns`. Um alarme que dispara em quase todo commit e treinamento
 * para ignorar alarmes.
 *
 * DEVOLVE STRING VAZIA QUANDO NAO SABE, e a regra em `crossOriginConsistency`
 * cai para igualdade crua nesse caso — nunca para "esta tudo bem". Nao saber
 * acontece de verdade: clone raso (o CI usa `fetch-depth: 100`) pode nao conter
 * o commit que tocou aquele caminho, e responder o commit-limite como se fosse
 * a ultima mudanca seria inventar procedencia.
 */
function ultimoCommitDasEntradas(diretorioDoManifesto) {
  if (!diretorioDoManifesto) return "";
  try {
    const manifesto = JSON.parse(
      readFileSync(
        new URL(
          `../deploy/railway/${diretorioDoManifesto}/railway.json`,
          import.meta.url,
        ),
        "utf8",
      ),
    );
    const padroes = manifesto?.build?.watchPatterns;
    if (!Array.isArray(padroes) || padroes.length === 0) return "";

    // `/restaurant-os/apps/menu/**` -> `restaurant-os/apps/menu`. O pathspec do
    // git ja e recursivo por diretorio, entao o `/**` sai; a barra inicial sai
    // porque os caminhos do manifesto sao absolutos a partir da raiz do repo.
    const pathspecs = padroes
      .map((padrao) =>
        String(padrao)
          .replace(/^\/+/, "")
          .replace(/\/\*\*$/, "")
          .trim(),
      )
      .filter(Boolean);
    if (pathspecs.length === 0) return "";

    const raizDoRepo = fileURLToPath(new URL("../..", import.meta.url));
    // `--first-parent` NAO E DETALHE: sem ele esta funcao erra as TRES
    // superficies. Medido em 29/08/2026 contra producao, para o release
    // `f00201a1`:
    //
    //            sem a flag    com a flag    servido de verdade
    //   web       119c078e      2bdd402c      2bdd402c  (/version.json)
    //   menu      9df9fe97      61156dc8      61156dc8  (/version.json)
    //   api       4cfc8f0c      f00201a1      f00201a1  (/health/fleet)
    //
    // A causa: a Railway reage a um PUSH em `main` e constroi o commit
    // PUSHADO — o merge —, nunca o commit de dentro do branch. A simplificacao
    // de historico padrao do `git log` entra nos pais do merge e devolve o
    // commit interno, que a Railway nao ve e producao jamais poderia servir.
    // Com `--first-parent` a caminhada segue so a linha da `main`, e um merge
    // aparece exatamente quando muda as entradas do servico em relacao ao
    // primeiro pai — que e a pergunta real: "este push mexeu neste servico?".
    //
    // Isto alimenta `expectedFromInputs` e `contemAsEntradas`, ou seja, tanto a
    // sonda informativa quanto o portao `--strict` de promocao. Sem a flag, os
    // dois reportavam um commit que producao nunca esteve servindo.
    //
    // A mesma conta, ja revisada, mora em
    // `services/external-watchdog/scripts/release-roster.mjs`
    // (`lastCommitTouchingInputs`) — as duas precisam concordar.
    const encontrado = execFileSync(
      "git",
      ["log", "-1", "--first-parent", "--format=%H", "--", ...pathspecs],
      {
        cwd: raizDoRepo,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      },
    ).trim();
    if (!/^[0-9a-f]{40}$/.test(encontrado)) return "";

    // O commit-limite de um clone raso e indistinguivel, para o `git log`, de
    // "a ultima vez que este caminho mudou". Se o que achamos E o limite, a
    // resposta honesta e nao saber.
    const raso =
      execFileSync("git", ["rev-parse", "--is-shallow-repository"], {
        cwd: raizDoRepo,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() === "true";
    if (raso) {
      const maisAntigo = execFileSync(
        "git",
        ["rev-list", "--max-parents=0", "HEAD"],
        {
          cwd: raizDoRepo,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        },
      )
        .trim()
        .split("\n")
        .map((linha) => linha.trim());
      if (maisAntigo.includes(encontrado)) return "";
    }
    return encontrado;
  } catch {
    // Sem git, sem manifesto, ou manifesto ilegivel: nao sabemos, e dizer isso
    // e o comportamento correto.
    return "";
  }
}

/**
 * O artefato SERVIDO contem a ultima mudanca das entradas?
 *
 * `true` quando o commit esperado e ancestral (ou igual) do servido — inclusive
 * quando o servido e MAIS NOVO, que e o caso normal: basta um commit posterior
 * tocar as entradas de outro servico e reconstruir este junto. `false` quando o
 * servico ficou para tras de verdade. `null` quando nao da para saber (sem git,
 * clone raso, commit fora do historico local), e ai a regra la em cima cai para
 * igualdade crua e diz que caiu.
 */
function contemAsEntradas(esperado, servido) {
  const alvo = String(servido ?? "").toLowerCase();
  if (!esperado || !/^[0-9a-f]{40}$/.test(alvo)) return null;
  if (esperado === alvo) return true;
  try {
    const raizDoRepo = fileURLToPath(new URL("../..", import.meta.url));
    // `cat-file -e` primeiro: num clone raso o commit servido pode nem existir
    // localmente, e `merge-base` responderia "nao e ancestral" — que seria uma
    // acusacao construida sobre ignorancia.
    for (const sha of [esperado, alvo]) {
      execFileSync("git", ["cat-file", "-e", `${sha}^{commit}`], {
        cwd: raizDoRepo,
        stdio: ["ignore", "ignore", "ignore"],
      });
    }
    execFileSync("git", ["merge-base", "--is-ancestor", esperado, alvo], {
      cwd: raizDoRepo,
      stdio: ["ignore", "ignore", "ignore"],
    });
    return true;
  } catch (error) {
    // `merge-base --is-ancestor` sai 1 quando NAO e ancestral (resposta) e
    // outra coisa quando falhou (ignorancia). Misturar os dois transformaria
    // "nao sei" em "esta atrasado".
    return error?.status === 1 ? false : null;
  }
}

/**
 * Pergunta a API pela frota inteira. Cinco estados, e nenhum deles e silencio:
 *
 *   `unconfigured`  faltou origem ou METRICS_TOKEN — a frota NAO foi olhada.
 *   `unreachable`   a rota nao respondeu (ou respondeu 404, que e o que ela faz
 *                   quando o token esta errado — de proposito, para nao revelar
 *                   a um terceiro que o alvo existe).
 *   `no-registry`   respondeu, mas o ambiente nao tem registro (sem REDIS_URL).
 *   `incomplete`    processo faltando, velho, ou sem procedencia de build.
 *   `drifted`       processos vivos servindo commits diferentes.
 *   `aligned`       os cinco vivos, frescos, no mesmo commit — e, quando ha SHA
 *                   esperado, nesse commit.
 *
 * A diferenca entre `unconfigured` e `aligned` e a razao de este bloco existir:
 * uma sonda que calasse sem token pareceria cobrir sete processos enquanto
 * cobria dois.
 */
/**
 * O PREFIXO GLOBAL — o defeito que fazia a metade da frota nunca ser olhada.
 *
 * MEDIDO EM 29/08/2026. A sonda montava `${origin}/health/fleet` e a API monta
 * TODAS as suas rotas sob `api` (`app.setGlobalPrefix('api')`,
 * services/api/src/api.bootstrap.ts:38, sem `exclude`). O endereco real e
 * `/api/health/fleet`. Medido contra producao no mesmo minuto:
 * `/api/health` -> 200, `/api/health/fleet` -> 404 sem token e 200 com token,
 * `/health/fleet` -> 404 sempre. Ou seja: o caminho que a sonda pedia NAO
 * EXISTE, e nunca existiu.
 *
 * POR QUE ISSO PASSOU DESPERCEBIDO POR TRES SEMANAS. O 404 e um estado
 * PREVISTO desta rota — ela responde 404 de proposito quando o token nao
 * confere, para nao revelar a um terceiro que o alvo existe. Entao a sonda
 * lia 404, concluia "token errado" e imprimia uma mensagem mandando conferir o
 * segredo. A explicacao era plausivel, estava escrita no proprio codigo, e
 * apontava para o lugar errado: o segredo estava certo o tempo todo. Com o
 * caminho corrigido a mesma execucao devolve os CINCO processos alinhados.
 *
 * A tolerancia ao `/api` ja presente existe porque `PUBLISHED_API_ORIGIN` e
 * digitada a mao em workflow e em runbook: quem escrever a origem com o
 * prefixo nao pode acabar pedindo `/api/api/health/fleet`.
 */
function fleetBase(origin) {
  const semBarra = origin.replace(/\/+$/u, "");
  return /\/api$/u.test(semBarra) ? semBarra : `${semBarra}/api`;
}

async function probeFleet() {
  const origin = (process.env.PUBLISHED_API_ORIGIN ?? "").trim();
  const token = (process.env.METRICS_TOKEN ?? "").trim();
  const vazio = { members: [], commit: null, expected: [], problems: [] };

  if (!origin || !token) {
    const faltando = [
      origin ? null : "PUBLISHED_API_ORIGIN",
      token ? null : "METRICS_TOKEN",
    ].filter(Boolean);
    return {
      ...vazio,
      status: "unconfigured",
      detail: `frota nao consultada: falta ${faltando.join(" e ")} — os 5 processos de backend ficaram FORA desta execucao`,
    };
  }

  const url = `${fleetBase(origin)}/health/fleet`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let payload;
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: {
        accept: "application/json",
        "cache-control": "no-cache",
        authorization: `Bearer ${token}`,
      },
    });
    if (!response.ok) {
      return {
        ...vazio,
        status: "unreachable",
        detail:
          response.status === 404
            ? `HTTP 404 em ${url} — DUAS causas produzem este mesmo 404 e a mensagem antiga so citava uma: (a) o caminho nao existe no artefato publicado (confira que ${fleetBase(origin)}/health responde 200 — a API monta tudo sob o prefixo global "api"), ou (b) o METRICS_TOKEN nao confere, e ai a rota some de proposito. Comece por (a): ela e silenciosa e foi o que escondeu a frota inteira ate 29/08/2026.`
            : `HTTP ${response.status} em ${url}`,
      };
    }
    payload = await response.json();
  } catch (error) {
    return {
      ...vazio,
      status: "unreachable",
      detail: `${error instanceof Error ? error.message : String(error)} em ${url}`,
    };
  } finally {
    clearTimeout(timer);
  }

  const members = Array.isArray(payload?.members) ? payload.members : [];
  const problems = Array.isArray(payload?.problems) ? payload.problems : [];
  const base = {
    members,
    commit: payload?.commit ?? null,
    expected: Array.isArray(payload?.expected) ? payload.expected : [],
    problems,
  };

  if (payload?.registryConfigured === false) {
    return {
      ...base,
      status: "no-registry",
      detail: `${url} respondeu, mas o ambiente nao tem registro de frota (sem REDIS_URL) — nada a afirmar sobre os workers`,
    };
  }
  if (payload?.registryError) {
    return {
      ...base,
      status: "unreachable",
      detail: `registro de frota ilegivel: ${payload.registryError}`,
    };
  }

  const drift = problems.some((problem) => problem?.kind === "commit-drift");
  if (drift) {
    return {
      ...base,
      status: "drifted",
      detail: problems
        .filter((problem) => problem?.kind === "commit-drift")
        .map((problem) => problem.detail)
        .join("; "),
    };
  }
  if (problems.length > 0) {
    return {
      ...base,
      status: "incomplete",
      detail: problems
        .map((problem) => `${problem?.kind}: ${problem?.detail}`)
        .join("; "),
    };
  }

  // A frota concorda consigo mesma. Falta a pergunta que so existe quando
  // alguem informou um SHA de proposito: ela concorda com o commit ESPERADO?
  if (expectedCommit && base.commit) {
    const menor = Math.min(expectedCommit.length, base.commit.length);
    const igual =
      menor >= 7 &&
      expectedCommit.slice(0, menor).toLowerCase() ===
        base.commit.slice(0, menor).toLowerCase();
    if (!igual) {
      return {
        ...base,
        status: "drifted",
        detail: `os ${members.length} processos concordam em ${base.commit}, que NAO e o esperado ${expectedCommit}`,
      };
    }
  }

  return {
    ...base,
    status: "aligned",
    detail: `${members.length} processo(s) vivo(s) no mesmo commit ${base.commit ?? "(sem procedencia)"}`,
  };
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
    `Frota de backend: **${fleet.status}** — ${fleet.detail}`,
    "",
    ...(fleet.members.length > 0
      ? [
          "| processo | commit | visto em |",
          "| --- | --- | --- |",
          ...fleet.members.map(
            (member) =>
              `| ${member.component} | \`${member.commit ?? "—"}\` | ${member.seenAt} |`,
          ),
          "",
        ]
      : []),
  ];
  await appendFile(summaryFile, `${lines.join("\n")}\n`, "utf8");
}

function argumentValue(flag) {
  const found = process.argv.find((value) => value.startsWith(`${flag}=`));
  return found ? found.slice(flag.length + 1) : undefined;
}
