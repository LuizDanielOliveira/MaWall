import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, beforeEach, describe, it } from "node:test";

/*
 * GO-TOOL-06 — o harness de tenant e exercitado como PROCESSO, contra uma API
 * DUBLADA que implementa o contrato HTTP real (login por cookie + Origin,
 * `/auth/me`, mesas com Idempotency-Key, `/health/fleet` com token) e que
 * pode ser posta a VAZAR de proposito. Nenhuma linha do harness e
 * reimplementada aqui: o que se prova e o comportamento observavel — codigo
 * de saida, evidencia e QUAIS requisicoes ele fez (ou nao fez).
 *
 * Nenhum segredo entra em fixture: senhas e tokens sao placeholders
 * MAIUSCULOS, e-mails terminam em `.invalid`.
 */

const REPO_ROOT = fileURLToPath(new URL("../..", import.meta.url));
const HARNESS = resolve(REPO_ROOT, "scripts/tenant-enforce-harness.mjs");

const ADMIN_ORIGIN = "https://painel.exemplo.invalid";
const METRICS_TOKEN_PLACEHOLDER = "FAKE_OBSERVABILITY_TOKEN_PLACEHOLDER";
const PASSWORD_PLACEHOLDER = "FAKE_HARNESS_PASSWORD_PLACEHOLDER";
const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const BRANCH_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BRANCH_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const EMAIL_A = "harness-a@sintetico.invalid";
const EMAIL_B = "harness-b@sintetico.invalid";
const TOKEN_A = "FAKE_JWT_TOKEN_A_PLACEHOLDER";
const TOKEN_B = "FAKE_JWT_TOKEN_B_PLACEHOLDER";
const COMMIT = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
/** Elenco real do registro (fleet-registry.ts): componente -> role. */
const FLEET_ROSTER = [
  ["api", "api"],
  ["worker-critical", "critical"],
  ["worker-outbound", "outbound"],
  ["worker-analytics", "analytics"],
  ["kafka-consumer", "kafka"],
];
const FLEET_STARTED_AT = "2026-09-02T12:00:00.000Z";
const OLDER_STARTED_AT = "2026-09-02T11:58:00.000Z";
const NEWER_STARTED_AT = "2026-09-02T12:01:00.000Z";

