/**
 * O ROSTER DE RELEASE — o que cada superficie DEVERIA estar servindo agora.
 *
 * Este arquivo e a metade que tem git. O Worker nao tem e nunca vai ter: pedir
 * a ele que descubra sozinho "qual commit a vitrine deveria servir" o
 * transformaria em cliente da API do GitHub, com token, cota e uma segunda
 * zona de falha compartilhada justamente com o sistema que ele observa. Entao
 * a resposta e calculada aqui, no CI, e entregue pronta pelo unico canal que ja
 * existia: o deploy do proprio vigia (`--var WATCHDOG_RELEASE_ROSTER`).
 *
 * A PERGUNTA. A Railway publica por servico. Cada
 * `deploy/railway/<servico>/railway.json` declara `watchPatterns`, e um commit
 * que nao toca esses padroes NAO reconstroi aquele servico — de proposito, e o
 * proposito e economizar build e nao mexer no que nao mudou. Logo "qual commit
 * este servico deveria estar servindo" = "o ultimo commit que tocou as entradas
 * dele". A mesma pergunta que `scripts/check-published-sha.mjs` responde com
 * `ultimoCommitDasEntradas`; a resposta aqui e a mesma, calculada da mesma
 * fonte, para as duas nunca discordarem.
 *
 * NAO SABER E MOTIVO DE PARAR, NUNCA DE CHUTAR. Um clone raso pode nao conter o
 * commit que tocou aquele caminho, e responder o commit-limite como se fosse a
 * ultima mudanca inventaria procedencia — e um roster inventado ABSOLVE um
 * servico genuinamente atrasado. Toda incerteza vira excecao.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SHA_40 = /^[a-f0-9]{40}$/u;

/**
 * Servico publicado -> diretorio do manifesto da Railway que declara as
 * entradas dele. Um manifesto por servico, nunca a uniao de varios: os quatro
 * workers compartilham quase todos os padroes da API, mas cada um tem o
 * proprio `railway.json` na lista, e somar as listas faria a API "dever" um
 * commit que so reconstruiu um worker.
 */
export const ROSTER_MANIFESTS = Object.freeze({
  "restaurant-os-api": "api",
  "restaurant-os-web": "web",
  "restaurant-os-menu": "menu",
});

/**
 * Os `watchPatterns` da Railway como pathspecs do git.
 *
 * `/restaurant-os/apps/menu/**` -> `restaurant-os/apps/menu`. O pathspec do git
 * ja e recursivo por diretorio, entao o `/**` sai; a barra inicial sai porque
 * os caminhos do manifesto sao absolutos a partir da raiz do repositorio.
 */
export function pathspecsFromWatchPatterns(patterns) {
  if (!Array.isArray(patterns) || patterns.length === 0) return [];
  return patterns
    .map((pattern) =>
      String(pattern)
        .replace(/^\/+/u, "")
        .replace(/\/\*\*$/u, "")
        .trim(),
    )
    .filter(Boolean);
}

/**
 * A linha que vai para `--var WATCHDOG_RELEASE_ROSTER`.
 *
 * SEM DOIS-PONTOS, de proposito: `wrangler deploy --var CHAVE:VALOR` corta no
 * primeiro `:`, e JSON aqui chegaria truncado ao Worker. O parser do outro lado
 * (`readReleaseRoster` em `src/config.mjs`) le exatamente este formato, e o
 * teste `release-roster.test.mjs` fecha o circuito entre os dois.
 */
export function releaseRosterLine(release, services) {
  if (!SHA_40.test(release ?? "")) {
    throw new Error(`RELEASE_ROSTER_RELEASE_INVALID:${release}`);
  }
  const entries = Object.entries(services ?? {});
  if (entries.length === 0) throw new Error("RELEASE_ROSTER_EMPTY");
  const parts = [`release=${release}`];
  for (const [service, sha] of entries) {
    if (!Object.hasOwn(ROSTER_MANIFESTS, service)) {
      throw new Error(`RELEASE_ROSTER_SERVICE_UNKNOWN:${service}`);
    }
    if (!SHA_40.test(sha ?? "")) {
      throw new Error(`RELEASE_ROSTER_SHA_INVALID:${service}:${sha}`);
    }
    parts.push(`${service}=${sha}`);
  }
  return parts.join(",");
}

