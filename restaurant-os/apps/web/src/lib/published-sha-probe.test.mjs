import assert from "node:assert/strict";
import test from "node:test";

import {
  NON_CONFORMING_STATUSES,
  VERSION_MANIFEST_KEYS,
  crossOriginConsistency,
  publishedShaVerdict,
  releasePromotionBlockers,
  resolveExpectedCommit,
  versionManifestProblems,
} from "../../../../scripts/lib/release-identity.mjs";

const HEAD = "a65a8a70a65a8a70a65a8a70a65a8a70a65a8a70";
const OLDER = "5630e08b5630e08b5630e08b5630e08b5630e08b";

const manifest = (overrides = {}) => ({
  service: "restaurant-os-web",
  commit: HEAD,
  builtAt: "2026-08-07T18:52:10.955Z",
  configFingerprint: "sha256:3d1037ef34cba701",
  ...overrides,
});

test("o manifesto de release tem exatamente quatro chaves", () => {
  assert.deepEqual(
    [...VERSION_MANIFEST_KEYS],
    ["builtAt", "commit", "configFingerprint", "service"],
  );
});

test("manifesto completo nao tem problema de formato", () => {
  assert.deepEqual(
    versionManifestProblems(manifest(), {
      expectedService: "restaurant-os-web",
    }),
    [],
  );
});

/**
 * O estado REAL medido em 07/08/2026, antes do carimbo existir. Este caso e a
 * regressao que o gate `check-release-identity.mjs` passa a impedir.
 */
test("manifesto sem configFingerprint e reprovado, com o motivo nomeado", () => {
  const legacy = {
    service: "restaurant-os-menu",
    commit: OLDER,
    builtAt: "2026-08-07T03:29:46.220Z",
  };
  const problems = versionManifestProblems(legacy, {
    expectedService: "restaurant-os-menu",
  });

  assert.equal(problems.length, 2);
  assert.match(problems.join("\n"), /chaves \["builtAt","commit","service"\]/);
  assert.match(problems.join("\n"), /configFingerprint ausente/);
});

test("chave a MAIS tambem reprova — o manifesto e fechado", () => {
  const problems = versionManifestProblems(
    manifest({ environment: "production" }),
    { expectedService: "restaurant-os-web" },
  );

  assert.match(problems.join("\n"), /esperado exatamente/);
});

test("servico trocado reprova: um artefato nao pode se passar pelo outro", () => {
  const problems = versionManifestProblems(manifest(), {
    expectedService: "restaurant-os-menu",
  });

  assert.match(problems.join("\n"), /service "restaurant-os-web"/);
});

test("commit null e legitimo; commit malformado nao", () => {
  assert.deepEqual(
    versionManifestProblems(manifest({ commit: null }), {
      expectedService: "restaurant-os-web",
    }),
    [],
  );
  assert.match(
    versionManifestProblems(manifest({ commit: "a65a8a70" }), {
      expectedService: "restaurant-os-web",
    }).join("\n"),
    /commit "a65a8a70"/,
  );
});

test("builtAt precisa ser ISO-8601 UTC, nao qualquer data que o Date aceite", () => {
  assert.match(
    versionManifestProblems(manifest({ builtAt: "07/08/2026" }), {
      expectedService: "restaurant-os-web",
    }).join("\n"),
    /builtAt/,
  );
});

test("fingerprint fora do formato publicado reprova", () => {
  assert.match(
    versionManifestProblems(manifest({ configFingerprint: "3d1037ef" }), {
      expectedService: "restaurant-os-web",
    }).join("\n"),
    /configFingerprint "3d1037ef"/,
  );
});

test("HTML no lugar do JSON e reprovado como manifesto, nao como rede", () => {
  assert.deepEqual(
    versionManifestProblems("<!doctype html>", {
      expectedService: "restaurant-os-web",
    }),
    ['manifesto nao e um objeto JSON ("<!doctype html>")'],
  );
});

test("a sonda aprova quando a origem serve o commit esperado", () => {
  const verdict = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: manifest(),
    expectedService: "restaurant-os-web",
  });

  assert.equal(verdict.status, "match");
});

/**
 * A deriva concreta do veredito: admin no HEAD, storefront quatro commits
 * atras. A sonda precisa NOMEAR os dois SHAs — "esta diferente" nao serve para
 * decidir se falta um deploy ou se sobra um.
 */
test("a sonda acusa deriva nomeando publicado e esperado", () => {
  const verdict = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: manifest({ service: "restaurant-os-menu", commit: OLDER }),
    expectedService: "restaurant-os-menu",
  });

  assert.equal(verdict.status, "drifted");
  assert.match(verdict.detail, new RegExp(`publicado ${OLDER}`));
  assert.match(verdict.detail, new RegExp(`esperado ${HEAD}`));
});

