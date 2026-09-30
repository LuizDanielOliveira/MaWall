import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import ts from "typescript";
import { fileURLToPath } from "node:url";

import ptBRConfig from "../i18n/locales/parts/pt-BR.sinapseConfig.ts";
import enUSConfig from "../i18n/locales/parts/en-US.sinapseConfig.ts";
import ptBROutcome from "../i18n/locales/parts/pt-BR.sinapseOutcome.ts";
import enUSOutcome from "../i18n/locales/parts/en-US.sinapseOutcome.ts";

/*
 * OS RESULTADOS DA SINAPSE SO EXISTEM NO TOQUE (Entregas V3 8.8).
 *
 * A rota de Configuracoes tem teto de 400 KiB, e o painel da Sinapse ja e um
 * chunk sob demanda. A secao Resultados (componente, parte pura e texto)
 * chega por `import()` quando a pessoa toca "Ver os resultados": nem a rota
 * nem o painel a carregam. Estas provas leem o CODIGO; o gate de orcamento
 * repete a pergunta sobre os chunks construidos (`LAZY_ONLY_BY_SECTION`).
 *
 * E a copia e honesta: numeros contados ("N de M"), erro em minutos com
 * sinal, nenhuma economia nem causa.
 */
const SRC = fileURLToPath(new URL("../", import.meta.url));
const SETTINGS = join(SRC, "components", "settings");
const read = (file) => readFileSync(file, "utf8");
const relSrc = (file) => `src/${relative(SRC, file).split(sep).join("/")}`;

const ON_TAP = [
  join(SETTINGS, "SinapseOutcomeSection.tsx"),
  join(SETTINGS, "sinapse-outcome.ts"),
  join(SRC, "i18n", "locales", "parts", "pt-BR.sinapseOutcome.ts"),
  join(SRC, "i18n", "locales", "parts", "en-US.sinapseOutcome.ts"),
];

function resolveModule(from, specifier) {
  const base = resolve(dirname(from), specifier);
  return (
    [
      base,
      `${base}.ts`,
      `${base}.tsx`,
      `${base}.js`,
      `${base}.mjs`,
      join(base, "index.ts"),
      join(base, "index.tsx"),
    ].find(
      (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
    ) ?? null
  );
}

function staticImports(file) {
  const found = [];
  for (const match of read(file).matchAll(
    /^\s*(import|export)\s+(type\s+)?(?:[^;]*?\s+from\s+)?["'](\.{1,2}\/[^"']+)["'];/gm,
  )) {
    if (match[2]) continue;
    if (match[1] === "export" && !/\bfrom\b/.test(match[0])) continue;
    const target = resolveModule(file, match[3]);
    if (target) found.push(target);
  }
  return found;
}

function staticClosure(entry) {
  const reached = new Set();
  const pending = [entry];
  while (pending.length > 0) {
    const file = pending.pop();
    if (reached.has(file)) continue;
    reached.add(file);
    if (/\.(tsx?|jsx?|mjs)$/.test(file)) pending.push(...staticImports(file));
  }
  return reached;
}

const sourceFiles = () =>
  readdirSync(SRC, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(tsx?|jsx?)$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name));

function keyPaths(node, prefix = "") {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.keys(node).flatMap((key) =>
    keyPaths(node[key], prefix ? `${prefix}.${key}` : key),
  );
}

test("nem Configuracoes nem o painel da Sinapse alcancam os resultados estaticamente", () => {
  const route = staticClosure(join(SETTINGS, "SettingsCenter.tsx"));
  const panel = staticClosure(join(SETTINGS, "SinapseArrivalPanel.tsx"));
  assert.ok(panel.has(join(SETTINGS, "SinapseQualitySection.tsx")));
  assert.ok(panel.has(join(SRC, "i18n", "index.ts")));
  for (const file of ON_TAP) {
    assert.ok(existsSync(file), `${relSrc(file)} sumiu`);
    assert.equal(
      route.has(file),
      false,
      `${relSrc(file)} no fecho de Configuracoes`,
    );
    assert.equal(panel.has(file), false, `${relSrc(file)} no fecho do painel`);
  }
  const offenders = sourceFiles()
    .filter((file) => !ON_TAP.includes(file))
    .filter((file) =>
      staticImports(file).some((target) => ON_TAP.includes(target)),
    )
    .map(relSrc);
  assert.deepEqual(offenders, []);
});

