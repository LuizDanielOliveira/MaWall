import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  ROSTER_MANIFESTS,
  lastCommitTouchingInputs,
  pathspecsFromWatchPatterns,
  readRailwayManifest,
  releaseRosterLine,
} from "../scripts/release-roster.mjs";
import {
  RELEASE_ROSTER_SERVICES,
  readReleaseRoster,
} from "../src/config.mjs";
import {
  RELEASE_TRANSITION_MS,
  assertExpectedReleaseIdentity,
  expectedReleaseShaFor,
  loadReleaseWindow,
  runDueProbes,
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
 * REL-SHA-002 — A FROTA PUBLICA EM PEDACOS, E O VIGIA COBRAVA UM NUMERO SO.
 *
 * MEDIDO EM PRODUCAO, 29/08/2026, com o vigia ja re-etiquetado a mao para o
 * HEAD da `main` (`f00201a1`):
 *
 *   admin  /version.json -> commit 2bdd402c  (build de 19:57:36Z)
 *   menu   /version.json -> commit 61156dc8  (build de 10:28:11Z)
 *   API    /health/fleet -> commit f00201a1
 *
 * Tres versoes no ar ao mesmo tempo, e NENHUMA delas errada. A Railway publica
 * por servico: `deploy/railway/<servico>/railway.json` traz `watchPatterns`, e
 * um commit que nao toca os padroes de um servico NAO o reconstroi. Medido no
 * mesmo dia: `git diff 61156dc8..f00201a1 -- apps/menu/ packages/` e VAZIO — a
 * vitrine serve exatamente os bytes que serviria em `f00201a1`.
 *
 * O vigia, porem, comparava TODA superficie portadora de identidade contra um
 * unico numero (o `--tag` do proprio Worker) e emitia dois SEV2 por release
 * que nao tocasse a vitrine: `menu-health` e `menu-version`. Re-etiquetar o
 * Worker nao resolve isso — no release seguinte outro servico pula, e o alarme
 * troca de nome sem parar de tocar.
 *
 * O PRECEDENTE JA EXISTIA NO PROPRIO CODIGO. Em 24/08/2026 o `synthetic-monitor`
 * saiu dessa cobranca (ver `noteHeartbeatReleaseDrift` em `src/ingest.mjs`) com
 * exatamente este argumento: "ele so e reconstruido quando o codigo dele muda,
 * logo a versao dele fica para tras POR DESENHO e nenhuma janela alcanca isso.
 * Exigir dele a versao da frota era cobrar uma invariante que o contrato nao
 * promete." A linha foi tracada em PERTENCER ao roster (estatico). A medicao de
 * 29/08 mostra que a linha certa e por RELEASE: um watcher que legitimamente
 * pulou esta na mesma posicao do robo excluido.
 *
 * O CONSERTO. A expectativa passa a ser POR SERVICO, entregue pelo pipeline na
 * var `WATCHDOG_RELEASE_ROSTER` (o CI tem git; o Worker nao tem e nunca tera).
 * Cada entrada diz o ULTIMO COMMIT QUE TOCOU AS ENTRADAS daquele servico — a
 * mesma pergunta que `scripts/check-published-sha.mjs` ja responde com
 * `ultimoCommitDasEntradas`.
 *
 * E NAO AFROUXA NADA — e o que a metade de baixo deste arquivo prova:
 *  - servico servindo algo que nao e nem a entrada dele nem a tag: reprova;
 *  - servico cujas entradas MUDARAM e que nao subiu: reprova (e este e o caso
 *    de 08/08/2026, oito commits de atraso que ninguem viu);
 *  - roster de um deploy ANTERIOR (o `keep_vars: true` faz vars sobreviverem):
 *    ignorado, com a comparacao global estrita de volta;
 *  - roster ilegivel: ignorado, jamais derruba o Worker.
 */

/** O que a vitrine serve de verdade: duas versoes atras, e correta. */
const MENU_SHA = "61156dc8cc69ef8c07c2ea524f8f15d8acf43c49";
/** O que o painel serve: uma versao atras, e correta. */
const ADMIN_SHA = "2bdd402c3e9981b9e805376bf306b5de4b3d18ec";
/** Nem entrada de servico nenhum, nem a tag. */
const STRANGER_SHA = "1234567890abcdef1234567890abcdef12345678";

const roster = (entries) =>
  Object.entries(entries)
    .map(([key, value]) => `${key}=${value}`)
    .join(",");

/** O roster que o pipeline produziria para o estado real medido em 29/08. */
const ROSTER_MEDIDO = roster({
  release: SHA,
  "restaurant-os-api": SHA,
  "restaurant-os-web": ADMIN_SHA,
  "restaurant-os-menu": MENU_SHA,
});

/**
 * Cliente HTTP falso que serve uma versao ESCOLHIDA por frontend, mantendo
 * todo o resto do parque na versao esperada. Gemeo do de
 * `rel-sha-001-release-window.test.mjs`, duplicado de proposito: os dois
 * arquivos provam contratos diferentes e um nao pode quebrar o outro.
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

const codigos = (results) =>
  Object.fromEntries(results.map(({ check, code }) => [check, code]));

describe("REL-SHA-002 expectativa de release por servico", () => {
  it("REGRESSAO: sem roster, a vitrine que nao precisou subir vira SEV2 — o defeito medido em producao", async () => {
    const environment = enabledEnvironment();
    seedBackup(environment.BACKUPS);
    const results = await runDueProbes(readWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: frontendServing({ admin: ADMIN_SHA, menu: MENU_SHA }),
    });

    const observado = codigos(results);
    assert.equal(observado["menu-version"], "RELEASE_IDENTITY_DIVERGED");
    assert.equal(observado["menu-health"], "RELEASE_IDENTITY_DIVERGED");
    assert.equal(observado["admin-version"], "RELEASE_IDENTITY_DIVERGED");
    assert.equal(observado["admin-health"], "RELEASE_IDENTITY_DIVERGED");
    // A API esta na tag e passa: a divergencia sempre foi por processo.
    assert.equal(observado["api-version"], "OK");
    assert.equal(observado["api-fleet"], "OK");
  });

  it("CONTRACT: com o roster do release, quem legitimamente nao subiu fica VERDE", async () => {
    const environment = enabledEnvironment({
      WATCHDOG_RELEASE_ROSTER: ROSTER_MEDIDO,
    });
    seedBackup(environment.BACKUPS);
    const results = await runDueProbes(readWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: frontendServing({ admin: ADMIN_SHA, menu: MENU_SHA }),
    });

    for (const check of [
      "api-version",
      "api-fleet",
      "admin-health",
      "admin-version",
      "menu-health",
      "menu-version",
      "backup-r2",
    ]) {
      const result = results.find((entry) => entry.check === check);
      assert.ok(result, `${check} nao rodou`);
      assert.equal(result.code, "OK", `${check} deveria estar verde`);
    }
  });

  it("CONTRACT: o roster nao afrouxa — servico que NAO serve a propria entrada continua reprovando", async () => {
    const environment = enabledEnvironment({
      WATCHDOG_RELEASE_ROSTER: ROSTER_MEDIDO,
    });
    seedBackup(environment.BACKUPS);
    const results = await runDueProbes(readWatchdogConfig(environment), {
      now: NOW,
      force: true,
      // A vitrine serve um terceiro SHA: nem a entrada dela, nem a tag.
      fetcher: frontendServing({ admin: ADMIN_SHA, menu: STRANGER_SHA }),
    });

    const observado = codigos(results);
    assert.equal(observado["menu-version"], "RELEASE_IDENTITY_DIVERGED");
    assert.equal(observado["menu-health"], "RELEASE_IDENTITY_DIVERGED");
    assert.equal(observado["admin-version"], "OK");
  });

  it("CONTRACT: entradas MUDARAM e o servico nao subiu — o atraso de 08/08 continua tocando a sirene", async () => {
    // O roster diz que a vitrine deveria estar em SHA (as entradas dela
    // mudaram neste release). Ela continua servindo a versao velha: e o
    // estado de 08/08/2026, quando API e workers ficaram oito commits atras
    // porque os commits que os tocavam tiveram CI vermelho.
    const environment = enabledEnvironment({
      WATCHDOG_RELEASE_ROSTER: roster({
        release: SHA,
        "restaurant-os-api": SHA,
        "restaurant-os-web": SHA,
        "restaurant-os-menu": SHA,
      }),
    });
    seedBackup(environment.BACKUPS);
    const results = await runDueProbes(readWatchdogConfig(environment), {
      now: NOW,
      force: true,
      fetcher: frontendServing({ admin: SHA, menu: MENU_SHA }),
    });

    assert.equal(
      codigos(results)["menu-version"],
      "RELEASE_IDENTITY_DIVERGED",
    );
  });

  it("CONTRACT: o erro compara contra a entrada DO SERVICO, nao contra a tag global", () => {
    const config = {
      expectedReleaseSha: SHA,
      releaseRoster: readReleaseRoster(ROSTER_MEDIDO, SHA),
    };
    assert.throws(
      () =>
        assertExpectedReleaseIdentity(
          config,
          { releaseSha: STRANGER_SHA },
          true,
          { release: null, now: NOW, service: "restaurant-os-menu" },
        ),
      (error) => {
        assert.equal(error.code, "RELEASE_IDENTITY_DIVERGED");
        // Avisado na segunda observacao seguida, nunca na primeira (ver
        // rel-sha-001-release-window.test.mjs e REL-GRACE-001).
        assert.equal(error.immediate, false);
        assert.equal(error.releaseSha, STRANGER_SHA);
        // Mandar a tag global aqui manda o dono comparar contra o numero
        // errado — e a acao errada nesta comparacao e uma reversao.
        assert.equal(error.expectedReleaseSha, MENU_SHA);
        return true;
      },
    );
  });

  it("CONTRACT: roster de um deploy ANTERIOR e ignorado — `keep_vars` nao vira afrouxamento", async () => {
    // `keep_vars: true` mantem vars vivas entre deploys. Um roster que
    // sobreviveu a um release novo descreve o release VELHO; usa-lo seria
    // absolver exatamente o servico que ficou para tras.
    const environment = enabledEnvironment({
      WATCHDOG_RELEASE_ROSTER: roster({
        release: STRANGER_SHA,
        "restaurant-os-menu": MENU_SHA,
      }),
    });
    seedBackup(environment.BACKUPS);
    const config = readWatchdogConfig(environment);
    assert.equal(config.releaseRoster, null);

    const results = await runDueProbes(config, {
      now: NOW,
      force: true,
      fetcher: frontendServing({ menu: MENU_SHA }),
    });
    assert.equal(
      codigos(results)["menu-version"],
      "RELEASE_IDENTITY_DIVERGED",
    );
  });

  it("CONTRACT: roster ilegivel nunca derruba o Worker e nunca absolve ninguem", async () => {
    for (const lixo of [
      "",
      "   ",
      "nao-e-um-par",
      "release=nao-e-sha,restaurant-os-menu=" + MENU_SHA,
      // Chave fora da lista conhecida: o pipeline mudou e o Worker nao. Um
      // roster parcialmente entendido e pior do que nenhum.
      `release=${SHA},restaurant-os-inventado=${MENU_SHA}`,
      // Chave repetida: duas verdades para a mesma superficie.
      `release=${SHA},restaurant-os-menu=${MENU_SHA},restaurant-os-menu=${SHA}`,
      `release=${SHA},restaurant-os-menu=${MENU_SHA.toUpperCase()}`,
      "x".repeat(2_000),
    ]) {
      const environment = enabledEnvironment({
        WATCHDOG_RELEASE_ROSTER: lixo,
      });
      const config = readWatchdogConfig(environment);
      assert.equal(config.enabled, true, `derrubou com ${lixo.slice(0, 40)}`);
      assert.equal(
        config.releaseRoster,
        null,
        `absolveu com ${lixo.slice(0, 40)}`,
      );
      assert.equal(
        expectedReleaseShaFor(config, "restaurant-os-menu"),
        SHA,
        `expectativa vazou com ${lixo.slice(0, 40)}`,
      );
    }
  });

  it("CONTRACT: a janela de publicacao passa a valer POR SERVICO", async () => {
    // O release anterior tinha a vitrine em MENU_SHA; o novo a leva para SHA.
    // Durante a publicacao ela ainda serve MENU_SHA — legitimo por
    // RELEASE_TRANSITION_MS, e divergencia de verdade depois.
    const environment = enabledEnvironment({
      WATCHDOG_RELEASE_ROSTER: roster({
        release: SHA,
        "restaurant-os-api": SHA,
        "restaurant-os-web": SHA,
        "restaurant-os-menu": SHA,
      }),
    });
    seedBackup(environment.BACKUPS);
    await environment.WATCHDOG_STATE.put(
      "release:production:first-seen",
      JSON.stringify({
        version: 3,
        releaseSha: STRANGER_SHA,
        previousReleaseSha: null,
        previousServices: null,
        at: new Date(NOW.getTime() - 6 * 60 * 60 * 1_000).toISOString(),
        services: {
          "restaurant-os-api": STRANGER_SHA,
          "restaurant-os-web": STRANGER_SHA,
          "restaurant-os-menu": MENU_SHA,
        },
      }),
    );
    const config = readWatchdogConfig(environment);
    const fetcher = frontendServing({ admin: SHA, menu: MENU_SHA });

    const dentro = await runDueProbes(config, {
      now: NOW,
      force: true,
      fetcher,
    });
    assert.equal(codigos(dentro)["menu-version"], "OK");

    const fora = await runDueProbes(config, {
      now: new Date(NOW.getTime() + RELEASE_TRANSITION_MS + 1_000),
      force: true,
      fetcher,
    });
    assert.equal(codigos(fora)["menu-version"], "RELEASE_IDENTITY_DIVERGED");
  });

  it("CONTRACT: o roster do release corrente e gravado uma vez, para a janela do PROXIMO existir", async () => {
    // O BURACO QUE ESTA PROVA FECHA. A janela por servico so funciona se o KV
    // souber o que o release ANTERIOR esperava de cada um. O registro e escrito
    // quando a TAG muda — e o primeiro deploy com roster reusa a tag que o dono
    // ja tinha posto a mao. Sem esta gravacao o registro ficaria sem `services`,
    // e no release seguinte a janela cairia no numero global: o painel em plena
    // publicacao seria comparado com a tag antiga em vez do commit dele, e o
    // alarme falso voltaria pelos sete minutos do rollout.
    const environment = enabledEnvironment({
      WATCHDOG_RELEASE_ROSTER: ROSTER_MEDIDO,
    });
    const state = environment.WATCHDOG_STATE;
    // Registro v2, de antes do roster, ja na tag corrente.
    await state.put(
      "release:production:first-seen",
      JSON.stringify({
        version: 2,
        releaseSha: SHA,
        previousReleaseSha: null,
        at: NOW.toISOString(),
      }),
    );
    const escritas = [];
    const originalPut = state.put.bind(state);
    state.put = async (key, value) => {
      if (key.startsWith("release:")) escritas.push(JSON.parse(value));
      return originalPut(key, value);
    };

    const config = readWatchdogConfig(environment);
    const primeira = await loadReleaseWindow(config, NOW);
    assert.equal(escritas.length, 1, "o roster corrente nao foi gravado");
    assert.deepEqual(escritas[0].services, { ...config.releaseRoster.services });
    // O inicio da janela NAO se move: quem carimbou foi a troca de tag, e
    // reiniciar a contagem aqui reabriria uma janela ja fechada.
    assert.equal(primeira.firstSeenMs, NOW.getTime());

    // Convergiu: os ticks seguintes nao gastam quota de escrita.
    await loadReleaseWindow(config, new Date(NOW.getTime() + 5 * 60 * 1_000));
    await loadReleaseWindow(config, new Date(NOW.getTime() + 10 * 60 * 1_000));
    assert.equal(escritas.length, 1, "a janela virou uma escrita por tick");
  });

  it("CONTRACT: a impressao digital da sonda muda quando a expectativa DELA muda", async () => {
    const semRoster = readWatchdogConfig(enabledEnvironment());
    const comRoster = readWatchdogConfig(
      enabledEnvironment({ WATCHDOG_RELEASE_ROSTER: ROSTER_MEDIDO }),
    );
    const { PROBES } = await import("../src/probes.mjs");
    const menu = PROBES.find((probe) => probe.check === "menu-version");
    // Historico de estado em KV pertence a uma pergunta. Trocar a expectativa
    // da vitrine sem trocar a impressao faria o veredito novo herdar as
    // falhas seguidas do veredito velho.
    assert.notEqual(menu.definition(semRoster), menu.definition(comRoster));

    const api = PROBES.find((probe) => probe.check === "api-version");
    // A API continua na tag nos dois casos: mesma pergunta, mesma impressao.
    assert.equal(api.definition(semRoster), api.definition(comRoster));
  });
});

/*
 * O CIRCUITO ENTRE QUEM ESCREVE E QUEM LE.
 *
 * O roster e produzido no CI (`scripts/release-roster.mjs`, que tem git) e lido
 * dentro do Worker (`src/config.mjs`, que nao tem). Sao dois processos, duas
 * maquinas e um formato de texto no meio — a forma classica de duas metades
 * corretas nunca se encontrarem. Um formato que so o produtor entende faz o
 * Worker cair no `null` e voltar a gritar, com o pipeline verde: o defeito fica
 * invisivel dos dois lados. Estas provas fecham o circuito sem rede e sem git.
 */
describe("REL-SHA-002 o produtor e o leitor falam a mesma lingua", () => {
  it("CONTRACT: a linha que o CI emite e exatamente a que o Worker entende", () => {
    const services = {
      "restaurant-os-api": SHA,
      "restaurant-os-web": ADMIN_SHA,
      "restaurant-os-menu": MENU_SHA,
    };
    const line = releaseRosterLine(SHA, services);
    // Sem dois-pontos: `wrangler deploy --var CHAVE:VALOR` corta no primeiro,
    // e um roster truncado chega ao Worker como lixo silencioso.
    assert.equal(line.includes(":"), false);

    const parsed = readReleaseRoster(line, SHA);
    assert.ok(parsed, "o Worker recusou a linha que o CI produz");
    assert.equal(parsed.release, SHA);
    assert.deepEqual({ ...parsed.services }, services);
  });

  it("CONTRACT: as duas listas de servicos sao a mesma lista", () => {
    // Uma chave que so o produtor conhece invalida o roster inteiro no leitor
    // (por desenho, ver `readReleaseRoster`), e o vigia voltaria a comparar
    // tudo contra a tag sem nada acusar.
    assert.deepEqual(
      Object.keys(ROSTER_MANIFESTS).sort(),
      [...RELEASE_ROSTER_SERVICES].sort(),
    );
  });

  it("CONTRACT: cada servico do roster tem manifesto com watchPatterns utilizaveis", () => {
    for (const [service, directory] of Object.entries(ROSTER_MANIFESTS)) {
      const manifest = readRailwayManifest(directory);
      const pathspecs = pathspecsFromWatchPatterns(
        manifest?.build?.watchPatterns,
      );
      assert.ok(
        pathspecs.length > 0,
        `${service}: manifesto sem watchPatterns utilizaveis`,
      );
      // Sem `**` nem barra inicial: pathspec do git, nao glob da Railway.
      for (const spec of pathspecs) {
        assert.equal(spec.startsWith("/"), false, `${service}: ${spec}`);
        assert.equal(spec.includes("**"), false, `${service}: ${spec}`);
      }
      // O marcador de release coordenado precisa continuar entre as entradas:
      // e ele que permite ao dono forcar o roster inteiro a um SHA unico.
      assert.ok(
        pathspecs.includes("restaurant-os/deploy/railway/RELEASE_TRIGGER.md"),
        `${service}: parou de observar o marcador de release coordenado`,
      );
    }
  });

  it("CONTRACT: o commit esperado e o que foi PUSHADO em main, nao o de dentro do branch", () => {
    // O DEFEITO QUE ESTA PROVA CONGELA, medido em 29/08/2026 contra producao.
    //
    // `git log -1 -- <paths>` (sem `--first-parent`) devolve o commit DE DENTRO
    // do branch que tocou o caminho. A Railway nunca ve esse commit: ela reage
    // a um push em `main` e constroi o commit PUSHADO — o merge. Producao
    // carimbava o merge `2bdd402c` no painel enquanto o calculo devolvia
    // `119c078e`, e um roster com o numero errado nao mitiga nada: ele so
    // troca o texto do alarme falso.
    const repo = mkdtempSync(join(tmpdir(), "roster-first-parent-"));
    const git = (...args) =>
      execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
    try {
      git("init", "--initial-branch=main", "--quiet");
      git("config", "user.email", "roster@example.invalid");
      git("config", "user.name", "roster");
      git("config", "commit.gpgsign", "false");
      mkdirSync(join(repo, "restaurant-os", "apps", "menu"), {
        recursive: true,
      });
      writeFileSync(join(repo, "restaurant-os", "apps", "menu", "a.txt"), "1");
      git("add", "-A");
      git("commit", "--quiet", "-m", "base");

      git("checkout", "--quiet", "-b", "feature");
      writeFileSync(join(repo, "restaurant-os", "apps", "menu", "a.txt"), "2");
      git("add", "-A");
      git("commit", "--quiet", "-m", "toca a vitrine");
      const dentroDoBranch = git("rev-parse", "HEAD");

      git("checkout", "--quiet", "main");
      git("merge", "--quiet", "--no-ff", "-m", "Merge PR", "feature");
      const pushadoEmMain = git("rev-parse", "HEAD");
      assert.notEqual(pushadoEmMain, dentroDoBranch);

      const encontrado = lastCommitTouchingInputs(
        "restaurant-os-menu",
        pushadoEmMain,
        { cwd: repo },
      );
      assert.equal(
        encontrado,
        pushadoEmMain,
        "o roster precisa apontar o merge (o que a Railway constroi), nao o commit do branch",
      );
    } finally {
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it("CONTRACT: o produtor recusa o que o leitor recusaria", () => {
    assert.throws(() => releaseRosterLine("nao-e-sha", { x: SHA }));
    assert.throws(() => releaseRosterLine(SHA, {}));
    assert.throws(() =>
      releaseRosterLine(SHA, { "restaurant-os-inventado": SHA }),
    );
    assert.throws(() =>
      releaseRosterLine(SHA, { "restaurant-os-menu": "curto" }),
    );
  });
});
