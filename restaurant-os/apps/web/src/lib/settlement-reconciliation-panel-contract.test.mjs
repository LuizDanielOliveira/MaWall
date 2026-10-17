import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * O que sobrou do contrato do painel da conciliacao D+1 (auditoria de testes,
 * item 12, fase 2, continuacao): a FOLHA (so tokens, na lista do contrato de
 * design) e a ESTRUTURA DO BUNDLE (o painel entra na aba Recebimento por
 * import() proprio, dentro de .set-money-panels) — nada disso tem forma de
 * executar num teste de componente.
 *
 * O resto virou execucao: `settlement-reconciliation-panel.behavior` (o
 * `api.ts` real nas quatro rotas; o painel real le o arquivo sem normalizar,
 * manda o SHA-256 do texto exato, segura o botao sem arquivo/motivo/segundo
 * fator, mostra o recibo e a tabela por dia pelo formatador da filial, diz o
 * NUMERO da linha recusada e resolve nos dois idiomas so com a parte
 * settings). O servidor fica em `payment-settlement.controller.spec`,
 * `route-authority-inventory.spec`, `mercadopago-released-money.parser.spec`
 * e `payment-settlement.service.spec`.
 */
const read = (rel) =>
  readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const css = read("../components/settings/settlement-reconciliation-panel.css");
const center = read("../components/settings/SettingsCenter.tsx");
const panels = read("../components/settings/sections/SpecialPanels.tsx");
const registry = read("../components/settings/sections/section-model.ts");
const designContract = read(
  "../../../../scripts/check-web-design-contract.mjs",
);

test("a folha usa so tokens: sem hex literal e sem gradiente; e esta na lista fixa do contrato de design", () => {
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(css, /gradient\(/);
  assert.match(css, /var\(--ros-brand-action\)/);
  assert.match(css, /var\(--ros-on-brand\)/);
  assert.match(
    designContract,
    /"apps\/web\/src\/components\/settings\/settlement-reconciliation-panel\.css"/,
  );
});

test("Recebimento monta conciliacao na sua tarefa por import() proprio e preserva autorizacao e fallback", () => {
  assert.match(
    panels,
    /const Reconciliation = retryableLazyComponent\(\(\) =>\s*import\("\.\.\/SettlementReconciliationPanel"\)/,
  );
  assert.doesNotMatch(center, /^import .*SettlementReconciliationPanel/m);
  assert.doesNotMatch(panels, /^import .*SettlementReconciliationPanel/m);
  assert.match(
    panels,
    /<SpecialPanelFrame task="reconciliation">\s*<Reconciliation token=\{token\} canManage=\{canManage\}/,
  );
  assert.match(
    panels,
    /<Suspense\s+fallback=\{\s*<p className="ssec-loading" role="status">/,
  );
  assert.match(registry, /"payment-account": \[[\s\S]*?id: "reconciliation"/);
});