test("origem fora do ar nao vira deriva: ela nao afirma nada sobre o deploy", () => {
  const verdict = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: undefined,
    expectedService: "restaurant-os-web",
    error: "fetch failed em https://exemplo/version.json",
  });

  assert.equal(verdict.status, "unreachable");
  assert.equal(NON_CONFORMING_STATUSES.includes("unreachable"), false);
});

test("artefato sem procedencia e um estado proprio, distinto de deriva", () => {
  const verdict = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: manifest({ commit: null }),
    expectedService: "restaurant-os-web",
  });

  assert.equal(verdict.status, "unstamped");
  assert.equal(NON_CONFORMING_STATUSES.includes("unstamped"), true);
});

test("sem SHA esperado a sonda ainda relata o publicado, sem julgar", () => {
  const verdict = publishedShaVerdict({
    expectedCommit: "",
    manifest: manifest(),
    expectedService: "restaurant-os-web",
  });

  assert.equal(verdict.status, "unknown-expectation");
  assert.match(verdict.detail, new RegExp(HEAD));
  assert.equal(NON_CONFORMING_STATUSES.includes("unknown-expectation"), false);
});

test("resposta ilegivel conta como nao-conforme, e nao como rede indisponivel", () => {
  const verdict = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: "<!doctype html>",
    expectedService: "restaurant-os-web",
  });

  assert.equal(verdict.status, "malformed");
  assert.equal(NON_CONFORMING_STATUSES.includes("malformed"), true);
});

test("commit truncado e ilegivel: a sonda nao adivinha prefixo", () => {
  const verdict = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: manifest({ commit: "a65a8a70" }),
    expectedService: "restaurant-os-web",
  });

  assert.equal(verdict.status, "malformed");
  assert.match(verdict.detail, /commit ilegivel/);
});

/**
 * O caso que quase cegou a sonda: no dia em que `configFingerprint` nasceu,
 * producao servia o carimbo antigo de tres chaves nas DUAS origens. Se formato
 * e SHA fossem o mesmo eixo, o veredito seria "malformed, malformed" e a deriva
 * real (storefront quatro commits atras) sumiria atras de um detalhe que o
 * proximo deploy resolve sozinho.
 */
test("carimbo antigo NAO esconde a deriva de SHA: eixos separados", () => {
  const legacyDrift = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: {
      service: "restaurant-os-menu",
      commit: OLDER,
      builtAt: "2026-08-07T06:45:02.481Z",
    },
    expectedService: "restaurant-os-menu",
  });

  assert.equal(legacyDrift.status, "drifted");
  assert.match(legacyDrift.detail, new RegExp(`publicado ${OLDER}`));
  assert.match(
    legacyDrift.manifestProblems.join("\n"),
    /configFingerprint ausente/,
  );

  const legacyMatch = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: {
      service: "restaurant-os-web",
      commit: HEAD,
      builtAt: "2026-08-07T19:13:31.318Z",
    },
    expectedService: "restaurant-os-web",
  });

  assert.equal(legacyMatch.status, "match");
  assert.match(
    legacyMatch.manifestProblems.join("\n"),
    /configFingerprint ausente/,
  );
});

test("manifesto integro nao gera nenhuma nota de carimbo", () => {
  const verdict = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: manifest(),
    expectedService: "restaurant-os-web",
  });

  assert.deepEqual(verdict.manifestProblems, []);
});

/**
 * ───────────────────────────────────────────────────────────────────────────
 * DE ONDE VEM A EXPECTATIVA
 *
 * `GITHUB_SHA` NAO e expectativa de publicacao, e a primeira versao da sonda
 * tratava como se fosse. Em `pull_request` ele e o SHA do commit de MERGE
 * (`refs/pull/N/merge`) — um commit que nunca existiu em producao; em `push` e
 * o commit que acabou de ser empurrado e que, por definicao, ainda nao foi
 * publicado. Nos dois casos o veredito sairia `drifted` nas duas origens em
 * TODA execucao, e um `::warning::` que toca em 100% dos runs treina o time a
 * ignorar a anotacao amarela — que e exatamente o modo de falha que a sonda
 * existe para consertar.
 */
test("GITHUB_SHA sozinho NAO vira expectativa de publicacao", () => {
  const resolved = resolveExpectedCommit({
    flag: undefined,
    expectedEnv: undefined,
    githubSha: HEAD,
  });

  assert.equal(resolved.commit, "");
  assert.equal(resolved.source, "none");
  // Continua sendo CONTEXTO util no relatorio: "o CI esta avaliando X".
  assert.equal(resolved.ciCommit, HEAD);
});

