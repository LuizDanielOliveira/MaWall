import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  RELEASE_TRANSITION_MS,
  assertExpectedReleaseIdentity,
  loadReleaseWindow,
  runDueProbes,
  withinReleaseTransition,
} from "../src/probes.mjs";
import {
  NOW,
  SHA,
  enabledEnvironment,
  healthyFetcher,
  json,
  readTestWatchdogConfig as readWatchdogConfig,
  seedBackup,
} from "./helpers.mjs";

/*
 * REL-SHA-001 (identidade de release por processo) e REL-ROLLBACK-001 (a
 * versao anterior continua sendo uma versao legitima durante a troca).
 *
 * O vigia externo e o UNICO lugar do sistema que compara a identidade de
 * TODAS as superficies publicadas contra a tag do release. As provas abaixo
 * usam o cliente HTTP falso e o KV em memoria que o pacote ja oferece: o
 * codigo de producao so fala com essas interfaces.
 */

/** Versao anterior. Distinta de SHA em cada nibble, para nunca coincidir. */
const PREVIOUS_SHA = "89abcdef0123456789abcdef0123456789abcdef";
/** Uma terceira versao: nem a esperada, nem a anterior conhecida. */
const STRANGER_SHA = "1234567890abcdef1234567890abcdef12345678";

/**
 * As superficies cuja resposta CARREGA identidade de release. O backup saiu
 * daqui em 02/09/2026: o contrato de deploy exclui `db-backup` do rollout, e a
 * versao do manifest virou log (ver `runBackupProbe` e probes.test.mjs).
 */
const IDENTITY_BEARING = [
  "api-version",
  "api-fleet",
  "admin-health",
  "admin-version",
  "menu-health",
  "menu-version",
];

