// OS TRES ALARMES FALSOS DA ESTREIA (16/08/2026).
//
// O canal do dono recebeu os primeiros alertas da historia as ~03:39 UTC, logo
// depois de o vigia deixar de ser cego. Dois dos avisos nao descreviam problema
// nenhum, e o pior deles chamava um erro de LER A VERSAO de "possivel vazamento
// de dados". Alarme falso na estreia ensina a pessoa a ignorar o canal, e um
// canal ignorado ja esta morto quando vier o incidente de verdade — entao cada
// um deles tem aqui um teste com o nome do que aconteceu.

import assert from "node:assert/strict";
import test from "node:test";

import { recordObservation, stateKey } from "../src/alerts.mjs";
import { renderAlertMessage } from "../src/message.mjs";
import {
  PROBES,
  classifyFleet,
  classifyFleetUnavailable,
  runDueProbes,
} from "../src/probes.mjs";
import {
  API_VERSION_EXTRAS,
  NOW,
  enabledEnvironment,
  healthyFetcher,
  json,
  readTestWatchdogConfig as readWatchdogConfig,
  seedBackup,
} from "./helpers.mjs";

function alert(overrides = {}) {
  return {
    severity: "SEV1",
    environment: "production",
    check: "api-version",
    observedAt: NOW.toISOString(),
    releaseSha: null,
    code: "HTTP_UNAVAILABLE",
    firstFailureAt: NOW.toISOString(),
    consecutiveFailures: 2,
    runbook: "observability-watchdog",
    ...overrides,
  };
}

async function probe(environment, override) {
  seedBackup(environment.BACKUPS);
  const deliveries = [];
  const results = await runDueProbes(readWatchdogConfig(environment), {
    now: NOW,
    force: true,
    fetcher: healthyFetcher({
      override: async (url, init) => {
        if (url.includes("discord.com")) {
          deliveries.push(JSON.parse(init.body));
          return new Response(null, { status: 204 });
        }
        return override ? override(url, init) : undefined;
      },
    }),
  });
  return { results, deliveries };
}

// ---------------------------------------------------------------------------
// 1. O rotulo aterrorizante: PUBLIC_ADDRESS_MAP nao e vazamento de dados.
// ---------------------------------------------------------------------------

test("uma flag de release chamada PUBLIC_ADDRESS_MAP nao e vazamento de dados", async () => {
  // Medido no ar em 16/08/2026: `/api/health/version` responde 200 com
  // `"PUBLIC_ADDRESS_MAP":false` dentro de `featureFlags`. A substring
  // "address" batia no scanner de nomes e virava SEV1 imediato.
  assert.equal(API_VERSION_EXTRAS.featureFlags.PUBLIC_ADDRESS_MAP, false);
  const { results, deliveries } = await probe(enabledEnvironment());
  assert.equal(results.find(({ check }) => check === "api-version").ok, true);
  assert.equal(
    deliveries.length,
    0,
    "o catalogo de capacidades nao pode acordar ninguem",
  );
});

test("um campo com nome de dado pessoal E valor de verdade continua gritando", async () => {
  // A deteccao real nao pode ser o preco da correcao: o que distingue uma flag
  // de um vazamento nao e o nome, e o que o campo CARREGA.
  const { results } = await probe(enabledEnvironment(), (url) =>
    url.endsWith("/health/version")
      ? json({
          service: "restaurant-os-api",
          commit: "0".repeat(40),
          builtAt: "2026-08-12T10:00:00.000Z",
          timestamp: NOW.toISOString(),
          customerEmail: "maria@example.com",
        })
      : undefined,
  );
  assert.equal(
    results.find(({ check }) => check === "api-version").code,
    "POSSIBLE_DATA_LEAK",
  );
});

