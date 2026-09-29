import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import ts from "typescript";
const moduleValue = (text) => {
  const source = ts.createSourceFile(
    "locale.ts",
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  assert.equal(source.parseDiagnostics.length, 0, "Locale source must parse");
  const constants = new Map();
  let defaultValue;
  const read = (node) => {
    if (ts.isAsExpression(node) || ts.isParenthesizedExpression(node))
      return read(node.expression);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      return node.text;
    assert.ok(
      ts.isObjectLiteralExpression(node),
      `Unsupported locale syntax: ${ts.SyntaxKind[node.kind]}`,
    );
    const value = Object.create(null);
    for (const property of node.properties) {
      assert.ok(
        ts.isPropertyAssignment(property),
        "Only static data properties are allowed",
      );
      assert.ok(
        ts.isIdentifier(property.name) || ts.isStringLiteral(property.name),
        "Only static property names are allowed",
      );
      const name = property.name.text;
      assert.ok(
        !Object.hasOwn(value, name),
        `Duplicate locale property ${name}`,
      );
      value[name] = read(property.initializer);
    }
    return value;
  };
  for (const statement of source.statements) {
    if (
      ts.isTypeAliasDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement)
    )
      continue;
    if (ts.isVariableStatement(statement)) {
      assert.ok(
        statement.declarationList.flags & ts.NodeFlags.Const,
        "Only constants are allowed",
      );
      for (const declaration of statement.declarationList.declarations) {
        assert.ok(
          ts.isIdentifier(declaration.name) && declaration.initializer,
          "Only initialized named constants are allowed",
        );
        assert.ok(!constants.has(declaration.name.text), "Duplicate constant");
        constants.set(declaration.name.text, read(declaration.initializer));
      }
      continue;
    }
    assert.ok(
      ts.isExportAssignment(statement) && !statement.isExportEquals,
      "Only a default export is allowed",
    );
    assert.equal(defaultValue, undefined, "Duplicate default export");
    const expression = statement.expression;
    if (ts.isIdentifier(expression)) {
      assert.ok(
        constants.has(expression.text),
        "Default export must name a known static constant",
      );
      defaultValue = constants.get(expression.text);
    } else defaultValue = read(expression);
  }
  assert.ok(
    defaultValue && typeof defaultValue === "object",
    "Static locale default export is required",
  );
  return defaultValue;
};
// Fail closed on executable source, spread, accessors, computed and duplicate keys.
for (const invalid of [
  "export default { value: readSecret() };",
  "export default { ...source };",
  'export default { get value() { return "x"; } };',
  'export default { ["value"]: "x" };',
  'export default { value: "x", value: "y" };',
  'export default { value: "x" }; sideEffect();',
])
  assert.throws(() => moduleValue(invalid));
const flatten = (node, prefix = "", out = {}) => {
  for (const [k, v] of Object.entries(node)) {
    const key = prefix ? prefix + "." + k : k;
    if (v && typeof v === "object") flatten(v, key, out);
    else out[key] = v;
  }
  return out;
};
const results = [];
for (const locale of ["pt-BR", "en-US"]) {
  const old = {},
    current = {};
  for (const part of ["delivery", "deliveryOnDemand"]) {
    const path = `apps/web/src/i18n/locales/parts/${locale}.${part}.ts`;
    Object.assign(
      old,
      flatten(
        moduleValue(
          execFileSync("git", ["show", `HEAD:restaurant-os/${path}`], {
            encoding: "utf8",
          }),
        ),
      ),
    );
    const next = flatten(moduleValue(readFileSync(path, "utf8")));
    for (const key of Object.keys(next))
      assert.ok(!(key in current), `Duplicate ${locale} ${key}`);
    Object.assign(current, next);
  }
  assert.deepEqual(current, old);
  results.push({
    locale,
    leaves: Object.keys(old).length,
    allValuesPreserved: true,
    noDuplicateLeaves: true,
  });
}
// This security repair is a new verification, never a replacement for the historical result.
writeFileSync(
  "docs/reviews/entregas-v4-2026-09-29/evidencias/testes/security-final/courier-catalog-move-static-recheck.json",
  JSON.stringify(
    {
      sourceHead: execFileSync("git", ["rev-parse", "HEAD"], {
        encoding: "utf8",
      }).trim(),
      method:
        "TypeScript AST; static objects and strings only; six rejection controls",
      results,
    },
    null,
    2,
  ) + "\n",
);
console.log(results);
