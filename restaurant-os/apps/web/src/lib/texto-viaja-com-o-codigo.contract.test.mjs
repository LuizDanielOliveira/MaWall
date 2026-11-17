import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import ptBRCore from "../i18n/locales/pt-BR.ts";
import enUSCore from "../i18n/locales/en-US.ts";
import ptBRPrivacy from "../i18n/locales/parts/pt-BR.privacy.ts";
import enUSPrivacy from "../i18n/locales/parts/en-US.privacy.ts";
import ptBRSell from "../i18n/locales/parts/pt-BR.sell.ts";
import enUSSell from "../i18n/locales/parts/en-US.sell.ts";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * TEXTO QUE SAIU DO NUCLEO E VIAJA COM O CODIGO QUE O DESENHA (16/11/2026).
 *
 * O nucleo do catalogo desce em TODA rota do painel, e `/app/delivery` e
 * `/app/settings` estavam a menos de 50 B do teto de 400 KiB de script por
 * rota (`scripts/check-web-bundle-budget.mjs`). Dois namespaces do nucleo so
 * eram lidos atras de fronteiras lazy:
 *
 *  - `privacy` (os direitos do titular de quem trabalha aqui): tres modulos de
 *    `components/privacy/`, que chegam por `import()` no shell do painel e no
 *    do garcom ("Meus dados"), com o `AdminCenter` (outro `import()`) e na
 *    ficha do entregador (`import()` no modal do entregador). Por cruzar tres
 *    fronteiras ele nao cabia numa parte de rota, e por isso morava no nucleo;
 *  - `sell` (a tela Vender): so `components/sell/`, atras da secao `sell`.
 *
 * Cada um agora tem um modulo de registro (`privacy-locale.ts`,
 * `sell-locale.ts`) que importa os dois idiomas de forma estatica e os
 * registra quando o modulo chega: o texto viaja no mesmo chunk que o desenha,
 * como o da Tela de Tudo (`features/tudo/tudo-locale.ts`). Estas provas
 * prendem (1) que o namespace nao volta ao nucleo, (2) que a parte existe nos
 * dois idiomas com as mesmas chaves, (3) que todo componente que desenha o
 * texto importa o registro ANTES de tudo, (4) que nenhuma rota que nao o
 * desenha passa a baixa-lo na abertura: um import estatico esquecido levaria
 * os DOIS idiomas para o fecho dela, e (5) que o registro chega ao i18next
 * real pelos dois caminhos (antes e depois do `init`), nos dois idiomas.
 */
const SRC = fileURLToPath(new URL("../", import.meta.url));
const read = (file) => readFileSync(file, "utf8");
const relSrc = (file) => `src/${relative(SRC, file).split(sep).join("/")}`;
const at = (...parts) => join(SRC, ...parts);

function keyPaths(node, prefix = "") {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.keys(node).flatMap((key) =>
    keyPaths(node[key], prefix ? `${prefix}.${key}` : key),
  );
}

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

/** Imports e re-exports ESTATICOS de runtime (sem `import type`, sem `import()`). */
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

function sourceFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "i18n" && entry.name !== "node_modules")
        sourceFiles(path, out);
    } else if (
      /\.(tsx?|jsx?)$/.test(entry.name) &&
      !/\.(test|spec)\./.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
    ) {
      out.push(path);
    }
  }
  return out;
}

const SOURCES = sourceFiles(SRC);

/** As rotas e os shells que o teto mede e que NAO desenham estes textos. */
const SHELLS = [
  at("pages", "OperationalDashboard.tsx"),
  at("components", "layout", "AppShell.tsx"),
  at("waiter", "WaiterShell.tsx"),
  at("components", "delivery", "RoutesDeliveries.tsx"),
  at("components", "settings", "SettingsCenter.tsx"),
];