test("so booleano escapa do scanner — string, numero, objeto e lista nao", async () => {
  for (const value of ["", 5511999999999, { a: 1 }, [1], null]) {
    const { results } = await probe(enabledEnvironment(), (url) =>
      url.endsWith("/health/version")
        ? json({
            service: "restaurant-os-api",
            commit: "0".repeat(40),
            builtAt: "2026-08-12T10:00:00.000Z",
            timestamp: NOW.toISOString(),
            customerPhone: value,
          })
        : undefined,
    );
    assert.equal(
      results.find(({ check }) => check === "api-version").code,
      "POSSIBLE_DATA_LEAK",
      `um telefone como ${JSON.stringify(value)} passou batido`,
    );
  }
});

test("um erro de ler a versao nunca chega ao dono vestido de vazamento", () => {
  // O texto exato que o dono recebeu: titulo de versao, erro de vazamento.
  const leak = renderAlertMessage(
    alert({ check: "api-version", code: "POSSIBLE_DATA_LEAK" }),
  );
  assert.doesNotMatch(leak, /confirmar a versão do sistema no ar/u);
  assert.match(leak, /campo/u);
  assert.match(leak, /Não afeta o atendimento/u);

  // E o vazamento REAL — no backup, onde o arquivo carrega dado de cliente —
  // continua com o texto forte que ele merece.
  const backup = renderAlertMessage(
    alert({ check: "backup-r2", code: "POSSIBLE_DATA_LEAK" }),
  );
  assert.match(backup, /dado pessoal de cliente/u);
  assert.match(backup, /não compartilhe o arquivo de backup/u);
});

test("os vizinhos da mesma familia: responder diferente nao e ter saido do ar", () => {
  // CONTRACT_INVALID dispara ate por relogio adiantado (a validacao exige
  // timestamp a menos de 2 min). Mandar o dono para o papel por causa disso e
  // o mesmo defeito, com outro nome.
  for (const code of ["CONTRACT_INVALID", "RESPONSE_TOO_LARGE"]) {
    const message = renderAlertMessage(alert({ check: "api-live", code }));
    assert.doesNotMatch(message, /saiu do ar/u, `${code} declarou queda`);
    assert.doesNotMatch(message, /anotar os pedidos no papel/u);
    assert.match(message, /está no ar/u);
  }

  // A tela ABRE; so o carimbo de versao dela e que nao bate.
  for (const check of ["admin-version", "menu-version"]) {
    const message = renderAlertMessage(
      alert({ check, code: "RELEASE_IDENTITY_INVALID" }),
    );
    assert.doesNotMatch(message, /não está abrindo/u);
    assert.match(message, /abre normalmente/u);
  }
});

// ---------------------------------------------------------------------------
// 2. A sonda que parecia apontar para o vazio.
// ---------------------------------------------------------------------------

test("as sondas autorizadas consultam as rotas que a API realmente serve", async () => {
  // As rotas EXISTEM: `@Get('version')` e `@Get('fleet')` no HealthController,
  // atras do prefixo global `/api`. O 404 que se ve sem cabecalho e a propria
  // API escondendo a rota de quem nao tem o token de observabilidade — e nao
  // uma sonda apontando para o vazio.
  const config = readWatchdogConfig(
    enabledEnvironment({
      API_PATH_PREFIX: "/api",
      MENU_STATUS_URL:
        "https://api.example.invalid/api/public/v1/s/sandbox/status",
    }),
  );
  const seen = [];
  const inner = healthyFetcher();
  for (const check of ["api-version", "api-fleet"]) {
    const found = PROBES.find((entry) => entry.check === check);
    assert.ok(found, `sonda ${check} sumiu`);
    await found.run(config, {
      now: NOW,
      fetcher: (url, init) => {
        seen.push({ url: String(url), auth: init.headers.Authorization });
        return inner(String(url).replace("/api/health/", "/health/"), init);
      },
    });
  }
  assert.deepEqual(
    seen.map(({ url }) => url),
    [
      "https://api.example.invalid/api/health/version",
      "https://api.example.invalid/api/health/fleet",
    ],
  );
  // E as duas apresentam a credencial — sem ela a API responde 404.
  assert.ok(seen.every(({ auth }) => auth?.startsWith("Bearer ")));
});

