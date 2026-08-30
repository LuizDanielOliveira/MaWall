import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { after, before, describe, it } from "node:test";

/*
 * REL-SHA-001 — "o que esta publicado e o release que aprovamos?"
 *
 * Duas superficies respondem essa pergunta e as duas sao exercitadas AQUI
 * como processos de verdade, contra adaptadores falsos:
 *
 *  - `scripts/check-published-sha.mjs` fala HTTP com as origens publicadas e
 *    com /health/fleet. O falso e uma ORIGEM HTTP local que registra cada
 *    requisicao; nenhuma linha do script e reimplementada no teste.
 *  - `scripts/check-release-identity.mjs` le o `dist/` recem-construido. O
 *    falso e uma RAIZ DE REPOSITORIO temporaria: o script e copiado byte a
 *    byte para <raiz-falsa>/scripts/ (ele resolve a raiz a partir do proprio
 *    caminho) e a lib que ele importa e reexportada da real, sem copia.
 *
 * Nenhum segredo entra em fixture: o token de observabilidade e um
 * placeholder MAIUSCULO.
 */

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const PUBLISHED_SHA_PROBE = resolve(REPO_ROOT, "scripts/check-published-sha.mjs");
const ARTIFACT_GATE = resolve(REPO_ROOT, "scripts/check-release-identity.mjs");
const IDENTITY_LIB = resolve(REPO_ROOT, "scripts/lib/release-identity.mjs");

/** Placeholder: o gate de credencial em fixture exige MAIUSCULAS. */
const METRICS_TOKEN_PLACEHOLDER = "FAKE_OBSERVABILITY_TOKEN_PLACEHOLDER";
const RELEASE_SHA = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const OTHER_SHA = "0f1e2d3c4b5a69788796a5b4c3d2e1f001234567";
const FINGERPRINT = `sha256:${"ab".repeat(8)}`;
const BUILT_AT = "2026-08-20T11:30:00.000Z";