test("expectativa explicita e aceita — por flag ou por variavel dedicada", () => {
  assert.deepEqual(
    resolveExpectedCommit({
      flag: HEAD,
      expectedEnv: OLDER,
      githubSha: OLDER,
    }),
    { commit: HEAD, source: "flag", ciCommit: OLDER },
  );
  assert.deepEqual(
    resolveExpectedCommit({
      flag: undefined,
      expectedEnv: OLDER,
      githubSha: HEAD,
    }),
    { commit: OLDER, source: "env", ciCommit: HEAD },
  );
});

test("SHA malformado nao vira expectativa silenciosa", () => {
  const resolved = resolveExpectedCommit({
    flag: "a65a8a70",
    expectedEnv: undefined,
    githubSha: "",
  });

  assert.equal(resolved.commit, "");
  assert.equal(resolved.source, "none");
});

/**
 * ───────────────────────────────────────────────────────────────────────────
 * A INVARIANTE QUE DE FATO QUEBROU
 *
 * O incidente de 07/08/2026 nao foi "uma origem serve um SHA inesperado" — foi
 * "as DUAS origens servem SHAs DIFERENTES ENTRE SI" (admin `a65a8a70`,
 * storefront `5630e08b`). Essa pergunta nao precisa saber qual e o SHA certo:
 * ela e verdadeira sempre que o release esta coerente e falsa so no estado
 * ruim. E o sinal barato que a primeira versao da sonda deixou na mesa.
 */
test("origens servindo commits diferentes entre si reprovam — sem saber o esperado", () => {
  const consistency = crossOriginConsistency([
    { id: "admin", publishedCommit: HEAD },
    { id: "storefront", publishedCommit: OLDER },
  ]);

  assert.equal(consistency.status, "inconsistent");
  assert.match(consistency.detail, new RegExp(`admin=${HEAD}`));
  assert.match(consistency.detail, new RegExp(`storefront=${OLDER}`));
});

test("origens no MESMO commit ficam quietas, mesmo sem expectativa nenhuma", () => {
  const consistency = crossOriginConsistency([
    { id: "admin", publishedCommit: OLDER },
    { id: "storefront", publishedCommit: OLDER },
  ]);

  assert.equal(consistency.status, "consistent");
  assert.deepEqual(consistency.commits, [OLDER]);
});

/**
 * ───────────────────────────────────────────────────────────────────────────
 * O ALARME FALSO QUE A IGUALDADE CRUA PRODUZIA
 *
 * Em 09/08/2026 a sonda gritou FAIL com `admin` em f25f9af2 e `storefront` em
 * 9dbe043c. Medido em seguida: NENHUM dos commits do intervalo tocou um so dos
 * `watchPatterns` do menu — o storefront servia o artefato CERTO, porque a
 * Railway nao reconstroi o que nao mudou, que e todo o proposito daqueles
 * padroes. O alarme estava errado, e alarme que dispara em quase todo commit
 * treina o time a ignorar alarmes: exatamente o modo de falha que ESTE arquivo
 * existe para impedir.
 *
 * A invariante exata nao e "todos no mesmo SHA" — e "cada servico serve o
 * ultimo commit que tocou as ENTRADAS dele". Ela e mais silenciosa E mais
 * forte: pega o servico parado no passado ate quando os outros tambem estao
 * parados, caso em que a igualdade crua ficaria muda.
 */
test("SHA diferente NAO e deriva quando cada origem esta no ultimo commit das proprias entradas", () => {
  const consistency = crossOriginConsistency([
    {
      id: "admin",
      publishedCommit: HEAD,
      expectedFromInputs: HEAD,
      inputsIncluded: true,
    },
    {
      id: "storefront",
      publishedCommit: OLDER,
      expectedFromInputs: OLDER,
      inputsIncluded: true,
    },
  ]);

  assert.equal(consistency.status, "consistent-by-inputs");
  assert.match(consistency.detail, /entradas/i);
  // E o mais importante: nao bloqueia promocao. Antes desta regra, o mesmo
  // estado — que e o estado NORMAL de qualquer commit que nao toca o menu —
  // reprovava o `--strict`.
  assert.deepEqual(
    releasePromotionBlockers({
      targets: [
        { id: "admin", status: "match", manifestProblems: [] },
        { id: "storefront", status: "match", manifestProblems: [] },
      ],
      consistency,
    }),
    [],
  );
});