test("404 numa rota fechada por token acusa credencial, nao endereco errado", async () => {
  const { results } = await probe(enabledEnvironment(), (url) =>
    url.endsWith("/health/version") || url.endsWith("/health/fleet")
      ? json({ message: "Not Found", statusCode: 404 }, { status: 404 })
      : undefined,
  );
  for (const check of ["api-version", "api-fleet"]) {
    assert.equal(
      results.find((result) => result.check === check).code,
      "HTTP_OBSERVABILITY_UNAUTHORIZED",
      `${check} culpou o endereco`,
    );
  }

  // Numa rota ABERTA o mesmo 404 continua significando endereco errado.
  const { results: open } = await probe(enabledEnvironment(), (url) =>
    url.endsWith("/health/ready")
      ? json({ message: "Cannot GET" }, { status: 404 })
      : undefined,
  );
  assert.equal(
    open.find(({ check }) => check === "api-ready").code,
    "HTTP_ROUTE_NOT_FOUND",
  );
});

test("a credencial perdida nao manda o dono fechar o restaurante", () => {
  const message = renderAlertMessage(
    alert({ check: "api-version", code: "HTTP_OBSERVABILITY_UNAUTHORIZED" }),
  );
  assert.match(message, /está no ar/u);
  assert.match(message, /credencial/u);
  assert.doesNotMatch(message, /saiu do ar/u);
  assert.doesNotMatch(message, /anotar/u);
  // E nao pode mandar o suporte corrigir o endereco, que e o que esta certo.
  assert.doesNotMatch(message, /endereço que não existe/u);
});

// ---------------------------------------------------------------------------
// 2b. O vizinho mais caro: mandar o restaurante parar de vender sem motivo.
// ---------------------------------------------------------------------------

// Corpo REAL do 503 lido em 16/08/2026: o banco responde em 2,44 ms, a frota
// esta de pe, e so a fila de tarefas esta fora.
const READY_503_JOBS = {
  status: "error",
  service: "restaurant-os-api",
  checks: {
    database: { status: "up", durationMs: 2.44 },
    backgroundJobs: {
      status: "down",
      mode: "queue",
      role: "api",
      producerState: "up",
      reason: "queue-configured",
    },
    fleet: {
      status: "up",
      registryConfigured: true,
      registryError: null,
      problems: [],
    },
    alertChannel: { status: "up", state: "PRONTO", missing: [] },
  },
};

async function readiness(body) {
  const { results } = await probe(enabledEnvironment(), (url) =>
    url.endsWith("/health/ready") ? json(body, { status: 503 }) : undefined,
  );
  return results.find(({ check }) => check === "api-ready").code;
}

test("a readiness diz QUAL peca caiu, e a fila parada nao para a venda", async () => {
  assert.equal(await readiness(READY_503_JOBS), "READY_JOBS_DOWN");

  const message = renderAlertMessage(
    alert({ check: "api-ready", code: "READY_JOBS_DOWN", severity: "SEV2" }),
  );
  // O texto que o dono recebeu de verdade, e que era falso:
  assert.doesNotMatch(message, /perdeu a ligação com o banco de dados/u);
  assert.doesNotMatch(message, /Pare de lançar pedidos/u);
  assert.doesNotMatch(message, /Não feche o caixa/u);
  // O que ele precisa ler no lugar:
  assert.match(message, /Continue vendendo normalmente/u);
  assert.match(message, /é gravado normalmente/u);
  assert.match(message, /🟡 ATENÇÃO/u);
});

test("banco fora continua mandando parar de vender — a deteccao nao amoleceu", async () => {
  const down = {
    ...READY_503_JOBS,
    checks: {
      ...READY_503_JOBS.checks,
      database: { status: "down" },
    },
  };
  assert.equal(await readiness(down), "READY_DATABASE_DOWN");
  // E o caminho do timeout, que responde sem a chave `checks`.
  assert.equal(
    await readiness({ status: "error", database: "unavailable" }),
    "READY_DATABASE_DOWN",
  );

  const message = renderAlertMessage(
    alert({ check: "api-ready", code: "READY_DATABASE_DOWN" }),
  );
  assert.match(message, /Pare de lançar pedidos/u);
  assert.match(message, /🔴 URGENTE/u);
});