describe("GO-TOOL-06 harness de tenant contra API dublada", () => {
  let api;

  before(async () => {
    api = await startFakeApi();
  });
  after(async () => {
    await api.close();
  });
  beforeEach(() => {
    api.reset();
  });

  it("CONTRACT: API isolada -> codigo 0, toda sonda conclusiva, mesas limpas e evidencia sem segredo nem identificador", async () => {
    const run = await runHarness(api, [], baseEnv(api));

    assert.equal(run.exitCode, 0, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.tool, "tenant-enforce-harness");
    assert.equal(evidence.verdict, "pass");
    assert.equal(evidence.status, "completed");
    assert.equal(evidence.target.host, api.host);
    assert.equal(evidence.guard.status, "unconfigured");
    assert.equal(evidence.cleanup.ok, true);
    assert.match(
      run.stderr,
      /^PASS tenant-enforce-harness verdict=pass exit=0/u,
    );

    // As sondas que o runbook exige, todas verdes.
    const outcomes = Object.fromEntries(
      evidence.probes.map((probe) => [probe.id, probe.outcome]),
    );
    for (const id of [
      "control-create-A",
      "control-create-B",
      "control-read-A",
      "control-read-B",
      "cross-read-A-B",
      "cross-read-B-A",
      "cross-write-A-B",
      "cross-write-effect-A-B",
      "cross-delete-A-B",
      "cross-delete-effect-A-B",
      "cross-write-B-A",
      "cross-delete-B-A",
      "control-write-A",
      "control-write-B",
    ]) {
      assert.equal(outcomes[id], "pass", `sonda ${id}`);
    }
    // Negacao registrada como o status real da API, sem corpo.
    const crossRead = evidence.probes.find(
      (probe) => probe.id === "cross-read-A-B",
    );
    assert.equal(crossRead.status, 404);
    assert.equal(crossRead.route, "/tables/:id");
    assert.equal("body" in crossRead, false);

    // Limpeza REAL: o dublê nao tem mais mesa nenhuma.
    assert.equal(api.tables.size, 0);

    // Sanitizacao: nada de e-mail, senha, token, cookie ou UUID no stdout.
    for (const secret of [
      EMAIL_A,
      EMAIL_B,
      PASSWORD_PLACEHOLDER,
      TOKEN_A,
      TOKEN_B,
      TENANT_A,
      TENANT_B,
      BRANCH_A,
      BRANCH_B,
      "access_token",
    ]) {
      assert.equal(run.stdout.includes(secret), false, `vazou ${secret}`);
    }
    assert.match(evidence.tenants[0].tenant, /^sha256:[a-f0-9]{16}$/u);
    assert.notEqual(evidence.tenants[0].tenant, evidence.tenants[1].tenant);

    // Contrato HTTP: Origin em tudo; Idempotency-Key em toda mutacao.
    assert.ok(run.requests.length > 0);
    for (const request of run.requests) {
      assert.equal(
        request.origin,
        ADMIN_ORIGIN,
        `${request.method} ${request.path}`,
      );
      if (
        ["POST", "PATCH", "DELETE"].includes(request.method) &&
        !request.path.endsWith("/auth/login")
      ) {
        assert.match(request.idempotencyKey ?? "", /^[A-Za-z0-9._:-]{8,200}$/u);
      }
    }
    // O login veio por senha e o token nunca foi para a URL.
    assert.equal(
      run.requests.filter((r) => r.path === "/api/auth/login").length,
      2,
    );
    assert.equal(
      run.requests.some((r) => r.path.includes("FAKE_JWT")),
      false,
    );
  });

  it("VIOLACAO: leitura cruzada devolvendo a linha de outro tenant -> codigo 1, e a limpeza ainda acontece", async () => {
    api.leak.read = true;
    const run = await runHarness(api, [], baseEnv(api));

    assert.equal(run.exitCode, 1, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.verdict, "violation");
    const leak = evidence.probes.find((probe) => probe.id === "cross-read-A-B");
    assert.equal(leak.outcome, "leak");
    assert.equal(leak.status, 200);
    // O harness nao para na primeira violacao: colhe tudo e limpa.
    assert.equal(
      evidence.probes.find((p) => p.id === "control-write-B").outcome,
      "pass",
    );
    assert.equal(api.tables.size, 0);
    assert.match(
      run.stderr,
      /^FAIL tenant-enforce-harness verdict=violation exit=1/u,
    );
  });

  it("VIOLACAO: escrita cruzada que 'nega' mas deixa EFEITO -> codigo 1 pela conferencia do dono", async () => {
    // A API responde 404 ao PATCH cruzado e, mesmo assim, aplica a mudanca.
    api.leak.silentWrite = true;
    const run = await runHarness(api, [], baseEnv(api));

    assert.equal(run.exitCode, 1, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(
      evidence.probes.find((p) => p.id === "cross-write-A-B").outcome,
      "pass",
    );
    assert.equal(
      evidence.probes.find((p) => p.id === "cross-write-effect-A-B").outcome,
      "leak",
    );
    assert.equal(evidence.verdict, "violation");
  });

  it("VIOLACAO: exclusao cruzada aceita -> codigo 1", async () => {
    api.leak.delete = true;
    const run = await runHarness(api, [], baseEnv(api));

    assert.equal(run.exitCode, 1, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(
      evidence.probes.find((p) => p.id === "cross-delete-A-B").outcome,
      "leak",
    );
    assert.equal(
      evidence.probes.find((p) => p.id === "cross-delete-effect-A-B").outcome,
      "leak",
    );
  });

  it("KILL-SWITCH: codigo 3 sem UMA requisicao sequer", async () => {
    const run = await runHarness(api, [], {
      ...baseEnv(api),
      TENANT_HARNESS_KILL_SWITCH: "true",
    });

    assert.equal(run.exitCode, 3);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.verdict, "refused");
    assert.equal(evidence.error.code, "KILL_SWITCH");
    assert.deepEqual(run.requests, []);
    assert.equal(evidence.probes.length, 0);
  });

  it("RECUSA: as duas credenciais no MESMO tenant -> codigo 3, nenhuma escrita", async () => {
    api.users.set(EMAIL_B, {
      ...api.users.get(EMAIL_B),
      tenantId: TENANT_A,
      branchId: BRANCH_A,
    });
    const run = await runHarness(api, [], baseEnv(api));

    assert.equal(run.exitCode, 3, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.error.code, "SAME_TENANT");
    assert.equal(
      run.requests.some(
        (r) => r.method !== "GET" && !r.path.endsWith("/auth/login"),
      ),
      false,
    );
    assert.equal(api.tables.size, 0);
  });

  it("RECUSA: e-mail que nao e sintetico -> codigo 3, nenhuma escrita", async () => {
    /*
     * Um dono real, com credencial valida, apontado por engano para o harness:
     * o login PASSA, `/auth/me` responde — e mesmo assim nada e sondado.
     */
    const realEmail = "gerente@restaurante-real.invalid";
    const realToken = "FAKE_JWT_TOKEN_REAL_PLACEHOLDER";
    api.users.set(realEmail, {
      ...api.users.get(EMAIL_A),
      email: realEmail,
      token: realToken,
    });
    api.tokens.set(realToken, realEmail);
    const run = await runHarness(api, [], {
      ...baseEnv(api),
      TENANT_HARNESS_A_EMAIL: realEmail,
    });

    assert.equal(run.exitCode, 3, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.error.code, "EMAIL_NOT_SYNTHETIC");
    assert.equal(
      run.requests.some((r) => r.path.startsWith("/api/tables")),
      false,
    );
    assert.equal(run.stdout.includes(realEmail), false);
  });

  it("RECUSA: super-admin nunca serve de tenant sintetico", async () => {
    api.users.set(EMAIL_A, { ...api.users.get(EMAIL_A), isSuperAdmin: true });
    const run = await runHarness(api, [], baseEnv(api));

    assert.equal(run.exitCode, 3, run.stderr);
    assert.equal(
      parseEvidence(run.stdout).error.code,
      "SUPER_ADMIN_CREDENTIAL",
    );
    assert.equal(api.tables.size, 0);
  });

  it("INCONCLUSIVO: MFA exigido no login -> codigo 2, e nunca 0", async () => {
    api.mfaFor.add(EMAIL_A);
    const run = await runHarness(api, [], baseEnv(api));

    assert.equal(run.exitCode, 2, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.verdict, "inconclusive");
    assert.equal(evidence.error.code, "MFA_REQUIRED");
  });

  it("INCONCLUSIVO: controle quebrado (a API nem le a propria mesa) nao vira PASS", async () => {
    /*
     * Uma API fora do ar tambem "nega" toda leitura cruzada. Sem controle
     * verde a negacao nao prova isolamento — e o veredito tem de dizer isso.
     */
    api.breakOwnRead = true;
    const run = await runHarness(api, [], baseEnv(api));

    assert.equal(run.exitCode, 2, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.verdict, "inconclusive");
    assert.equal(
      evidence.probes.find((p) => p.id === "control-read-A").outcome,
      "inconclusive",
    );
    assert.equal(
      evidence.probes.some((p) => p.outcome === "leak"),
      false,
    );
  });

  it("INCONCLUSIVO: API fora do ar -> codigo 2 sem excecao crua", async () => {
    const run = await runHarness(api, [], {
      ...baseEnv(api),
      TENANT_HARNESS_API_ORIGIN: "http://127.0.0.1:1",
    });

    assert.equal(run.exitCode, 2, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.error.code, "NETWORK");
    assert.equal(evidence.verdict, "inconclusive");
  });

  it("FROTA: --expect-mode=enforce com um processo em log recusa sondar (codigo 2, zero escrita)", async () => {
    api.fleetModes = ["enforce", "enforce", "enforce", "enforce", "log"];
    const run = await runHarness(api, ["--expect-mode=enforce"], {
      ...baseEnv(api),
      METRICS_TOKEN: METRICS_TOKEN_PLACEHOLDER,
    });

    assert.equal(run.exitCode, 2, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.error.code, "GUARD_MODE_MISMATCH");
    assert.deepEqual(evidence.error.detail.divergent, [
      {
        component: "kafka-consumer",
        tenantGuardMode: "log",
        expected: "enforce",
      },
    ]);
    assert.equal(
      run.requests.some((r) => r.path.startsWith("/api/tables")),
      false,
    );
    assert.equal(api.tables.size, 0);
  });

  it("FROTA: --expect-mode=enforce com a frota inteira em enforce passa e registra o modo por processo", async () => {
    api.fleetModes = ["enforce", "enforce", "enforce", "enforce", "enforce"];
    const run = await runHarness(api, ["--expect-mode=enforce"], {
      ...baseEnv(api),
      METRICS_TOKEN: METRICS_TOKEN_PLACEHOLDER,
    });

    assert.equal(run.exitCode, 0, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.expectMode, "enforce");
    assert.equal(evidence.guard.status, "read");
    assert.equal(evidence.guard.commit, COMMIT);
    assert.deepEqual(
      evidence.guard.members.map((m) => m.tenantGuardMode),
      ["enforce", "enforce", "enforce", "enforce", "enforce"],
    );
    // O token de observabilidade tambem nao vaza.
    assert.equal(run.stdout.includes(METRICS_TOKEN_PLACEHOLDER), false);
  });

  it("FROTA: --expect-mode=canary codifica o contrato do canario: API em canary, workers em log", async () => {
    api.fleetModes = ["canary", "log", "log", "log", "log"];
    const contrato = await runHarness(api, ["--expect-mode=canary"], {
      ...baseEnv(api),
      METRICS_TOKEN: METRICS_TOKEN_PLACEHOLDER,
    });
    assert.equal(contrato.exitCode, 0, contrato.stderr);

    // Um worker que subiu no SHA candidato em `canary` e criterio de abort.
    api.fleetModes = ["canary", "canary", "log", "log", "log"];
    const worker = await runHarness(api, ["--expect-mode=canary"], {
      ...baseEnv(api),
      METRICS_TOKEN: METRICS_TOKEN_PLACEHOLDER,
    });
    assert.equal(worker.exitCode, 2, worker.stderr);
    assert.deepEqual(parseEvidence(worker.stdout).error.detail.divergent, [
      {
        component: "worker-critical",
        tenantGuardMode: "canary",
        expected: "log",
      },
    ]);
    assert.equal(
      worker.requests.some((r) => r.path.startsWith("/api/tables")),
      false,
    );
  });

  it("FROTA: o processo anterior do componente, mais velho e no modo antigo, e predecessor superado — nao divergencia", async () => {
    /*
     * Logo apos o redeploy so da API (fase 1), o membro API anterior em `log`
     * fica no registro por ate MEMBER_TTL_SECONDS + drenagem. Ele nao pode
     * transformar o T+0 do canario em GUARD_MODE_MISMATCH — mas um membro
     * MAIS NOVO no modo errado (worker que subiu no SHA candidato) continua
     * sendo divergencia, e um predecessor sem `startedAt` tambem.
     */
    api.fleetModes = ["canary", "log", "log", "log", "log"];
    api.fleetExtra = [
      {
        component: "api",
        role: "api",
        tenantGuardMode: "log",
        startedAt: OLDER_STARTED_AT,
      },
    ];
    const superado = await runHarness(api, ["--expect-mode=canary"], {
      ...baseEnv(api),
      METRICS_TOKEN: METRICS_TOKEN_PLACEHOLDER,
    });
    assert.equal(superado.exitCode, 0, superado.stderr);
    const evidence = parseEvidence(superado.stdout);
    assert.deepEqual(evidence.guard.superseded, [
      { component: "api", tenantGuardMode: "log", expected: "canary" },
    ]);

    // O membro NOVO e que esta no modo errado: o antigo nao o supera.
    api.fleetExtra = [
      {
        component: "api",
        role: "api",
        tenantGuardMode: "log",
        startedAt: NEWER_STARTED_AT,
      },
    ];
    const novoErrado = await runHarness(api, ["--expect-mode=canary"], {
      ...baseEnv(api),
      METRICS_TOKEN: METRICS_TOKEN_PLACEHOLDER,
    });
    assert.equal(novoErrado.exitCode, 2, novoErrado.stderr);
    assert.deepEqual(parseEvidence(novoErrado.stdout).error.detail.divergent, [
      { component: "api", tenantGuardMode: "log", expected: "canary" },
    ]);
    assert.equal(api.tables.size, 0);

    // Sem `startedAt` comparavel nao ha como saber quem e o mais novo: fail-closed.
    api.fleetExtra = [
      {
        component: "api",
        role: "api",
        tenantGuardMode: "log",
        startedAt: null,
      },
    ];
    const semData = await runHarness(api, ["--expect-mode=canary"], {
      ...baseEnv(api),
      METRICS_TOKEN: METRICS_TOKEN_PLACEHOLDER,
    });
    assert.equal(semData.exitCode, 2, semData.stderr);
    assert.equal(
      parseEvidence(semData.stdout).error.code,
      "GUARD_MODE_MISMATCH",
    );
  });

  it("FROTA: --expect-mode sem METRICS_TOKEN e erro de configuracao (codigo 3, zero requisicao)", async () => {
    const run = await runHarness(api, ["--expect-mode=enforce"], baseEnv(api));

    assert.equal(run.exitCode, 3);
    assert.equal(
      parseEvidence(run.stdout).error.code,
      "EXPECT_MODE_REQUIRES_METRICS_TOKEN",
    );
    assert.deepEqual(run.requests, []);
  });

  it("DRY-RUN: autentica, confere pre-condicoes e frota, e NAO escreve", async () => {
    const run = await runHarness(api, ["--dry-run"], {
      ...baseEnv(api),
      METRICS_TOKEN: METRICS_TOKEN_PLACEHOLDER,
    });

    assert.equal(run.exitCode, 0, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.verdict, "dry-run");
    assert.equal(evidence.tenants.length, 2);
    assert.equal(evidence.guard.status, "read");
    assert.equal(
      run.requests.some((r) => r.path.startsWith("/api/tables")),
      false,
    );
  });

  it("TOKEN: com JWT pre-emitido nao ha login, e o restante e identico", async () => {
    const run = await runHarness(api, [], {
      ...baseEnv(api),
      TENANT_HARNESS_A_EMAIL: "",
      TENANT_HARNESS_A_PASSWORD: "",
      TENANT_HARNESS_A_TOKEN: TOKEN_A,
    });

    assert.equal(run.exitCode, 0, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.tenants[0].via, "token");
    assert.equal(evidence.tenants[1].via, "password");
    assert.equal(
      run.requests.filter((r) => r.path === "/api/auth/login").length,
      1,
    );
  });

  it("SAIDA: --out em diretorio inexistente -> codigo 2 (nunca 1), JSON no stdout, OUT_WRITE_FAILED e mesas limpas", async () => {
    /*
     * O runbook recomenda `--out=tenant-enforce-<fase>-<UTC>.json` em toda
     * fase. Um caminho errado derrubava o processo com ENOENT cru: sem JSON e
     * com o exit 1 padrao do Node — que o runbook le como VIOLACAO e traduz
     * em abort + rollback do canario.
     */
    const out = join(tmpdir(), `harness-inexistente-${randomUUID()}`, "x.json");
    const run = await runHarness(api, [`--out=${out}`], baseEnv(api));

    assert.equal(run.exitCode, 2, run.stderr);
    assert.equal(run.stderr.includes("ENOENT: no such file"), false);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.verdict, "inconclusive");
    assert.equal(evidence.status, "completed");
    assert.equal(evidence.error.code, "OUT_WRITE_FAILED");
    assert.equal(evidence.error.name, "Inconclusive");
    assert.equal(evidence.error.detail.cause, "ENOENT");
    assert.deepEqual(evidence.out, { written: false, cause: "ENOENT" });
    // As sondas em si passaram — so a prova arquivavel nao existe.
    assert.equal(
      evidence.probes.every((probe) => probe.outcome === "pass"),
      true,
    );
    assert.equal(evidence.cleanup.ok, true);
    assert.equal(api.tables.size, 0);
    assert.match(
      run.stderr,
      /^FAIL tenant-enforce-harness verdict=inconclusive exit=2 .*reason=OUT_WRITE_FAILED out=failed/u,
    );
  });

  it("SAIDA: violacao com --out invalido continua 1 — a violacao e o fato mais grave", async () => {
    api.leak.read = true;
    const out = join(tmpdir(), `harness-inexistente-${randomUUID()}`, "x.json");
    const run = await runHarness(api, [`--out=${out}`], baseEnv(api));

    assert.equal(run.exitCode, 1, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.verdict, "violation");
    assert.equal(evidence.error.code, "OUT_WRITE_FAILED");
    assert.deepEqual(evidence.out, { written: false, cause: "ENOENT" });
  });

  it("SAIDA: --out gravado e identico ao stdout", async () => {
    const dir = await mkdtemp(join(tmpdir(), "harness-out-"));
    const out = join(dir, "tenant-enforce-teste.json");
    const run = await runHarness(api, [`--out=${out}`], baseEnv(api));

    assert.equal(run.exitCode, 0, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.deepEqual(evidence.out, { written: true, cause: null });
    assert.deepEqual(JSON.parse(await readFile(out, "utf8")), evidence);
    assert.match(run.stderr, /out=written\n$/u);
  });

  it("RESIDUO: rede cai no meio das sondas -> codigo 2 e as mesas ja criadas sao apagadas", async () => {
    /*
     * As duas mesas ja existem quando a primeira leitura de controle cai. O
     * runbook afirma que a execucao nao deixa residuo: a limpeza precisa ver
     * as mesas criadas ate ali, e a evidencia precisa guardar as sondas ja
     * colhidas.
     */
    api.dropOn = { method: "GET", path: /^\/api\/tables\/[^/]+$/u };
    const run = await runHarness(api, [], baseEnv(api));

    assert.equal(run.exitCode, 2, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.error.code, "NETWORK");
    assert.equal(evidence.status, "aborted");
    assert.deepEqual(
      evidence.probes.map((probe) => probe.id),
      ["control-create-A", "control-create-B"],
    );
    assert.equal(evidence.cleanup.ok, true);
    assert.deepEqual(evidence.cleanup.deleted, { A: 200, B: 200 });
    assert.equal(api.tables.size, 0);
  });

  it("INCONCLUSIVO: login limitado por taxa (429) -> RATE_LIMITED, codigo 2, e nao AUTH_FAILED", async () => {
    api.throttleLogin = true;
    const run = await runHarness(api, [], baseEnv(api));

    assert.equal(run.exitCode, 2, run.stderr);
    const evidence = parseEvidence(run.stdout);
    assert.equal(evidence.error.code, "RATE_LIMITED");
    assert.deepEqual(evidence.error.detail, { tenant: "A" });
    assert.equal(api.tables.size, 0);
  });

  it("ORIGEM: aceita a origem nua e a origem ja com /api", async () => {
    const nua = await runHarness(api, [], {
      ...baseEnv(api),
      TENANT_HARNESS_API_ORIGIN: api.base,
    });
    const comPrefixo = await runHarness(api, [], {
      ...baseEnv(api),
      TENANT_HARNESS_API_ORIGIN: `${api.base}/api/`,
    });
    assert.equal(nua.exitCode, 0, nua.stderr);
    assert.equal(comPrefixo.exitCode, 0, comPrefixo.stderr);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// API dublada
// ─────────────────────────────────────────────────────────────────────────────

async function startFakeApi() {
  const state = {
    users: new Map(),
    tokens: new Map(),
    tables: new Map(),
    requests: [],
    leak: { read: false, silentWrite: false, delete: false },
    breakOwnRead: false,
    mfaFor: new Set(),
    fleetModes: ["enforce", "enforce", "enforce", "enforce", "enforce"],
    fleetExtra: [],
    dropOn: null,
    throttleLogin: false,
  };

  function reset() {
    state.users = new Map([
      [
        EMAIL_A,
        {
          id: "user-a",
          email: EMAIL_A,
          password: PASSWORD_PLACEHOLDER,
          token: TOKEN_A,
          tenantId: TENANT_A,
          branchId: BRANCH_A,
          isSuperAdmin: false,
        },
      ],
      [
        EMAIL_B,
        {
          id: "user-b",
          email: EMAIL_B,
          password: PASSWORD_PLACEHOLDER,
          token: TOKEN_B,
          tenantId: TENANT_B,
          branchId: BRANCH_B,
          isSuperAdmin: false,
        },
      ],
    ]);
    state.tokens = new Map([
      [TOKEN_A, EMAIL_A],
      [TOKEN_B, EMAIL_B],
    ]);
    state.tables = new Map();
    state.requests = [];
    state.leak = { read: false, silentWrite: false, delete: false };
    state.breakOwnRead = false;
    state.mfaFor = new Set();
    state.fleetModes = ["enforce", "enforce", "enforce", "enforce", "enforce"];
    state.fleetExtra = [];
    state.dropOn = null;
    state.throttleLogin = false;
  }
  reset();

  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const path = url.pathname;
    const body = await readJson(request);
    state.requests.push({
      method: request.method,
      path,
      origin: request.headers.origin ?? null,
      authorization: request.headers.authorization ? "present" : null,
      idempotencyKey: request.headers["idempotency-key"] ?? null,
    });
    if (
      state.dropOn &&
      request.method === state.dropOn.method &&
      state.dropOn.path.test(path)
    ) {
      // Rede que cai UMA vez: a limpeza que vem depois precisa funcionar.
      state.dropOn = null;
      request.socket.destroy();
      return undefined;
    }
    const reply = (status, payload, headers = {}) => {
      response.writeHead(status, {
        "content-type": "application/json",
        ...headers,
      });
      response.end(payload === null ? "" : JSON.stringify(payload));
    };
    const authUser = () => {
      const header = request.headers.authorization ?? "";
      const token = header.startsWith("Bearer ") ? header.slice(7) : null;
      const email = token ? state.tokens.get(token) : null;
      return email ? state.users.get(email) : null;
    };
    const requireKey = () => {
      const key = request.headers["idempotency-key"];
      if (typeof key !== "string" || !/^[A-Za-z0-9._:-]{8,200}$/u.test(key)) {
        reply(400, {
          message: "Idempotency-Key e obrigatorio para este comando.",
        });
        return false;
      }
      return true;
    };

    if (request.method === "POST" && path === "/api/auth/login") {
      // O CsrfOriginGuard real exige Origin administrativa na rota publica.
      if (request.headers.origin !== ADMIN_ORIGIN) {
        return reply(403, {
          message: "Origin obrigatoria para mutacao sem transporte assinado.",
        });
      }
      if (state.throttleLogin) {
        // O ThrottlerGuard real: 5 logins/min por IP, depois 429.
        return reply(429, { message: "ThrottlerException: Too Many Requests" });
      }
      const user = state.users.get(body?.email);
      if (!user || user.password !== body?.password) {
        return reply(401, { message: "Credenciais invalidas" });
      }
      if (state.mfaFor.has(user.email)) {
        return reply(200, {
          mfaRequired: true,
          challengeToken: "FAKE_CHALLENGE",
        });
      }
      return reply(
        200,
        { mfaRequired: false, user: { id: user.id }, csrfToken: "FAKE_CSRF" },
        {
          "set-cookie": [
            `access_token=${user.token}; Path=/; HttpOnly; SameSite=Strict`,
            "csrf_token=FAKE_CSRF; Path=/",
          ],
        },
      );
    }

    if (request.method === "GET" && path === "/api/auth/me") {
      const user = authUser();
      if (!user) return reply(401, { message: "Unauthorized" });
      return reply(200, {
        id: user.id,
        tenantId: user.tenantId,
        branchId: user.branchId,
        email: user.email,
        name: "Harness",
        isSuperAdmin: user.isSuperAdmin,
        mustChangePassword: false,
      });
    }

    if (request.method === "GET" && path === "/api/health/fleet") {
      const header = request.headers.authorization ?? "";
      if (header !== `Bearer ${METRICS_TOKEN_PLACEHOLDER}`) {
        return reply(401, { message: "Unauthorized" });
      }
      const members = FLEET_ROSTER.map(([component, role], index) => ({
        component,
        role,
        instance: `i-${component}`,
        commit: COMMIT,
        tenantGuardMode: state.fleetModes[index],
        tenantGuardScopeHash: `sha256:${"ab".repeat(32)}`,
        startedAt: FLEET_STARTED_AT,
        heartbeatAgeSeconds: 1,
      }));
      for (const extra of state.fleetExtra) {
        // Predecessor em drenagem: mesmo componente, outra instancia.
        members.push({
          ...extra,
          instance: `i-${extra.component}-anterior`,
          commit: COMMIT,
          tenantGuardScopeHash: `sha256:${"ab".repeat(32)}`,
          heartbeatAgeSeconds: 1,
        });
      }
      return reply(200, {
        service: "restaurant-os-api",
        registryConfigured: true,
        registryError: null,
        ok: true,
        commit: COMMIT,
        members,
        problems: [],
      });
    }

    if (path === "/api/tables" && request.method === "POST") {
      const user = authUser();
      if (!user) return reply(401, { message: "Unauthorized" });
      if (!requireKey()) return undefined;
      const id = randomUUID();
      const table = {
        id,
        tenantId: user.tenantId,
        branchId: user.branchId,
        code: body.code,
        name: body.name ?? null,
        capacity: body.capacity,
      };
      state.tables.set(id, table);
      return reply(201, publicTable(table));
    }

    const tableMatch = /^\/api\/tables\/([^/]+)$/u.exec(path);
    if (tableMatch) {
      const user = authUser();
      if (!user) return reply(401, { message: "Unauthorized" });
      const table = state.tables.get(tableMatch[1]);
      const own = table && table.tenantId === user.tenantId;
      if (request.method === "GET") {
        if (!table) return reply(404, { message: "Mesa não encontrada" });
        if (own && state.breakOwnRead) return reply(500, { message: "boom" });
        if (own || state.leak.read) return reply(200, publicTable(table));
        return reply(404, { message: "Mesa não encontrada" });
      }
      if (request.method === "PATCH") {
        if (!requireKey()) return undefined;
        if (!table) return reply(404, { message: "Mesa não encontrada" });
        if (own) {
          Object.assign(table, body);
          return reply(200, publicTable(table));
        }
        if (state.leak.silentWrite) {
          // A pior forma de vazamento: nega na resposta e aplica no banco.
          Object.assign(table, body);
        }
        return reply(404, { message: "Mesa não encontrada" });
      }
      if (request.method === "DELETE") {
        if (!requireKey()) return undefined;
        if (!table) return reply(404, { message: "Mesa não encontrada" });
        if (own || state.leak.delete) {
          state.tables.delete(table.id);
          return reply(200, { ok: true });
        }
        return reply(404, { message: "Mesa não encontrada" });
      }
    }

    return reply(404, { message: "Cannot " + request.method + " " + path });
  });
  await new Promise((resolveListen) =>
    server.listen(0, "127.0.0.1", resolveListen),
  );
  const port = server.address().port;
  return {
    base: `http://127.0.0.1:${port}`,
    host: `127.0.0.1:${port}`,
    get users() {
      return state.users;
    },
    get tokens() {
      return state.tokens;
    },
    get tables() {
      return state.tables;
    },
    get leak() {
      return state.leak;
    },
    set breakOwnRead(value) {
      state.breakOwnRead = value;
    },
    get mfaFor() {
      return state.mfaFor;
    },
    set fleetModes(value) {
      state.fleetModes = value;
    },
    set fleetExtra(value) {
      state.fleetExtra = value;
    },
    set dropOn(value) {
      state.dropOn = value;
    },
    set throttleLogin(value) {
      state.throttleLogin = value;
    },
    take() {
      const taken = state.requests;
      state.requests = [];
      return taken;
    },
    reset,
    close: () => new Promise((closed) => server.close(closed)),
  };
}

function publicTable(table) {
  return {
    id: table.id,
    code: table.code,
    name: table.name,
    capacity: table.capacity,
    status: "FREE",
  };
}

function readJson(request) {
  return new Promise((resolveBody) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      try {
        resolveBody(raw ? JSON.parse(raw) : null);
      } catch {
        resolveBody(null);
      }
    });
  });
}

