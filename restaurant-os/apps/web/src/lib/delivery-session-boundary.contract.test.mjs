import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

// Interpret the actual route key as static syntax, without executing source.
// The mounted draft tests separately prove clear() cancels deferred gestures.
const dashboard = readFileSync(
  new URL("../pages/OperationalDashboard.tsx", import.meta.url),
  "utf8",
);
const route = dashboard.slice(dashboard.indexOf("<RoutesDeliveries"));
const expression = route.match(/key=\{(`[^`]+`)\}/)?.[1];
assert.ok(expression, "delivery must expose its React reconciliation boundary");
function readKey(source, state) {
  const file = ts.createSourceFile(
    "route-key.ts",
    `const key = ${source};`,
    ts.ScriptTarget.Latest,
    true,
  );
  assert.equal(file.parseDiagnostics.length, 0, "route key must parse");
  assert.equal(file.statements.length, 1, "only the key expression is allowed");
  const declaration = file.statements[0].declarationList?.declarations;
  assert.equal(declaration?.length, 1);
  const read = (node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      return node.text;
    if (ts.isIdentifier(node)) {
      assert.ok(
        Object.hasOwn(state, node.text),
        `unknown key input ${node.text}`,
      );
      return state[node.text];
    }
    if (ts.isPropertyAccessExpression(node)) {
      const object = read(node.expression);
      if (object == null && node.questionDotToken) return undefined;
      assert.ok(object != null, "required key input is absent");
      const property = Object.getOwnPropertyDescriptor(object, node.name.text);
      assert.ok(
        property && Object.hasOwn(property, "value"),
        "only own data properties are allowed",
      );
      return property.value;
    }
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
    ) {
      return read(node.left) ?? read(node.right);
    }
    if (ts.isTemplateExpression(node)) {
      return (
        node.head.text +
        node.templateSpans
          .map((span) => {
            const value = read(span.expression);
            assert.ok(
              ["string", "number", "boolean"].includes(typeof value),
              "key interpolation must be primitive",
            );
            return String(value) + span.literal.text;
          })
          .join("")
      );
    }
    throw new Error(`Unsupported key syntax: ${ts.SyntaxKind[node.kind]}`);
  };
  return read(declaration[0].initializer);
}
const base = {
  user: { id: "operator-a", tenantId: "tenant-a", branchId: "branch-a" },
  sessionVersion: 1,
  authorizationIdentity: 1,
  authorizationRevision: 1,
  token: "cookie",
};
const key = (state) => readKey(expression, state);

test("the key reader refuses executable expressions and inherited access", () => {
  assert.throws(
    () =>
      readKey("danger()", { danger: () => assert.fail("must not execute") }),
    /Unsupported key syntax/,
  );
  assert.throws(() => readKey("user.constructor", base), /own data properties/);
  assert.throws(
    () => readKey("user.tenantId; sideEffect()", base),
    /only the key expression/,
  );
});

test("delivery drafts stay mounted on an unchanged authorization refresh", () => {
  assert.equal(
    key({ ...base, user: { ...base.user }, authorizationRevision: 40 }),
    key(base),
  );
});

test("same-branch cookie sessions cannot inherit another session or authorization draft", () => {
  for (const patch of [
    { sessionVersion: 2 },
    { authorizationIdentity: 2 },
    { user: { ...base.user, tenantId: "tenant-b" } },
    { user: { ...base.user, branchId: "branch-b" } },
  ])
    assert.notEqual(key({ ...base, ...patch }), key(base));
  assert.match(
    dashboard,
    /\{[^}]*sessionVersion[^}]*authorizationIdentity[^}]*\}\s*=\s*useAuth\(\)/,
  );
});
