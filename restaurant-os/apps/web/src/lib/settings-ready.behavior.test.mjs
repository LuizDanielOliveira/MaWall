import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LAZY_BOUNDARY_MODULES } from "../../build-lazy-boundaries.mjs";
import {
  click,
  flush,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * CONFIGURACOES > PRODUCAO > PRONTO DO PEDIDO (15/11/2026).
 *
 * A rota de Configuracoes mora a poucos bytes do teto de script. Por isso o
 * desenho divide o texto em dois: na parte `settings` (que a rota baixa) ficam
 * so os rotulos dos 3 campos, as opcoes, a descricao de cada um, os 5 textos
 * da tarefa e uma linha da cena minima; o resto (dicas dos cartoes, tempo da
 * Loja, notas, as 4 partes do celular e a cena viva) mora na parte
 * `settingsReady`, que chega DENTRO do pedaco preguicoso `BranchReadyExtras`.
 *
 * Este teste segura as duas metades: o texto existe nos dois idiomas, o texto
 * longo nao volta para a parte da rota, nada importa o pedaco de forma
 * estatica, o gate de bytes conhece a fronteira, e a cena faz o que o
 * prototipo aprovado mostra (regua, cartao que muda com a escolha, aviso da
 * Central e o "Confira" sem o tempo de preparo).
 */
const src = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOCALES = ["pt-BR", "en-US"];
const partOf = (locale, name) =>
  loadComponent(`i18n/locales/parts/${locale}.${name}.ts`);
const ready = Object.fromEntries(
  LOCALES.map((locale) => [locale, partOf(locale, "settingsReady").default]),
);
const routePart = Object.fromEntries(
  LOCALES.map((locale) => [locale, partOf(locale, "settings").default]),
);
const { settingGroups } = loadComponent(
  "components/settings/settings.config.ts",
);
const production = settingGroups.find((group) => group.id === "production");
const fieldOf = (key) => production.rows.find((field) => field.key === key);
const lookup = (catalog, path) =>
  path.split(".").reduce((node, part) => node?.[part], catalog);
const leaves = (node, prefix = "") =>
  Object.entries(node).flatMap(([key, value]) =>
    typeof value === "string"
      ? [[`${prefix}${key}`, value]]
      : leaves(value, `${prefix}${key}.`),
  );

test("a parte settingsReady tem as mesmas chaves e nenhum texto vazio nos dois idiomas", () => {
  const keys = (locale) =>
    leaves(ready[locale])
      .map(([key]) => key)
      .sort();
  assert.deepEqual(keys("en-US"), keys("pt-BR"));
  for (const locale of LOCALES)
    for (const [key, value] of leaves(ready[locale]))
      assert.ok(value.trim(), `${locale} ${key}`);
});

test("as chaves montadas pelo valor (cartao e aviso) existem para toda opcao", () => {
  for (const locale of LOCALES) {
    for (const option of fieldOf("readyAuthority").options)
      assert.equal(
        typeof lookup(ready[locale], `settingsReady.cards.${option.value}`),
        "string",
        `${locale} cards.${option.value}`,
      );
    for (const option of fieldOf("readyOverdueAlert").options)
      assert.equal(
        typeof lookup(
          ready[locale],
          `settingsReady.scene.alert.${option.value}`,
        ),
        "string",
        `${locale} scene.alert.${option.value}`,
      );
  }
});

test("a rota le os rotulos, as opcoes e os 5 textos da tarefa sem esperar o pedaco", () => {
  assert.deepEqual(
    production.rows.slice(-3).map((field) => [field.key, field.type]),
    [
      ["readyAuthority", "select"],
      ["readyClockCounter", "toggle"],
      ["readyOverdueAlert", "select"],
    ],
  );
  assert.equal(fieldOf("readyAuthority").presentation, "cards");
  assert.equal(
    fieldOf("readyAuthority").options[0].value,
    "KITCHEN_SCREEN",
    "a primeira opcao e o padrao do banco (o comportamento de antes)",
  );
  for (const locale of LOCALES) {
    const catalog = routePart[locale];
    for (const key of [
      "readyAuthority",
      "readyClockCounter",
      "readyOverdueAlert",
    ]) {
      const field = fieldOf(key);
      for (const path of [
        field.labelKey,
        field.descriptionKey,
        ...(field.options ?? []).map((option) => option.labelKey),
      ])
        assert.equal(
          typeof lookup(catalog, path),
          "string",
          `${locale} ${path}`,
        );
    }
    for (const key of ["title", "question", "where", "what", "impact"])
      assert.ok(
        lookup(
          catalog,
          `settings.branches.production.panels.ready.${key}`,
        )?.trim(),
        `${locale} panels.ready.${key}`,
      );
    assert.ok(
      lookup(catalog, "settings.branchExamples.production.prep")?.trim(),
      `${locale} branchExamples.production.prep`,
    );
  }
});

test("nenhum texto longo da parte preguicosa volta para a parte que a rota baixa", () => {
  for (const locale of LOCALES) {
    const route = JSON.stringify(routePart[locale]);
    for (const [key, value] of leaves(ready[locale]))
      if (value.length > 40)
        assert.equal(
          route.includes(value),
          false,
          `${locale} ${key} pesaria na abertura da rota de Configuracoes`,
        );
  }
});

function sources(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      if (entry !== "node_modules") sources(path, out);
    } else if (/\.(ts|tsx)$/.test(entry) && !/\.d\.ts$/.test(entry)) {
      out.push(path);
    }
  }
  return out;
}

