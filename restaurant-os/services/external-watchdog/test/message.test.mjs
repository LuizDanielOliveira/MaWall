import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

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
  });
  assert.match(message, /^🔴 URGENTE — O vigia do sistema parou de rodar/u);
  assert.match(message, /NENHUM aviso automático chega aqui/u);
  assert.match(message, /Detectado em 15\/08 às 18:50\./u);
  assert.match(message, /erro=MENU_STATUS_URL_INVALID \| ambiente=production/u);
  assert.ok(message.length <= 2_000);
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