test("uma frota inteira presente nao vira 'peca com defeito' pela fila", async () => {
  // Medido em 16/08/2026: cinco processos no ar, `problems` com um unico
  // `jobs-unready` — a MESMA fila que a readiness reporta.
  const body = {
    service: "restaurant-os-api",
    ok: false,
    registryConfigured: true,
    registryError: null,
    commit: "0".repeat(40),
    members: [{ component: "api" }],
    problems: [
      {
        kind: "jobs-unready",
        component: "background-jobs",
        detail: "pipeline de jobs nao esta pronto",
      },
    ],
    timestamp: NOW.toISOString(),
  };
  const { results } = await probe(enabledEnvironment(), (url) =>
    url.endsWith("/health/fleet") ? json(body, { status: 503 }) : undefined,
  );
  assert.equal(
    results.find(({ check }) => check === "api-fleet").code,
    "FLEET_JOBS_DOWN",
  );
  // Sem `causa=` no detalhe, nenhum motivo e inventado.
  assert.equal(classifyFleet(body).diagnostic, undefined);

  // COM a causa, ela viaja. Estes cinco tokens sao telefonemas diferentes:
  // configuracao no painel, Redis, ou a frota.
  const comCausa = (detail) => ({
    ...body,
    problems: [{ kind: "jobs-unready", component: "background-jobs", detail }],
  });
  for (const causa of [
    "mode-not-queue",
    "role-not-api",
    "producer-disabled",
    "producer-down",
    "fleet-not-ready",
  ]) {
    const classified = classifyFleet(
      comCausa(
        `pipeline de jobs nao esta pronto: causa=${causa} mode=queue reason=queue-configured`,
      ),
    );
    assert.equal(classified.code, "FLEET_JOBS_DOWN");
    assert.equal(classified.diagnostic, `causa=${causa}`);
  }

  // UM TOKEN FORA DA LISTA NAO VIAJA. A peneira e o que impede uma API mal
  // configurada — ou comprometida — de escrever no canal do dono atraves do
  // vigia. Melhor alerta sem motivo do que motivo de origem desconhecida.
  for (const hostil of [
    "causa=qualquer-coisa-nova",
    "causa=https",
    "causa=PRODUCER-DOWN",
    "causa=producer down",
  ]) {
    const classified = classifyFleet(
      comCausa(`pipeline de jobs nao esta pronto: ${hostil}`),
    );
    assert.equal(classified.code, "FLEET_JOBS_DOWN");
    assert.equal(classified.diagnostic, undefined, `nao pode viajar: ${hostil}`);
  }

  // E uma frota com peca REALMENTE faltando nao vira FLEET_JOBS_DOWN so porque
  // um dos problemas trouxe uma causa bonita.
  assert.equal(
    classifyFleet({
      ...body,
      problems: [
        { kind: "missing", component: "worker-critical" },
        {
          kind: "jobs-unready",
          component: "background-jobs",
          detail: "pipeline de jobs nao esta pronto: causa=producer-down",
        },
      ],
    }),
    null,
  );

  // Um processo REALMENTE ausente continua sendo peca faltando, no vermelho.
  const missing = await probe(enabledEnvironment(), (url) =>
    url.endsWith("/health/fleet")
      ? json(
          {
            ...body,
            problems: [{ kind: "missing", component: "worker-critical" }],
          },
          { status: 503 },
        )
      : undefined,
  );
  assert.equal(
    missing.results.find(({ check }) => check === "api-fleet").code,
    "HTTP_UNAVAILABLE",
  );

  // Os dois avisos sobre a mesma fila contam a mesma historia.
  const fromFleet = renderAlertMessage(
    alert({ check: "api-fleet", code: "FLEET_JOBS_DOWN", severity: "SEV2" }),
  );
  const fromReady = renderAlertMessage(
    alert({ check: "api-ready", code: "READY_JOBS_DOWN", severity: "SEV2" }),
  );
  assert.match(fromFleet, /Continue vendendo normalmente/u);
  assert.match(fromFleet, /🟡 ATENÇÃO/u);
  assert.equal(fromFleet.split("\n")[0], fromReady.split("\n")[0]);
});