function baseEnv(api) {
  return {
    TENANT_HARNESS_API_ORIGIN: api.base,
    TENANT_HARNESS_BROWSER_ORIGIN: ADMIN_ORIGIN,
    TENANT_HARNESS_A_EMAIL: EMAIL_A,
    TENANT_HARNESS_A_PASSWORD: PASSWORD_PLACEHOLDER,
    TENANT_HARNESS_B_EMAIL: EMAIL_B,
    TENANT_HARNESS_B_PASSWORD: PASSWORD_PLACEHOLDER,
  };
}

async function runHarness(api, args, env) {
  api.take();
  const run = await execNode(HARNESS, [...args, "--timeout=4000"], env);
  return { ...run, requests: api.take() };
}

function execNode(script, args, env) {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        // A maquina que roda o teste nunca contribui com credencial ou alvo.
        TENANT_HARNESS_API_ORIGIN: "",
        TENANT_HARNESS_BROWSER_ORIGIN: "",
        TENANT_HARNESS_A_EMAIL: "",
        TENANT_HARNESS_A_PASSWORD: "",
        TENANT_HARNESS_A_TOKEN: "",
        TENANT_HARNESS_B_EMAIL: "",
        TENANT_HARNESS_B_PASSWORD: "",
        TENANT_HARNESS_B_TOKEN: "",
        TENANT_HARNESS_KILL_SWITCH: "",
        TENANT_HARNESS_SYNTHETIC_EMAIL_PATTERN: "",
        METRICS_TOKEN: "",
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

function parseEvidence(stdout) {
  const start = stdout.indexOf("{");
  assert.notEqual(start, -1, `stdout sem JSON: ${stdout}`);
  return JSON.parse(stdout.slice(start));
}
