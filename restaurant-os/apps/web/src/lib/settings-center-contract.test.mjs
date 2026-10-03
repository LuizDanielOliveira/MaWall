import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * O freio da casca de Configuracoes (varredura de 03/09/2026, 18 achados).
 *
 * A tela salvava sem dizer o que ia acontecer e perdia trabalho sem avisar.
 * Este contrato le o componente, a folha e os dois catalogos: se alguem
 * voltar a remontar o painel por aba, tirar o `beforeunload`, invalidar a
 * chave errada ou apagar o rascunho num clique, ele reprova pelo nome.
 */
const center = readFileSync(
  new URL("../components/settings/SettingsCenter.tsx", import.meta.url),
  "utf8",
);
const dashboard = readFileSync(
  new URL("../pages/OperationalDashboard.tsx", import.meta.url),
  "utf8",
);
const config = readFileSync(
  new URL("../components/settings/settings.config.ts", import.meta.url),
  "utf8",
);
const styles = readFileSync(
  new URL("../settings.css", import.meta.url),
  "utf8",
).replace(/\r\n/g, "\n");
const router = readFileSync(
  new URL("../realtime/realtime-query-router.ts", import.meta.url),
  "utf8",
);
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

test("o rascunho mora acima da secao e recarregar pede confirmacao", () => {
  // O painel nao e mais remontado por aba...
  assert.doesNotMatch(center, /<SettingsPanel\s+key=\{active\}/);
  // A logica de retencao/isolamento e exercitada em settings-draft-session.test.
  // Aqui mantemos somente o contrato de ligacao com o componente real.
  assert.doesNotMatch(center, /useState<EditSession \| null>\(null\)/);
  assert.match(
    dashboard,
    /readScopedSettingsDraft\(\s*settingsDraft,\s*draftScope,?\s*\)/,
  );
  assert.match(dashboard, /editSession=\{settingsEditSession\}/);
  assert.match(dashboard, /onEditSessionChange=\{updateSettingsEditSession\}/);
  assert.match(center, /session=\{session\}\s+onSessionChange=\{setSession\}/);
  // Recarregar com rascunho pergunta antes de perder.
  assert.match(
    dashboard,
    /addEventListener\("beforeunload", warnBeforeUnload\)/,
  );
  assert.match(dashboard, /if \(!hasSettingsDraft\) return;/);
  // E a aba com rascunho e marcada na navegacao.
  assert.match(center, /dirtyGroups\.has\(panel\) && \(/);
  assert.match(center, /className="set-nav-dot"/);
});

test("dirty compara contra o baseline, e o conflito com outro gerente e dito", () => {
  assert.match(
    center,
    /changedSettingKeys\(session\.draft, session\.baseline\)/,
  );
  assert.match(
    center,
    /settingKeysChangedElsewhere\(session\.draft, session\.baseline, settings\)/,
  );
  assert.match(
    center,
    /t\("settings\.conflict", \{ count: changedElsewhere\.length \}\)/,
  );
  assert.doesNotMatch(center, /draft\[k\] !== settings\[k\]/);
});

test("salvar invalida a regionalizacao, que e o que formata dinheiro e idioma em toda tela", () => {
  assert.match(
    center,
    /invalidateQueries\(\{\s*queryKey: \["branch-regionalization"\],?\s*\}\)/,
  );
  // E o evento de outro aparelho tambem chega la.
  assert.match(
    router,
    /\["branch-settings", "settings", "branch-regionalization"\]/,
  );
});

test("trocar a moeda avisa na linha e confirma antes de salvar, dizendo que nada e convertido", () => {
  assert.match(config, /confirm\?: "currency";/);
  assert.match(
    config,
    /field\("currency", \{[\s\S]*?warningKey: `\$\{WARNINGS\}\.currency`,\s*confirm: "currency",/,
  );
  assert.match(center, /fieldByKey\.get\(key\)\?\.confirm === "currency"/);
  assert.match(center, /setConfirming\("currency"\)/);
  assert.match(center, /t\("settings\.currencyConfirm\.noConversion"\)/);
  // A confirmacao e o unico caminho ate o mutate quando ha moeda no lote.
  const requestSave = center.slice(
    center.indexOf("function requestSave()"),
    center.indexOf("function setField("),
  );
  assert.match(
    requestSave,
    /if \(needsConfirm\) \{\s*setConfirming\("currency"\);\s*return;\s*\}/,
  );
});

test("as regras cruzadas do servidor e o numero fora do limite travam o Salvar antes do PATCH", () => {
  assert.match(center, /settingsRuleViolations\(merged\)/);
  assert.match(center, /numberFieldProblem\(draft\[key\], field\)/);
  assert.match(
    center,
    /const blocked = violations\.length > 0 \|\| fieldProblems\.size > 0;/,
  );
  assert.match(
    center,
    /disabled=\{\s*savePending \|\| !settingsAuthorityKnown \|\| blocked\s*\}/,
  );
  assert.match(
    center,
    /if \(savePending \|\| !settingsAuthorityKnown \|\| blocked \|\| !dirty\) return;/,
  );
  assert.match(center, /className="set-rules" role="alert"/);
  // Campo apagado e null, nunca 0.
  assert.match(center, /const parsed = raw === "" \? null : Number\(raw\);/);
  assert.doesNotMatch(center, /value=\{Number\(value \?\? 0\)\}/);
  // O throw inalcancavel do mutationFn saiu.
  assert.doesNotMatch(center, /throw new Error\(t\("settings\.loadError"\)\)/);
});

test("descartar confirma, o aplicado some sozinho, grupo desconhecido tem frase propria, so-leitura e explicado", () => {
  assert.match(center, /onClick=\{\(\) => setConfirming\("discard"\)\}/);
  assert.match(center, /confirming === "discard" && \(\s*<ConfirmDialog/);
  assert.match(center, /const APPLIED_NOTICE_MS = 6_000;/);
  assert.match(
    center,
    /window\.setTimeout\(\(\) => setSaved\(false\), APPLIED_NOTICE_MS\)/,
  );
  assert.match(center, /t\("settings\.unknownGroup"\)/);
  assert.match(
    center,
    /\{!canManage && \(\s*<p className="set-readonly" role="note">/,
  );
});

test("descricao e aviso Sensivel sao lidos pelo leitor de tela, e o campo invalido e marcado", () => {
  assert.match(center, /const describedBy = \[\s*descriptionId,/);
  assert.match(center, /<span id=\{descriptionId\}>/);
  assert.match(center, /<em className="set-warn" id=\{warningId\}>/);
  for (const control of [
    "<button",
    "<select",
    'type="number"',
    'type="text"',
  ]) {
    const at = center.indexOf(control, center.indexOf("function SettingRow("));
    assert.notEqual(at, -1, `${control} nao encontrado em SettingRow`);
    assert.ok(
      center
        .slice(at - 200, at + 700)
        .includes("aria-describedby={describedBy}"),
      `${control} sem aria-describedby`,
    );
  }
  assert.match(center, /aria-invalid=\{invalid \|\| undefined\}/);
  // O title duplicado saiu: o aviso agora e texto ligado ao controle.
  assert.doesNotMatch(center, /title=\{t\(field\.warningKey\)\}/);
});

test("toda aba vai para a URL e volta dela, e o cargo so de delivery encontra a aba Geral", () => {
  assert.match(
    center,
    /panel === "general"\s*\? dashboardSectionPath\("settings"\)\s*: dashboardSettingsPath\(panel\)/,
  );
  assert.match(
    center,
    /route\.entity\?\.type === "settings"\s*\? route\.entity\.id\s*: fallback/,
  );
  assert.doesNotMatch(center, /canManage &&\s*route\?\.section === "settings"/);
  assert.match(
    center,
    /const canReachDelivery = canViewDelivery \|\| canManageDelivery;/,
  );
  assert.match(center, /active === "general" && canReachDelivery && \(/);
});

test("o painel de impressoras fica fora da consulta das configuracoes, como o comentario promete", () => {
  const panelStart = center.indexOf("function SettingsPanel(");
  const panelEnd = center.indexOf("function SettingRow(");
  const panel = center.slice(panelStart, panelEnd);
  assert.doesNotMatch(panel, /<PrinterRoutesPanel/);
  assert.match(
    center,
    /active === "print" && canView && <PrinterRoutesPanel \/>/,
  );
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

test("na aba Loja publica a navegacao de Configuracoes vira a migalha, com os MESMOS botoes", () => {
  // SPEC §12.4 (decisao do dono): a aba nao gasta uma coluna com as 19
  // secoes; a migalha "Configuracoes › Loja publica" do trilho da aba abre os
  // mesmos botoes (com o ponto de rascunho de cada secao e a troca de URL).
  assert.match(
    center,
    /const storefrontOpen = active === "storefront" && canManageStorefront;/,
  );
  assert.match(
    center,
    /\{storefrontOpen \? null : \(\s*<SettingsSectionNavigation[\s\S]*?\{sectionButtons\}/,
  );
  assert.match(
    center,
    /<StorefrontPanel\s+token=\{token\}\s+canManage=\{canManageStorefront\}\s+settingsNav=\{sectionButtons\}\s*\/>/,
  );
  // Os botoes continuam saindo de `navButton` (dirty dot, aria-current).
  assert.match(center, /const sectionButtons = \(\s*<>\s*\{navButton\(/);
});