test("sem corpo legivel a readiness volta ao generico, sem inventar causa", async () => {
  const { results } = await probe(enabledEnvironment(), (url) =>
    url.endsWith("/health/ready")
      ? new Response("<html>502 Bad Gateway</html>", { status: 502 })
      : undefined,
  );
  assert.equal(
    results.find(({ check }) => check === "api-ready").code,
    "HTTP_UNAVAILABLE",
  );
});

test("a gravidade nunca contradiz o texto que ela carimba", async () => {
  const { MemoryKv } = await import("./helpers.mjs");
  // Vermelho so quando o restaurante nao vende ou nao grava.
  const cases = [
    ["READY_JOBS_DOWN", "🟡 ATENÇÃO"],
    ["READY_FLEET_DOWN", "🟡 ATENÇÃO"],
    ["HTTP_OBSERVABILITY_UNAUTHORIZED", "🟡 ATENÇÃO"],
    ["CONTRACT_INVALID", "🟡 ATENÇÃO"],
    ["READY_DATABASE_DOWN", "🔴 URGENTE"],
    ["HTTP_UNAVAILABLE", "🔴 URGENTE"],
  ];
  for (const [code, marker] of cases) {
    const state = new MemoryKv();
    const { deliveries } = await observe(
      state,
      {
        version: 2,
        phase: "failing",
        definition: "aaaaaaaa",
        consecutiveFailures: 1,
        firstFailureAt: NOW.toISOString(),
        lastObservedAt: NOW.toISOString(),
        lastAlertAt: null,
        code,
        releaseSha: null,
        deploymentId: null,
      },
      {
        check: "api-ready",
        ok: false,
        observedAt: NOW.toISOString(),
        definition: "aaaaaaaa",
        code,
      },
    );
    assert.equal(deliveries.length, 1, `${code} nao alertou`);
    assert.match(
      deliveries[0].content,
      new RegExp(marker, "u"),
      `${code} saiu com a gravidade errada`,
    );
  }

  // E o vazamento: gritante no backup, atento numa rota tecnica.
  for (const [check, marker] of [
    ["backup-r2", "🔴 URGENTE"],
    ["api-version", "🟡 ATENÇÃO"],
  ]) {
    const { deliveries } = await observe(new MemoryKv(), null, {
      check,
      ok: false,
      observedAt: NOW.toISOString(),
      definition: "aaaaaaaa",
      code: "POSSIBLE_DATA_LEAK",
      immediate: true,
    });
    assert.equal(deliveries.length, 1);
    assert.match(deliveries[0].content, new RegExp(marker, "u"), check);
  }
});

// ---------------------------------------------------------------------------
// 3. "Quebrado ha 8 horas" quando o quebrado era o proprio vigia.
// ---------------------------------------------------------------------------

const EIGHT_HOURS_AGO = new Date(NOW.getTime() - 8 * 60 * 60 * 1_000);

async function observe(state, previous, observation) {
  const environment = enabledEnvironment({ WATCHDOG_STATE: state });
  const config = readWatchdogConfig(environment);
  const key = stateKey("production", observation.check);
  if (previous) await state.put(key, JSON.stringify(previous));
  const deliveries = [];
  await recordObservation(config, observation, {
    fetcher: async (url, init) => {
      if (url.includes("discord.com")) deliveries.push(JSON.parse(init.body));
      return new Response(null, { status: 204 });
    },
  });
  return { deliveries, stored: JSON.parse(state.values.get(key)) };
}