describe("REL-SHA-001 sonda do SHA publicado contra origem HTTP falsa", () => {
  let origin;

  before(async () => {
    origin = await startFakeOrigin();
  });
  after(async () => {
    await origin.close();
  });

  it("CONTRACT: com as duas origens e a frota no mesmo SHA a promocao passa e o relatorio nomeia cada superficie", async () => {
    origin.serve(healthyRoutes());
    const run = await runProbe(origin, ["--strict", `--sha=${RELEASE_SHA}`]);

    assert.equal(run.exitCode, 0, run.stderr);
    const report = parseReport(run.stdout);
    assert.equal(report.probe, "published-sha");
    assert.equal(report.mode, "strict");
    assert.equal(report.expectedCommit, RELEASE_SHA);
    assert.equal(report.expectationSource, "flag");
    assert.deepEqual(
      report.targets.map((target) => [target.id, target.status]),
      [
        ["admin", "match"],
        ["storefront", "match"],
      ],
    );
    for (const target of report.targets) {
      assert.deepEqual(target.manifestProblems, []);
      assert.equal(target.publishedCommit, RELEASE_SHA);
      assert.equal(target.publishedConfigFingerprint, FINGERPRINT);
    }
    assert.equal(report.crossOriginConsistency.status, "consistent");
    assert.equal(report.fleet.status, "aligned");
    assert.equal(report.fleet.commit, RELEASE_SHA);
    assert.match(run.stdout, /PASS published SHA \(strict\)/u);
  });

  it("CONTRACT: origens em SHAs diferentes reprovam a promocao — mistura de versoes nao e estado publicavel", async () => {
    origin.serve({
      ...healthyRoutes(),
      "/storefront/version.json": () => ({
        status: 200,
        body: frontendManifest("restaurant-os-menu", OTHER_SHA),
      }),
    });
    const run = await runProbe(origin, ["--strict", `--sha=${RELEASE_SHA}`]);

    assert.equal(run.exitCode, 1);
    const report = parseReport(run.stdout);
    assert.equal(report.crossOriginConsistency.status, "inconsistent");
    assert.equal(
      report.targets.find((target) => target.id === "storefront").status,
      "drifted",
    );
    assert.match(run.stderr, /FAIL published SHA \(strict\)/u);
    assert.match(run.stderr, /origens em desacordo/u);
  });

  it("CONTRACT: bundle certo no endereco errado reprova pelo carimbo, mesmo com o SHA correto", async () => {
    // O unico campo que diz QUAL app esta sendo servido e `service`. Uma loja
    // publica servindo o bundle do admin tem o commit certo e mesmo assim e
    // uma publicacao errada.
    origin.serve({
      ...healthyRoutes(),
      "/storefront/version.json": () => ({
        status: 200,
        body: frontendManifest("restaurant-os-web", RELEASE_SHA),
      }),
    });
    const run = await runProbe(origin, ["--strict", `--sha=${RELEASE_SHA}`]);

    assert.equal(run.exitCode, 1);
    const report = parseReport(run.stdout);
    const storefront = report.targets.find(
      (target) => target.id === "storefront",
    );
    assert.equal(storefront.status, "match");
    assert.match(storefront.manifestProblems.join("\n"), /service/u);
    assert.match(run.stderr, /storefront: carimbo: service/u);
  });

  it("FAKE_ADAPTER: a origem falsa registra uma leitura por superficie, com no-cache e com o token so no cabecalho", async () => {
    origin.serve(healthyRoutes());
    const run = await runProbe(origin, ["--strict", `--sha=${RELEASE_SHA}`]);
    assert.equal(run.exitCode, 0, run.stderr);

    const paths = run.requests.map((request) => request.path).sort();
    assert.deepEqual(paths, [
      "/admin/version.json",
      "/api/health/fleet",
      "/storefront/version.json",
    ]);
    for (const request of run.requests) {
      assert.equal(request.method, "GET");
      assert.equal(request.cacheControl, "no-cache");
      // Segredo nunca na URL: quem le log de proxy nao pode ganhar o token.
      assert.equal(request.path.includes("?"), false);
    }
    const fleet = run.requests.find(
      (request) => request.path === "/api/health/fleet",
    );
    assert.equal(fleet.authorization, `Bearer ${METRICS_TOKEN_PLACEHOLDER}`);
    assert.equal(
      run.requests.filter((request) => request.path.endsWith("/version.json"))
        .length,
      2,
    );
  });

  /*
   * REGRESSAO 29/08/2026 — o teste acima passava e a producao 404ava.
   *
   * `runProbe` monta `PUBLISHED_API_ORIGIN` como `${base}/api`: o TESTE
   * fornecia o prefixo global. O workflow real fornece a origem NUA
   * (`PUBLISHED_API_ORIGIN: https://intelligent-charm-production-277c.up.railway.app`,
   * .github/workflows/ci.yml), e a sonda concatenava `/health/fleet` direto —
   * um caminho que a API nao serve, porque tudo nela mora sob `api`
   * (`setGlobalPrefix('api')`). O assert de `/api/health/fleet` era verdadeiro
   * por causa da fixture, nao por causa do codigo: bastava o teste escrever o
   * prefixo para o defeito ficar invisivel.
   *
   * Este caso fixa a FORMA DE ENTRADA QUE O CI USA. Ele falha contra a sonda
   * de antes de 29/08/2026 e passa depois — que e a unica definicao util de
   * teste de regressao.
   */
  it("REGRESSION: origem NUA (a forma que o CI passa) alcanca /api/health/fleet, e nao /health/fleet", async () => {
    origin.serve(healthyRoutes());
    const run = await runProbe(origin, ["--strict", `--sha=${RELEASE_SHA}`], {
      PUBLISHED_API_ORIGIN: origin.base,
    });

    assert.equal(run.exitCode, 0, run.stderr);
    const paths = run.requests.map((request) => request.path);
    assert.ok(
      paths.includes("/api/health/fleet"),
      `a sonda pediu ${JSON.stringify(paths)} — sem o prefixo global "api" a frota inteira some atras de um 404`,
    );
    assert.equal(paths.includes("/health/fleet"), false);
    const report = parseReport(run.stdout);
    assert.equal(report.fleet.status, "aligned");
  });

  it("REGRESSION: origem JA com /api nao vira /api/api — runbook e workflow escrevem as duas formas", async () => {
    origin.serve(healthyRoutes());
    const run = await runProbe(origin, ["--strict", `--sha=${RELEASE_SHA}`], {
      PUBLISHED_API_ORIGIN: `${origin.base}/api/`,
    });

    assert.equal(run.exitCode, 0, run.stderr);
    const paths = run.requests.map((request) => request.path);
    assert.ok(paths.includes("/api/health/fleet"), JSON.stringify(paths));
    assert.equal(
      paths.some((path) => path.includes("/api/api")),
      false,
    );
  });

  it("FAULT_INJECTION: origem fora do ar (503) nunca vira PASS de promocao", async () => {
    origin.serve({
      ...healthyRoutes(),
      "/storefront/version.json": () => ({ status: 503, body: null }),
    });
    const run = await runProbe(origin, ["--strict", `--sha=${RELEASE_SHA}`]);

    const report = parseReport(run.stdout);
    assert.equal(
      report.targets.find((target) => target.id === "storefront").status,
      "unreachable",
    );
    // Uma origem que nao respondeu deixa o acordo entre origens INDEFINIDO —
    // e indefinido nao pode passar por verificado numa promocao.
    assert.equal(report.crossOriginConsistency.status, "insufficient");
    assert.equal(run.exitCode, 1, run.stdout);
    assert.match(run.stderr, /FAIL published SHA \(strict\)/u);
    assert.doesNotMatch(run.stdout, /PASS published SHA/u);
  });

  it("FAULT_INJECTION: version.json malformado vira malformed e bloqueia, sem inventar commit", async () => {
    origin.serve({
      ...healthyRoutes(),
      "/admin/version.json": () => ({
        status: 200,
        body: { service: "restaurant-os-web", commit: "nao-e-um-sha" },
      }),
    });
    const run = await runProbe(origin, ["--strict", `--sha=${RELEASE_SHA}`]);

    assert.equal(run.exitCode, 1);
    const report = parseReport(run.stdout);
    const admin = report.targets.find((target) => target.id === "admin");
    assert.equal(admin.status, "malformed");
    assert.equal(admin.publishedCommit, "nao-e-um-sha");
    assert.match(run.stderr, /admin: malformed/u);
  });

  it("FAULT_INJECTION: frota escondida por credencial errada (404) reprova e acusa a credencial, nao o deploy", async () => {
    origin.serve({
      ...healthyRoutes(),
      "/api/health/fleet": () => ({ status: 404, body: null }),
    });
    const run = await runProbe(origin, ["--strict", `--sha=${RELEASE_SHA}`]);

    assert.equal(run.exitCode, 1);
    const report = parseReport(run.stdout);
    assert.equal(report.fleet.status, "unreachable");
    assert.match(report.fleet.detail, /METRICS_TOKEN/u);
    assert.match(run.stderr, /frota nao verificada bloqueia a promocao/u);
  });

  it("FAULT_INJECTION: frota em outro commit e DIVERGENCIA declarada, nunca silencio", async () => {
    origin.serve({
      ...healthyRoutes(),
      "/api/health/fleet": () => ({
        status: 200,
        body: fleetPayload(OTHER_SHA),
      }),
    });
    const run = await runProbe(origin, ["--strict", `--sha=${RELEASE_SHA}`]);

    assert.equal(run.exitCode, 1);
    const report = parseReport(run.stdout);
    assert.equal(report.fleet.status, "drifted");
    assert.match(report.fleet.detail, new RegExp(OTHER_SHA, "u"));
  });

  it("REPLAY_IDEMPOTENCY: duas execucoes contra o mesmo alvo dao o mesmo veredito, as mesmas leituras e um resumo por execucao", async () => {
    origin.serve(healthyRoutes());
    const summaryFile = join(
      await mkdtemp(join(tmpdir(), "rel-sha-summary-")),
      "summary.md",
    );

    const primeira = await runProbe(origin, ["--strict", `--sha=${RELEASE_SHA}`], {
      GITHUB_STEP_SUMMARY: summaryFile,
    });
    const segunda = await runProbe(origin, ["--strict", `--sha=${RELEASE_SHA}`], {
      GITHUB_STEP_SUMMARY: summaryFile,
    });

    assert.equal(primeira.exitCode, 0, primeira.stderr);
    assert.equal(segunda.exitCode, primeira.exitCode);
    assert.deepEqual(parseReport(segunda.stdout), parseReport(primeira.stdout));
    assert.deepEqual(
      segunda.requests.map((request) => request.path).sort(),
      primeira.requests.map((request) => request.path).sort(),
    );

    // Cada execucao escreve EXATAMENTE um bloco de resumo, e os dois blocos
    // sao iguais: reexecutar nao duplica efeito dentro da propria execucao.
    const summary = await readFile(summaryFile, "utf8");
    const blocos = summary.split("### SHA publicado por origem").slice(1);
    assert.equal(blocos.length, 2);
    assert.equal(blocos[0], blocos[1]);
  });
});

