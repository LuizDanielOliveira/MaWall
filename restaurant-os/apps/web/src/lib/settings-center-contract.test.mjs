import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * O freio da casca de Configuracoes (varredura de 03/09/2026, 18 achados).
 *
 * A tela salvava sem dizer o que ia acontecer e perdia trabalho sem avisar.
 *
 * Auditoria de testes (item 12, fase 2, continuacao): o comportamento do
 * `SettingsCenter` virou `settings-center.behavior` (o componente real com
 * react-query real: rascunho que sobrevive a troca de aba, dirty contra o
 * baseline e conflito, regionalizacao invalidada aqui e por evento de outro
 * aparelho, moeda confirmada sem conversao, regras cruzadas e numero vazio
 * travando o Salvar, descartar com confirmacao, aplicado que some,
 * so-leitura, aria-describedby, URL por aba, cargo so de entregas,
 * impressoras fora da consulta e a migalha da Loja publica). Ficam aqui a
 * fiacao do `OperationalDashboard` (rascunho por escopo e `beforeunload`),
 * que pede o painel inteiro montado, a folha e os catalogos.
 */
const dashboard = readFileSync(
  new URL("../pages/OperationalDashboard.tsx", import.meta.url),
  "utf8",
);
const styles = readFileSync(
  new URL("../settings.css", import.meta.url),
  "utf8",
).replace(/\r\n/g, "\n");
const ptBR = readFileSync(
  new URL("../i18n/locales/parts/pt-BR.settings.ts", import.meta.url),
  "utf8",
);
const enUS = readFileSync(
  new URL("../i18n/locales/parts/en-US.settings.ts", import.meta.url),
  "utf8",
);

function cssBlock(selector) {
  const start = styles.indexOf(`${selector} {`);
  assert.notEqual(start, -1, `${selector} nao encontrado em settings.css`);
  return styles.slice(start, styles.indexOf("}", start));
}

test("o rascunho mora no painel por escopo e recarregar pede confirmacao", () => {
  assert.match(
    dashboard,
    /useSettingsDraftSession\(\s*draftScope\s*\)/,
  );
  assert.match(dashboard, /settingsDraftScope\(user, sessionVersion\)/);
  assert.match(dashboard, /sessionScope=\{draftScope\}/);
  assert.match(dashboard, /editSession=\{settingsEditSession\}/);
  assert.match(dashboard, /onEditSessionChange=\{updateSettingsEditSession\}/);
  // Recarregar com rascunho pergunta antes de perder.
  assert.match(
    dashboard,
    /addEventListener\("beforeunload", warnBeforeUnload\)/,
  );
  assert.match(dashboard, /if \(!hasSettingsDraft\) return;/);
});

test("alvos de 44px e campos de 16px na folha", () => {
  assert.match(cssBlock(".set-nav button"), /min-height: 44px/);
  assert.match(cssBlock(".set-toggle"), /min-height: 44px/);
  assert.match(cssBlock(".set-toggle::before"), /height: 27px/);
  const controls = cssBlock(".set-row-control input,\n.set-row-control select");
  assert.match(controls, /font-size: 1rem/);
  assert.match(controls, /min-height: 44px/);
});

test("as chaves novas existem nos dois catalogos", () => {
  for (const key of [
    "readOnly",
    "unknownGroup",
    "unsavedInTab",
    "draftRetention",
    "saveBlocked",
    "conflict_one",
    "conflict_other",
    "consequence_one",
    "consequence_other",
    "noConversion",
    "everywhere",
    "criticalBelowLate",
    "noShowBelowTolerance",
    "negativeStockVsBlock",
    "autoPrintKitchenWithoutPrint",
    "autoPrintBarWithoutPrint",
    "belowMin",
    "aboveMax",
    "currency:",
  ]) {
    const pattern = new RegExp(`^\\s+${key.replace(":", "")}:`, "m");
    assert.match(ptBR, pattern, `pt-BR sem ${key}`);
    assert.match(enUS, pattern, `en-US sem ${key}`);
  }
});
