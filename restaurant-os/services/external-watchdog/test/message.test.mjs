import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import { buildAlert } from "../src/alerts.mjs";
import {
  renderAlertMessage,
  renderScheduledFailureMessage,
} from "../src/message.mjs";

const NOW = "2026-08-15T21:50:44.000Z";

function alert(overrides = {}) {
  return {
    severity: "SEV1",
    environment: "production",
    check: "api-ready",
    observedAt: NOW,
    releaseSha: null,
    code: "HTTP_UNAVAILABLE",
    firstFailureAt: "2026-08-15T19:10:44.000Z",
    consecutiveFailures: 2,
    runbook: "observability-watchdog",
    ...overrides,
  };
}

test("o alerta chega em portugues, na ordem que o dono precisa ler", () => {
  const lines = renderAlertMessage(alert()).split("\n");
  assert.equal(lines.length, 5);
  // 1) o que quebrou, com marcador de gravidade
  assert.equal(lines[0], "🔴 URGENTE — O sistema não está conseguindo salvar");
  // 2) a consequencia, em linguagem de restaurante
  assert.match(lines[1], /Pedido lançado agora pode não ser gravado/u);
  // 3) desde quando, no fuso do restaurante (19:10Z = 16:10 em Sao Paulo)
  assert.equal(lines[2], "Desde 15/08 às 16:10, há 2 horas e 40 min.");
  // 4) o que fazer
  assert.match(lines[3], /^O que fazer: Pare de lançar pedidos novos/u);
  // 5) so entao o detalhe tecnico, em uma linha
  assert.equal(
    lines[4],
    "Detalhe técnico: verificação=api-ready | erro=HTTP_UNAVAILABLE | gravidade=SEV1 | ambiente=production | falhas seguidas=2 | guia=observability-watchdog",
  );
  assert.doesNotMatch(lines[0], /[{}"]/u);
});

test("o marcador de gravidade acompanha o risco", () => {
  assert.match(renderAlertMessage(alert()), /^🔴 URGENTE/u);
  assert.match(
    renderAlertMessage(alert({ severity: "SEV2", check: "site" })),
    /^🟡 ATENÇÃO/u,
  );
  assert.match(
    renderAlertMessage(alert({ severity: "SEV3", check: "site" })),
    /^🔵 AVISO/u,
  );
  const recovered = renderAlertMessage(
    alert({ severity: "SEV3", code: "RECOVERED" }),
  );
  assert.match(recovered, /^🟢 NORMALIZADO/u);
  assert.match(recovered, /Voltou a funcionar sozinho/u);
  assert.match(
    recovered,
    /Ficou com problema de 15\/08 às 16:10 até 15\/08 às 18:50 \(2 horas e 40 min\)/u,
  );
});

test("cada verificacao fala da consequencia real para o restaurante", () => {
  const cases = [
    ["api-live", /Nenhuma tela responde/u],
    ["api-fleet", /comanda está saindo na cozinha/u],
    ["admin-health", /mapa de mesas, caixa, relatórios/u],
    ["admin-version", /mapa de mesas, caixa, relatórios/u],
    ["menu-health", /não consegue pedir/u],
    ["menu-version", /não consegue pedir/u],
    ["menu-status", /mostrando a loja como fechada/u],
    ["site", /Não afeta os pedidos nem o caixa/u],
    ["synthetic-monitor", /pedido de teste/u],
    ["deadman-watchdog", /o próprio vigia externo/u],
    ["deadman-synthetic-monitor", /o pedido de teste automático/u],
    ["deadman-alertmanager", /painel de alertas interno/u],
  ];
  for (const [check, expected] of cases) {
    const message = renderAlertMessage(alert({ check }));
    assert.match(message, expected, `texto fraco para ${check}`);
    assert.match(message, /O que fazer: /u);
  }
});

test("o backup fala de perda de dado, e o vazamento fala mais alto ainda", () => {
  const stale = renderAlertMessage(
    alert({ check: "backup-r2", code: "BACKUP_STALE", severity: "SEV2" }),
  );
  assert.match(stale, /O backup de hoje não foi feito/u);

  const leak = renderAlertMessage(
    alert({ check: "backup-r2", code: "POSSIBLE_DATA_LEAK" }),
  );
  assert.match(leak, /dado pessoal de cliente/u);
  assert.match(leak, /não compartilhe o arquivo de backup/u);

  const unknown = renderAlertMessage(
    alert({ check: "backup-r2", code: "BACKUP_UNAVAILABLE" }),
  );
  assert.match(unknown, /cópia de segurança/u);
});

test("uma verificacao desconhecida ainda produz uma mensagem util", () => {
  const message = renderAlertMessage(
    alert({ check: "am-algo-novo", code: "ALERTMANAGER_FIRING" }),
  );
  assert.match(message, /Uma verificação automática falhou/u);
  assert.match(message, /verificação=am-algo-novo/u);
});

test("a mensagem cabe no limite do Discord mesmo no pior caso", () => {
  const message = renderAlertMessage(
    alert({
      check: "a".repeat(64),
      code: "B".repeat(64),
      releaseSha: "c".repeat(12),
      consecutiveFailures: Number.MAX_SAFE_INTEGER,
    }),
  );
  assert.ok(message.length <= 2_000);
});

test("horario invalido nao apaga o alerta", () => {
  const message = renderAlertMessage(
    alert({ firstFailureAt: null, observedAt: "quebrado" }),
  );
  assert.match(message, /momento desconhecido/u);
  assert.match(message, /O que fazer: /u);
});

test("o vigia parado avisa que o silencio a partir dali nao e boa noticia", () => {
  const message = renderScheduledFailureMessage({
    code: "MENU_STATUS_URL_INVALID",
    environment: "production",
    observedAt: NOW,
    configFault: true,
  });
  assert.match(message, /^🔴 URGENTE — O vigia do sistema parou de rodar/u);
  assert.match(message, /NENHUM aviso automático chega aqui/u);
  assert.match(message, /Detectado em 15\/08 às 18:50\./u);
  assert.match(message, /erro=MENU_STATUS_URL_INVALID \| ambiente=production/u);
  // A variavel reprovada esta no proprio codigo: mandar ler o log do Worker
  // aqui seria mandar procurar longe do conserto.
  assert.match(message, /por causa de uma configuração errada dele mesmo/u);
  assert.doesNotMatch(message, /causa=/u);
  assert.ok(message.length <= 2_000);
});

test("o vigia quebrado sem causa conhecida nao inventa uma configuracao errada", () => {
  /*
   * 17/09/2026, producao: chegou no celular do dono "nao conseguiu nem comecar,
   * POR CAUSA DE UMA CONFIGURACAO ERRADA" com o codigo generico
   * `WATCHDOG_SCHEDULED_FAILED`. Esse codigo significa o oposto: nenhuma
   * variavel foi reprovada, o programa quebrou antes disso. A frase mandava o
   * suporte procurar num lugar onde a resposta nao estava — e a unica copia da
   * causa (a linha do log do Worker) nao era nem mencionada.
   */
  const message = renderScheduledFailureMessage({
    code: "WATCHDOG_SCHEDULED_FAILED",
    environment: "production",
    observedAt: NOW,
  });
  assert.match(message, /^🔴 URGENTE — O vigia do sistema parou de rodar/u);
  assert.doesNotMatch(
    message,
    /configuração errada/u,
    "sem `WatchdogConfigError` o vigia NAO sabe que foi configuracao",
  );
  assert.match(message, /não soube dizer por quê/u);
  assert.match(message, /registro do próprio vigia/u);
  assert.match(
    message,
    /causa=só no registro do Worker \(WATCHDOG_SCHEDULED_FAILED\)/u,
    "a unica copia da causa precisa aparecer no detalhe tecnico",
  );
  assert.match(message, /NENHUM aviso automático chega aqui/u);
  assert.ok(message.length <= 2_000);
});

test("divergencia de release publica os DOIS SHAs, com o mesmo corte", () => {
  // 26/08/2026, producao: dois SEV2 chegaram dizendo `versão=f4875ba0d63f` e
  // mais nada. Aquele SHA era o HEAD de `origin/main` — a API estava certa e
  // quem tinha ficado para tras era o proprio vigia, que julga todo mundo
  // contra o `--tag` do deploy DELE. Sem o outro lado da conta o dono nao tinha
  // contra o que comparar, e o unico caminho que a mensagem oferecia era
  // reverter: reverter ali derrubaria justamente a versao boa. O que esta prova
  // segura e a comparacao inteira chegando ao celular dele.
  const found = "f4875ba0d63f7445b752dd06c1474bdfe7b3410d";
  const expected = "0123456789abcdef0123456789abcdef01234567";
  const line = renderAlertMessage(
    buildAlert(
      { environment: "production" },
      {
        severity: "SEV2",
        check: "api-version",
        observedAt: NOW,
        releaseSha: found,
        expectedReleaseSha: expected,
        code: "RELEASE_IDENTITY_DIVERGED",
        firstFailureAt: NOW,
        consecutiveFailures: 1,
      },
    ),
  )
    .split("\n")
    .at(-1);
  assert.equal(
    line,
    "Detalhe técnico: verificação=api-version | erro=RELEASE_IDENTITY_DIVERGED | gravidade=SEV2 | ambiente=production | falhas seguidas=1 | versão=f4875ba0d63f | versão esperada=0123456789ab | guia=observability-watchdog",
  );
  // Um lado com 12 e o outro com 40 nao se comparam de bater o olho, que e a
  // unica leitura que o dono vai fazer: os dois passam pelo MESMO corte.
  assert.equal(line.match(/versão=([a-f0-9]+)/u)[1].length, 12);
  assert.equal(line.match(/versão esperada=([a-f0-9]+)/u)[1].length, 12);
});

test("a acao da divergencia nao escolhe culpado e manda comparar", () => {
  // O vigia GENUINAMENTE nao sabe qual dos dois lados envelheceu: API antiga e
  // vigia esquecido produzem o mesmo erro, com a frota igualmente saudavel.
  // "Concluir ou reverter" era um palpite disfarcado de instrucao, e o palpite
  // errado custa uma reversao de producao.
  const message = renderAlertMessage(
    alert({
      check: "api-version",
      code: "RELEASE_IDENTITY_DIVERGED",
      severity: "SEV2",
      releaseSha: "f4875ba0d63f",
      expectedReleaseSha: "0123456789ab",
    }),
  );
  assert.match(message, /a comparação das duas/u);
  assert.match(message, /pode ser o próprio vigia que está desatualizado/u);
  assert.doesNotMatch(message, /concluir ou reverter a publicação/u);
});

test("o motivo entra no detalhe tecnico quando a rota soube explicar", () => {
  // "FLEET_JOBS_DOWN" sozinho descreve cinco situacoes com cinco telefonemas
  // diferentes: configuracao errada, Redis fora, worker sem batimento. Em
  // 08/09/2026 um episodio de 55 minutos as 23:00 chegou sem nenhum deles e
  // ficou sem diagnostico. `motivo=` e a diferenca entre saber e adivinhar.
  const comMotivo = renderAlertMessage(
    alert({
      severity: "SEV2",
      check: "api-fleet",
      code: "FLEET_JOBS_DOWN",
      diagnostic: "causa=producer-down",
      releaseSha: "f4875ba0d63f",
    }),
  ).split("\n");
  assert.equal(
    comMotivo.at(-1),
    "Detalhe técnico: verificação=api-fleet | erro=FLEET_JOBS_DOWN | gravidade=SEV2 | ambiente=production | falhas seguidas=2 | motivo=causa=producer-down | versão=f4875ba0d63f | guia=observability-watchdog",
  );
});

test("nenhum outro alerta ganhou coluna nova no detalhe tecnico", () => {
  // O dono le esta linha ha meses. Um campo que aparece onde nao ha pergunta
  // por tras e ruido, e ruido e como se desaprende a ler um alerta.
  const fleet = renderAlertMessage(
    alert({
      severity: "SEV2",
      check: "api-fleet",
      code: "FLEET_JOBS_DOWN",
      releaseSha: "f4875ba0d63f",
    }),
  ).split("\n");
  assert.equal(
    fleet.at(-1),
    "Detalhe técnico: verificação=api-fleet | erro=FLEET_JOBS_DOWN | gravidade=SEV2 | ambiente=production | falhas seguidas=2 | versão=f4875ba0d63f | guia=observability-watchdog",
  );

  const backup = renderAlertMessage(
    alert({ severity: "SEV2", check: "backup-r2", code: "BACKUP_STALE" }),
  ).split("\n");
  assert.equal(
    backup.at(-1),
    "Detalhe técnico: verificação=backup-r2 | erro=BACKUP_STALE | gravidade=SEV2 | ambiente=production | falhas seguidas=2 | guia=observability-watchdog",
  );

  for (const message of [fleet, backup]) {
    assert.doesNotMatch(message.join("\n"), /esperada/u);
  }
});

test("sem SHA esperado a mensagem continua saindo inteira", () => {
  // O campo e opcional em toda a corrente (`safeSha` devolve `undefined` para
  // qualquer coisa fora do formato, e `buildAlert` normaliza para `null`). Um
  // alerta de divergencia vindo de outra boca — o receptor do Alertmanager, por
  // exemplo — chega sem o esperado, e um alerta pela metade ainda tem de sair:
  // o dono precisa saber que ha versoes misturadas mesmo quando o vigia nao
  // consegue dizer contra o que comparou.
  //
  // O percurso testado e o real: `buildAlert` e quem decide o que vira campo, e
  // a mensagem so imprime o que o envelope entregou. Passar direto para
  // `renderAlertMessage` provaria menos do que parece.
  for (const missing of [null, undefined, ""]) {
    const envelope = buildAlert(
      { environment: "production" },
      {
        severity: "SEV2",
        check: "api-version",
        observedAt: NOW,
        releaseSha: "f4875ba0d63f7445b752dd06c1474bdfe7b3410d",
        expectedReleaseSha: missing,
        code: "RELEASE_IDENTITY_DIVERGED",
        firstFailureAt: "2026-08-15T19:10:44.000Z",
        consecutiveFailures: 2,
      },
    );
    const lines = renderAlertMessage(envelope).split("\n");
    assert.equal(lines.length, 5, `quebrou com expectedReleaseSha=${missing}`);
    assert.equal(
      lines.at(-1),
      "Detalhe técnico: verificação=api-version | erro=RELEASE_IDENTITY_DIVERGED | gravidade=SEV2 | ambiente=production | falhas seguidas=2 | versão=f4875ba0d63f | guia=observability-watchdog",
    );
    assert.match(lines[3], /^O que fazer: /u);
  }
});

test("o arquivo de mensagens continua em UTF-8 — acento quebrado e defeito", () => {
  // Se alguma ferramenta reescrever `message.mjs` em outra codificacao, o dono
  // recebe alertas cheios de simbolos quebrados. Melhor a suite ficar vermelha
  // aqui do que o texto chegar ilegivel no celular dele.
  const source = readFileSync(
    join(import.meta.dirname, "..", "src", "message.mjs"),
    "utf8",
  );
  for (const expected of ["ATENÇÃO", "cardápio", "não", "você", "🔴"]) {
    assert.ok(source.includes(expected), `codificacao perdeu "${expected}"`);
  }
  assert.doesNotMatch(source, /Ã[£©¡§ ]|â€|ï¿½/u);
});