describe("REL-SHA-001 gate do carimbo no artefato construido", () => {
  let root;

  before(async () => {
    root = await mkdtemp(join(tmpdir(), "rel-sha-dist-"));
    await mkdir(join(root, "scripts", "lib"), { recursive: true });
    // O gate roda com os proprios bytes de producao; so a RAIZ e falsa.
    await writeFile(
      join(root, "scripts", "check-release-identity.mjs"),
      await readFile(ARTIFACT_GATE, "utf8"),
      "utf8",
    );
    // A lib nao e copiada: e reexportada da real, entao o contrato julgado e
    // exatamente o que o repositorio publica.
    await writeFile(
      join(root, "scripts", "lib", "release-identity.mjs"),
      `export * from ${JSON.stringify(pathToFileURL(IDENTITY_LIB).href)};\n`,
      "utf8",
    );
  });
  after(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("CONTRACT: as quatro chaves do manifesto e as tres metas do index.html precisam concordar", async () => {
    await seedDist(root, {});
    const run = await runArtifactGate(root);

    assert.equal(run.exitCode, 0, run.stderr);
    assert.match(run.stdout, /PASS release identity/u);
    assert.match(run.stdout, /configFingerprint/u);
  });

  it("FAULT_INJECTION: meta app-commit divergente do version.json reprova — mistura dentro do MESMO artefato", async () => {
    await seedDist(root, { adminMetaCommit: OTHER_SHA });
    const run = await runArtifactGate(root);

    assert.equal(run.exitCode, 1);
    assert.match(run.stderr, /app-commit/u);
    assert.match(run.stderr, /diverge de version\.json\.commit/u);
    assert.doesNotMatch(run.stdout, /PASS release identity/u);
  });

  it("FAULT_INJECTION: chave a mais, fingerprint fora do formato e dist ausente reprovam com motivo proprio", async () => {
    await seedDist(root, {
      adminExtraKey: true,
      storefrontFingerprint: "sha256:naoehex",
    });
    const comCarimboQuebrado = await runArtifactGate(root);
    assert.equal(comCarimboQuebrado.exitCode, 1);
    assert.match(comCarimboQuebrado.stderr, /chaves/u);
    assert.match(comCarimboQuebrado.stderr, /configFingerprint/u);

    await rm(join(root, "apps"), { recursive: true, force: true });
    const semArtefato = await runArtifactGate(root);
    assert.equal(semArtefato.exitCode, 1);
    assert.match(semArtefato.stderr, /ausente ou ilegivel/u);
    assert.match(semArtefato.stderr, /gate que passa sem artefato nao prova/u);
  });

  it("REPLAY_IDEMPOTENCY: rodar o gate duas vezes sobre o mesmo dist da o mesmo veredito e nao toca o artefato", async () => {
    await seedDist(root, {});
    const manifesto = join(root, "apps", "web", "dist", "version.json");
    const antes = await snapshot(manifesto);

    const primeira = await runArtifactGate(root);
    const segunda = await runArtifactGate(root);

    assert.equal(primeira.exitCode, 0, primeira.stderr);
    assert.equal(segunda.exitCode, primeira.exitCode);
    assert.equal(segunda.stdout, primeira.stdout);
    assert.deepEqual(await snapshot(manifesto), antes);
  });
});

/*
 * REGRESSAO 29/08/2026 — a sonda imprimia um commit que producao nunca serviu.
 *
 * `git log -1 -- <paths>`, sem `--first-parent`, devolve o commit DE DENTRO do
 * branch que tocou o caminho. A Railway nunca constroi esse commit: ela reage a
 * um PUSH em `main` e constroi o commit PUSHADO — o merge. Medido contra
 * producao no release `f00201a1`:
 *
 *            sem a flag   com a flag   servido de verdade
 *   web       119c078e     2bdd402c     2bdd402c  (/version.json)
 *   menu      9df9fe97     61156dc8     61156dc8  (/version.json)
 *   api       4cfc8f0c     f00201a1     f00201a1  (/health/fleet)
 *
 * As TRES superficies erravam. `expectedFromInputs` alimenta a sonda
 * informativa E o portao `--strict` de promocao, entao os dois relatavam — e o
 * alarme nomeava — um SHA que ninguem encontra em `git log main`.
 *
 * Os testes acima nao pegariam isso: eles servem um SHA de fixture e nunca
 * perguntam ao git QUAL commit deveria estar no ar. Aqui o julgamento e contra
 * uma RAIZ DE REPOSITORIO temporaria com a geometria real
 * (`<raiz-git>/restaurant-os/scripts/`, que e de onde a sonda resolve a raiz do
 * git E os manifestos da Railway) e com a topologia real: toda mudanca chega em
 * `main` por `merge --no-ff`. O script roda de la com os proprios bytes de
 * producao; so a raiz e falsa.
 */
describe("REL-SHA-001 o commit esperado por entradas num historico com merges", () => {
  let origin;
  let root;
  let historia;

  before(async () => {
    origin = await startFakeOrigin();
    root = await mkdtemp(join(tmpdir(), "rel-sha-first-parent-"));
    historia = await seedRepoComMerges(root);
  });
  after(async () => {
    await origin.close();
    await rm(root, { recursive: true, force: true });
  });

  it("REGRESSION: o esperado por entradas e o merge PUSHADO em main, nao o commit de dentro do branch", async () => {
    // Producao servindo EXATAMENTE o que a Railway construiu: cada servico no
    // ultimo merge que tocou as entradas dele.
    origin.serve(rotasDaHistoria(historia.web.emMain, historia.menu.emMain));
    const run = await runProbeNaRaiz(root, origin, ["--strict"]);
    const report = parseReport(run.stdout);

    for (const [id, commits] of [
      ["admin", historia.web],
      ["storefront", historia.menu],
    ]) {
      const target = report.targets.find((candidato) => candidato.id === id);
      assert.equal(
        target.expectedFromInputs,
        commits.emMain,
        `${id}: a sonda esperava ${target.expectedFromInputs || "(nada)"}, e a ` +
          `Railway constroi o commit PUSHADO em main (${commits.emMain}); ` +
          `${commits.noBranch} so existe dentro do branch e nenhuma origem ` +
          "jamais poderia servi-lo",
      );
      // O que a sonda diz que este servico DEVERIA servir e, byte a byte, o que
      // ele serve. Era essa igualdade que producao desmentia nas tres origens.
      assert.equal(target.expectedFromInputs, target.publishedCommit);
      assert.equal(target.inputsIncluded, true);
    }

    // Dois servicos em commits DIFERENTES, cada um no ultimo push que tocou as
    // entradas dele: sob watchPatterns esse e o estado correto, e a promocao
    // passa sem afrouxar nada.
    assert.notEqual(historia.web.emMain, historia.menu.emMain);
    assert.equal(report.crossOriginConsistency.status, "consistent-by-inputs");
    assert.equal(run.exitCode, 0, run.stderr || run.stdout);
  });

  it("REGRESSION: com a vitrine parada no passado o alarme nomeia um commit que existe na main", async () => {
    // Deriva de verdade: a Railway nao reconstruiu o menu e ele continua no
    // commit-base. O gate precisa reprovar E dizer a QUAL commit ele deveria
    // chegar — um SHA que o dono encontra em `git log main`, nao um que so
    // existe dentro de um branch ja fundido. Um alarme com o numero errado nao
    // mitiga nada: ele so troca o texto do engano.
    origin.serve(rotasDaHistoria(historia.web.emMain, historia.base));
    const run = await runProbeNaRaiz(root, origin, ["--strict"]);
    const report = parseReport(run.stdout);

    assert.equal(run.exitCode, 1, run.stdout);
    assert.match(run.stderr, /FAIL published SHA \(strict\)/u);
    assert.equal(report.crossOriginConsistency.status, "inconsistent");
    assert.equal(
      report.targets.find((target) => target.id === "storefront")
        .inputsIncluded,
      false,
    );
    assert.ok(
      report.crossOriginConsistency.detail.includes(historia.menu.emMain),
      `o alarme diz "${report.crossOriginConsistency.detail}" — precisa apontar ` +
        `o merge ${historia.menu.emMain}, que e o que a Railway construiria`,
    );
    assert.equal(
      report.crossOriginConsistency.detail.includes(historia.menu.noBranch),
      false,
      "o alarme apontou o commit de dentro do branch: um SHA que a Railway " +
        "nunca constroi e que nao aparece na linha da main",
    );
  });
});

// ── adaptadores falsos ──────────────────────────────────────────────────────

/** Origem HTTP local que registra cada requisicao recebida. */
async function startFakeOrigin() {
  let routes = {};
  let requests = [];
  const server = createServer((request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    requests.push({
      method: request.method,
      path,
      authorization: request.headers.authorization ?? null,
      cacheControl: request.headers["cache-control"] ?? null,
    });
    const route = routes[path];
    if (!route) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end("{}");
      return;
    }
    const { status, body } = route();
    response.writeHead(status, {
      "content-type": "application/json",
      "cache-control": "no-store",
    });
    response.end(body === null ? "" : JSON.stringify(body));
  });
  await new Promise((resolveListen) =>
    server.listen(0, "127.0.0.1", resolveListen),
  );
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    serve(next) {
      routes = next;
    },
    take() {
      const taken = requests;
      requests = [];
      return taken;
    },
    close: () => new Promise((closed) => server.close(closed)),
  };
}

