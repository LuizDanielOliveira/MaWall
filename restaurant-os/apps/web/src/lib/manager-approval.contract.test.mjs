import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * A CAIXA DO GERENTE E UMA SO (11/11/2026): os Ajustes do novo pedido e a
 * tela da Conta usam o mesmo componente, o mesmo mapa de codigos e o mesmo
 * texto; na Conta ela chega sob demanda (codigo e texto), fora da rota.
 */
// Arvore CRLF (checkout do Windows com `* text=auto`): o texto e lido em LF.
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const box = read("../components/manager-approval/ManagerApprovalBox.tsx");
const css = read("../components/manager-approval/manager-approval.css");
const ajustes = read("../features/novo-pedido/ui/Ajustes.tsx");
const refusal = read("../features/novo-pedido/model/refusal.ts");
const conta = read("../components/billing/BillDiscountForm.tsx");
const modal = read("../features/novo-pedido/NovoPedidoModal.tsx");
const ptBR = read("../i18n/locales/parts/pt-BR.managerApproval.ts");
const enUS = read("../i18n/locales/parts/en-US.managerApproval.ts");

test("um componente, um mapa: nenhum dos dois lados tem caixa ou mapa proprio", () => {
  assert.match(ajustes, /import \{ ManagerApprovalBox \} from "..\/..\/..\/components\/manager-approval\/ManagerApprovalBox"/);
  assert.doesNotMatch(ajustes, /const MGR_CODES|function approvalError|role="radiogroup"/);
  assert.match(refusal, /from "..\/..\/..\/components\/manager-approval\/approval-codes"/);
  assert.doesNotMatch(refusal, /const ADJUST_CODES/);
  assert.match(conta, /adjustRefusalOf, *\n? *APPROVAL_ACTION,/);
  assert.doesNotMatch(conta, /MFA_FACTOR_INVALID|APPROVER_MFA_REQUIRED/);
});

test("na Conta a caixa e o texto dela chegam sob demanda (fora da rota e da entrada)", () => {
  assert.doesNotMatch(conta, /^import \{[^}]*\bManagerApprovalBox\b[^}]*\} from/m);
  assert.match(conta, /import\("..\/manager-approval\/ManagerApprovalBox"\), ensureManagerApprovalLocale\(\)/);
  assert.match(modal, /import\(".\/ui\/Ajustes"\), ensureManagerApprovalLocale\(\)/);
});

test("o gerente le o que aprova antes do codigo; sem ninguem com o app, onde cadastrar", () => {
  assert.match(box, /<p className="mab-what">\s*\{what\}/);
  assert.match(box, /managerApproval\.noneFound/);
  assert.match(box, /managerApproval\.noneWhere/);
  assert.match(ptBR, /Configurações › Minha segurança/);
});

test("folha da caixa: so tokens, 44 px, movimento reduzido e o modo leve", () => {
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|gradient\(/);
  for (const selector of [".mab-chip", ".mab-btn"]) {
    const at = css.indexOf(`${selector} {`);
    assert.match(css.slice(at, css.indexOf("}", at)), /min-height: 44px/, selector);
  }
  assert.match(css, /\.mab-code \{[^}]*height: 44px/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.mab \{\s*animation-name: mab-fade/);
  assert.match(css, /html\[data-ros-power="lite"\] \.mab \{/);
  for (const [, size] of css.matchAll(/font-size: ([^;]+);/g)) assert.match(size, /var\(--ros-text-(xs|sm|md)\)/);
});

test("os dois idiomas com as mesmas chaves e mensagens curtas", () => {
  const keys = (source) => [...source.matchAll(/^ {4}([a-zA-Z]+):/gm)].map((match) => match[1]);
  assert.deepEqual(keys(enUS), keys(ptBR));
  for (const source of [ptBR, enUS]) {
    for (const [, text] of source.matchAll(/:\s*"([^"]+)"/g)) assert.ok(text.length <= 110, text);
  }
});