describe("REL-SHA-001 janela de publicacao no vigia externo", () => {
  it("CONTRACT: as superficies portadoras de identidade so passam servindo o releaseSha esperado", async () => {
    const environment = enabledEnvironment();
    seedBackup(environment.BACKUPS);
    const results = await runDueProbes(readWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: healthyFetcher(),
    });

    for (const check of IDENTITY_BEARING) {
      const result = results.find((entry) => entry.check === check);
      assert.ok(result, `${check} nao rodou`);
      assert.equal(result.ok, true, `${check}: ${result.code}`);
      assert.equal(result.code, "OK");
    }
    // O backup continua verde e, por nao portar identidade, nao expoe versao
    // ao alerta: nenhum "versão=" para um sinal que o contrato nao cobra.
    const backup = results.find((entry) => entry.check === "backup-r2");
    assert.equal(backup.ok, true);
    assert.equal(backup.releaseSha, undefined);
  });

  it("CONTRACT: superficie servindo outra versao fora da janela vira RELEASE_IDENTITY_DIVERGED (avisado na segunda observacao), nunca OK", async () => {
    const environment = enabledEnvironment();
    seedBackup(environment.BACKUPS);
    const results = await runDueProbes(readWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: frontendServing({ admin: STRANGER_SHA }),
    });

    const admin = results.find((entry) => entry.check === "admin-version");
    assert.equal(admin.ok, false);
    assert.equal(admin.code, "RELEASE_IDENTITY_DIVERGED");
    // As outras superficies continuam verdes: divergencia e por processo, e
    // pintar todas de vermelho esconderia QUAL delas ficou para tras.
    assert.equal(
      results.find((entry) => entry.check === "menu-version").ok,
      true,
    );

    // O erro tipado carrega a versao observada para o alerta, e nada alem.
    assert.throws(
      () =>
        assertExpectedReleaseIdentity(
          { expectedReleaseSha: SHA },
          { releaseSha: STRANGER_SHA, deploymentId: "deployment-123" },
          true,
          { release: null, now: NOW },
        ),
      (error) => {
        assert.equal(error.code, "RELEASE_IDENTITY_DIVERGED");
        // Um tick de graca (05/09/2026, 18:00 UTC): a reetiquetagem do vigia
        // chega DEPOIS de a frota convergir, e a fresta de dois minutos entre
        // as vitrines servirem o release novo e o `deployment_status: success`
        // virava SEV2 com a publicacao impecavel. A divergencia reprova na
        // hora; o aviso sai na segunda observacao seguida (alert-chain,
        // REL-GRACE-001). Identidade ausente/ilegivel continua imediata.
        assert.equal(error.immediate, false);
        assert.equal(error.releaseSha, STRANGER_SHA);
        return true;
      },
    );
  });

  it("CONTRACT: mistura DENTRO da janela de publicacao e aceita e FORA dela reprova", async () => {
    const environment = enabledEnvironment();
    seedBackup(environment.BACKUPS);
    // O KV ja conhece a versao ANTERIOR: e o estado real de uma frota que
    // acabou de trocar de tag.
    await environment.WATCHDOG_STATE.put(
      "release:production:first-seen",
      JSON.stringify({
        version: 2,
        releaseSha: PREVIOUS_SHA,
        previousReleaseSha: null,
        at: new Date(NOW.getTime() - 6 * 60 * 60 * 1_000).toISOString(),
      }),
    );
    const config = readWatchdogConfig(environment);
    // O consumidor Kafka ainda esta na versao anterior; a API ja trocou.
    const fetcher = frontendServing({ admin: PREVIOUS_SHA });

    const dentro = await runDueProbes(config, {
      now: NOW,
      force: true,
      fetcher,
    });
    assert.equal(
      dentro.find((entry) => entry.check === "admin-version").ok,
      true,
      "dentro da janela a versao anterior e legitima",
    );

    const fora = await runDueProbes(config, {
      now: new Date(NOW.getTime() + RELEASE_TRANSITION_MS + 60 * 1_000),
      force: true,
      fetcher,
    });
    const admin = fora.find((entry) => entry.check === "admin-version");
    assert.equal(admin.ok, false, "publicacao travada no meio nao e verde");
    assert.equal(admin.code, "RELEASE_IDENTITY_DIVERGED");

    // A borda e fechada em cima: exatamente RELEASE_TRANSITION_MS ja e fora.
    const release = {
      expectedReleaseSha: SHA,
      firstSeenMs: NOW.getTime(),
      previousReleaseSha: PREVIOUS_SHA,
    };
    assert.equal(
      withinReleaseTransition(
        release,
        new Date(NOW.getTime() + RELEASE_TRANSITION_MS - 1),
      ),
      true,
    );
    assert.equal(
      withinReleaseTransition(
        release,
        new Date(NOW.getTime() + RELEASE_TRANSITION_MS),
      ),
      false,
    );
    // Sem versao anterior conhecida nao existe janela: primeira publicacao
    // nunca abre tolerancia para uma versao qualquer.
    assert.equal(
      withinReleaseTransition({ ...release, previousReleaseSha: null }, NOW),
      false,
    );
  });

  it("CONTRACT: a janela tolera SO a versao anterior — uma terceira versao reprova mesmo dentro dela", async () => {
    const environment = enabledEnvironment();
    seedBackup(environment.BACKUPS);
    await environment.WATCHDOG_STATE.put(
      "release:production:first-seen",
      JSON.stringify({
        version: 2,
        releaseSha: PREVIOUS_SHA,
        previousReleaseSha: null,
        at: new Date(NOW.getTime() - 6 * 60 * 60 * 1_000).toISOString(),
      }),
    );
    const results = await runDueProbes(readWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: frontendServing({ admin: STRANGER_SHA }),
    });

    const admin = results.find((entry) => entry.check === "admin-version");
    assert.equal(admin.ok, false);
    assert.equal(admin.code, "RELEASE_IDENTITY_DIVERGED");
  });

  it("FAKE_ADAPTER: cliente HTTP falso registra uma leitura por superficie e o KV falso guarda uma unica chave de janela", async () => {
    const environment = enabledEnvironment();
    seedBackup(environment.BACKUPS);
    const calls = [];
    const results = await runDueProbes(readWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: healthyFetcher({ calls }),
    });

    const probed = calls
      .map((call) => call.url)
      .filter((url) => !url.startsWith("https://discord.com/"));
    assert.equal(
      probed.filter((url) => url.endsWith("/version.json")).length,
      2,
      "uma leitura de version.json por frontend publicado",
    );
    assert.equal(
      probed.filter((url) => url.endsWith("/health/version")).length,
      1,
    );
    assert.equal(
      probed.filter((url) => url.endsWith("/health/fleet")).length,
      1,
    );
    // O token de observabilidade viaja como Bearer e nunca na URL.
    const fleetCall = calls.find((call) =>
      call.url.endsWith("/health/fleet"),
    );
    assert.match(fleetCall.init.headers.Authorization, /^Bearer .+$/u);
    assert.equal(probed.some((url) => url.includes("?")), false);

    const releaseKeys = [...environment.WATCHDOG_STATE.values.keys()].filter(
      (key) => key.startsWith("release:"),
    );
    assert.deepEqual(releaseKeys, ["release:production:first-seen"]);
    assert.equal(
      results.every((entry) => typeof entry.check === "string"),
      true,
    );
  });

  it("FAULT_INJECTION: 503, rede caida e version.json malformado viram codigo tipado, nunca OK", async () => {
    const cenarios = [
      {
        nome: "503",
        override: (url) =>
          url.endsWith("/version.json")
            ? new Response("", { status: 503 })
            : undefined,
        code: "HTTP_UNAVAILABLE",
      },
      {
        nome: "rede caida",
        override: (url) => {
          if (!url.endsWith("/version.json")) return undefined;
          throw new TypeError("fetch failed");
        },
        code: "HTTP_UNAVAILABLE",
      },
      {
        nome: "commit truncado",
        override: (url) =>
          url.endsWith("/version.json")
            ? json({
                service: url.includes("admin")
                  ? "restaurant-os-web"
                  : "restaurant-os-menu",
                commit: SHA.slice(0, 12),
                builtAt: "2026-08-12T10:00:00.000Z",
                configFingerprint: `sha256:${"a".repeat(16)}`,
              })
            : undefined,
        code: "RELEASE_IDENTITY_INVALID",
      },
      {
        nome: "corpo que nem e objeto",
        override: (url) =>
          url.endsWith("/version.json")
            ? new Response("<html>proxy</html>", {
                status: 200,
                headers: { "Content-Type": "application/json" },
              })
            : undefined,
        code: "CONTRACT_INVALID",
      },
    ];

    for (const cenario of cenarios) {
      const environment = enabledEnvironment();
      seedBackup(environment.BACKUPS);
      const results = await runDueProbes(readWatchdogConfig(environment), {
        now: NOW,
        force: true,
        fetcher: healthyFetcher({ override: cenario.override }),
      });
      for (const check of ["admin-version", "menu-version"]) {
        const result = results.find((entry) => entry.check === check);
        assert.equal(result.ok, false, `${cenario.nome}/${check} ficou verde`);
        assert.equal(result.code, cenario.code, cenario.nome);
      }
      // Falha de superficie de frontend nao contamina as outras: a API
      // continua sendo julgada pelo que ela mesma respondeu.
      assert.equal(
        results.find((entry) => entry.check === "api-version").ok,
        true,
        cenario.nome,
      );
    }
  });

  it("FAULT_INJECTION: identidade ausente ou ilegivel numa rota obrigatoria nunca e tratada como versao esperada", () => {
    for (const detail of [
      {},
      { releaseSha: null },
      { releaseSha: SHA.toUpperCase() },
      { releaseSha: `${SHA} ` },
      { releaseSha: SHA.slice(0, 39) },
    ]) {
      assert.throws(
        () =>
          assertExpectedReleaseIdentity({ expectedReleaseSha: SHA }, detail, true, {
            release: null,
            now: NOW,
          }),
        (error) => {
          assert.equal(error.code, "RELEASE_IDENTITY_INVALID");
          assert.equal(error.immediate, true);
          return true;
        },
        JSON.stringify(detail),
      );
    }
  });

  it("REPLAY_IDEMPOTENCY: dois ticks identicos sob a mesma tag dao o mesmo veredito e uma unica escrita de janela", async () => {
    const environment = enabledEnvironment();
    seedBackup(environment.BACKUPS);
    const state = environment.WATCHDOG_STATE;
    const releaseWrites = [];
    const originalPut = state.put.bind(state);
    state.put = async (key, value) => {
      if (key.startsWith("release:")) releaseWrites.push(value);
      return originalPut(key, value);
    };
    const config = readWatchdogConfig(environment);
    const fetcher = healthyFetcher();

    const primeira = await runDueProbes(config, {
      now: NOW,
      force: true,
      fetcher,
    });
    const segunda = await runDueProbes(config, {
      now: new Date(NOW.getTime() + 60 * 1_000),
      force: true,
      fetcher,
    });

    // Comparadas as superficies de IDENTIDADE: a sonda de status da loja
    // carrega um prazo de frescor proprio e mudaria de veredito com o relogio
    // por um motivo que nao e release.
    const identidade = (results) =>
      results
        .filter((entry) => IDENTITY_BEARING.includes(entry.check))
        .map(({ check, ok, code }) => ({ check, ok, code }));
    assert.deepEqual(identidade(segunda), identidade(primeira));
    assert.equal(identidade(primeira).length, IDENTITY_BEARING.length);
    assert.equal(
      releaseWrites.length,
      1,
      "a janela e uma escrita por release, nao por tick",
    );
    const gravado = JSON.parse(releaseWrites[0]);
    assert.equal(gravado.releaseSha, SHA);
    assert.equal(gravado.previousReleaseSha, null);

    // Reler a janela em estado terminal (mesma tag) e no-op: nao regrava.
    const window = await loadReleaseWindow(config, new Date(NOW.getTime() + 1));
    assert.equal(releaseWrites.length, 1);
    assert.equal(window.expectedReleaseSha, SHA);
    assert.equal(window.firstSeenMs, NOW.getTime());
  });
});

/**
 * Cliente HTTP falso que serve uma versao ESCOLHIDA por frontend, mantendo
 * todo o resto do parque na versao esperada.
 */
function frontendServing({ admin = SHA, menu = SHA } = {}) {
  return healthyFetcher({
    override: (url) => {
      if (!url.endsWith("/version.json") && !url.endsWith("/healthz")) {
        return undefined;
      }
      const isAdmin = url.includes("admin");
      return json({
        service: isAdmin ? "restaurant-os-web" : "restaurant-os-menu",
        commit: isAdmin ? admin : menu,
        builtAt: "2026-08-12T10:00:00.000Z",
        configFingerprint: `sha256:${"a".repeat(16)}`,
      });
    },
  });
}