function healthyRoutes() {
  return {
    "/admin/version.json": () => ({
      status: 200,
      body: frontendManifest("restaurant-os-web", RELEASE_SHA),
    }),
    "/storefront/version.json": () => ({
      status: 200,
      body: frontendManifest("restaurant-os-menu", RELEASE_SHA),
    }),
    "/api/health/fleet": () => ({ status: 200, body: fleetPayload(RELEASE_SHA) }),
  };
}

function frontendManifest(service, commit) {
  return { service, commit, builtAt: BUILT_AT, configFingerprint: FINGERPRINT };
}

function fleetPayload(commit) {
  return {
    service: "restaurant-os-api",
    ok: true,
    registryConfigured: true,
    commit,
    expected: ["api", "worker"],
    members: [
      { component: "api", commit, seenAt: BUILT_AT },
      { component: "worker", commit, seenAt: BUILT_AT },
    ],
    problems: [],
  };
}

async function runProbe(origin, args, extraEnv = {}) {
  origin.take();
  const run = await execNode(PUBLISHED_SHA_PROBE, [...args, "--timeout=4000"], {
    PUBLISHED_WEB_ORIGIN: `${origin.base}/admin`,
    PUBLISHED_STOREFRONT_ORIGIN: `${origin.base}/storefront`,
    PUBLISHED_API_ORIGIN: `${origin.base}/api`,
    METRICS_TOKEN: METRICS_TOKEN_PLACEHOLDER,
    ...extraEnv,
  });
  return { ...run, requests: origin.take() };
}

