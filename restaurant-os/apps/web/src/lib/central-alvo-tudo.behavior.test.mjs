import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, mount } from "./test-support/component-harness.mjs";
import { KEEP_ALIVE_SECTIONS } from "./section-keep-alive.js";

/**
 * O ALVO DA CENTRAL VALE POR UMA VISITA A TELA DE TUDO (R2-1, 16/11/2026).
 *
 * O toque em "Confirmar o pronto na Tela de Tudo" na Central abre a folha do
 * pedido uma vez. A Tela de Tudo nao fica guardada entre visitas
 * (KEEP_ALIVE_SECTIONS) e remonta a cada volta; o `focusedRef` dela nasce
 * vazio e abre a folha de quem vier em `focusOrderId`. Se o painel continua
 * passando o alvo velho, a folha reabre (e a aba do celular pula) a cada ida e
 * volta pelo trilho, enquanto o pedido estiver no quadro.
 *
 * O teste roda o CODIGO DO PAINEL, nao uma copia: tira de
 * `pages/OperationalDashboard.tsx` (arvore do TypeScript) o
 * `openOperationalTarget`, todo efeito que escreve `operationTarget` e a
 * expressao do `focusOrderId` da `<TudoSection>`, e monta com eles um painel
 * minimo, com React de verdade. A navegacao chega numa transicao separada,
 * DEPOIS do alvo, como no `navigateDashboard`.
 */

const require = createRequire(import.meta.url);
const ts = require("typescript");

const source = readFileSync(
  new URL("../pages/OperationalDashboard.tsx", import.meta.url),
  "utf8",
);
const tree = ts.createSourceFile(
  "OperationalDashboard.tsx",
  source,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX,
);
const effects = [];
let focusExpression = null;
let openSource = null;
(function walk(node) {
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    /^use(Layout)?Effect$/.test(node.expression.text) &&
    node.getText(tree).includes("setOperationTarget")
  ) {
    effects.push(node.getText(tree));
  }
  if (
    ts.isJsxAttribute(node) &&
    node.name.getText(tree) === "focusOrderId" &&
    ts.isJsxSelfClosingElement(node.parent.parent) &&
    node.parent.parent.tagName.getText(tree) === "TudoSection"
  ) {
    focusExpression = node.initializer.expression.getText(tree);
  }
  if (ts.isFunctionDeclaration(node) && node.name?.text === "openOperationalTarget") {
    openSource = node.getText(tree);
  }
  ts.forEachChild(node, walk);
})(tree);

const js = (code) =>
  ts.transpileModule(code, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;

const runTargetEffects = new Function(
  "useEffect",
  "useLayoutEffect",
  "activeSection",
  "operationTarget",
  "setOperationTarget",
  effects.map(js).join("\n"),
);
const focusOf = focusExpression
  ? new Function("operationTarget", `return (${focusExpression});`)
  : null;
const makeOpen = openSource
  ? new Function(
      "deps",
      "const { canOpenOperationalTarget, setOperationTarget, setFocusedAlertId, " +
        "setSelectedTableId, setTableServiceOpen, navigateDashboard, setActiveSection } = deps;\n" +
        `${js(openSource)}\nreturn openOperationalTarget;`,
    )
  : null;

/** Uma entrada por montagem da Tela de Tudo: os pedidos que ela recebeu em foco. */
const visits = [];
function TudoProbe({ focusOrderId }) {
  const visit = React.useRef(null);
  if (visit.current === null) {
    visit.current = [];
    visits.push(visit.current);
  }
  React.useEffect(() => {
    if (focusOrderId && !visit.current.includes(focusOrderId)) visit.current.push(focusOrderId);
  }, [focusOrderId]);
  return null;
}

const panel = {};
function Dashboard() {
  const [activeSection, setSection] = React.useState("alerts");
  const [operationTarget, setOperationTarget] = React.useState(null);
  runTargetEffects(
    React.useEffect,
    React.useLayoutEffect,
    activeSection,
    operationTarget,
    setOperationTarget,
  );
  const later = (section) => {
    panel.pending = section;
  };
  panel.open = makeOpen({
    canOpenOperationalTarget: () => true,
    setOperationTarget,
    setFocusedAlertId: () => {},
    setSelectedTableId: () => {},
    setTableServiceOpen: () => {},
    navigateDashboard: later,
    setActiveSection: later,
  });
  panel.go = (section) => React.startTransition(() => setSection(section));
  panel.target = operationTarget;
  panel.section = activeSection;
  // Como no `renderSection`: a Tela de Tudo so existe enquanto e a secao ativa.
  return activeSection === "tudo"
    ? React.createElement(TudoProbe, { focusOrderId: focusOf(operationTarget) })
    : null;
}

async function central(target) {
  await act(async () => panel.open(target));
  assert.ok(panel.target === target, "o alvo se perdeu antes de a tela chegar");
  const section = panel.pending;
  panel.pending = null;
  await act(async () => panel.go(section));
  assert.equal(panel.section, target.section);
}

async function rail(section) {
  await act(async () => panel.go(section));
  assert.equal(panel.section, section);
}

const pedido = (id) => ({ section: "tudo", entity: "order", entityId: id, label: "" });

test("R2-1: a Tela de Tudo remonta a cada visita (premissa do defeito)", () => {
  assert.ok(!KEEP_ALIVE_SECTIONS.includes("tudo"), "a Tela de Tudo passou a ficar guardada: rever este teste");
  assert.ok(openSource, "openOperationalTarget sumiu de OperationalDashboard.tsx");
  assert.ok(focusExpression, "a <TudoSection> do painel nao recebe mais focusOrderId");
});

test("R2-1: o toque na Central abre a folha uma vez; a volta pelo trilho nao reabre", async () => {
  visits.length = 0;
  const view = await mount(Dashboard);
  await central(pedido("X"));
  assert.equal(visits.length, 1);
  assert.deepEqual(visits[0], ["X"], "a Central nao levou o pedido em foco");

  await rail("orders");
  await rail("tudo");
  assert.equal(visits.length, 2);
  assert.deepEqual(visits[1], [], "a folha do pedido da Central reabriu na volta pelo trilho");

  await rail("floor");
  await rail("tudo");
  assert.equal(visits.length, 3);
  assert.deepEqual(visits[2], [], "a folha reabriu na segunda volta");

  // Um toque novo na Central e outra abertura (uma por toque).
  await rail("alerts");
  await central(pedido("X"));
  assert.equal(visits.length, 4);
  assert.deepEqual(visits[3], ["X"], "o toque novo na Central nao abriu a folha");
  await view.unmount();
});

test("R2-1: o alvo de outra secao (Contas) segue intacto; o da Tela de Tudo nao vaza para ela", async () => {
  visits.length = 0;
  const view = await mount(Dashboard);
  await central(pedido("X"));
  await central({ section: "billing", entity: "bill", entityId: "B", label: "" });
  assert.equal(panel.target?.entityId, "B", "o alvo de Contas se perdeu na chegada");
  await rail("tudo");
  assert.deepEqual(visits.at(-1), [], "a Tela de Tudo abriu um foco depois de a Central ir para Contas");
  await view.unmount();
});