test("o estado escrito pelo vigia cego nao sustenta um 'desde quando'", async () => {
  const { MemoryKv } = await import("./helpers.mjs");
  // Exatamente a forma da versao 1, com a data que o dono leu na mensagem.
  const { deliveries, stored } = await observe(
    new MemoryKv(),
    {
      version: 1,
      phase: "failing",
      consecutiveFailures: 99,
      firstFailureAt: EIGHT_HOURS_AGO.toISOString(),
      lastObservedAt: EIGHT_HOURS_AGO.toISOString(),
      lastAlertAt: null,
      code: "HTTP_UNAVAILABLE",
      releaseSha: null,
      deploymentId: null,
    },
    {
      check: "api-version",
      ok: false,
      observedAt: NOW.toISOString(),
      definition: "aaaaaaaa",
      code: "HTTP_UNAVAILABLE",
    },
  );
  assert.equal(stored.firstFailureAt, NOW.toISOString());
  assert.equal(stored.consecutiveFailures, 1);
  assert.equal(
    deliveries.length,
    0,
    "sem placar herdado, a primeira falha ainda espera a segunda",
  );
});

test("trocar o que a sonda mede zera o placar, mas nunca a deteccao", async () => {
  const { MemoryKv } = await import("./helpers.mjs");
  const seeded = {
    version: 2,
    phase: "failing",
    definition: "deadbeef",
    consecutiveFailures: 40,
    firstFailureAt: EIGHT_HOURS_AGO.toISOString(),
    lastObservedAt: EIGHT_HOURS_AGO.toISOString(),
    lastAlertAt: null,
    code: "HTTP_UNAVAILABLE",
    releaseSha: null,
    deploymentId: null,
  };
  const observation = {
    check: "api-version",
    ok: false,
    observedAt: NOW.toISOString(),
    definition: "aaaaaaaa",
    code: "HTTP_UNAVAILABLE",
  };

  const changed = await observe(new MemoryKv(), seeded, observation);
  assert.equal(changed.stored.firstFailureAt, NOW.toISOString());
  assert.equal(changed.stored.consecutiveFailures, 1);
  assert.equal(changed.stored.definition, "aaaaaaaa");

  // MESMA definicao: o placar continua correndo e o alerta sai na hora certa.
  const kept = await observe(
    new MemoryKv(),
    { ...seeded, definition: "aaaaaaaa" },
    observation,
  );
  assert.equal(kept.stored.firstFailureAt, EIGHT_HOURS_AGO.toISOString());
  assert.equal(kept.stored.consecutiveFailures, 41);
  assert.equal(kept.deliveries.length, 1);
  assert.match(kept.deliveries[0].content, /há 8 horas/u);
});

test("o 'resolvido' de uma pergunta trocada nao inventa duracao", async () => {
  const { MemoryKv } = await import("./helpers.mjs");
  const { deliveries } = await observe(
    new MemoryKv(),
    {
      version: 2,
      phase: "alerting",
      definition: "deadbeef",
      consecutiveFailures: 12,
      firstFailureAt: EIGHT_HOURS_AGO.toISOString(),
      lastObservedAt: EIGHT_HOURS_AGO.toISOString(),
      lastAlertAt: EIGHT_HOURS_AGO.toISOString(),
      code: "HTTP_UNAVAILABLE",
      releaseSha: null,
      deploymentId: null,
    },
    {
      check: "api-version",
      ok: true,
      observedAt: NOW.toISOString(),
      definition: "aaaaaaaa",
    },
  );
  // O dono viu o alerta e merece o fecho...
  assert.equal(deliveries.length, 1);
  assert.match(deliveries[0].content, /NORMALIZADO/u);
  // ...sem uma duracao que ninguem mediu.
  assert.doesNotMatch(deliveries[0].content, /Ficou com problema/u);
  assert.doesNotMatch(deliveries[0].content, /8 horas/u);
  assert.match(deliveries[0].content, /Normalizado em/u);
});