async function runArtifactGate(root) {
  return execNode(join(root, "scripts", "check-release-identity.mjs"), [], {});
}

/** As duas origens e a frota, cada uma no commit que o teste mandar. */
function rotasDaHistoria(commitDoAdmin, commitDaVitrine) {
  return {
    "/admin/version.json": () => ({
      status: 200,
      body: frontendManifest("restaurant-os-web", commitDoAdmin),
    }),
    "/storefront/version.json": () => ({
      status: 200,
      body: frontendManifest("restaurant-os-menu", commitDaVitrine),
    }),
    "/api/health/fleet": () => ({
      status: 200,
      body: fleetPayload(commitDoAdmin),
    }),
  };
}

async function runProbeNaRaiz(root, origin, args = []) {
  origin.take();
  const run = await execNode(
    join(root, "restaurant-os", "scripts", "check-published-sha.mjs"),
    [...args, "--timeout=4000"],
    {
      PUBLISHED_WEB_ORIGIN: `${origin.base}/admin`,
      PUBLISHED_STOREFRONT_ORIGIN: `${origin.base}/storefront`,
      // Origem NUA, a forma que o CI passa: a sonda tem de achar o prefixo
      // global `api` sozinha.
      PUBLISHED_API_ORIGIN: origin.base,
      METRICS_TOKEN: METRICS_TOKEN_PLACEHOLDER,
    },
  );
  return { ...run, requests: origin.take() };
}