test("o painel busca a secao por import(), com a parte `sinapseOutcome`, num lugar so: o toque", () => {
  const panel = read(join(SETTINGS, "SinapseArrivalPanel.tsx"));
  assert.match(
    panel,
    /const loadOutcomeSection = withLocalePart\("sinapseOutcome", \(\) =>\s*import\("\.\/SinapseOutcomeSection"\)\.then\(/,
  );
  assert.equal([...panel.matchAll(/loadOutcomeSection\(\)/g)].length, 1);
  const open = panel.slice(
    panel.indexOf("const open = () => {"),
    panel.indexOf("return (", panel.indexOf("const open = () => {")),
  );
  assert.match(open, /loadOutcomeSection\(\)\.then\(/);
  assert.match(panel, /onClick=\{open\}/);
  // O resumo so e pedido pela secao: o painel nao conhece a rota.
  assert.equal(panel.includes("outcomes/summary"), false);
});

test("a parte `sinapseOutcome` existe nos dois idiomas, registrada, so com os resultados e sem repetir a do painel", () => {
  const index = read(join(SRC, "i18n", "index.ts"));
  assert.match(index, /^ {2}"sinapseOutcome",$/m);
  for (const locale of ["pt-BR", "en-US"]) {
    assert.ok(
      index.includes(
        `sinapseOutcome: () => import("./locales/parts/${locale}.sinapseOutcome")`,
      ),
      `loader ${locale}.sinapseOutcome nao registrado`,
    );
  }
  for (const [locale, part, configPart] of [
    ["pt-BR", ptBROutcome, ptBRConfig],
    ["en-US", enUSOutcome, enUSConfig],
  ]) {
    assert.deepEqual(Object.keys(part), ["settings"], locale);
    assert.deepEqual(Object.keys(part.settings), ["sinapseOutcome"], locale);
    const configKeys = new Set(keyPaths(configPart));
    for (const key of keyPaths(part)) {
      assert.equal(
        configKeys.has(key),
        false,
        `${locale}: ${key} em duas partes`,
      );
    }
    // O cabecalho e o botao ficam no painel (parte `sinapseConfig`).
    for (const key of ["title", "intro", "show", "loadError"]) {
      assert.equal(
        typeof configPart.settings.sinapseArrival.outcomes[key],
        "string",
        `${locale}: outcomes.${key}`,
      );
    }
  }
  assert.deepEqual(keyPaths(enUSOutcome).sort(), keyPaths(ptBROutcome).sort());
});

test("so a secao (e a parte pura dela) le `settings.sinapseOutcome`", () => {
  const readers = sourceFiles()
    .filter((file) => !file.startsWith(join(SRC, "i18n") + sep))
    .filter((file) => /["'`]settings\.sinapseOutcome\./.test(read(file)))
    .map(relSrc)
    .sort();
  assert.deepEqual(readers, [
    "src/components/settings/SinapseOutcomeSection.tsx",
    "src/components/settings/sinapse-outcome.ts",
  ]);
});

test("a copia e honesta: contado, nunca percentual; sem economia nem causa; a entrega usa a hora relatada na porta", () => {
  for (const part of [ptBROutcome, enUSOutcome]) {
    for (const key of keyPaths(part)) {
      const value = key.split(".").reduce((node, name) => node[name], part);
      assert.equal(String(value).includes("%"), false, key);
    }
  }
  const pt = ptBROutcome.settings.sinapseOutcome;
  assert.match(pt.p80, /\{\{covered\}\} de \{\{total\}\}/);
  assert.match(pt.disclaimer, /Não mede economia nem diz o que causou o quê/);
  assert.match(pt.stops.delivered, /hora relatada na porta: \{\{count\}\}/);
  assert.match(enUSOutcome.settings.sinapseOutcome.stops.delivered, /time reported at the door: \{\{count\}\}/);
  assert.match(pt.stops.unknown, /sem hora da porta/);
  assert.match(pt.band, /min · .* min/);
});

test("o gate de orcamento repete a pergunta sobre os chunks construidos", () => {
  const gate = read(
    fileURLToPath(
      new URL(
        "../../../../scripts/check-web-bundle-budget.mjs",
        import.meta.url,
      ),
    ),
  );
  const source = ts.createSourceFile(
    "check-web-bundle-budget.mjs",
    gate,
    ts.ScriptTarget.Latest,
    true,
  );
  const declaration = source.statements
    .filter(ts.isVariableStatement)
    .flatMap((node) => [...node.declarationList.declarations])
    .find(
      (node) =>
        ts.isIdentifier(node.name) && node.name.text === "LAZY_ONLY_BY_SECTION",
    );
  const initializer = declaration?.initializer;
  assert.ok(
    initializer && ts.isCallExpression(initializer),
    "registry lazy ausente",
  );
  assert.equal(initializer.expression.getText(source), "Object.freeze");
  const registry = initializer.arguments[0];
  assert.ok(ts.isObjectLiteralExpression(registry));
  const settings = registry.properties.find(
    (node) =>
      ts.isPropertyAssignment(node) && node.name.getText(source) === "settings",
  );
  assert.ok(settings && ts.isArrayLiteralExpression(settings.initializer));
  const prefixes = settings.initializer.elements.map((node) => {
    assert.ok(
      ts.isStringLiteral(node),
      "prefixo lazy deve ser literal verificavel",
    );
    return node.text;
  });
  assert.equal(
    new Set(prefixes).size,
    prefixes.length,
    "prefixos lazy duplicados",
  );
  for (const prefix of [
    "SinapseOutcomeSection-",
    "pt-BR.sinapseOutcome-",
    "StorefrontPanel-",
    "pt-BR.storefrontV5-",
    "en-US.storefrontV5-",
  ]) {
    assert.ok(
      prefixes.includes(prefix),
      `gate nao protege chunk lazy ${prefix}`,
    );
  }
});