test("o pedaco e o texto dele so chegam por import(), e o gate de bytes conhece a fronteira", () => {
  const staticExtras =
    /^\s*import\s+(?!type\b)[^;]*?from\s+["'][^"']*BranchReadyExtras["']/m;
  const staticReadyText =
    /^\s*import\s+(?!type\b)[^;]*?from\s+["'][^"']*settingsReady["']/m;
  const dynamic = [];
  for (const file of sources(src)) {
    const where = relative(src, file).replaceAll("\\", "/");
    const source = readFileSync(file, "utf8");
    assert.equal(staticExtras.test(source), false, `${where} importa o pedaco`);
    if (where !== "components/settings/branch-tabs/BranchReadyExtras.tsx")
      assert.equal(
        staticReadyText.test(source),
        false,
        `${where} importa a parte settingsReady`,
      );
    if (/import\(\s*["']\.\/BranchReadyExtras["']\s*\)/.test(source))
      dynamic.push(where);
  }
  assert.deepEqual(dynamic, [
    "components/settings/branch-tabs/BranchScenario.tsx",
  ]);
  assert.equal(
    LAZY_BOUNDARY_MODULES["BranchReadyExtras-"],
    "src/components/settings/branch-tabs/BranchReadyExtras.tsx",
  );
  for (const locale of LOCALES)
    assert.equal(
      LAZY_BOUNDARY_MODULES[`${locale}.settingsReady-`],
      `src/i18n/locales/parts/${locale}.settingsReady.ts`,
    );
  const budget = readFileSync(
    join(src, "..", "..", "..", "scripts", "check-web-bundle-budget.mjs"),
    "utf8",
  );
  // So dentro do objeto LAZY_ONLY_BY_SECTION. O AUTOMATIC_SECTION_MODULES,
  // acima dele, tambem tem uma linha `settings: [...]` (numa linha so): no
  // arquivo inteiro o recorte preguicoso comecava nela e terminava no fim da
  // lista `delivery`, sem nunca chegar a lista `settings` de verdade.
  const lazyOnlyAt = budget.indexOf(
    "const LAZY_ONLY_BY_SECTION = Object.freeze({",
  );
  assert.ok(lazyOnlyAt >= 0, "LAZY_ONLY_BY_SECTION");
  const lazyOnlyEnd = budget.indexOf("\n});", lazyOnlyAt);
  assert.ok(lazyOnlyEnd > lazyOnlyAt, "fim do LAZY_ONLY_BY_SECTION");
  const settingsLazy = /\n  settings: \[([\s\S]*?)\n  \],/.exec(
    budget.slice(lazyOnlyAt, lazyOnlyEnd),
  )?.[1];
  assert.ok(settingsLazy, "LAZY_ONLY_BY_SECTION.settings");
  for (const label of [
    "BranchReadyExtras-",
    "pt-BR.settingsReady-",
    "en-US.settingsReady-",
  ])
    assert.ok(settingsLazy.includes(`"${label}"`), label);
});

/*
 * A CENA. O BranchScenario de verdade, com o texto de verdade dos dois
 * idiomas (exemplos + settingsReady); so o contexto da aba e o i18next sao
 * trocados. O pedaco preguicoso chega por import() e registra o proprio texto.
 */
const examples = Object.fromEntries(
  LOCALES.map((locale) => [
    locale,
    partOf(locale, "settings-branch-examples").branchExampleLabels,
  ]),
);
function translator(locale) {
  const catalog = {
    settings: { branchExamples: examples[locale] },
    ...ready[locale],
  };
  return (path, variables = {}) => {
    const found = lookup(catalog, path);
    return typeof found === "string"
      ? found.replace(/\{\{(\w+)\}\}/g, (_match, name) =>
          String(variables[name]),
        )
      : path;
  };
}
function filial(values = {}) {
  return {
    ...Object.fromEntries(
      production.rows.map((field) => [
        field.key,
        field.type === "toggle"
          ? false
          : field.type === "number"
            ? 20
            : field.options[0].value,
      ]),
    ),
    criticalOrderThresholdMinutes: 35,
    enableOperationalAlerts: true,
    publicStorePrepMinutesMin: 40,
    publicStorePrepMinutesMax: 60,
    publicDeliveryExtraMinutes: 15,
    ...values,
  };
}
async function readyScene(values = {}, locale = "pt-BR") {
  const calls = [];
  const registered = [];
  const context = {
    props: {
      group: production,
      onSessionChange: (...args) => calls.push(args),
    },
    engine: { data: filial(values) },
    tasks: [{ id: "ready", fields: [] }],
  };
  const t = translator(locale);
  const { BranchScenario } = loadComponent(
    "components/settings/branch-tabs/BranchScenario.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t }) },
      "./branch-context": { useBranchTab: () => context },
      "../../../ui/formatters": { formatCurrency: String },
      i18next: {
        addResourceBundle: (...args) => registered.push(args),
      },
    },
  );
  const view = await mount(BranchScenario, { compact: true, task: "ready" });
  const q = (selector) => view.element.querySelector(selector);
  return {
    ...view,
    q,
    calls,
    registered,
    context,
    text: () => view.element.textContent,
    chip: (label) =>
      [...view.element.querySelectorAll(".bex-ready-chip")].find(
        (node) => node.textContent === label,
      ) ?? null,
    async set(next) {
      context.engine.data = { ...context.engine.data, ...next };
      await view.render({ compact: true, task: "ready" });
    },
  };
}

test("a cena mostra Confira sem o tempo de preparo da Loja (API antiga ou faixa invertida)", async () => {
  for (const values of [
    {
      publicStorePrepMinutesMin: undefined,
      publicStorePrepMinutesMax: undefined,
    },
    { publicStorePrepMinutesMin: 60, publicStorePrepMinutesMax: 40 },
    { publicStorePrepMinutesMin: 40.5, publicStorePrepMinutesMax: 60 },
  ]) {
    const view = await readyScene(values);
    try {
      await flush();
      assert.equal(
        view.q(".bex-invalid")?.textContent,
        "Confira o campo para visualizar: Tempo de preparo da loja",
        JSON.stringify(values),
      );
      assert.equal(view.q(".bex-ready"), null);
      assert.equal(view.text().includes("NaN"), false);
      assert.deepEqual(view.calls, []);
    } finally {
      await view.unmount();
    }
  }
});

test("a cena: regua 19:00 -> 19:40 -> 20:00 e o cartao que muda com a escolha", async () => {
  const view = await readyScene();
  try {
    await waitFor(() => view.q(".bex-ready"));
    assert.equal(view.registered.length, 2, "os dois idiomas de uma vez");
    for (const [
      locale,
      namespace,
      bundle,
      deep,
      overwrite,
    ] of view.registered) {
      assert.equal(namespace, "translation");
      assert.deepEqual(bundle, ready[locale]);
      assert.equal(deep, true);
      assert.equal(overwrite, true);
    }
    assert.deepEqual(view.registered.map(([locale]) => locale).sort(), [
      "en-US",
      "pt-BR",
    ]);
    await click(view.chip("Às 19:40"));
    assert.deepEqual(
      [...view.element.querySelectorAll(".bex-ready-ruler b")].map(
        (node) => node.textContent,
      ),
      ["19:00", "19:40", "20:00"],
    );
    assert.deepEqual(
      [...view.element.querySelectorAll(".bex-ready-chip[aria-pressed]")].map(
        (node) => [node.textContent, node.getAttribute("aria-pressed")],
      ),
      [
        ["Às 19:30", "false"],
        ["Às 19:40", "true"],
        ["Às 20:00", "false"],
      ],
    );
    // Com tela na cozinha (o padrao): aos 40 so o selo, sem botao.
    const card = () => view.q(".bex-ready-card");
    assert.equal(card().getAttribute("data-phase"), "due");
    assert.equal(card().getAttribute("data-mode"), "kitchen");
    assert.equal(view.q(".bex-ready-seal").textContent, "deve estar pronto");
    assert.equal(view.q(".bex-ready-btn"), null);
    assert.equal(card().hasAttribute("data-rise"), false);
    assert.match(view.text(), /Aos 40 min: só o selo 'deve estar pronto'/);
    assert.match(view.text(), /A Central avisa o gerente no fim do prazo\./);
    // Sem tela: aos 40 sobe com "Confirmar pronto".
    await view.set({ readyAuthority: "TIME_CONFIRM" });
    assert.equal(card().getAttribute("data-mode"), "time");
    assert.equal(card().getAttribute("data-rise"), "true");
    assert.equal(
      view.q('.bex-ready-btn[data-tone="primary"]')?.textContent,
      "Confirmar pronto",
    );
    assert.match(view.text(), /sobe em Preparando com 'Confirmar pronto'/);
    // No prazo: ambar (nunca vermelho) e nunca vira pronto sozinho.
    await click(view.chip("Às 20:00"));
    assert.equal(card().getAttribute("data-phase"), "late");
    assert.equal(view.q(".bex-ready-seal").textContent, "passou do prazo");
    assert.equal(view.q(".bex-ready-pending"), null);
    assert.match(view.text(), /Nunca vira pronto sozinho\./);
    // Com tela, no prazo: "A cozinha ainda nao marcou" e o Confirmar suave.
    await view.set({ readyAuthority: "KITCHEN_SCREEN" });
    assert.equal(
      view.q(".bex-ready-pending")?.textContent,
      "A cozinha ainda não marcou",
    );
    assert.ok(view.q('.bex-ready-btn[data-tone="soft"]'));
    // Antes dos 40: "pronto em N min".
    await click(view.chip("Às 19:30"));
    assert.equal(card().getAttribute("data-phase"), "fire");
    assert.equal(view.q(".bex-ready-seal").textContent, "pronto em 10 min");
    assert.equal(view.q(".bex-ready-btn"), null);
    // O aviso da Central segue a escolha e o interruptor da filial.
    await view.set({ readyOverdueAlert: "AFTER_10" });
    assert.match(
      view.text(),
      /A Central avisa o gerente 10 min depois do prazo\./,
    );
    await view.set({ readyOverdueAlert: "OFF" });
    assert.match(view.text(), /A Central não avisa\./);
    await view.set({
      readyOverdueAlert: "AT_DEADLINE",
      enableOperationalAlerts: false,
    });
    assert.match(view.text(), /Os alertas da filial estão desligados/);
    assert.equal(view.text().includes("settingsReady."), false);
    assert.equal(view.text().includes("NaN"), false);
    assert.deepEqual(view.calls, [], "a cena nunca grava nem chama a rede");
  } finally {
    await view.unmount();
  }
});

test("a cena segue o tempo de preparo da filial e fala ingles sem chave crua", async () => {
  const view = await readyScene(
    { publicStorePrepMinutesMin: 25, publicStorePrepMinutesMax: 45 },
    "en-US",
  );
  try {
    await waitFor(() => view.q(".bex-ready"));
    await click(view.chip("At 19:25"));
    assert.deepEqual(
      [...view.element.querySelectorAll(".bex-ready-ruler b")].map(
        (node) => node.textContent,
      ),
      ["19:00", "19:25", "19:45"],
    );
    assert.equal(view.q(".bex-ready-seal").textContent, "should be ready");
    assert.ok(view.chip("At 19:15"), "10 min antes do 'deve estar pronto'");
    assert.equal(view.text().includes("settingsReady."), false);
  } finally {
    await view.unmount();
  }
});

test("com movimento reduzido a cena comeca parada e so roda se a pessoa pedir", async () => {
  const original = window.matchMedia;
  window.matchMedia = (query) => ({
    matches: query === "(prefers-reduced-motion: reduce)",
  });
  try {
    const view = await readyScene();
    try {
      await waitFor(() => view.q(".bex-ready"));
      assert.ok(view.chip("Rodar a cena"));
      assert.equal(view.chip("Pausar a cena"), null);
      assert.equal(
        view.q(".bex-ready-note").getAttribute("aria-live"),
        "polite",
        "parada, a nota avisa a troca",
      );
      await click(view.chip("Rodar a cena"));
      assert.ok(view.chip("Pausar a cena"));
      assert.equal(view.q(".bex-ready-note").getAttribute("aria-live"), "off");
    } finally {
      await view.unmount();
    }
  } finally {
    window.matchMedia = original;
  }
});
