/**
 * O contrato do carimbo de release dos frontends — a logica PURA, sem rede e
 * sem disco, para que ela possa ser testada sem subir nada.
 *
 * Dois consumidores:
 *  - `scripts/check-release-identity.mjs` (gate, bloqueante): le os
 *    `dist/version.json` recem-construidos e afirma o FORMATO. Roda no CI logo
 *    depois do build.
 *  - `scripts/check-published-sha.mjs` (sonda, informativa): busca os
 *    `/version.json` das origens EM PRODUCAO e compara com o SHA do check.
 *
 * A separacao e deliberada: formato errado e defeito do repositorio e derruba o
 * CI; deriva de deploy e um fato sobre a NUVEM naquele instante e nao pode
 * derrubar o CI de um commit que talvez nem tenha sido deployado ainda.
 */

/** As quatro chaves do manifesto. Exatamente estas — nem mais, nem menos. */
export const VERSION_MANIFEST_KEYS = Object.freeze([
  "builtAt",
  "commit",
  "configFingerprint",
  "service",
]);

const COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{16}$/;

/**
 * Estados que representam deriva ou defeito de PUBLICACAO — usados pelo modo
 * `--strict` da sonda. `unreachable` fica de fora: rede indisponivel nao e
 * afirmacao sobre deploy nenhum. `unknown-expectation` tambem: e ausencia de
 * pergunta, nao resposta errada.
 */
export const NON_CONFORMING_STATUSES = Object.freeze([
  "drifted",
  "malformed",
  "unstamped",
]);

/**
 * Problemas de FORMATO de um `version.json`. Lista vazia = manifesto valido.
 *
 * `commit: null` e legitimo e nao e problema: significa "build fora da Railway,
 * sem procedencia declarada". A sonda distingue isso de um commit real — e um
 * estado honesto, ao contrario de inventar um SHA.
 *
 * @param {unknown} manifest
 * @param {{ expectedService: string }} options
 * @returns {string[]}
 */
export function versionManifestProblems(manifest, { expectedService }) {
  const problems = [];
  if (
    manifest === null ||
    typeof manifest !== "object" ||
    Array.isArray(manifest)
  ) {
    return [`manifesto nao e um objeto JSON (${describe(manifest)})`];
  }

  const actualKeys = Object.keys(manifest).sort();
  const expectedKeys = [...VERSION_MANIFEST_KEYS];
  if (actualKeys.join(",") !== expectedKeys.join(",")) {
    problems.push(
      `chaves ${JSON.stringify(actualKeys)} — esperado exatamente ${JSON.stringify(expectedKeys)}`,
    );
  }

  if (manifest.service !== expectedService) {
    problems.push(
      `service ${describe(manifest.service)} — esperado ${JSON.stringify(expectedService)}`,
    );
  }

  if (
    manifest.commit !== null &&
    !COMMIT_PATTERN.test(String(manifest.commit ?? ""))
  ) {
    problems.push(
      `commit ${describe(manifest.commit)} — esperado null ou SHA-1 de 40 hex minusculos`,
    );
  }

  const builtAt = String(manifest.builtAt ?? "");
  if (
    !builtAt ||
    Number.isNaN(Date.parse(builtAt)) ||
    new Date(builtAt).toISOString() !== builtAt
  ) {
    problems.push(
      `builtAt ${describe(manifest.builtAt)} — esperado ISO-8601 UTC`,
    );
  }

  if (!FINGERPRINT_PATTERN.test(String(manifest.configFingerprint ?? ""))) {
    problems.push(
      `configFingerprint ${describe(manifest.configFingerprint)} — esperado "sha256:<16 hex>"`,
    );
  }

  return problems;
}

/**
 * Veredito da sonda de SHA publicado para UMA origem.
 *
 * DUAS PERGUNTAS, DUAS SAIDAS — e a separacao e o ponto. `status` responde
 * apenas "QUAL COMMIT esta no ar", que e o trabalho da sonda; `manifestProblems`
 * carrega, em paralelo, o que o manifesto tem de errado de FORMATO.
 *
 * Sem essa separacao a sonda se cega sozinha na hora em que mais importa: no
 * dia em que o `configFingerprint` foi introduzido, producao ainda servia o
 * carimbo antigo de tres chaves, entao um veredito unico responderia
 * "malformed" para as DUAS origens — e a deriva real (admin em `a65a8a70`,
 * storefront quatro commits atras) sumiria atras de um detalhe de formato que
 * o proximo deploy resolve sozinho. Um deploy antigo e legivel; ele so nao e
 * completo.
 *
 * Estados de `status`, distintos porque as acoes sao distintas:
 *  - `unreachable`: a origem nao respondeu. Nao afirma nada sobre o deploy.
 *  - `malformed`: respondeu algo de onde nem da para LER um commit — HTML de
 *    proxy, JSON sem a chave, SHA truncado.
 *  - `unstamped`: `commit: null` — build sem procedencia declarada.
 *  - `drifted`: publicou um commit DIFERENTE do esperado.
 *  - `unknown-expectation`: leu o commit, mas ninguem disse qual esperar.
 *  - `match`: a origem serve o commit esperado.
 *
 * @param {{ expectedCommit: string | null, manifest: unknown, expectedService: string, error?: string }} input
 */
