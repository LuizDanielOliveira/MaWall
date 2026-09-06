import assert from "node:assert/strict";
import test from "node:test";

import { recordObservation } from "../src/alerts.mjs";
import { renderAlertMessage } from "../src/message.mjs";
import { assertExpectedReleaseIdentity, runDueProbes } from "../src/probes.mjs";
import {
  NOW,
  SHA,
  enabledEnvironment,
  healthyFetcher,
  readTestWatchdogConfig as readWatchdogConfig,
  seedBackup,
} from "./helpers.mjs";

const HEALTH_CHECKS = ["api-live", "api-ready", "api-fleet", "api-version"];

test("a sonda de API respeita o prefixo global que a API real aplica", async () => {
  // Em producao a API responde em `/api/health/*` e devolve 404 na raiz. Sem o
  // prefixo, as quatro sondas de API mentiam "sistema fora do ar" com o sistema
  // de pe — e, depois da correcao da entrega, essa mentira chegaria como SEV1
  // no celular do dono.
  const environment = enabledEnvironment({
    API_PATH_PREFIX: "/api",
    MENU_STATUS_URL:
      "https://api.example.invalid/api/public/v1/s/sandbox/status",
  });
  seedBackup(environment.BACKUPS);
  const calls = [];
  const inner = healthyFetcher();
  // Fiel a producao: a saude so existe atras do prefixo; fora dele a API
  // responde o 404 do roteador ("Cannot GET /health/live").
  const fetcher = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, init });
    if (!target.includes("/health/")) return inner(target, init);
    return target.includes("/api/health/")
      ? inner(target.replace("/api/health/", "/health/"), init)
      : Response.json({ message: "Cannot GET" }, { status: 404 });
  };
  const results = await runDueProbes(readWatchdogConfig(environment), {
    now: NOW,
    force: true,
    fetcher,
  });

  for (const check of HEALTH_CHECKS) {
    assert.equal(
      results.find((result) => result.check === check).ok,
      true,
      `${check} deveria passar com o prefixo`,
    );
  }
  assert.equal(
    calls.some(({ url }) => /invalid\/health\//u.test(url)),
    false,
  );
  assert.equal(
    calls.filter(({ url }) => url.includes("/api/health/")).length,
    4,
  );
});

test("agenda por grade dispensa estado e saudavel identico nao regrava KV", async () => {
  // A dieta de escrita existe porque o plano free tem 1.000 escritas KV/dia
  // e o vigia gastava ~6.000 (erro 10048 medido em producao em 21/08),
  // matando dedupe/delivery toda manha. Esta prova pina os dois lados:
  // a grade de relogio decide due-ness sem persistir agenda, e um estado
  // saudavel identico dentro da mesma hora nao gera escrita nenhuma.
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const state = environment.WATCHDOG_STATE;
  let puts = 0;
  const originalPut = state.put.bind(state);
  state.put = async (...args) => {
    puts += 1;
    return originalPut(...args);
  };
  const fetcher = healthyFetcher();
  const config = readWatchdogConfig(environment);

  // NOW cai numa fronteira de hora UTC: toda sonda configurada esta due.
  const first = await runDueProbes(config, { now: NOW, fetcher });
  const firstOk = first.filter((result) => result.ok).map((r) => r.check);
  assert.ok(firstOk.includes("api-live"));
  assert.ok(firstOk.includes("backup-r2"));
  const putsAfterFirst = puts;
  assert.ok(putsAfterFirst > 0, "primeira rodada grava estado novo");

  // Dieta: uma observacao saudavel IDENTICA minutos depois nao escreve NADA.
  await recordObservation(config, {
    check: "api-live",
    ok: true,
    observedAt: new Date(NOW.getTime() + 60 * 1_000).toISOString(),
    definition: JSON.parse(state.values.get("check:production:api-live"))
      .definition,
  });
  assert.equal(puts, putsAfterFirst, "saudavel identico regravou KV");

  // Grade: num tick fora da janela de 15min/1h, essas sondas nem rodam.
  const third = await runDueProbes(config, {
    now: new Date(NOW.getTime() + 5 * 60 * 1_000),
    fetcher,
  });
  const thirdChecks = third.map((result) => result.check);
  assert.ok(thirdChecks.includes("api-live"));
  assert.equal(thirdChecks.includes("backup-r2"), false);
  assert.equal(thirdChecks.includes("menu-status"), false);

  // A agenda nao persiste mais chave nenhuma.
  assert.equal(
    [...state.values.keys()].some((key) => key.startsWith("schedule:")),
    false,
  );
});