const CASES = [
  {
    ns: "privacy",
    dir: at("components", "privacy"),
    parts: [ptBRPrivacy, enUSPrivacy],
    minKeys: 40,
    keys: ["privacy.me.title", "privacy.refusal.unknown", "privacy.report.title"],
    views: ["MyPersonalDataModal.tsx", "PersonalDataActions.tsx"],
    // Regras puras: recebem o `t` de quem as chama, nunca o i18n.
    helpers: ["personal-data.ts"],
    notFrom: [
      ...SHELLS,
      at("components", "delivery", "CourierOperationsModal.tsx"),
      at("components", "settings", "sections", "SpecialPanels.tsx"),
    ],
    // Fora da pasta, so o AdminCenter importa um componente dela de forma
    // estatica, e ele so chega por import() (SpecialPanels).
    importers: ["src/components/admin/AdminCenter.tsx"],
    lazyGate: [
      at("components", "settings", "sections", "SpecialPanels.tsx"),
      /import\("\.\.\/\.\.\/admin\/AdminCenter"\)/,
    ],
  },
  {
    ns: "sell",
    dir: at("components", "sell"),
    parts: [ptBRSell, enUSSell],
    minKeys: 40,
    keys: ["sell.searchPlaceholder", "sell.receive.aria", "sell.remove"],
    views: ["SellCenter.tsx", "SellCompletionPanel.tsx"],
    helpers: [],
    notFrom: SHELLS,
    importers: [],
    lazyGate: [
      at("lib", "section-loaders.js"),
      /sell: \(\) => import\("\.\.\/components\/sell\/SellCenter"\)/,
    ],
  },
];

