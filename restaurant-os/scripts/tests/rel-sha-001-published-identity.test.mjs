import assert from "node:assert/strict";
import { spawn } from "node:child_process";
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