test("sem o prefixo configurado a sonda continua consultando a raiz", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  assert.equal(readWatchdogConfig(environment).apiPathPrefix, "");
  const calls = [];
  await runDueProbes(readWatchdogConfig(environment), {
    now: NOW,
    force: true,
    fetcher: healthyFetcher({ calls }),
  });
  assert.equal(
    calls.filter(({ url }) => /invalid\/health\//u.test(url)).length,
    4,
  );
});

test("um prefixo fora do formato reprova a configuracao inteira", () => {
  for (const invalid of ["api", "/api/", "/api/health", "/API", "/a b"]) {
    assert.throws(
      () =>
        readWatchdogConfig(enabledEnvironment({ API_PATH_PREFIX: invalid })),
      { code: "API_PATH_PREFIX_INVALID" },
      `aceitou ${invalid}`,
    );
  }
  assert.equal(
    readWatchdogConfig(enabledEnvironment({ API_PATH_PREFIX: "/" }))
      .apiPathPrefix,
    "",
  );
});

test("404 em rota de saude acusa endereco errado, nao restaurante parado", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const results = await runDueProbes(readWatchdogConfig(environment), {
    now: NOW,
    force: true,
    fetcher: healthyFetcher({
      override(url) {
        return url.endsWith("/health/ready")
          ? Response.json({ message: "Cannot GET" }, { status: 404 })
          : undefined;
      },
    }),
  });
  assert.equal(
    results.find(({ check }) => check === "api-ready").code,
    "HTTP_ROUTE_NOT_FOUND",
  );

  // E a mensagem que sai disso nao pode dizer que o sistema caiu.
  const message = renderAlertMessage({
    severity: "SEV1",
    environment: "production",
    check: "api-ready",
    observedAt: NOW.toISOString(),
    releaseSha: null,
    code: "HTTP_ROUTE_NOT_FOUND",
    firstFailureAt: NOW.toISOString(),
    consecutiveFailures: 2,
    runbook: "observability-watchdog",
  });
  assert.match(message, /endereço que não existe/u);
  assert.match(message, /configuração do vigia/u);
  assert.doesNotMatch(message, /saiu do ar/u);
});

test("o jitter do Cron nao pode transformar 5 minutos em 10", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const config = readWatchdogConfig(environment);
  const fetcher = healthyFetcher();

  // O defeito original era da agenda persistida: schedule 21:50:44.533
  // contra tick 21:55:44.532 reprovava por 1ms e as sondas de 5 minutos
  // rodavam, na pratica, a cada 10. Na grade por janela o jitter do Cron
  // (que so ATRASA o disparo) mantem cada tick na janela certa: 44,5s de
  // atraso real nao tiram nenhuma sonda do lugar.
  const late = new Date(NOW.getTime() + 44_532);
  const due = await runDueProbes(config, { now: late, fetcher });
  const checks = due.map(({ check }) => check);
  for (const check of HEALTH_CHECKS) {
    assert.ok(checks.includes(check), check);
  }
  assert.ok(checks.includes("menu-status"), "15min roda na janela alinhada");

  const offWindow = await runDueProbes(config, {
    now: new Date(NOW.getTime() + 5 * 60 * 1_000 + 44_532),
    fetcher,
  });
  const offChecks = offWindow.map(({ check }) => check);
  for (const check of HEALTH_CHECKS) {
    assert.ok(offChecks.includes(check), check);
  }
  assert.equal(offChecks.includes("menu-status"), false);
});