/**
 * Raiz de repositorio temporaria com a geometria e a topologia reais.
 *
 * GEOMETRIA: a sonda resolve tudo a partir de si mesma — `../..` e a raiz do
 * git, `../deploy/railway/<dir>/railway.json` sao os manifestos. Com o script
 * em `<raiz>/restaurant-os/scripts/` os dois caem no lugar certo, exatamente
 * como no repositorio de verdade.
 *
 * TOPOLOGIA: cada mudanca entra em `main` por `merge --no-ff`, que e o unico
 * commit que a Railway ve. O commit de dentro do branch volta junto para que o
 * teste possa afirmar que a sonda NAO o escolheu.
 */
async function seedRepoComMerges(root) {
  const projeto = join(root, "restaurant-os");
  for (const diretorio of [
    join(projeto, "scripts", "lib"),
    join(projeto, "apps", "web"),
    join(projeto, "apps", "menu"),
    join(projeto, "packages"),
    join(projeto, "deploy", "railway", "web"),
    join(projeto, "deploy", "railway", "menu"),
  ]) {
    await mkdir(diretorio, { recursive: true });
  }

  // A sonda roda com os proprios bytes de producao; so a raiz e falsa.
  await writeFile(
    join(projeto, "scripts", "check-published-sha.mjs"),
    await readFile(PUBLISHED_SHA_PROBE, "utf8"),
    "utf8",
  );
  // A lib nao e copiada: e reexportada da real, entao o contrato julgado e
  // exatamente o que o repositorio publica.
  await writeFile(
    join(projeto, "scripts", "lib", "release-identity.mjs"),
    `export * from ${JSON.stringify(pathToFileURL(IDENTITY_LIB).href)};\n`,
    "utf8",
  );

  // Manifestos com a forma dos reais: o diretorio do proprio app mais entradas
  // COMPARTILHADAS que nenhum commit desta fixture toca depois da base — e por
  // isso que os dois servicos podem, legitimamente, parar em commits distintos.
  for (const app of ["web", "menu"]) {
    await writeFile(
      join(projeto, "deploy", "railway", app, "railway.json"),
      JSON.stringify({
        build: {
          watchPatterns: [
            `/restaurant-os/apps/${app}/**`,
            "/restaurant-os/packages/**",
            "/restaurant-os/deploy/railway/RELEASE_TRIGGER.md",
            `/restaurant-os/deploy/railway/${app}/railway.json`,
          ],
        },
      }),
      "utf8",
    );
  }
  for (const arquivo of [
    join(projeto, "apps", "web", "app.txt"),
    join(projeto, "apps", "menu", "app.txt"),
    join(projeto, "packages", "compartilhado.txt"),
  ]) {
    await writeFile(arquivo, "base\n", "utf8");
  }

  const git = (...args) =>
    execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();

  git("init", "--initial-branch=main", "--quiet");
  git("config", "user.email", "rel-sha@example.invalid");
  git("config", "user.name", "rel-sha");
  git("config", "commit.gpgsign", "false");
  // Sem conversao de fim de linha: a fixture nao pode depender de como o
  // checkout do Windows opina sobre CRLF.
  git("config", "core.autocrlf", "false");
  git("add", "-A");
  git("commit", "--quiet", "-m", "base");
  const base = git("rev-parse", "HEAD");

  const entregaPorMerge = async (branch, arquivo, assunto) => {
    git("checkout", "--quiet", "-b", branch);
    await writeFile(arquivo, `${branch}\n`, "utf8");
    git("add", "-A");
    git("commit", "--quiet", "-m", assunto);
    const noBranch = git("rev-parse", "HEAD");
    git("checkout", "--quiet", "main");
    git(
      "merge",
      "--quiet",
      "--no-ff",
      "-m",
      `Merge pull request: ${assunto}`,
      branch,
    );
    const emMain = git("rev-parse", "HEAD");
    assert.notEqual(
      emMain,
      noBranch,
      "a fixture precisa de um merge de verdade, senao nao ha o que provar",
    );
    return { noBranch, emMain };
  };

  // A ordem importa: o menu entra primeiro, o admin depois, entao cada servico
  // fica parado num merge diferente — que e o estado normal sob watchPatterns.
  const menu = await entregaPorMerge(
    "vitrine",
    join(projeto, "apps", "menu", "app.txt"),
    "toca a vitrine",
  );
  const web = await entregaPorMerge(
    "admin",
    join(projeto, "apps", "web", "app.txt"),
    "toca o admin",
  );
  return { base, menu, web };
}