test("origem parada atras das PROPRIAS entradas reprova, e e ela que e nomeada", () => {
  const consistency = crossOriginConsistency([
    {
      id: "admin",
      publishedCommit: OLDER,
      expectedFromInputs: HEAD,
      inputsIncluded: false,
    },
    {
      id: "storefront",
      publishedCommit: HEAD,
      expectedFromInputs: HEAD,
      inputsIncluded: true,
    },
  ]);

  assert.equal(consistency.status, "inconsistent");
  assert.match(consistency.detail, /^admin serve /);
  // A origem em dia nao aparece como culpada: acusar as duas e o que fazia o
  // diagnostico apontar para o servico errado.
  assert.doesNotMatch(consistency.detail, /storefront serve/);
});

/**
 * O SEGUNDO alarme falso, no mesmo dia do primeiro. A regra passou a comparar
 * o SHA servido com o ultimo que tocou as entradas — e reprovava quando eles
 * eram DIFERENTES. Em 09/08/2026 o `admin` servia 481e3a1d enquanto a ultima
 * mudanca nas entradas dele fora 0e360c4c, e 481e3a1d e DESCENDENTE de
 * 0e360c4c: o artefato continha a mudanca, e ainda era mais novo. Servir mais
 * novo e o caso NORMAL — basta um commit posterior tocar as entradas de outro
 * servico e reconstruir este junto.
 *
 * A pergunta certa nao e "sao iguais?", e "o servido CONTEM o esperado?".
 */
test("servir um commit MAIS NOVO que a ultima mudanca de entrada nao e atraso", () => {
  const consistency = crossOriginConsistency([
    {
      id: "admin",
      publishedCommit: HEAD,
      expectedFromInputs: OLDER,
      inputsIncluded: true,
    },
    {
      id: "storefront",
      publishedCommit: OLDER,
      expectedFromInputs: OLDER,
      inputsIncluded: true,
    },
  ]);

  assert.equal(consistency.status, "consistent-by-inputs");
  assert.deepEqual(
    releasePromotionBlockers({
      targets: [
        { id: "admin", status: "match", manifestProblems: [] },
        { id: "storefront", status: "match", manifestProblems: [] },
      ],
      consistency,
    }),
    [],
  );
});

test("ancestralidade DESCONHECIDA nao vira acusacao: cai para igualdade crua", () => {
  // Clone raso onde o commit servido nem existe no historico local. Responder
  // "atrasado" ali seria construir acusacao sobre ignorancia.
  const consistency = crossOriginConsistency([
    {
      id: "admin",
      publishedCommit: HEAD,
      expectedFromInputs: OLDER,
      inputsIncluded: null,
    },
    {
      id: "storefront",
      publishedCommit: OLDER,
      expectedFromInputs: OLDER,
      inputsIncluded: true,
    },
  ]);

  assert.equal(consistency.status, "inconsistent");
  assert.match(consistency.detail, /igualdade crua/);
  assert.match(consistency.detail, /admin/);
});

test("sem entrada esperada a regra CAI para igualdade crua — e diz que caiu", () => {
  // Clone raso, sem git, ou manifesto ilegivel. Nao saber nao pode virar
  // "esta tudo bem": vira o comportamento antigo, anunciado.
  const consistency = crossOriginConsistency([
    {
      id: "admin",
      publishedCommit: HEAD,
      expectedFromInputs: HEAD,
      inputsIncluded: true,
    },
    { id: "storefront", publishedCommit: OLDER },
  ]);

  assert.equal(consistency.status, "inconsistent");
  assert.match(consistency.detail, /igualdade crua/);
  assert.match(consistency.detail, /storefront/);
});

test("o incidente original continua reprovando com a regra nova", () => {
  // 07/08/2026: o menu ficou fora dos watchPatterns e parou de receber build,
  // enquanto a marca de release passava. Com os padroes corrigidos (o que
  // `check-deploy-contract.mjs` cobra), o commit esperado do storefront e o
  // mesmo do admin — e servir outro reprova, que e o que se quer.
  const consistency = crossOriginConsistency([
    {
      id: "admin",
      publishedCommit: HEAD,
      expectedFromInputs: HEAD,
      inputsIncluded: true,
    },
    {
      id: "storefront",
      publishedCommit: OLDER,
      expectedFromInputs: HEAD,
      inputsIncluded: false,
    },
  ]);

  assert.equal(consistency.status, "inconsistent");
  assert.match(consistency.detail, /storefront serve /);
});