test("every identity-bearing signal fails closed against the Worker candidate tag", async () => {
  const expected = "f".repeat(40);
  const environment = enabledEnvironment({
    CF_VERSION_METADATA: {
      ...enabledEnvironment().CF_VERSION_METADATA,
      tag: expected,
    },
  });
  seedBackup(environment.BACKUPS);

  const deliveries = [];
  const config = readWatchdogConfig(environment);
  const fetcherAt = (clock) =>
    healthyFetcher({
      clock,
      override: async (url, init) => {
        if (!url.startsWith("https://discord.com/api/webhooks/")) return null;
        deliveries.push(JSON.parse(init.body).content);
        return new Response(null, { status: 204 });
      },
    });
  const results = await runDueProbes(config, {
    now: NOW,
    force: true,
    fetcher: fetcherAt(() => NOW),
  });
  const identityChecks = [
    "api-fleet",
    "api-version",
    "admin-health",
    "admin-version",
    "menu-health",
    "menu-version",
  ];
  // O backup semeado carrega a versao anterior e continua VERDE: o contrato de
  // deploy exclui o job do rollout, entao a versao dele nao e identidade de
  // release (ver runBackupProbe). Quem acusa a frota errada sao os seis checks
  // acima.
  const backup = results.find((result) => result.check === "backup-r2");
  assert.equal(backup.ok, true);
  assert.equal(backup.code, "OK");
  const firstSeen = JSON.parse(
    environment.WATCHDOG_STATE.values.get("release:production:first-seen"),
  );
  assert.equal(firstSeen.releaseSha, expected);
  assert.equal(firstSeen.at, NOW.toISOString());
  for (const check of identityChecks) {
    assert.deepEqual(
      results.find((result) => result.check === check),
      {
        check,
        ok: false,
        code: "RELEASE_IDENTITY_DIVERGED",
        notificationError: null,
      },
    );
    // UM TICK DE GRACA (05/09/2026): a divergencia reprova e conta desde a
    // primeira observacao, mas o aviso espera a segunda seguida — a
    // reetiquetagem do vigia chega depois de a frota convergir, e a fresta
    // entre as vitrines servirem o release novo e o `success` da Railway
    // rendia SEV2 para uma publicacao impecavel.
    const state = JSON.parse(
      environment.WATCHDOG_STATE.values.get(`check:production:${check}`),
    );
    assert.equal(state.phase, "failing", check);
    assert.equal(state.consecutiveFailures, 1, check);
    assert.equal(state.releaseSha, SHA);
  }
  assert.equal(deliveries.length, 0, "primeira observacao nao acorda ninguem");

  for (const check of ["api-live", "api-ready", "site", "menu-status"]) {
    assert.equal(results.find((result) => result.check === check).ok, true);
  }

  // Segunda observacao seguida, uma janela depois, ainda divergente: agora sim.
  const later = new Date(NOW.getTime() + 5 * 60 * 1_000);
  const again = await runDueProbes(config, {
    now: later,
    force: true,
    fetcher: fetcherAt(() => later),
  });
  for (const check of identityChecks) {
    assert.equal(again.find((result) => result.check === check).ok, false);
    const state = JSON.parse(
      environment.WATCHDOG_STATE.values.get(`check:production:${check}`),
    );
    assert.equal(state.phase, "alerting", check);
    assert.equal(state.consecutiveFailures, 2, check);
    assert.equal(state.firstFailureAt, NOW.toISOString(), check);
  }
  assert.equal(deliveries.length, identityChecks.length);

  // A mensagem cobrada aqui e a que SAIU pelo webhook, nao uma montada a mao no
  // teste: o defeito de 26/08/2026 morava no trecho entre a sonda e o texto —
  // `assertExpectedReleaseIdentity` sabia contra o que estava comparando e
  // nada disso sobrevivia ate o celular do dono. Um teste que monta o alerta
  // por conta propria pula exatamente o pedaco que quebrou.
  const message = deliveries.find((content) =>
    content.includes("verificação=api-version"),
  );
  assert.ok(message, "o alerta de api-version nao chegou ao canal");
  assert.match(message, /versões misturadas/u);
  assert.match(message, new RegExp(`versão=${SHA.slice(0, 12)}\\b`, "u"));
  assert.match(
    message,
    new RegExp(`versão esperada=${expected.slice(0, 12)}\\b`, "u"),
  );
  // O conselho nao pode escolher um culpado: nesta mesma prova quem serve outro
  // SHA e a API, e em producao foi o vigia. Uma so das duas frases pode ser
  // dita sem mentir — a que manda comparar.
  assert.match(message, /a comparação das duas/u);
  assert.doesNotMatch(message, /concluir ou reverter a publicação/u);
});

/**
 * O BACKUP NAO PORTA IDENTIDADE DE RELEASE — medido em producao em 02/09/2026.
 *
 * `deploy/railway/RELEASE_TRIGGER.md` EXCLUI `db-backup` do rollout: o job so e
 * reconstruido quando o motor dele muda, e um release comum nao deve reinicia-lo.
 * Ate esta prova o check exigia do manifest o `--tag` do vigia, com uma regua
 * temporal que so fechava se o job subisse a cada release. As 04:01 de 02/09
 * `backup-r2` abriu SEV2 RELEASE_IDENTITY_DIVERGED com `versão=c1ccaabd`
 * (ultimo build do job, 24/08) contra `versão esperada=ea370077` (a frota) — e
 * `git diff c1ccaabd..main -- services/db-backup/src deploy/railway/db-backup`
 * era VAZIO. O mesmo argumento que tirou o `synthetic-monitor` desta cobranca
 * em 24/08: versao atrasada POR DESENHO vira log, nunca sirene.
 */