export function publishedShaVerdict({
  expectedCommit,
  manifest,
  expectedService,
  error,
}) {
  if (error) {
    return { status: "unreachable", detail: error, manifestProblems: [] };
  }
  if (
    manifest === null ||
    typeof manifest !== "object" ||
    Array.isArray(manifest)
  ) {
    return {
      status: "malformed",
      detail: `resposta nao e um objeto JSON (${describe(manifest)})`,
      manifestProblems: [],
    };
  }

  const manifestProblems = versionManifestProblems(manifest, {
    expectedService,
  });
  const published = manifest.commit;

  if (published !== null && !COMMIT_PATTERN.test(String(published ?? ""))) {
    return {
      status: "malformed",
      detail: `commit ilegivel: ${describe(published)}`,
      manifestProblems,
    };
  }
  if (published === null) {
    return {
      status: "unstamped",
      detail:
        "o artefato publicado declara commit null (build sem procedencia)",
      manifestProblems,
    };
  }
  if (!expectedCommit) {
    return {
      status: "unknown-expectation",
      detail: `publicado ${published}, mas nenhum SHA esperado foi informado`,
      manifestProblems,
    };
  }
  if (published !== expectedCommit) {
    return {
      status: "drifted",
      detail: `publicado ${published}, esperado ${expectedCommit}`,
      manifestProblems,
    };
  }
  return { status: "match", detail: published, manifestProblems };
}

/**
 * De onde a sonda pode tirar uma EXPECTATIVA de publicacao — e de onde ela nao
 * pode.
 *
 * `GITHUB_SHA` fica de fora de proposito, e essa e a correcao central da sonda.
 * Em evento `pull_request` ele e o SHA do commit de MERGE (`refs/pull/N/merge`),
 * um commit que nunca existiu em producao; em `push` e o commit que acabou de
 * ser empurrado e que, por definicao, ainda nao foi publicado. Usa-lo como
 * expectativa produzia `drifted` nas duas origens em praticamente toda
 * execucao, e um alarme que toca em 100% dos runs e operacionalmente igual a
 * nao ter alarme — a segunda semana de PRs ja treina o time a ignorar a
 * anotacao amarela, que e exatamente o modo de falha que a sonda existe para
 * consertar.
 *
 * Ele continua no relatorio como CONTEXTO (`ciCommit`): "o CI esta avaliando
 * X" e informacao util para um humano cruzar com o que esta no ar. So nao e
 * afirmacao de que X deveria estar publicado.
 *
 * @param {{ flag?: string, expectedEnv?: string, githubSha?: string }} sources
 * @returns {{ commit: string, source: "flag" | "env" | "none", ciCommit: string }}
 */
export function resolveExpectedCommit({ flag, expectedEnv, githubSha } = {}) {
  const ciCommit = normalizeCommit(githubSha);
  const fromFlag = normalizeCommit(flag);
  if (fromFlag) return { commit: fromFlag, source: "flag", ciCommit };
  const fromEnv = normalizeCommit(expectedEnv);
  if (fromEnv) return { commit: fromEnv, source: "env", ciCommit };
  return { commit: "", source: "none", ciCommit };
}