function execNode(script, args, env) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        // O commit em avaliacao pelo CI nunca e expectativa de publicacao; sem
        // limpar, a maquina de CI mudaria o veredito destes testes.
        GITHUB_SHA: "",
        GITHUB_STEP_SUMMARY: "",
        PUBLISHED_SHA_EXPECTED: "",
        ...env,
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", rejectRun);
    child.on("close", (exitCode) => resolveRun({ exitCode, stdout, stderr }));
  });
}

function parseReport(stdout) {
  const start = stdout.indexOf("{");
  const end = stdout.indexOf("\n}\n", start);
  assert.ok(start >= 0 && end > start, "relatorio JSON ausente na saida");
  return JSON.parse(stdout.slice(start, end + 2));
}

/** `dist/` falso dos dois frontends publicados. */
async function seedDist(root, overrides) {
  const artifacts = [
    {
      dist: join(root, "apps", "web", "dist"),
      manifest: {
        service: "restaurant-os-web",
        commit: RELEASE_SHA,
        builtAt: BUILT_AT,
        configFingerprint: FINGERPRINT,
        ...(overrides.adminExtraKey ? { branch: "main" } : {}),
      },
      metaCommit: overrides.adminMetaCommit ?? RELEASE_SHA,
    },
    {
      dist: join(root, "apps", "menu", "dist"),
      manifest: {
        service: "restaurant-os-menu",
        commit: RELEASE_SHA,
        builtAt: BUILT_AT,
        configFingerprint: overrides.storefrontFingerprint ?? FINGERPRINT,
      },
      metaCommit: RELEASE_SHA,
    },
  ];
  for (const artifact of artifacts) {
    await mkdir(artifact.dist, { recursive: true });
    await writeFile(
      join(artifact.dist, "version.json"),
      JSON.stringify(artifact.manifest),
      "utf8",
    );
    await writeFile(
      join(artifact.dist, "index.html"),
      [
        "<!doctype html><html><head>",
        `<meta name="app-commit" content="${artifact.metaCommit}" />`,
        `<meta name="app-built-at" content="${artifact.manifest.builtAt}" />`,
        `<meta name="app-config-fingerprint" content="${artifact.manifest.configFingerprint}" />`,
        "</head><body></body></html>",
      ].join(""),
      "utf8",
    );
  }
}

async function snapshot(path) {
  const [content, stats] = await Promise.all([readFile(path, "utf8"), stat(path)]);
  return { content, size: stats.size, mtimeMs: stats.mtimeMs };
}