test("a backup carrying another release SHA is never mixed versions: the deploy contract excludes the job, and the drift goes to the log", async () => {
  const expected = "f".repeat(40);
  const environment = enabledEnvironment({
    CF_VERSION_METADATA: {
      ...enabledEnvironment().CF_VERSION_METADATA,
      tag: expected,
    },
  });
  seedBackup(environment.BACKUPS);
  // A versao nova passou a ser esperada ANTES de o backup (06:00) terminar —
  // exatamente o caso que a regua temporal antiga chamava de "divergencia de
  // verdade".
  environment.WATCHDOG_STATE.values.set(
    "release:production:first-seen",
    JSON.stringify({
      version: 1,
      releaseSha: expected,
      at: "2026-08-12T05:00:00.000Z",
    }),
  );
  const deliveries = [];
  const linhas = [];
  const original = console.log;
  console.log = (...args) => linhas.push(args.map(String).join(" "));
  let results;
  try {
    results = await runDueProbes(readWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: healthyFetcher({
        override: async (url, init) => {
          if (!url.startsWith("https://discord.com/api/webhooks/")) return null;
          deliveries.push(JSON.parse(init.body).content);
          return new Response(null, { status: 204 });
        },
      }),
    });
  } finally {
    console.log = original;
  }
  const backup = results.find((result) => result.check === "backup-r2");
  assert.equal(backup.ok, true);
  assert.equal(backup.code, "OK");
  // A versao do backup nao e mais campo do veredito: nada para o alerta ler.
  assert.equal(backup.releaseSha, undefined);
  assert.equal(
    deliveries.some((content) => content.includes("verificação=backup-r2")),
    false,
    "o backup nao pode virar alerta por versao",
  );

  const deriva = linhas
    .map((linha) => {
      try {
        return JSON.parse(linha);
      } catch {
        return null;
      }
    })
    .filter((entry) => entry?.event === "WATCHDOG_BACKUP_RELEASE_DRIFT");
  assert.equal(deriva.length, 1);
  assert.equal(deriva[0].check, "backup-r2");
  assert.equal(deriva[0].releaseSha, SHA);
  assert.equal(deriva[0].expectedReleaseSha, expected);
  assert.equal(deriva[0].backupFinishedAt, "2026-08-12T06:00:00.000Z");
});

test("a backup on the expected release writes no drift log", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const linhas = [];
  const original = console.log;
  console.log = (...args) => linhas.push(args.map(String).join(" "));
  let results;
  try {
    results = await runDueProbes(readWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: healthyFetcher(),
    });
  } finally {
    console.log = original;
  }
  assert.equal(results.find((result) => result.check === "backup-r2").ok, true);
  assert.equal(
    linhas.some((linha) => linha.includes("WATCHDOG_BACKUP_RELEASE_DRIFT")),
    false,
  );
});

/**
 * Publicacao em andamento: a frota troca de versao servico a servico (API em
 * 1 min, Kafka em 6). Durante 20 min apos o primeiro tick sob a tag nova a
 * versao ANTERIOR e legitima; depois disso, versao antiga no ar e publicacao
 * travada — divergencia de verdade.
 */
test("during the release transition window the previous release is still accepted", async () => {
  const expected = "f".repeat(40);
  const environment = enabledEnvironment({
    CF_VERSION_METADATA: {
      ...enabledEnvironment().CF_VERSION_METADATA,
      tag: expected,
    },
  });
  seedBackup(environment.BACKUPS);
  // A frota (healthyFetcher) ainda responde SHA — a versao anterior. A tag
  // anterior fica registrada como "previous" ao trocar para a nova.
  environment.WATCHDOG_STATE.values.set(
    "release:production:first-seen",
    JSON.stringify({ version: 2, releaseSha: SHA, previousReleaseSha: null, at: "2026-08-12T00:00:00.000Z" }),
  );
  const config = readWatchdogConfig(environment);
  const within = await runDueProbes(config, { now: NOW, force: true, fetcher: healthyFetcher() });
  for (const check of ["api-version", "admin-version", "menu-version", "api-fleet"]) {
    assert.equal(within.find((r) => r.check === check).ok, true, check);
  }
  const window = JSON.parse(environment.WATCHDOG_STATE.values.get("release:production:first-seen"));
  assert.equal(window.releaseSha, expected);
  assert.equal(window.previousReleaseSha, SHA);

  const later = new Date(NOW.getTime() + 21 * 60 * 1_000);
  const after = await runDueProbes(config, {
    now: later,
    force: true,
    fetcher: healthyFetcher({ clock: () => later }),
  });
  for (const check of ["api-version", "admin-version", "menu-version", "api-fleet"]) {
    const result = after.find((r) => r.check === check);
    assert.equal(result.ok, false, check);
    assert.equal(result.code, "RELEASE_IDENTITY_DIVERGED", check);
  }
});