/**
 * A invariante que de fato quebrou no incidente — em DUAS versoes, e a segunda
 * so existe porque a primeira produziu um alarme falso.
 *
 * VERSAO 1 (07/08/2026): "as origens do MESMO release servem o MESMO commit
 * ENTRE SI". Ela nao precisa saber qual e o SHA certo, e teria acusado sozinha
 * `admin=a65a8a70` contra `storefront=5630e08b`.
 *
 * VERSAO 2 (09/08/2026): a versao 1 e um PROXY, e ele erra para os dois lados.
 * Com `admin` em f25f9af2 e `storefront` em 9dbe043c ela gritou FAIL — e,
 * medido, nenhum dos commits do intervalo tocou um so dos `watchPatterns` do
 * menu. O storefront servia o artefato certo: a Railway nao reconstroi o que
 * nao mudou, que e o proposito daqueles padroes. Alarme que dispara em quase
 * todo commit e operacionalmente igual a nao ter alarme.
 *
 * A invariante EXATA sob `watchPatterns` e: cada servico serve o ULTIMO COMMIT
 * QUE TOCOU AS ENTRADAS DELE. Quando o chamador informa `expectedFromInputs`
 * por origem, e essa a regra aplicada — mais silenciosa e mais forte, porque
 * pega o servico parado no passado ate quando os outros tambem estao parados
 * (caso em que a versao 1 fica muda).
 *
 * O QUE ELA DEPENDE DE FORA: `watchPatterns` completos em cada manifesto. Padrao
 * faltando faz o "esperado" ser calculado errado e o servico parecer em dia —
 * que e literalmente a causa do incidente de julho. Isso nao fica solto:
 * `check-deploy-contract.mjs` reprova manifesto sem os padroes obrigatorios. As
 * duas checagens so valem juntas.
 *
 * Sem `expectedFromInputs` em TODAS as origens legiveis, a regra cai para a
 * versao 1 e ANUNCIA que caiu — nao saber nunca vira "esta tudo bem".
 *
 * `insufficient` (menos de duas origens legiveis) nunca vira acusacao: uma
 * origem fora do ar ou com carimbo ilegivel nao afirma desacordo nenhum.
 *
 * @param {ReadonlyArray<{ id: string, publishedCommit?: string | null, expectedFromInputs?: string | null }>} targets
 * @returns {{ status: "consistent" | "consistent-by-inputs" | "inconsistent" | "insufficient", commits: string[], detail: string }}
 */