for (const c of CASES) {
  const localeModule = join(c.dir, `${c.ns}-locale.ts`);
  const text = [
    localeModule,
    at("i18n", "locales", "parts", `pt-BR.${c.ns}.ts`),
    at("i18n", "locales", "parts", `en-US.${c.ns}.ts`),
  ];
  const views = c.views.map((file) => join(c.dir, file));

  test(`${c.ns} nao mora mais no nucleo, nos dois idiomas`, () => {
    for (const [name, core] of [
      ["pt-BR", ptBRCore],
      ["en-US", enUSCore],
    ]) {
      assert.equal(c.ns in core, false, `${name}: ${c.ns} voltou ao nucleo`);
    }
  });

  test(`a parte ${c.ns} existe nos dois idiomas com as mesmas chaves`, () => {
    const [pt, en] = c.parts;
    const ptKeys = keyPaths(pt).sort();
    const enKeys = keyPaths(en).sort();
    assert.ok(ptKeys.length > c.minKeys, `parte pt-BR de ${c.ns} quase vazia`);
    assert.ok(ptKeys.every((key) => key.startsWith(`${c.ns}.`)));
    assert.deepEqual(enKeys, ptKeys, `${c.ns}: chaves divergem entre os idiomas`);
    for (const key of c.keys) assert.ok(ptKeys.includes(key), `${key} sumiu`);
  });

  test(`${c.ns}: o registro e estatico, nos dois idiomas, e vem antes de quem desenha`, () => {
    const locale = read(localeModule);
    for (const lang of ["pt-BR", "en-US"]) {
      assert.ok(
        locale.includes(
          `import ${lang === "pt-BR" ? "ptBR" : "enUS"} from "../../i18n/locales/parts/${lang}.${c.ns}";`,
        ),
        `${lang}.${c.ns} nao e import estatico`,
      );
      assert.ok(
        locale.includes(`i18n.addResourceBundle("${lang}", "translation", `),
        `${lang} nao registrado`,
      );
    }
    assert.doesNotMatch(
      locale,
      /\bimport\(/,
      "o texto nao pode chegar depois do componente",
    );
    // Quem pede `<ns>.*` mora na pasta; cada componente importa o registro
    // ANTES de tudo.
    const key = new RegExp(`["'\`]${c.ns}\\.`);
    const readers = SOURCES.filter((file) => file !== localeModule)
      .filter((file) => key.test(read(file)))
      .map(relSrc)
      .sort();
    assert.deepEqual(
      readers,
      [...c.views, ...c.helpers].map((file) => relSrc(join(c.dir, file))).sort(),
      `${c.ns}.* lido fora dos componentes que registram o texto`,
    );
    for (const view of views) {
      assert.ok(
        read(view).startsWith(`import "./${c.ns}-locale";`),
        `${relSrc(view)}: o registro do texto precisa ser o primeiro import`,
      );
    }
    for (const helper of c.helpers) {
      assert.doesNotMatch(
        read(join(c.dir, helper)),
        /\b(useTranslation|i18n)\b/,
        `${helper} deve receber o t de quem o chama`,
      );
    }
  });

  test(`${c.ns}: nenhuma rota que nao o desenha baixa o texto na abertura`, () => {
    // A prova tem dentes: o fecho dos componentes alcanca o registro.
    for (const view of views) {
      const reached = staticClosure(view);
      for (const file of text)
        assert.ok(reached.has(file), `${relSrc(view)} nao alcanca ${relSrc(file)}`);
    }
    for (const entry of c.notFrom) {
      const reached = staticClosure(entry);
      const leaked = [...text, ...views]
        .filter((file) => reached.has(file))
        .map(relSrc);
      assert.deepEqual(leaked, [], `${relSrc(entry)} puxou o texto de ${c.ns}`);
    }
    const importers = SOURCES.filter((file) => !file.startsWith(c.dir))
      .filter((file) =>
        staticImports(file).some((target) => target.startsWith(c.dir)),
      )
      .map(relSrc)
      .sort();
    assert.deepEqual(importers, c.importers);
    const [gate, pattern] = c.lazyGate;
    assert.match(read(gate), pattern);
  });
}

test("o texto chega ao i18next de verdade pelos dois caminhos, nos dois idiomas", async () => {
  // A instancia PADRAO do i18next, a mesma que `i18n/index.ts` inicializa.
  registerTsxHooks();
  const { default: i18next } = await import("i18next");
  assert.ok(!i18next.isInitialized, "o teste precisa do i18next ainda sem init");
  // Caminho 1 (teste, modulo carregado cedo): o registro chega ANTES do
  // `init` e espera o `initialized`, sem derrubar quem importou.
  await import("../components/privacy/privacy-locale.ts");
  await i18next.init({
    lng: "pt-BR",
    fallbackLng: "pt-BR",
    resources: {
      "pt-BR": { translation: structuredClone(ptBRCore) },
      "en-US": { translation: structuredClone(enUSCore) },
    },
    interpolation: { escapeValue: false },
  });
  // Caminho 2 (o painel): a secao chega com o catalogo ja iniciado e
  // registra na hora, antes de qualquer render.
  await import("../components/sell/sell-locale.ts");
  const expected = {
    "pt-BR": [ptBRPrivacy.privacy, ptBRSell.sell, ptBRCore.nav.sell.label],
    "en-US": [enUSPrivacy.privacy, enUSSell.sell, enUSCore.nav.sell.label],
  };
  for (const lang of ["pt-BR", "en-US"]) {
    await i18next.changeLanguage(lang);
    const [privacy, sell, navSell] = expected[lang];
    assert.equal(i18next.t("privacy.me.title"), privacy.me.title, lang);
    assert.equal(
      i18next.t("privacy.refusal.openOrders", { total: 2 }),
      privacy.refusal.openOrders.replace("{{total}}", "2"),
      lang,
    );
    assert.equal(i18next.t("sell.searchPlaceholder"), sell.searchPlaceholder, lang);
    assert.equal(i18next.t("sell.receive.aria"), sell.receive.aria, lang);
    // A fusao e deep: o nucleo continua inteiro ao lado das partes.
    assert.equal(i18next.t("nav.sell.label"), navSell, lang);
  }
});