/** Raiz do repositorio (MaWall/), de onde os pathspecs sao relativos. */
export const repositoryRoot = () =>
  fileURLToPath(new URL("../../../../", import.meta.url));

export function readRailwayManifest(directory) {
  const path = new URL(
    `../../../deploy/railway/${directory}/railway.json`,
    import.meta.url,
  );
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (cause) {
    throw new Error(`RELEASE_ROSTER_MANIFEST_UNREADABLE:${directory}`, {
      cause,
    });
  }
}

/**
 * O ultimo commit, ate `ref`, que tocou as entradas deste servico.
 *
 * Lanca — nunca devolve um palpite — quando o repositorio nao consegue provar a
 * resposta. Em clone raso o commit-limite e indistinguivel, para o `git log`,
 * de "a ultima vez que este caminho mudou".
 */
export function lastCommitTouchingInputs(service, ref, { cwd } = {}) {
  const directory = ROSTER_MANIFESTS[service];
  if (!directory) throw new Error(`RELEASE_ROSTER_SERVICE_UNKNOWN:${service}`);
  const pathspecs = pathspecsFromWatchPatterns(
    readRailwayManifest(directory)?.build?.watchPatterns,
  );
  if (pathspecs.length === 0) {
    throw new Error(`RELEASE_ROSTER_WATCH_PATTERNS_MISSING:${service}`);
  }

  const root = cwd ?? repositoryRoot();
  const git = (args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();

  // `--first-parent` NAO E DETALHE, e a diferenca entre acertar e errar os tres
  // servicos — medido em 29/08/2026 contra producao.
  //
  // Sem ele, `git log -1 -- <paths>` devolve o commit DE DENTRO do branch que
  // tocou o caminho (`119c078e` para o painel). A Railway nao ve esse commit:
  // ela reage a um PUSH em `main` e constroi o commit PUSHADO, que e o merge.
  // Producao carimbava `2bdd402c` (o merge) e o calculo devolvia `119c078e` —
  // um roster que erraria as tres superficies e transformaria a mitigacao no
  // mesmo alarme falso com outro numero.
  //
  // Com `--first-parent` a caminhada segue so a linha de `main`, e um merge
  // aparece quando ele muda o caminho em relacao ao primeiro pai — que e
  // exatamente a pergunta "este push mexeu nas entradas deste servico?".
  // Conferido nas tres: api=f00201a1, web=2bdd402c, menu=61156dc8, iguais ao
  // que as origens serviam no ar.
  const found = git([
    "log",
    "-1",
    "--first-parent",
    "--format=%H",
    ref,
    "--",
    ...pathspecs,
  ]);
  if (!SHA_40.test(found)) {
    throw new Error(`RELEASE_ROSTER_NO_COMMIT_FOR_INPUTS:${service}`);
  }
  if (git(["rev-parse", "--is-shallow-repository"]) === "true") {
    const boundary = git([
      "rev-list",
      "--max-parents=0",
      "--max-count=1",
      ref,
    ]);
    if (boundary === found) {
      throw new Error(`RELEASE_ROSTER_SHALLOW_BOUNDARY:${service}`);
    }
  }
  return found;
}

/** O roster completo do release `ref`. Qualquer duvida vira excecao. */
export function buildReleaseRoster(ref, options = {}) {
  const services = {};
  for (const service of Object.keys(ROSTER_MANIFESTS)) {
    services[service] = lastCommitTouchingInputs(service, ref, options);
  }
  return services;
}