test("a impressao digital da sonda nao carrega segredo nenhum", () => {
  // Ela vive em KV ao lado do estado. Token de observabilidade e slug da loja
  // ficam de fora por construcao — o hash so precisa ser igual a si mesmo.
  const config = readWatchdogConfig(enabledEnvironment());
  for (const entry of PROBES) {
    if (entry.configured && !entry.configured(config)) continue;
    const value = entry.definition(config);
    assert.match(value, /^[a-f0-9]{8}$/u, `definicao suja em ${entry.check}`);
  }

  // Mudar o endereco muda a pergunta; mudar so o token, nao.
  const withPrefix = readWatchdogConfig(
    enabledEnvironment({ API_PATH_PREFIX: "/api" }),
  );
  const withOtherToken = readWatchdogConfig(
    enabledEnvironment({ API_OBSERVABILITY_TOKEN: "z".repeat(48) }),
  );
  const version = PROBES.find(({ check }) => check === "api-version");
  assert.notEqual(version.definition(config), version.definition(withPrefix));
  assert.equal(version.definition(config), version.definition(withOtherToken));
});

// ---------------------------------------------------------------------------
// 4. Tarefa 138: dizer QUAL peca caiu sem mudar QUANDO o dono e acordado.
// ---------------------------------------------------------------------------

test("nomear a peca nao antecipa, nao agrava e nao multiplica o aviso", async () => {
  const { MemoryKv } = await import("./helpers.mjs");
  const fleetDown = {
    service: "restaurant-os-api",
    ok: false,
    registryConfigured: true,
    registryError: null,
    commit: "0".repeat(40),
    members: [{ component: "api" }],
    problems: [{ kind: "missing", component: "worker-analytics", detail: "x" }],
    timestamp: NOW.toISOString(),
  };

  // Mesma regra de sempre: a primeira observacao so conta, sem aviso...
  const state = new MemoryKv();
  const first = await probe(
    enabledEnvironment({ WATCHDOG_STATE: state }),
    (url) =>
      url.endsWith("/health/fleet")
        ? json(fleetDown, { status: 503 })
        : undefined,
  );
  assert.equal(
    first.results.find(({ check }) => check === "api-fleet").code,
    "HTTP_UNAVAILABLE",
  );
  assert.equal(
    first.deliveries.filter(({ content }) => content.includes("api-fleet"))
      .length,
    0,
    "o nome da peca antecipou o aviso",
  );
  const stored = JSON.parse(state.values.get(stateKey("production", "api-fleet")));
  assert.equal(stored.phase, "failing");
  // ...e o NOME nao vai para o KV: o estado continua sendo so codigo e placar.
  assert.doesNotMatch(JSON.stringify(stored), /worker|peç|fleetProblems/u);

  // ...e a segunda sai com a MESMA gravidade que saia sem o nome.
  const second = await observe(state, null, {
    check: "api-fleet",
    ok: false,
    observedAt: new Date(NOW.getTime() + 5 * 60 * 1_000).toISOString(),
    definition: stored.definition,
    code: "HTTP_UNAVAILABLE",
    fleetProblems: ["worker-analytics:missing"],
  });
  assert.equal(second.deliveries.length, 1);
  assert.match(second.deliveries[0].content, /^🔴 URGENTE — Uma peça interna do sistema está com defeito: o worker de análises/u);
  assert.match(second.deliveries[0].content, /gravidade=SEV1/u);
  // O estado `alerting` tambem nao guarda o nome: e contra ele que a proxima
  // observacao decide se interrompe o dono, e o nome nao pode entrar nessa
  // decisao.
  assert.equal(second.stored.phase, "alerting");
  assert.doesNotMatch(
    JSON.stringify(second.stored),
    /worker|peç|fleetProblems/u,
  );

  // Trocar QUAL peca caiu, com o mesmo codigo e a mesma gravidade, NAO e um
  // aviso novo — nem depois de a janela de uma hora reabrir. Setenta minutos
  // depois do inicio (65 depois do ultimo aviso), a unica coisa que segura o
  // dono e a deduplicacao ser por codigo, como antes: se o nome da peca
  // entrasse na comparacao, este aviso sairia.
  const third = await observe(state, null, {
    check: "api-fleet",
    ok: false,
    observedAt: new Date(NOW.getTime() + 70 * 60 * 1_000).toISOString(),
    definition: stored.definition,
    code: "HTTP_UNAVAILABLE",
    fleetProblems: ["worker-critical:missing"],
  });
  assert.ok(
    Date.parse(third.stored.lastObservedAt) -
      Date.parse(second.stored.lastAlertAt) >=
      60 * 60 * 1_000,
    "a janela de reaviso precisa estar ABERTA para este teste provar algo",
  );
  assert.equal(third.deliveries.length, 0, "a troca de peca virou aviso extra");
  assert.equal(third.stored.phase, "alerting");
  assert.doesNotMatch(
    JSON.stringify(third.stored),
    /worker|peç|fleetProblems/u,
  );
});