export function crossOriginConsistency(targets = []) {
  const readable = targets
    .map((target) => ({
      id: target.id,
      commit: normalizeCommit(target.publishedCommit),
      // O ultimo commit que tocou as ENTRADAS deste servico (watchPatterns).
      // Opcional: quando ausente, a regra cai para igualdade crua, que era todo
      // o comportamento anterior.
      expected: normalizeCommit(target.expectedFromInputs),
      // O artefato servido CONTEM aquela mudanca de entrada? `true` quando o
      // commit esperado e ancestral (ou igual) do servido; `false` quando o
      // servico ficou para tras; `null` quando nao deu para saber (sem git,
      // clone raso, commit ausente do historico local).
      contem:
        typeof target.inputsIncluded === "boolean"
          ? target.inputsIncluded
          : null,
    }))
    .filter((target) => target.commit);

  const commits = [...new Set(readable.map((target) => target.commit))].sort();

  if (readable.length < 2) {
    return {
      status: "insufficient",
      commits,
      detail: `${readable.length} origem(ns) com commit legivel — nao da para afirmar acordo nem desacordo`,
    };
  }
  if (commits.length === 1) {
    return {
      status: "consistent",
      commits,
      detail: `${readable.length} origens servindo ${commits[0]}`,
    };
  }

  // ─────────────────────────────────────────────────────────────────────────
  // SHA DIFERENTE NAO E, POR SI, DERIVA — e essa distincao custou um alarme
  // falso para ser aprendida.
  //
  // Em 09/08/2026, com `admin` em f25f9af2 e `storefront` em 9dbe043c, a regra
  // de igualdade crua gritou "inconsistent". Medido: NENHUM dos tres commits do
  // intervalo tocou um so dos `watchPatterns` do menu. O storefront servia o
  // artefato CERTO — construir de novo produziria bytes identicos. O alarme
  // estava errado, e um alarme que toca em quase todo commit ensina a ignorar
  // alarmes, que e exatamente como a deriva original viveu quatro commits.
  //
  // A invariante exata sob `watchPatterns` nao e "todos no mesmo SHA": e CADA
  // SERVICO SERVE O ULTIMO COMMIT QUE TOCOU AS ENTRADAS DELE. Ela e mais
  // silenciosa e mais forte — pega o servico parado no passado mesmo quando os
  // outros tambem estao parados, caso em que a igualdade crua ficaria muda.
  //
  // O QUE ELA IMPORTA DE FORA: que os `watchPatterns` de cada manifesto sejam
  // completos. Se faltar uma linha la, o "esperado" e calculado por um padrao
  // incompleto e o servico parece em dia. Isso NAO fica no ar: e precisamente o
  // que `check-deploy-contract.mjs` reprova, exigindo os padroes obrigatorios em
  // cada `deploy/railway/<servico>/railway.json`. As duas checagens so valem
  // juntas, e por isso esta dependencia esta escrita aqui e nao subentendida.
  const semEsperado = readable.filter(
    (target) => !target.expected || target.contem === null,
  );
  if (semEsperado.length > 0) {
    return {
      status: "inconsistent",
      commits,
      detail:
        readable.map((target) => `${target.id}=${target.commit}`).join(" != ") +
        ` (sem entrada esperada para ${semEsperado
          .map((target) => target.id)
          .join(", ")}: caindo para igualdade crua)`,
    };
  }

  // ATRASADO E "NAO CONTEM", NAO "E DIFERENTE" — e a diferenca entre as duas
  // frases custou um segundo alarme falso, no MESMO dia em que o primeiro foi
  // corrigido. Em 09/08/2026 o `admin` servia 481e3a1d enquanto a ultima
  // mudanca nas entradas dele fora 0e360c4c: a regra de igualdade acusou
  // "atrasado", e 481e3a1d e DESCENDENTE de 0e360c4c — o artefato continha a
  // mudanca e ainda por cima era mais novo. Servir mais novo e o caso NORMAL:
  // basta um commit posterior tocar as entradas de outro servico e reconstruir
  // este junto.
  //
  // A pergunta certa e de ANCESTRALIDADE: o commit esperado esta CONTIDO no que
  // foi servido? Quem responde e o `git merge-base --is-ancestor` do chamador,
  // porque esta funcao e pura de proposito. Quando ele nao sabe responder
  // (`null`), a regra cai para igualdade crua e anuncia — nunca para "esta tudo
  // bem".
  const atrasados = readable.filter((target) => target.contem === false);
  if (atrasados.length > 0) {
    return {
      status: "inconsistent",
      commits,
      detail: atrasados
        .map(
          (target) =>
            `${target.id} serve ${target.commit}, que NAO contem a ultima mudanca nas entradas dele (${target.expected})`,
        )
        .join("; "),
    };
  }

  return {
    status: "consistent-by-inputs",
    commits,
    detail:
      `${readable.length} origens em commits diferentes, cada uma no ultimo que tocou as ENTRADAS dela ` +
      `(${readable.map((target) => `${target.id}=${target.commit}`).join(", ")}) — ` +
      "sob watchPatterns isto e o estado correto, nao deriva",
  };
}

/**
 * Tudo o que impede uma PROMOCAO — o que o modo `--strict` consome.
 *
 * TRES EIXOS, e a versao original olhava so um. `status` responde qual commit
 * esta no ar; `manifestProblems` responde se o carimbo daquele artefato esta
 * integro (inclusive se ele diz ser o app CERTO); a consistencia responde se as
 * origens concordam entre si. Um portao que ignora o segundo eixo aprova uma
 * loja publica servindo o bundle do admin, do mesmo commit, carimbado
 * `service: "restaurant-os-web"` — o unico campo do manifesto que identifica
 * QUAL app esta sendo servido era justamente o que o portao nao lia.
 *
 * O modo informativo continua reportando os eixos separados: la a separacao
 * evita que um detalhe de formato esconda uma deriva real. Aqui, na promocao,
 * qualquer um dos tres reprova.
 *
 * @param {{ targets: ReadonlyArray<{ id: string, status: string, manifestProblems?: string[] }>, consistency: { status: string, detail: string } }} input
 * @returns {string[]}
 */
export function releasePromotionBlockers({ targets = [], consistency } = {}) {
  const blockers = [];
  for (const target of targets) {
    if (NON_CONFORMING_STATUSES.includes(target.status)) {
      blockers.push(`${target.id}: ${target.status}`);
    }
    for (const problem of target.manifestProblems ?? []) {
      blockers.push(`${target.id}: carimbo: ${problem}`);
    }
  }
  if (consistency?.status === "inconsistent") {
    blockers.push(`origens em desacordo: ${consistency.detail}`);
  }
  return blockers;
}

function normalizeCommit(value) {
  const trimmed = String(value ?? "")
    .trim()
    .toLowerCase();
  return COMMIT_PATTERN.test(trimmed) ? trimmed : "";
}

function describe(value) {
  if (value === undefined) return "ausente";
  return JSON.stringify(value) ?? String(value);
}