test("origem ilegivel ou fora do ar nao inventa desacordo", () => {
  assert.equal(
    crossOriginConsistency([
      { id: "admin", publishedCommit: HEAD },
      { id: "storefront", publishedCommit: null },
    ]).status,
    "insufficient",
  );
  assert.equal(
    crossOriginConsistency([
      { id: "admin", publishedCommit: "a65a8a70" },
      { id: "storefront", publishedCommit: OLDER },
    ]).status,
    "insufficient",
  );
});

/**
 * ───────────────────────────────────────────────────────────────────────────
 * O PORTAO DE PROMOCAO CONSOME OS DOIS EIXOS
 *
 * `--strict` e anunciado como "portao natural de promocao depois de um deploy
 * deliberado". A primeira versao so olhava `status`, entao aprovava (exit 0)
 * uma origem servindo o commit CERTO com o manifesto ERRADO — inclusive
 * `service` de outro app. O cenario e concreto neste repositorio: se o servico
 * do storefront apontar para o manifesto do admin (o campo `Custom Config File`
 * do painel da Railway ja errou uma vez), a loja publica constroi o bundle do
 * ADMIN, do mesmo commit, e carimba `service: "restaurant-os-web"` na origem
 * publica. `status` responde `match` e a promocao seguia.
 */
test("strict reprova commit certo com service de OUTRO app", () => {
  const verdict = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: manifest({ service: "restaurant-os-web" }),
    expectedService: "restaurant-os-menu",
  });
  assert.equal(verdict.status, "match");

  const blockers = releasePromotionBlockers({
    targets: [{ id: "storefront", ...verdict }],
    consistency: crossOriginConsistency([
      { id: "storefront", publishedCommit: HEAD },
    ]),
  });

  assert.equal(blockers.length, 1);
  assert.match(blockers[0], /storefront/);
  assert.match(blockers[0], /service/);
});

test("strict reprova carimbo malformado mesmo com o commit certo", () => {
  const verdict = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: manifest({ builtAt: "07/08/2026", configFingerprint: "lixo" }),
    expectedService: "restaurant-os-web",
  });
  assert.equal(verdict.status, "match");

  const blockers = releasePromotionBlockers({
    targets: [{ id: "admin", ...verdict }],
    consistency: crossOriginConsistency([
      { id: "admin", publishedCommit: HEAD },
    ]),
  });

  assert.equal(blockers.length, 2);
  assert.match(blockers.join("\n"), /builtAt/);
  assert.match(blockers.join("\n"), /configFingerprint/);
});

test("strict reprova desacordo entre origens ainda que cada uma esteja integra", () => {
  const admin = publishedShaVerdict({
    expectedCommit: "",
    manifest: manifest(),
    expectedService: "restaurant-os-web",
  });
  const storefront = publishedShaVerdict({
    expectedCommit: "",
    manifest: manifest({
      service: "restaurant-os-menu",
      commit: OLDER,
      configFingerprint: "sha256:00112233445566aa",
    }),
    expectedService: "restaurant-os-menu",
  });

  const blockers = releasePromotionBlockers({
    targets: [
      { id: "admin", ...admin },
      { id: "storefront", ...storefront },
    ],
    consistency: crossOriginConsistency([
      { id: "admin", publishedCommit: HEAD },
      { id: "storefront", publishedCommit: OLDER },
    ]),
  });

  assert.equal(blockers.length, 1);
  assert.match(blockers[0], /desacordo/i);
});

test("release coerente e integro nao produz bloqueio nenhum", () => {
  const admin = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: manifest(),
    expectedService: "restaurant-os-web",
  });
  const storefront = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: manifest({
      service: "restaurant-os-menu",
      configFingerprint: "sha256:00112233445566aa",
    }),
    expectedService: "restaurant-os-menu",
  });

  assert.deepEqual(
    releasePromotionBlockers({
      targets: [
        { id: "admin", ...admin },
        { id: "storefront", ...storefront },
      ],
      consistency: crossOriginConsistency([
        { id: "admin", publishedCommit: HEAD },
        { id: "storefront", publishedCommit: HEAD },
      ]),
    }),
    [],
  );
});

test("origem fora do ar nao bloqueia promocao: rede nao e afirmacao sobre deploy", () => {
  const unreachable = publishedShaVerdict({
    expectedCommit: HEAD,
    manifest: undefined,
    expectedService: "restaurant-os-menu",
    error: "fetch failed em https://exemplo/version.json",
  });

  assert.deepEqual(
    releasePromotionBlockers({
      targets: [{ id: "storefront", ...unreachable }],
      consistency: crossOriginConsistency([
        { id: "storefront", publishedCommit: null },
      ]),
    }),
    [],
  );
});