test("a fila sozinha continua amarela e sem coluna nova", async () => {
  const body = {
    service: "restaurant-os-api",
    ok: false,
    registryConfigured: true,
    registryError: null,
    commit: "0".repeat(40),
    members: [{ component: "api" }],
    problems: [
      {
        kind: "jobs-unready",
        component: "background-jobs",
        detail: "pipeline de jobs nao esta pronto: causa=producer-down",
      },
    ],
    timestamp: NOW.toISOString(),
  };
  const { MemoryKv } = await import("./helpers.mjs");
  const state = new MemoryKv();
  const environment = enabledEnvironment({ WATCHDOG_STATE: state });
  const respond = (url) =>
    url.endsWith("/health/fleet") ? json(body, { status: 503 }) : undefined;
  await probe(environment, respond);
  const { results, deliveries } = await probe(environment, respond);
  assert.equal(
    results.find(({ check }) => check === "api-fleet").code,
    "FLEET_JOBS_DOWN",
  );
  const fleet = deliveries.filter(({ content }) => content.includes("api-fleet"));
  assert.equal(fleet.length, 1);
  assert.match(fleet[0].content, /^🟡 ATENÇÃO — As tarefas automáticas do sistema pararam/u);
  assert.doesNotMatch(fleet[0].content, /peças=/u);
  assert.match(
    fleet[0].content,
    /falhas seguidas=2 \| motivo=causa=producer-down \| guia=observability-watchdog$/u,
  );
});

test("frota saudavel continua muda — nenhum nome inventado", async () => {
  const { MemoryKv } = await import("./helpers.mjs");
  const environment = enabledEnvironment({ WATCHDOG_STATE: new MemoryKv() });
  await probe(environment);
  const { results, deliveries } = await probe(environment);
  assert.equal(results.find(({ check }) => check === "api-fleet").ok, true);
  assert.equal(deliveries.length, 0);
});

test("registro fora do ar nao acusa a propria API de estar morta", async () => {
  // Sem registro, a API le zero membros e o veredito lista os cinco
  // processos como `missing` — inclusive ela, que acabou de responder. Dizer
  // ao dono "a API nao da sinal de vida" com as telas funcionando e o tipo
  // de alarme falso que ensina a ignorar o canal.
  const body = {
    service: "restaurant-os-api",
    ok: false,
    registryConfigured: true,
    registryError: "READONLY You can't write against a read only replica.",
    commit: null,
    members: [],
    problems: ["api", "worker-critical", "worker-outbound", "worker-analytics", "kafka-consumer"].map(
      (component) => ({ kind: "missing", component, detail: "x" }),
    ),
    timestamp: NOW.toISOString(),
  };
  const classified = classifyFleetUnavailable(body);
  assert.equal(classified.code, "HTTP_UNAVAILABLE");
  assert.deepEqual(classified.fleetProblems, ["registry:registry-error"]);

  const message = renderAlertMessage(
    alert({ check: "api-fleet", fleetProblems: classified.fleetProblems }),
  );
  assert.doesNotMatch(message, /A API .*não está dando sinal/u);
  assert.doesNotMatch(message, /READONLY|replica/u);
  assert.match(message, /o vigia não sabe quais peças estão de pé/u);
});