test("a release sha that is neither expected nor previous diverges even inside the window", async () => {
  const expected = "f".repeat(40);
  const environment = enabledEnvironment({
    CF_VERSION_METADATA: {
      ...enabledEnvironment().CF_VERSION_METADATA,
      tag: expected,
    },
  });
  seedBackup(environment.BACKUPS);
  environment.WATCHDOG_STATE.values.set(
    "release:production:first-seen",
    JSON.stringify({ version: 2, releaseSha: expected, previousReleaseSha: "a".repeat(40), at: NOW.toISOString() }),
  );
  const results = await runDueProbes(readWatchdogConfig(environment), { now: NOW, force: true, fetcher: healthyFetcher() });
  assert.equal(results.find((r) => r.check === "api-version").code, "RELEASE_IDENTITY_DIVERGED");
});

test("first-seen is written once per release and reused on later ticks", async () => {
  const expected = "f".repeat(40);
  const environment = enabledEnvironment({
    CF_VERSION_METADATA: {
      ...enabledEnvironment().CF_VERSION_METADATA,
      tag: expected,
    },
  });
  seedBackup(environment.BACKUPS);
  const config = readWatchdogConfig(environment);
  await runDueProbes(config, { now: NOW, force: true, fetcher: healthyFetcher() });
  const first = environment.WATCHDOG_STATE.values.get(
    "release:production:first-seen",
  );
  await runDueProbes(config, {
    now: new Date(NOW.getTime() + 60 * 60 * 1_000),
    force: true,
    fetcher: healthyFetcher(),
  });
  assert.equal(
    environment.WATCHDOG_STATE.values.get("release:production:first-seen"),
    first,
  );
});

test("an identity-bearing probe cannot become green without a release SHA", () => {
  assert.throws(
    () => assertExpectedReleaseIdentity({ expectedReleaseSha: SHA }, {}, true),
    { code: "RELEASE_IDENTITY_INVALID", immediate: true },
  );
});

test("backup listing must reach a terminal page and cannot repeat cursors", async () => {
  for (const [label, list, expectedCalls] of [
    [
      "cursor repetido",
      async function repeated() {
        this.calls = (this.calls ?? 0) + 1;
        return { objects: [], truncated: true, cursor: "same-cursor" };
      },
      2,
    ],
    [
      "quinta pagina ainda truncada",
      async function endless() {
        this.calls = (this.calls ?? 0) + 1;
        return {
          objects: [],
          truncated: true,
          cursor: `cursor-${this.calls}`,
        };
      },
      5,
    ],
  ]) {
    const backups = {
      calls: 0,
      list,
      async get() {
        throw new Error("manifest must not be read from an incomplete listing");
      },
      async head() {
        throw new Error("object must not be read from an incomplete listing");
      },
    };
    const environment = enabledEnvironment({ BACKUPS: backups });
    const results = await runDueProbes(readWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: healthyFetcher(),
    });
    assert.equal(
      results.find(({ check }) => check === "backup-r2").code,
      "BACKUP_LIST_INCOMPLETE",
      label,
    );
    assert.equal(backups.calls, expectedCalls, label);
  }
});

test("backup listing accepts multiple pages only after an explicit terminal page", async () => {
  const environment = enabledEnvironment();
  seedBackup(environment.BACKUPS);
  const stored = environment.BACKUPS;
  let calls = 0;
  environment.BACKUPS = {
    async list(options) {
      calls += 1;
      if (calls === 1) {
        return { objects: [], truncated: true, cursor: "second-page" };
      }
      assert.equal(options.cursor, "second-page");
      return stored.list(options);
    },
    get: stored.get.bind(stored),
    head: stored.head.bind(stored),
  };
  const results = await runDueProbes(readWatchdogConfig(environment), {
    now: NOW,
    force: true,
    fetcher: healthyFetcher(),
  });
  assert.equal(results.find(({ check }) => check === "backup-r2").ok, true);
  assert.equal(calls, 2);
});
