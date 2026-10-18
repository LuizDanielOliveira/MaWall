import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  React,
  act,
  click,
  flush,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * O KIT DAS ABAS DE CONFIGURACOES (campanha config-abas, 06/10/2026).
 *
 * O kit e o desenho da aba Loja publica sem o motor nem o registro dela: as
 * proximas 17 abas o usam sem copiar codigo. Se ele quebrar, quebra em TODAS
 * — por isso este contrato cobre, sem navegador:
 *  1. as regras da casa nas folhas (so tokens, sem gradiente, rem, 16 px e
 *     44 px) e nos componentes (sem toast, sem checkbox cru, sem hex);
 *  2. o que saiu da Loja publica e MOVIMENTO PURO (as abas da gaveta com o
 *     mesmo DOM e o mesmo teclado);
 *  3. a escolha que pergunta NO CARTAO (foco em "Manter", Esc mantem, so o
 *     "sim" grava, seta nao grava);
 *  4. a casca: o painel abre como dialogo com a pergunta do dono, Esc fecha e
 *     devolve o foco, e o rascunho composto PERGUNTA no rodape antes de sair;
 *  5. o motor das configuracoes da filial: PATCH so com o que mudou, mesma
 *     chave de gravacao, a regionalizacao invalidada, nada sem permissao.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const here = fileURLToPath(new URL(".", import.meta.url));
const settingsDir = join(here, "..", "components", "settings");
const kitDir = join(settingsDir, "kit");
const generalDir = join(settingsDir, "general");
const read = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");
const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

const t = (key, params) => (params ? `${key}|${JSON.stringify(params)}` : key);
const i18n = { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }) };
const translation = { __esModule: true, default: { t } };
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": translation,
});
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const kitStubs = {
  "react-i18next": i18n,
  "../../../ui/formatters": formatting,
  // A fronteira de leitura (components/remote-data) formata a hora da ultima
  // leitura pelo mesmo modulo.
  "../../ui/formatters": formatting,
};

test("all settings sheets keep the design guard, tokens, flat surfaces and accessible control geometry", () => {
  const sheets = [
    join(kitDir, "settings-kit.css"),
    join(kitDir, "settings-motion.css"),
    join(kitDir, "settings-page.css"),
    join(kitDir, "kit-inputs.css"),
    join(kitDir, "kit-help.css"),
    join(generalDir, "general.css"),
    join(settingsDir, "branch-tabs", "branch-tabs.css"),
    join(settingsDir, "sections", "settings-sections.css"),
  ];
  const designGuard = read(
    join(
      here,
      "..",
      "..",
      "..",
      "..",
      "scripts",
      "check-web-design-contract.mjs",
    ),
  );
  for (const path of sheets) {
    const relativeSheet = path
      .slice(settingsDir.length + 1)
      .replace(/\\/g, "/");
    assert.ok(
      designGuard.includes(
        `"apps/web/src/components/settings/${relativeSheet}"`,
      ),
      `${relativeSheet}: stylesheet must remain covered by the design guard`,
    );
    const css = noComments(read(path));
    assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, `${path}: cor literal`);
    assert.doesNotMatch(
      css,
      /\b(?:rgba?|hsla?)\(/,
      `${path}: cor literal em funcao`,
    );
    assert.doesNotMatch(css, /gradient\s*\(/, `${path}: gradiente`);
    for (const [, value] of css.matchAll(/font-size:\s*([^;]+);/g))
      assert.match(
        value.trim(),
        /^(?:[0-9.]+rem|inherit|1em)$/,
        `${path}: font-size ${value}`,
      );
    for (const [, name] of css.matchAll(/var\(\s*(--[a-z0-9-]+)/g))
      assert.match(
        name,
        /^--(?:ros|skit)-/,
        `${path}: variavel fora do vocabulario ${name}`,
      );
    // Animacao infinita so no indicador de "carregando", e o modo de
    // movimento reduzido a desliga (regra do Mac Intel do dono).
    for (const [, rule] of css.matchAll(/animation:\s*([^;]+);/g))
      if (/infinite/.test(rule))
        assert.match(rule, /skit-spin/, `${path}: animacao infinita ${rule}`);
  }
  const kit = noComments(read(join(kitDir, "settings-kit.css")));
  const general = noComments(read(join(generalDir, "general.css")));
  const inputs = noComments(read(join(kitDir, "kit-inputs.css")));
  const all = `${kit}\n${inputs}\n${general}`;
  for (const [selector, body] of [...all.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
    (m) => [m[1].trim(), m[2]],
  )) {
    if (
      /(^|[\s,>])(?:input|textarea|select)\b/.test(selector) &&
      /font-size/.test(body)
    )
      assert.match(
        body,
        /font-size:\s*(?:1rem|1\.[0-9]+rem)/,
        `${selector}: campo abaixo de 16px`,
      );
  }
  const block = (css, selector) => {
    const at = `\n${css}`.indexOf(`\n${selector} {`);
    assert.notEqual(at, -1, `${selector} nao encontrado`);
    return css.slice(at, css.indexOf("}", at));
  };
  for (const selector of [
    ".skit-btn",
    ".skit-navi",
    ".skit-crumb__button",
    ".skit-crumb__menu button",
    ".skit-card__open",
    ".skit-tabs .ds-tab",
    ".skit-choice",
    ".skit-index__item",
    ".skit-field__retry",
    ".skit-shell .remote-data-state button",
  ]) {
    const min = /min-height:\s*([0-9]+)px/.exec(block(kit, selector));
    assert.ok(min && Number(min[1]) >= 44, `${selector}: alvo abaixo de 44px`);
  }
  for (const selector of [".ggen-check", ".ggen-pvrow"]) {
    const min = /min-height:\s*([0-9]+)px/.exec(block(general, selector));
    assert.ok(min && Number(min[1]) >= 44, `${selector}: alvo abaixo de 44px`);
  }
  assert.match(block(kit, ".skit-index__search input"), /font-size:\s*1rem/);
  assert.match(
    general,
    /\.ggen-dloc \.dloc-zone-fee input \{\s*width: 8\.5rem;/,
    "a taxa da faixa nao sai mais cortada",
  );
  // O "press" global de styles.css nao alcanca o botao-titulo do cartao (B1).
  assert.match(
    kit,
    /button\.skit-card__open\.skit-card__open\.skit-card__open\.skit-card__open:active:not\(\s*:disabled\s*\)\s*\{\s*transform:\s*none;/,
  );
});

test("kit and Geral components never float a toast, never use a raw checkbox switch nor a hex color", () => {
  const sources = [...walk(kitDir), ...walk(generalDir)].filter((path) =>
    /\.tsx?$/.test(path),
  );
  assert.ok(sources.length >= 12, "o kit e a aba existem");
  for (const path of sources) {
    const source = read(path);
    assert.doesNotMatch(
      source,
      /\btoast\.|useToast/,
      `${path}: aviso flutuante`,
    );
    assert.doesNotMatch(source, /type="checkbox"/, `${path}: checkbox cru`);
    assert.doesNotMatch(
      source,
      /["'`]#[0-9a-fA-F]{3,8}["'`]/,
      `${path}: hex no componente`,
    );
  }
});

test("the kit drawer tabs preserve roving focus and the existing storefront keyboard contract", async () => {
  const { KitTabs: PanelTabs } = loadComponent(
    "components/settings/kit/KitTabs.tsx",
  );
  const changes = [];
  const tabs = ["fotos", "nomes", "cores"].map((id) => ({
    id,
    tabId: `t-${id}`,
    controls: `p-${id}`,
    label: id,
  }));
  const screen = await mount(PanelTabs, {
    tabs,
    active: "nomes",
    label: "Partes",
    onChange: (id) => changes.push(id),
  });
  try {
    const list = screen.element.querySelector('[role="tablist"]');
    assert.equal(
      list.className,
      "ds-tabs skit-tabs",
      "as abas usam o kit e a base do design system",
    );
    assert.equal(list.getAttribute("aria-label"), "Partes");
    const buttons = [...list.querySelectorAll('[role="tab"]')];
    assert.deepEqual(
      buttons.map((node) => node.className),
      ["ds-tab", "ds-tab is-active", "ds-tab"],
    );
    assert.deepEqual(
      buttons.map((node) => node.tabIndex),
      [-1, 0, -1],
    );
    assert.equal(buttons[1].getAttribute("aria-controls"), "p-nomes");
    const key = (node, name) =>
      act(async () =>
        node.dispatchEvent(
          new window.KeyboardEvent("keydown", { key: name, bubbles: true }),
        ),
      );
    await key(buttons[1], "ArrowRight");
    await key(buttons[1], "Home");
    await key(buttons[1], "End");
    await key(buttons[1], "ArrowUp");
    assert.deepEqual(changes, ["cores", "fotos", "cores", "fotos"]);
  } finally {
    await screen.unmount();
  }
});

/** Espera `count` quadros de animacao (o foco da gaveta e da retomada moram neles). */
async function frames(count = 2) {
  for (let index = 0; index < count; index += 1)
    await act(async () => {
      await new Promise((done) => window.requestAnimationFrame(() => done()));
    });
  await flush();
}
const pressKey = (node, key, init = {}) =>
  act(async () => {
    node.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
const withProviders = (client) => (child) =>
  React.createElement(QueryClientProvider, { client }, child);
const newClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });

test("a dangerous choice asks on the card: focus on Keep, Esc keeps, only Yes saves, arrows never save, busy keeps the focus", async () => {
  const { KitChoiceField } = loadComponent(
    "components/settings/kit/kit-fields.tsx",
    kitStubs,
  );
  const picks = [];
  const pendings = [];
  const options = ["BRL", "USD", "EUR"].map((value) => ({
    value,
    title: value,
  }));
  const props = {
    field: "currency",
    label: "Moeda",
    description: "Moeda usada na formatacao de valores.",
    warning: "Trocar a moeda nao converte nenhum preco.",
    options,
    value: "BRL",
    onPick: (value) => picks.push(value),
    onPendingChange: (value) => pendings.push(value),
    confirm: (from, to) => ({
      question: `Trocar ${from} por ${to}?`,
      lines: ["Nada e convertido."],
      keep: `Manter ${from}`,
      confirm: "Trocar a moeda",
    }),
  };
  const screen = await mount(KitChoiceField, props);
  try {
    const radios = () => [...screen.element.querySelectorAll('[role="radio"]')];
    const group = screen.element.querySelector('[role="radiogroup"]');
    // A descricao e o aviso sao lidos com o grupo (eram o freio do <select>).
    const described = group.getAttribute("aria-describedby").split(" ");
    assert.equal(described.length, 2);
    for (const id of described)
      assert.ok(screen.element.querySelector(`[id="${id}"]`), `${id} existe`);
    assert.deepEqual(
      radios().map((node) => node.getAttribute("aria-checked")),
      ["true", "false", "false"],
    );
    // Seta move o foco e nao grava nem pergunta.
    radios()[0].focus();
    await pressKey(radios()[0], "ArrowRight");
    assert.equal(document.activeElement, radios()[1]);
    assert.deepEqual(picks, []);
    assert.equal(Boolean(screen.element.querySelector(".skit-confirm")), false);
    // Tocar em outra moeda pergunta no cartao, com o foco em "Manter".
    await click(radios()[1]);
    const ask = screen.element.querySelector('.skit-confirm[role="group"]');
    assert.ok(ask, "a pergunta aparece no lugar");
    assert.equal(ask.getAttribute("aria-label"), "Trocar BRL por USD?");
    assert.ok(ask.textContent.includes("Nada e convertido."));
    await waitFor(() => document.activeElement?.textContent === "Manter BRL");
    assert.deepEqual(
      pendings.at(-1),
      "USD",
      "a previa sabe o que espera o sim",
    );
    assert.equal(radios()[1].dataset.pending, "true");
    // Esc mantem: nada grava, a pergunta some, o foco volta a opcao gravada.
    await pressKey(ask, "Escape");
    await flush();
    assert.equal(Boolean(screen.element.querySelector(".skit-confirm")), false);
    assert.deepEqual(picks, []);
    assert.equal(document.activeElement, radios()[0]);
    assert.equal(pendings.at(-1), null);
    // "Trocar a moeda" grava a escolha pedida, e o foco vai para a opcao
    // escolhida (a pergunta some: sem isso o foco cairia em <body>).
    await click(radios()[2]);
    await click(
      [...screen.element.querySelectorAll("button")].find(
        (node) => node.textContent === "Trocar a moeda",
      ),
    );
    assert.deepEqual(picks, ["EUR"]);
    assert.equal(
      document.activeElement,
      radios()[2],
      "o foco fica na opcao escolhida",
    );
    // GRAVANDO: a opcao nao vira disabled (o navegador tiraria o foco dela) e
    // nao aceita outro toque.
    await screen.render({ ...props, confirm: undefined, busy: true });
    assert.equal(document.activeElement, radios()[2], "gravar nao tira o foco");
    assert.ok(
      radios().every(
        (node) =>
          !node.disabled && node.getAttribute("aria-disabled") === "true",
      ),
    );
    await click(radios()[1]);
    assert.deepEqual(picks, ["EUR"], "gravando, outro toque nao grava");
    // Sem confirmacao, o toque grava; com o campo travado, nada.
    await screen.render({ ...props, confirm: undefined });
    await click(radios()[1]);
    assert.deepEqual(picks, ["EUR", "USD"]);
    await screen.render({ ...props, confirm: undefined, disabled: true });
    await click(radios()[2]);
    assert.deepEqual(picks, ["EUR", "USD"]);
    // O motivo da recusa mora no campo; "Tentar de novo" so existe quando
    // reenviar faz sentido.
    await screen.render({
      ...props,
      status: { state: "error", message: "O servidor recusou." },
      onRetry() {},
    });
    const error = screen.element.querySelector(
      '.skit-field__error[role="alert"]',
    );
    assert.ok(error.textContent.includes("O servidor recusou."));
    assert.ok(
      error.querySelector("button"),
      "recusa do servidor: da para tentar de novo",
    );
    await screen.render({
      ...props,
      status: { state: "error", message: "O minimo e 1.", retryable: false },
      onRetry() {},
    });
    assert.equal(
      Boolean(screen.element.querySelector(".skit-field__error button")),
      false,
      "valor invalido: reenviar nao muda a resposta",
    );
  } finally {
    await screen.unmount();
  }
});

test("the index search ignores accents and case and needs every word", () => {
  const { searchKitIndex, foldText } = loadComponent(
    "components/settings/kit/kit-index.ts",
  );
  assert.equal(foldText("  Fuso Horário "), "fuso horario");
  const entries = [
    {
      id: "a",
      area: "inicio",
      panel: "fuso",
      label: "Fuso horário",
      value: "São Paulo",
    },
    {
      id: "b",
      area: "inicio",
      panel: "moeda",
      label: "Moeda",
      value: "Real (BRL)",
    },
    {
      id: "c",
      area: "entregas",
      panel: "faixas",
      label: "Faixas e taxas",
      areaLabel: "Entregas",
    },
  ];
  assert.deepEqual(
    searchKitIndex(entries, "horario").map((entry) => entry.id),
    ["a"],
  );
  assert.deepEqual(
    searchKitIndex(entries, "SAO paulo").map((entry) => entry.id),
    ["a"],
  );
  assert.deepEqual(
    searchKitIndex(entries, "entregas taxas").map((entry) => entry.id),
    ["c"],
  );
  assert.deepEqual(searchKitIndex(entries, "").length, 3);
  assert.deepEqual(
    searchKitIndex(entries, "", "inicio").map((entry) => entry.id),
    ["a", "b"],
  );
});

function shellHarness() {
  // Um contexto e uma memoria so para a casca, o cartao e os paineis de teste
  // (cada `loadComponent` tem o proprio cache de modulos).
  const context = loadComponent("components/settings/kit/kit-context.ts");
  const session = loadComponent("components/settings/kit/kit-session.ts");
  const stubs = {
    ...kitStubs,
    "./kit-context": context,
    "./kit-session": session,
  };
  const kit = loadComponent("components/settings/kit/KitShell.tsx", stubs);
  const { KitCard } = loadComponent(
    "components/settings/kit/KitCard.tsx",
    stubs,
  );
  const fieldsKit = loadComponent(
    "components/settings/kit/kit-fields.tsx",
    stubs,
  );
  const icon = () => React.createElement("svg");
  const discarded = [];
  const renders = { board: 0, simples: 0, rascunho: 0 };
  function DraftPanel() {
    renders.rascunho += 1;
    const [value, setValue] = React.useState("");
    context.useKitPanelChrome({
      footer: {
        mode: "draft",
        label: "Salvar tempos",
        dirty: value !== "",
        onSave() {},
        onDiscard() {
          discarded.push(value);
          setValue("");
        },
      },
    });
    return React.createElement("input", {
      "aria-label": "minutos",
      value,
      onChange: (event) => setValue(event.target.value),
    });
  }
  // Um painel com um campo de verdade: e nele que o foco e devolvido.
  function SimplePanel() {
    renders.simples += 1;
    const [value, setValue] = React.useState("a");
    return React.createElement(
      "div",
      null,
      React.createElement("p", null, "conteudo simples"),
      React.createElement(fieldsKit.KitChoiceField, {
        field: "modo",
        label: "Modo",
        value,
        onPick: setValue,
        confirm: (from, to) =>
          to === "c"
            ? { question: "Trocar para c?", keep: "Manter", confirm: "Trocar" }
            : null,
        options: ["a", "b", "c"].map((id) => ({ value: id, title: id })),
      }),
    );
  }
  const Board = ({ ids }) => {
    renders.board += 1;
    return React.createElement(
      "div",
      null,
      ids.map((id) =>
        React.createElement(KitCard, {
          key: id,
          panel: id,
          value: `valor de ${id}`,
        }),
      ),
    );
  };
  const def = {
    id: "teste",
    i18n: "settings.teste",
    areas: [
      { id: "inicio", icon, tone: "brand" },
      { id: "outra", icon, tone: "cat2" },
    ],
    panels: {
      simples: {
        id: "simples",
        area: "inicio",
        icon,
        tabs: ["um", "dois"],
        save: "simple",
      },
      rascunho: {
        id: "rascunho",
        area: "inicio",
        icon,
        tabs: [],
        save: "draft",
      },
      longe: { id: "longe", area: "outra", icon, tabs: [], save: "list" },
    },
    boards: {
      inicio: () =>
        React.createElement(Board, { ids: ["simples", "rascunho"] }),
      outra: () => React.createElement(Board, { ids: ["longe"] }),
    },
    panelComponents: {
      simples: SimplePanel,
      rascunho: DraftPanel,
      longe: () => React.createElement("p", null, "longe"),
    },
  };
  return { KitShell: kit.KitShell, def, discarded, renders, session };
}

/** jsdom nao faz layout: para o laco de Tab, todo elemento "tem caixa". */
function withLayout(run) {
  const original = window.HTMLElement.prototype.getClientRects;
  window.HTMLElement.prototype.getClientRects = function () {
    return this.closest("[hidden]") ? [] : [{ width: 10, height: 10 }];
  };
  return Promise.resolve(run()).finally(() => {
    window.HTMLElement.prototype.getClientRects = original;
  });
}

test("page modules expose real editors immediately on desktop and mobile, without a modal, and still guard draft navigation", async () => {
  const media = window.matchMedia;
  try {
    for (const mobile of [false, true]) {
      window.matchMedia = (query) => ({
        matches: mobile,
        media: query,
        addEventListener() {},
        removeEventListener() {},
      });
      const { KitShell, def, discarded } = shellHarness();
      const screen = await mount(KitShell, { def, layout: "page" });
      const q = (selector) => screen.element.querySelector(selector);
      try {
        await waitFor(() =>
          q('.skit-editor [data-panel-host="simples"]:not([hidden])'),
        );
        assert.equal(
          q('[role="dialog"], [aria-modal="true"], .skit-scrim'),
          null,
        );
        assert.equal(
          q(".skit-card"),
          null,
          "the module is available without an intermediary open card",
        );
        assert.equal(q(".skit-foot"), null, "a page does not pin an instruction-only footer over its module");
        assert.equal(
          q('.skit-nav [data-panel-link="simples"]').getAttribute(
            "aria-current",
          ),
          "page",
        );
        await click(q('[data-panel-link="rascunho"]'));
        await waitFor(() =>
          q('.skit-host:not([hidden]) input[aria-label="minutos"]'),
        );
        await input(q(".skit-host:not([hidden]) input"), "15");
        await click(q('[data-panel-link="simples"]'));
        assert.ok(
          q(".skit-foot--discard"),
          "leaving a dirty page asks before losing the draft",
        );
        assert.equal(q(".skit-host:not([hidden]) input").value, "15");
        const keep = [...screen.element.querySelectorAll("button")].find(
          (node) => node.textContent === "settings.kit.footer.keepEditing",
        );
        await click(keep);
        assert.equal(q(".skit-host:not([hidden]) input").value, "15");
        await click(q('[data-panel-link="simples"]'));
        const discard = [...screen.element.querySelectorAll("button")].find(
          (node) => node.textContent === "settings.kit.footer.discardConfirm",
        );
        await click(discard);
        await waitFor(() =>
          q('.skit-host[data-panel-host="simples"]:not([hidden])'),
        );
        assert.deepEqual(discarded, ["15"]);
        assert.equal(q('[role="dialog"]'), null);
      } finally {
        await screen.unmount();
      }
    }
  } finally {
    window.matchMedia = media;
  }
});

test("branch workspaces keep a useful overview and navigate to a page editor rather than a drawer", async () => {
  const { KitShell, def } = shellHarness();
  const screen = await mount(KitShell, {
    def,
    layout: "page",
    pageOverview: true,
  });
  try {
    const card = screen.element.querySelector('[data-card="simples"] button');
    assert.ok(card);
    assert.equal(card.hasAttribute("aria-haspopup"), false);
    await click(card);
    await waitFor(() => screen.element.querySelector(".skit-editor"));
    assert.equal(
      screen.element.querySelector('.skit-scrim, [role="dialog"]'),
      null,
    );
    const home = [
      ...screen.element.querySelectorAll(".skit-page-nav button"),
    ].find((node) => node.textContent === "settings.teste.areas.inicio.label");
    await click(home);
    assert.ok(screen.element.querySelector('[data-card="simples"]'));
    assert.equal(screen.element.querySelector(".skit-editor"), null);
  } finally {
    await screen.unmount();
  }
});

for (const [width, canvas] of [[375, 375], [1024, 960], [1366, 1280], [1920, 1100]]) {
test(`page preview at viewport ${width} / canvas ${canvas} opens explicitly, returns focus and preserves the editor draft`, async () => {
  const media = window.matchMedia;
  const initialWidth = window.innerWidth;
  const rect = window.HTMLElement.prototype.getBoundingClientRect;
  window.innerWidth = width;
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    return this.matches(".skit-shell")
      ? { x: 0, y: 0, left: 0, top: 0, right: canvas, bottom: 884, width: canvas, height: 884 }
      : rect.call(this);
  };
  window.matchMedia = (query) => ({
    matches: width < 768,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  });
  const { KitShell, def } = shellHarness();
  await withLayout(async () => {
    const screen = await mount(KitShell, {
      def,
      layout: "page",
      preview: React.createElement("p", null, "previa da filial"),
    });
    try {
      assert.equal(screen.element.querySelector(".skit-shell").dataset.previewPlacement, "sheet");
      await click(screen.element.querySelector('[data-panel-link="rascunho"]'));
      await waitFor(() =>
        screen.element.querySelector(".skit-host:not([hidden]) input"),
      );
      await input(
        screen.element.querySelector(".skit-host:not([hidden]) input"),
        "15",
      );
      const opener = screen.element.querySelector(
        '.skit-editor button[aria-label="settings.kit.preview.show"]',
      );
      opener.focus();
      await click(opener);
      const preview = screen.element.querySelector(".skit-preview");
      assert.equal(preview.getAttribute("aria-modal"), "true");
      assert.match(preview.textContent, /previa da filial/);
      assert.equal(document.body.style.overflow, "hidden");
      await waitFor(() => preview.contains(document.activeElement));
      await act(async () => opener.focus());
      assert.ok(preview.contains(document.activeElement), "background focus returns to the modal");
      await click(preview.querySelector(".skit-preview__close"));
      await waitFor(() => document.activeElement === opener);
      assert.equal(
        screen.element.querySelector(".skit-host:not([hidden]) input").value,
        "15",
      );
      assert.equal(screen.element.querySelector(".skit-foot--discard"), null);
      assert.equal(
        screen.element.querySelector(".skit-shell").dataset.previewOpen,
        "false",
      );
      await click(opener);
      const backdrop = screen.element.querySelector(".skit-preview-backdrop");
      assert.ok(backdrop, "a real pointer barrier covers the background");
      await act(async () => backdrop.dispatchEvent(new window.Event("pointerdown", { bubbles: true })));
      await waitFor(() => document.activeElement === opener);
      assert.equal(screen.element.querySelector(".skit-host:not([hidden]) input").value, "15");
      assert.equal(document.body.style.overflow, "");
    } finally {
      await screen.unmount();
    }
  }).finally(() => {
    window.matchMedia = media;
    window.innerWidth = initialWidth;
    window.HTMLElement.prototype.getBoundingClientRect = rect;
  });
});
}

test("the shell opens one-task panels as modal dialogs, moves the focus in and back, traps Tab both ways and asks before discarding a draft", async () => {
  const { KitShell, def, discarded } = shellHarness();
  const sections = React.createElement(
    React.Fragment,
    null,
    React.createElement("button", { type: "button" }, "Minha seguranca"),
    React.createElement(
      "button",
      { type: "button", "aria-current": "page" },
      "Teste",
    ),
    React.createElement("button", { type: "button" }, "Usuarios e cargos"),
  );
  const screen = await mount(KitShell, {
    def,
    saveState: "saved",
    settingsNav: sections,
  });
  const drawer = () => screen.element.querySelector(".skit-drawer");
  const foot = () => drawer().querySelector(".skit-foot");
  const button = (text) =>
    [...screen.element.querySelectorAll("button")].find(
      (node) => node.textContent === text,
    );
  try {
    // O trilho: migalha, resumo de gravacao (o unico status da casca), destinos.
    assert.ok(
      screen.element
        .querySelector(".skit-crumb__button")
        .textContent.includes("settings.tabs.teste"),
    );
    assert.equal(
      screen.element.querySelectorAll('.skit-nav [role="status"]').length,
      1,
    );
    assert.ok(
      screen.element
        .querySelector('.skit-savesum[role="status"]')
        .textContent.includes("settings.kit.save.saved"),
    );
    assert.equal(screen.element.querySelectorAll(".skit-navi").length, 2);
    assert.equal(
      screen.element.querySelector(".skit-navi.is-on").dataset.area,
      "inicio",
    );
    // A migalha abre os MESMOS botoes de secao.
    await click(screen.element.querySelector(".skit-crumb__button"));
    const menu = screen.element.querySelector(".skit-crumb__menu");
    assert.ok(menu.textContent.includes("Usuarios e cargos"));
    // O foco abre na secao em que a pessoa esta; setas, Home e End andam
    // entre as secoes (e dao a volta), sem trocar de secao.
    const items = [...menu.querySelectorAll("button")];
    assert.equal(
      document.activeElement,
      items[1],
      "o foco abre na secao atual",
    );
    await pressKey(menu, "ArrowDown");
    assert.equal(document.activeElement, items[2]);
    await pressKey(menu, "ArrowDown");
    assert.equal(document.activeElement, items[0], "da a volta");
    await pressKey(menu, "ArrowUp");
    assert.equal(document.activeElement, items[2]);
    await pressKey(menu, "Home");
    assert.equal(document.activeElement, items[0]);
    await pressKey(menu, "End");
    assert.equal(document.activeElement, items[2]);
    assert.ok(
      screen.element.querySelector(".skit-crumb__menu"),
      "as setas nao fecham o menu",
    );
    await click(screen.element.querySelector(".skit-crumb__button"));
    // O cartao abre o painel: dialogo modal, rotulado pela pergunta do dono.
    const open = screen.element.querySelector(
      '[data-card="simples"] .skit-card__open',
    );
    open.focus();
    await click(open);
    assert.equal(drawer().hidden, false);
    assert.equal(drawer().dataset.panel, "simples");
    assert.equal(drawer().getAttribute("role"), "dialog");
    assert.equal(drawer().getAttribute("aria-modal"), "true");
    const title = drawer().querySelector("h3");
    assert.equal(drawer().getAttribute("aria-labelledby"), title.id);
    assert.ok(
      title.textContent.includes("settings.teste.panels.simples.question"),
    );
    assert.equal(drawer().querySelectorAll('[role="tab"]').length, 2);
    assert.ok(foot().textContent.includes("settings.kit.footer.simple"));
    // O FOCO ENTRA: sai do cartao e vai para a pergunta do dono.
    await frames(2);
    assert.equal(
      document.activeElement,
      title,
      "o foco vai para o titulo da gaveta",
    );
    assert.notEqual(document.activeElement, open);
    // Tab preso nos DOIS sentidos, inclusive a partir do titulo (tabIndex -1).
    await withLayout(async () => {
      await pressKey(title, "Tab", { shiftKey: true });
      assert.ok(
        drawer().contains(document.activeElement),
        "Shift+Tab a partir do titulo fica na gaveta",
      );
      const inside = [
        ...drawer().querySelectorAll("button:not([disabled])"),
      ].filter((node) => !node.closest("[hidden]"));
      assert.equal(
        document.activeElement,
        inside.at(-1),
        "vai para o ultimo controle",
      );
      await pressKey(document.activeElement, "Tab");
      assert.equal(
        document.activeElement,
        inside[0],
        "do ultimo, Tab volta ao primeiro",
      );
      await pressKey(document.activeElement, "Tab", { shiftKey: true });
      assert.equal(document.activeElement, inside.at(-1));
    });
    // Uma pergunta aberta num campo responde ao Esc ANTES da gaveta, de onde
    // quer que o foco esteja.
    await click(drawer().querySelector('[role="radio"][data-value="c"]'));
    assert.ok(drawer().querySelector(".skit-confirm"));
    foot().querySelector("button").focus();
    await pressKey(foot().querySelector("button"), "Escape");
    await flush();
    assert.equal(
      Boolean(drawer().querySelector(".skit-confirm")),
      false,
      "Esc desistiu da pergunta",
    );
    assert.equal(drawer().hidden, false, "e a gaveta continua aberta");
    // Esc fecha e O FOCO VOLTA ao cartao que abriu.
    await pressKey(drawer(), "Escape");
    await flush();
    assert.equal(drawer().getAttribute("aria-hidden"), "true");
    assert.ok(drawer().hasAttribute("inert"));
    await frames(2);
    assert.equal(document.activeElement, open, "o foco volta ao cartao");
    await waitFor(() => drawer().hidden, "a gaveta encerra a saida visual");
    // Rascunho composto: fechar pergunta no rodape, nunca calado.
    await click(
      screen.element.querySelector('[data-card="rascunho"] .skit-card__open'),
    );
    assert.equal(button("Salvar tempos").disabled, true);
    await input(drawer().querySelector('input[aria-label="minutos"]'), "35");
    assert.equal(button("Salvar tempos").disabled, false);
    assert.ok(
      screen.element
        .querySelector(".skit-savesum")
        .textContent.includes("settings.kit.save.draft"),
    );
    await click(
      drawer().querySelector('button[aria-label="settings.kit.drawer.close"]'),
    );
    assert.equal(drawer().hidden, false);
    assert.ok(foot().textContent.includes("settings.kit.footer.discardAsk"));
    await click(button("settings.kit.footer.keepEditing"));
    assert.equal(
      drawer().querySelector('input[aria-label="minutos"]').value,
      "35",
    );
    // Trocar de area tambem pergunta; "Descartar" descarta e segue.
    await click(screen.element.querySelector('.skit-navi[data-area="outra"]'));
    assert.ok(foot().textContent.includes("settings.kit.footer.discardAsk"));
    await click(button("settings.kit.footer.discardConfirm"));
    await flush();
    assert.deepEqual(discarded, ["35"]);
    assert.equal(drawer().getAttribute("aria-hidden"), "true");
    await waitFor(() => drawer().hidden, "o descarte encerra a saida visual");
    assert.equal(
      screen.element.querySelector(".skit-navi.is-on").dataset.area,
      "outra",
    );
    assert.ok(screen.element.querySelector('[data-card="longe"]'));
  } finally {
    await screen.unmount();
  }
});

test("the shell owns its place: after the app remounts it reopens the same panel and tab and gives the focus back to the control", async () => {
  const { KitShell, def, session } = shellHarness();
  session.resetKitSession();
  // settings-context.tsx: <div key={regionKey}>{children}</div>
  function App({ regionKey, scope }) {
    return React.createElement(
      "div",
      { key: regionKey },
      React.createElement(KitShell, {
        def,
        saveState: "saved",
        sessionScope: scope,
      }),
    );
  }
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  const screen = await mount(App, {
    regionKey: "pt-BR|BRL|America/Sao_Paulo",
    scope: "ana#1",
  });
  const drawer = () => screen.element.querySelector(".skit-drawer");
  const shellNode = () => screen.element.querySelector(".skit-shell");
  try {
    await click(
      screen.element.querySelector('[data-card="simples"] .skit-card__open'),
    );
    await click(drawer().querySelectorAll('[role="tab"]')[1]);
    assert.equal(drawer().dataset.tab, "dois");
    await frames(2);
    // A pessoa escolhe "b" (o toque grava) e o foco esta na opcao.
    const chosen = drawer().querySelector('[role="radio"][data-value="b"]');
    chosen.focus();
    await click(chosen);
    assert.equal(document.activeElement, chosen);
    const before = shellNode();

    // A regiao da filial muda: a arvore inteira remonta.
    clock += 400;
    await screen.render({
      regionKey: "pt-BR|BRL|America/Manaus",
      scope: "ana#1",
    });
    assert.notEqual(shellNode(), before, "a casca remontou de verdade");
    assert.equal(drawer().hidden, false, "a gaveta reabre sozinha");
    assert.equal(drawer().dataset.panel, "simples");
    assert.equal(drawer().dataset.tab, "dois", "na mesma aba");
    assert.equal(
      screen.element.querySelector(".skit-navi.is-on").dataset.area,
      "inicio",
    );
    await frames(4);
    const focused = document.activeElement;
    assert.equal(
      focused.getAttribute("role"),
      "radio",
      "o foco volta para um controle, nao para <body> nem para o titulo",
    );
    assert.equal(
      focused.dataset.value,
      "b",
      "o mesmo controle que a pessoa usou",
    );
    assert.ok(drawer().contains(focused));

    // O prazo conta de quando a casca SAIU da tela, nao de quando a pessoa
    // abriu o painel: mesmo muito tempo depois, a remontagem retoma.
    clock += session.KIT_RESUME_MS + 1_000;
    await screen.render({ regionKey: "outra-chave", scope: "ana#1" });
    assert.equal(drawer().hidden, false, "a casca saiu agora: retoma");
    // Fora do prazo e uma visita nova: a pessoa saiu COM o painel aberto,
    // demorou mais que o prazo e voltou — a aba abre do comeco.
    await screen.render({ regionKey: "vazio", scope: null });
    assert.equal(drawer().hidden, true, "sem identidade nao ha memoria");
    clock += session.KIT_RESUME_MS + 1_000;
    await screen.render({ regionKey: "de-volta", scope: "ana#1" });
    assert.equal(
      drawer().hidden,
      true,
      "passado o prazo, o painel nao reabre sozinho",
    );
    assert.equal(
      screen.element.querySelector(".skit-navi.is-on").dataset.area,
      "inicio",
    );

    // Outra identidade nunca herda o lugar da anterior, mesmo dentro do prazo.
    await click(
      screen.element.querySelector('[data-card="rascunho"] .skit-card__open'),
    );
    assert.equal(drawer().dataset.panel, "rascunho");
    clock += 300;
    await screen.render({ regionKey: "troca", scope: "bia#1" });
    assert.equal(drawer().hidden, true, "outra pessoa comeca do Inicio");
  } finally {
    Date.now = realNow;
    await screen.unmount();
    session.resetKitSession();
  }
});

test("the remote read belongs to the shell: failed, loading and stale are said on the board, on the phone home and on top of the drawer", async () => {
  const { KitShell, def } = shellHarness();
  let retried = 0;
  const remote = (state, extra = {}) => ({
    state,
    updatedAt: 0,
    onRetry: () => (retried += 1),
    surface: "settings-teste",
    areas: ["inicio"],
    panels: ["simples"],
    ...extra,
  });
  const props = (state) => ({
    def,
    saveState: "saved",
    remote: remote(state),
    panelValue: (panel) => `valor de ${panel}`,
    mobileHero: React.createElement("p", { className: "hero" }, "heroi"),
  });
  const screen = await mount(KitShell, props("ready"));
  const $ = (selector) => screen.element.querySelector(selector);
  try {
    // Leitura em dia: o quadro aparece e o resumo pode dizer "Tudo salvo".
    assert.ok($('[data-card="simples"]'));
    assert.ok(
      $(".skit-savesum").textContent.includes("settings.kit.save.saved"),
    );
    // CARREGANDO: nada de "Tudo salvo".
    await screen.render(props("initial-loading"));
    assert.equal(Boolean($('[data-card="simples"]')), false);
    assert.equal(
      $(".skit-boardwrap [data-remote-state]").dataset.remoteState,
      "initial-loading",
    );
    assert.ok(
      $(".skit-savesum").textContent.includes("settings.kit.save.loading"),
    );
    // FALHOU: a fronteira no lugar do quadro, com "tentar de novo".
    await screen.render(props("failed"));
    assert.equal(Boolean($('[data-card="simples"]')), false);
    const failed = $(
      '.skit-boardwrap [data-remote-state="failed"][role="alert"]',
    );
    assert.ok(failed, "a falha de leitura aparece no palco");
    assert.equal(failed.dataset.surface, "settings-teste");
    assert.ok(
      $(".skit-savesum").textContent.includes("settings.kit.save.unread"),
      "o resumo nao afirma o que nao leu",
    );
    await click(failed.querySelector("button"));
    await waitFor(() => retried === 1, "tentar de novo chama a releitura");
    // Gravando, erro e rascunho sao fatos da tela: continuam mandando.
    await screen.render({ ...props("failed"), saveState: "error" });
    assert.ok(
      $(".skit-savesum").textContent.includes("settings.kit.save.error"),
    );
    // VELHA / SEM REDE: o quadro fica, travado, com o aviso.
    await screen.render(props("offline-stale"));
    assert.ok($('[data-card="simples"]'));
    assert.equal(
      $(".skit-boardwrap .remote-data-content").hasAttribute("inert"),
      true,
      "leitura velha trava o quadro",
    );
    assert.ok(
      $(".skit-savesum").textContent.includes("settings.kit.save.unread"),
    );
    // A area que NAO depende da leitura nao ganha fronteira.
    await screen.render(props("failed"));
    await click($('.skit-navi[data-area="outra"]'));
    assert.ok(
      $('[data-card="longe"]'),
      "Entregas-like: o quadro da outra area aparece",
    );
    assert.equal(Boolean($(".skit-boardwrap [data-remote-state]")), false);
  } finally {
    await screen.unmount();
  }

  // CELULAR: o Inicio e de linhas, nao do quadro — e a leitura aparece la.
  const media = window.matchMedia;
  window.matchMedia = (query) => ({
    matches: true,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  });
  const phone = await mount(KitShell, props("ready"));
  const m = (selector) => phone.element.querySelector(selector);
  const mm = (selector) => [...phone.element.querySelectorAll(selector)];
  try {
    assert.equal(m(".skit-shell").dataset.mobile, "true");
    // As linhas do celular: uma por painel do Inicio, com o VALOR ATUAL.
    assert.deepEqual(
      mm(".skit-mcard").map((node) => node.dataset.panel),
      ["simples", "rascunho"],
    );
    assert.ok(
      m('.skit-mcard[data-panel="simples"]').textContent.includes(
        "valor de simples",
      ),
    );
    assert.ok(m(".hero"), "o heroi da aba");
    assert.deepEqual(
      mm(".skit-mtile").map((node) => node.dataset.area),
      ["outra"],
    );
    // A linha abre o MESMO painel, como folha.
    await click(m('.skit-mcard[data-panel="simples"]'));
    assert.equal(m(".skit-drawer").hidden, false);
    assert.equal(m(".skit-drawer").dataset.panel, "simples");
    assert.equal(
      Boolean(m(".skit-drawer__remote")),
      false,
      "leitura em dia: sem aviso na gaveta",
    );
    // FALHOU com o painel aberto: a gaveta diz, em vez de abrir em branco.
    await phone.render(props("failed"));
    const inDrawer = m('.skit-drawer__remote [data-remote-state="failed"]');
    assert.ok(inDrawer, "o topo da gaveta mostra a falha de leitura");
    assert.ok(inDrawer.querySelector("button"), "com tentar de novo");
    await click(m('button[aria-label="settings.kit.drawer.close"]'));
    // E o Inicio do celular mostra a MESMA fronteira no lugar das linhas.
    assert.equal(mm(".skit-mcard").length, 0, "nenhuma linha sem valor");
    assert.equal(Boolean(m(".hero")), false);
    assert.ok(
      m('.skit-mhome [data-remote-state="failed"][role="alert"]'),
      "a falha aparece no Inicio do celular",
    );
    assert.ok(
      m(".skit-savesum").textContent.includes("settings.kit.save.unread"),
    );
    // A area que nao depende da leitura continua com as suas linhas.
    await click(m('.skit-mtile[data-area="outra"]'));
    assert.deepEqual(
      mm(".skit-mcard").map((node) => node.dataset.panel),
      ["longe"],
    );
    assert.equal(Boolean(m(".skit-marea [data-remote-state]")), false);
  } finally {
    window.matchMedia = media;
    await phone.unmount();
  }
});

/** Uma promessa que o teste resolve quando quer (a resposta do servidor "em voo"). */
function pendingReply() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function engineHarness({
  canManage = true,
  data,
  fieldOf,
  scope,
  session,
} = {}) {
  const calls = [];
  const settings = {
    timezone: "America/Sao_Paulo",
    currency: "BRL",
    locale: "pt-BR",
    ...data,
  };
  const control = { fail: null, hold: null, reads: 0 };
  const api = {
    branchSettings: async () => {
      control.reads += 1;
      return { ...settings };
    },
    updateBranchSettings: async (token, patch) => {
      calls.push({ token, patch });
      if (control.hold) await control.hold.promise;
      if (control.fail) throw new Error(control.fail);
      Object.assign(settings, patch);
      return { ...settings };
    },
  };
  const kitSession =
    session ?? loadComponent("components/settings/kit/kit-session.ts");
  const { useBranchSettingsEngine } = loadComponent(
    "components/settings/kit/branch-settings-engine.ts",
    {
      ...kitStubs,
      "../../../lib/api": { api },
      "../../../lib/operator-error": {
        operatorErrorMessage: (error, _t, fallback) =>
          error?.message ?? fallback,
      },
      "./kit-session": kitSession,
    },
  );
  const client = newClient();
  const invalidated = [];
  const invalidate = client.invalidateQueries.bind(client);
  client.invalidateQueries = (filters) => {
    invalidated.push(filters.queryKey);
    return invalidate(filters);
  };
  const engines = {};
  const sessions = [];
  const applyDraft = (update) => sessions.push(update);
  function Probe({ name = "a", token = "session" }) {
    engines[name] = useBranchSettingsEngine({
      token,
      canView: true,
      canManage,
      onSessionChange: applyDraft,
      fieldOf,
      sessionScope: scope,
      tab: "prova",
    });
    return null;
  }
  return {
    Probe,
    client,
    calls,
    patches: () => calls.map((call) => call.patch),
    invalidated,
    sessions,
    control,
    engine: (name = "a") => engines[name],
    kitSession,
  };
}

test("the branch-settings engine sends only what changed, one PATCH at a time, and never without permission", async () => {
  const harness = engineHarness();
  const Two = () =>
    React.createElement(
      React.Fragment,
      null,
      React.createElement(harness.Probe, { name: "a" }),
      React.createElement(harness.Probe, { name: "b" }),
    );
  const screen = await mount(Two, {}, withProviders(harness.client));
  try {
    await waitFor(() => harness.engine().authorityKnown, "a leitura chega");
    assert.equal(harness.engine().writable, true);
    // O mesmo valor nao vai a rede.
    let saved;
    await act(async () => {
      saved = await harness.engine().commit({ currency: "BRL" });
    });
    assert.equal(saved, true);
    assert.deepEqual(harness.calls, []);
    // So o que mudou vai no PATCH, e o campo diz "Salvo" com a hora.
    await act(async () => {
      saved = await harness
        .engine()
        .commit({ currency: "USD", locale: "pt-BR" });
    });
    assert.equal(saved, true);
    assert.deepEqual(harness.patches(), [{ currency: "USD" }]);
    assert.equal(harness.engine().fields.currency.state, "saved");
    assert.ok(harness.engine().fields.currency.savedAt > 0);
    assert.equal(harness.engine().fields.locale, undefined);
    assert.equal(
      harness.engine().data.currency,
      "USD",
      "a resposta entra no cache da tela",
    );
    // A regionalizacao (dinheiro, data e idioma de TODAS as telas) e lida de novo.
    assert.ok(
      harness.invalidated.some((key) => key[0] === "branch-regionalization"),
    );
    assert.ok(harness.invalidated.some((key) => key[0] === "settings"));
    // O rascunho das outras secoes e reconhecido pela gravacao.
    assert.equal(typeof harness.sessions.at(-1), "function");
    assert.equal(harness.sessions.at(-1)(null), null);

    // UM PATCH POR VEZ. Dois toques no mesmo instante (o render ainda nao
    // contou que esta gravando) e um toque de OUTRA montagem da aba: enquanto
    // a primeira resposta nao chega, nenhum outro PATCH sai.
    harness.control.hold = pendingReply();
    let first;
    let second;
    let other;
    await act(async () => {
      first = harness.engine("a").commit({ timezone: "America/Manaus" });
      second = harness.engine("a").commit({ locale: "en-US" });
      other = harness.engine("b").commit({ currency: "EUR" });
      await Promise.resolve();
    });
    // (Se algum deles tivesse ido ao servidor, ficaria pendente na resposta
    // presa: o teste nao espera para sempre, diz que ficou pendente.)
    const settled = (promise) =>
      Promise.race([
        promise,
        new Promise((done) => setTimeout(() => done("foi ao servidor"), 150)),
      ]);
    assert.equal(await settled(second), false, "o segundo toque nao grava");
    assert.equal(await settled(other), false, "a outra montagem tambem espera");
    assert.deepEqual(
      harness.patches().slice(1),
      [{ timezone: "America/Manaus" }],
      "so um PATCH em voo",
    );
    assert.equal(harness.engine("a").saving, true);
    await act(async () => {
      harness.control.hold.resolve();
      await first;
    });
    harness.control.hold = null;
    assert.equal(harness.engine("a").saving, false);
    assert.equal(harness.patches().length, 2);
  } finally {
    await screen.unmount();
    harness.client.clear();
  }

  const reader = engineHarness({ canManage: false });
  const readOnly = await mount(reader.Probe, {}, withProviders(reader.client));
  try {
    await waitFor(() => reader.engine().authorityKnown);
    assert.equal(reader.engine().writable, false);
    let saved;
    await act(async () => {
      saved = await reader.engine().commit({ currency: "EUR" });
    });
    assert.equal(saved, false);
    assert.deepEqual(reader.calls, [], "sem settings.manage nada sai da tela");
  } finally {
    await readOnly.unmount();
    reader.client.clear();
  }
});

test("a refused save keeps the REQUESTED value: 'Tentar de novo' sends it again, and what the server would refuse never leaves the screen", async () => {
  const fieldOf = (key) =>
    ({
      lateOrderThresholdMinutes: { type: "number", min: 1, max: 600 },
      criticalOrderThresholdMinutes: { type: "number", min: 1, max: 600 },
      allowDiscounts: { type: "toggle" },
    })[key];
  const harness = engineHarness({
    data: {
      lateOrderThresholdMinutes: 20,
      criticalOrderThresholdMinutes: 35,
      allowDiscounts: true,
    },
    fieldOf,
  });
  const screen = await mount(harness.Probe, {}, withProviders(harness.client));
  try {
    await waitFor(() => harness.engine().authorityKnown);
    // O servidor recusa: o motivo fica no campo, e o valor gravado nao muda.
    harness.control.fail = "Servico indisponivel.";
    await act(async () => {
      await harness.engine().commit({ currency: "EUR" });
    });
    assert.equal(harness.engine().fields.currency.state, "error");
    assert.equal(
      harness.engine().fields.currency.message,
      "Servico indisponivel.",
    );
    assert.equal(harness.engine().failure, "Servico indisponivel.");
    assert.equal(harness.engine().data.currency, "BRL");
    // "Tentar de novo" reenvia o que a pessoa PEDIU (EUR), nao o gravado.
    harness.control.fail = null;
    let retried;
    await act(async () => {
      retried = await harness.engine().retry("currency");
    });
    assert.equal(retried, true);
    assert.deepEqual(
      harness.patches(),
      [{ currency: "EUR" }, { currency: "EUR" }],
      "o segundo PATCH leva o valor pedido",
    );
    assert.equal(harness.engine().fields.currency.state, "saved");
    assert.equal(harness.engine().failure, null);
    assert.equal(harness.engine().data.currency, "EUR");
    // Sem pedido anterior nao ha o que reenviar.
    await act(async () => {
      retried = await harness.engine().retry("locale");
    });
    assert.equal(retried, false);
    assert.equal(harness.patches().length, 2);

    // NUMERO fora do limite ou vazio: barrado antes do PATCH, com a frase do
    // formulario de sempre, sem "tentar de novo".
    let saved;
    await act(async () => {
      saved = await harness.engine().commit({ lateOrderThresholdMinutes: 0 });
    });
    assert.equal(saved, false);
    assert.deepEqual(harness.engine().fields.lateOrderThresholdMinutes, {
      state: "error",
      retryable: false,
      message: 'settings.fieldErrors.belowMin|{"min":1,"max":600}',
    });
    await act(async () => {
      saved = await harness
        .engine()
        .commit({ lateOrderThresholdMinutes: null });
    });
    assert.equal(
      harness.engine().fields.lateOrderThresholdMinutes.message,
      'settings.fieldErrors.empty|{"min":1,"max":600}',
    );
    await act(async () => {
      saved = await harness.engine().commit({ lateOrderThresholdMinutes: 601 });
    });
    assert.equal(
      harness.engine().fields.lateOrderThresholdMinutes.message,
      'settings.fieldErrors.aboveMax|{"min":1,"max":600}',
    );
    // REGRA CRUZADA do servidor (critico >= atraso): barrada antes do PATCH.
    await act(async () => {
      saved = await harness
        .engine()
        .commit({ criticalOrderThresholdMinutes: 10 });
    });
    assert.equal(saved, false);
    assert.deepEqual(harness.engine().fields.criticalOrderThresholdMinutes, {
      state: "error",
      retryable: false,
      message: "settings.rules.criticalBelowLate",
    });
    assert.equal(harness.patches().length, 2, "nada disso saiu da tela");
    // O valor valido grava.
    await act(async () => {
      saved = await harness
        .engine()
        .commit({ criticalOrderThresholdMinutes: 45 });
    });
    assert.equal(saved, true);
    assert.deepEqual(harness.patches().at(-1), {
      criticalOrderThresholdMinutes: 45,
    });
  } finally {
    await screen.unmount();
    harness.client.clear();
  }
});

test("a reply for another identity never enters this cache, and a stale or offline read locks the save", async () => {
  const harness = engineHarness();
  const screen = await mount(
    harness.Probe,
    { token: "ana" },
    withProviders(harness.client),
  );
  try {
    await waitFor(() => harness.engine().authorityKnown);
    // A resposta chega DEPOIS de a identidade trocar (outra filial, outra
    // sessao): o cache atual nao recebe o dado da anterior.
    harness.control.hold = pendingReply();
    let save;
    await act(async () => {
      save = harness.engine().commit({ currency: "USD" });
      await Promise.resolve();
    });
    assert.deepEqual(harness.calls, [
      { token: "ana", patch: { currency: "USD" } },
    ]);
    await screen.render({ token: "bia" });
    await act(async () => {
      harness.control.hold.resolve();
      await save;
    });
    harness.control.hold = null;
    await flush();
    assert.ok(
      harness.invalidated.some(
        (key) => key.length === 1 && key[0] === "branch-settings",
      ),
      "em vez de aceitar a resposta, a leitura atual e refeita",
    );
    assert.equal(
      harness.engine().fields.currency?.state === "saved",
      false,
      "a tela de quem entrou nao diz Salvo",
    );
    assert.equal(harness.engine().lastSavedAt, null);

    // LEITURA VELHA / SEM REDE: nao e autoridade, nada grava.
    await waitFor(() => harness.engine().authorityKnown, "a releitura chega");
    const before = harness.calls.length;
    await act(async () => {
      window.dispatchEvent(new window.Event("offline"));
    });
    await flush();
    assert.equal(harness.engine().state, "offline-stale");
    assert.equal(harness.engine().authorityKnown, false);
    assert.equal(harness.engine().editable, false);
    assert.equal(harness.engine().writable, false);
    let saved;
    await act(async () => {
      saved = await harness.engine().commit({ locale: "en-US" });
    });
    assert.equal(saved, false);
    assert.equal(harness.calls.length, before, "sem rede, nenhum PATCH");
    assert.equal(
      harness.engine().remote.state,
      "offline-stale",
      "e a casca recebe o estado para dizer por que",
    );
    await act(async () => {
      window.dispatchEvent(new window.Event("online"));
    });
  } finally {
    await screen.unmount();
    harness.client.clear();
  }
});

test("'Salvo as HH:MM' survives the remount for the same identity, for a while, and never for another identity", async () => {
  const session = loadComponent("components/settings/kit/kit-session.ts");
  session.resetKitSession();
  const harness = engineHarness({ scope: "ana#1", session });
  function App({ regionKey }) {
    return React.createElement(
      "div",
      { key: regionKey },
      React.createElement(harness.Probe, {}),
    );
  }
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  const screen = await mount(
    App,
    { regionKey: "sp" },
    withProviders(harness.client),
  );
  try {
    await waitFor(() => harness.engine().authorityKnown);
    await act(async () => {
      await harness.engine().commit({ timezone: "America/Manaus" });
    });
    const at = harness.engine().fields.timezone.savedAt;
    assert.equal(at, clock);
    // A gravacao trocou a regiao: a arvore remonta. O selo volta da memoria.
    clock += 500;
    await screen.render({ regionKey: "manaus" });
    assert.deepEqual(
      harness.engine().fields.timezone,
      { state: "saved", savedAt: at },
      "o campo continua dizendo Salvo, com a hora",
    );
    assert.equal(harness.engine().lastSavedAt, at, "e o resumo tambem");
    // Passado o prazo, o selo nao volta (o valor pode ter mudado por outra mao).
    clock += session.KIT_SAVED_MARK_MS + 1;
    await screen.render({ regionKey: "mais-tarde" });
    assert.equal(harness.engine().fields.timezone, undefined);
    assert.equal(harness.engine().lastSavedAt, null);
  } finally {
    Date.now = realNow;
    await screen.unmount();
    harness.client.clear();
  }
  // Outra identidade nao le a memoria da anterior.
  assert.deepEqual(
    session.kitFreshSaves(session.kitTabMemory("bia#1", "prova"), Date.now()),
    { fields: {}, lastSavedAt: null },
  );
  session.resetKitSession();
});

/*
 * UMA SEGUNDA SECAO PELO KIT (verificacao de 11/10/2026, M7). A aba Geral so
 * tem campo de escolha; as outras secoes sao 39 interruptores e 12 numeros.
 * Esta aba de PROVA (so teste) monta dois grupos de verdade de
 * `settings.config.ts` — "Pedidos" (4 interruptores) e "Producao" (numeros e
 * a regra cruzada critico >= atraso) — pela MESMA casca, gaveta, rodape,
 * cartao, motor e campos que as proximas abas vao usar.
 */
function provaTab({ canManage = true } = {}) {
  const config = loadComponent("components/settings/settings.config.ts");
  const group = (id) =>
    config.settingGroups.find((item) => item.id === id).rows;
  const fieldByKey = new Map(
    config.settingGroups
      .flatMap((item) => item.rows)
      .map((row) => [row.key, row]),
  );
  const calls = [];
  const control = { fail: null };
  const settings = Object.fromEntries(
    [...fieldByKey.values()].map((row) => [
      row.key,
      row.type === "toggle"
        ? true
        : row.type === "number"
          ? (row.min ?? 0) + 10
          : row.options?.[0].value,
    ]),
  );
  Object.assign(settings, {
    lateOrderThresholdMinutes: 20,
    criticalOrderThresholdMinutes: 35,
  });
  const api = {
    branchSettings: async () => ({ ...settings }),
    updateBranchSettings: async (_token, patch) => {
      calls.push(patch);
      if (control.fail) throw new Error(control.fail);
      Object.assign(settings, patch);
      return { ...settings };
    },
  };
  const context = loadComponent("components/settings/kit/kit-context.ts");
  const session = loadComponent("components/settings/kit/kit-session.ts");
  const stubs = {
    ...kitStubs,
    "./kit-context": context,
    "./kit-session": session,
    "../../../lib/api": { api },
    "../../../lib/operator-error": {
      operatorErrorMessage: (error, _t, fallback) => error?.message ?? fallback,
    },
  };
  const fieldsKit = loadComponent(
    "components/settings/kit/kit-fields.tsx",
    stubs,
  );
  const inputs = loadComponent("components/settings/kit/kit-inputs.tsx", {
    ...stubs,
    "./kit-fields": fieldsKit,
  });
  const { KitBranchField } = loadComponent(
    "components/settings/kit/KitBranchField.tsx",
    { ...stubs, "./kit-fields": fieldsKit, "./kit-inputs": inputs },
  );
  const { useBranchSettingsEngine } = loadComponent(
    "components/settings/kit/branch-settings-engine.ts",
    stubs,
  );
  const { KitShell } = loadComponent("components/settings/kit/KitShell.tsx", {
    ...stubs,
    "./kit-fields": fieldsKit,
  });
  const { KitCard, KitBoard } = loadComponent(
    "components/settings/kit/KitCard.tsx",
    stubs,
  );
  const icon = () => React.createElement("svg");
  const Engine = React.createContext(null);
  const panelOf = (rows) =>
    function Panel() {
      const engine = React.useContext(Engine);
      context.useKitPanelChrome({ footer: { mode: "simple" } });
      return React.createElement(
        "div",
        { className: "skit-pbody" },
        rows.map((row) =>
          React.createElement(KitBranchField, {
            key: row.key,
            field: row,
            engine,
          }),
        ),
      );
    };
  const def = {
    id: "prova",
    i18n: "settings.prova",
    areas: [{ id: "inicio", icon, tone: "brand" }],
    panels: {
      pedidos: {
        id: "pedidos",
        area: "inicio",
        icon,
        tabs: [],
        save: "simple",
      },
      producao: {
        id: "producao",
        area: "inicio",
        icon,
        tabs: [],
        save: "simple",
      },
    },
    boards: {
      inicio: () =>
        React.createElement(
          KitBoard,
          { area: "inicio" },
          React.createElement(KitCard, { panel: "pedidos", value: "4 regras" }),
          React.createElement(KitCard, { panel: "producao", value: "tempos" }),
        ),
    },
    panelComponents: {
      pedidos: panelOf(group("orders")),
      producao: panelOf(group("production")),
    },
  };
  // Como no painel de verdade, a funcao do rascunho e a MESMA a cada render
  // (o motor a usa como identidade de quem pediu a gravacao).
  const applyDraft = () => undefined;
  const fieldOf = (key) => fieldByKey.get(key);
  function ProvaTab() {
    const engine = useBranchSettingsEngine({
      token: "session",
      canView: true,
      canManage,
      onSessionChange: applyDraft,
      tab: "prova",
      surface: "settings-prova",
      fieldOf,
    });
    return React.createElement(
      Engine.Provider,
      { value: engine },
      React.createElement(KitShell, {
        def,
        remote: engine.remote,
        saveState: engine.saving
          ? "saving"
          : engine.failure
            ? "error"
            : canManage
              ? "saved"
              : "readonly",
        savedAt: engine.lastSavedAt,
        failure: engine.failure,
      }),
    );
  }
  return {
    ProvaTab,
    calls,
    control,
    settings,
    orders: group("orders"),
    production: group("production"),
    client: newClient(),
  };
}

test("a second section, made of toggles and numbers, runs through the same shell, drawer, engine and fields", async () => {
  const prova = provaTab();
  assert.equal(prova.orders.length, 4);
  assert.ok(
    prova.orders.every((row) => row.type === "toggle"),
    "Pedidos sao 4 interruptores",
  );
  assert.ok(
    prova.production.some((row) => row.type === "number"),
    "Producao tem numeros",
  );
  const screen = await mount(prova.ProvaTab, {}, withProviders(prova.client));
  const $ = (selector) => screen.element.querySelector(selector);
  const drawer = () => $(".skit-drawer");
  const field = (key) => drawer().querySelector(`[data-field="${key}"]`);
  try {
    await waitFor(
      () => $('[data-card="pedidos"]'),
      "o quadro aparece com a leitura",
    );
    assert.ok(
      $(".skit-savesum").textContent.includes("settings.kit.save.saved"),
    );
    // INTERRUPTOR: o toque grava so a chave, e o campo diz "Salvo".
    await click($('[data-card="pedidos"] .skit-card__open'));
    await waitFor(
      () => drawer().querySelectorAll('input[role="switch"]').length === 4,
      "os quatro interruptores do grupo",
    );
    const key = prova.orders[0].key;
    const toggle = () => field(key).querySelector('input[role="switch"]');
    assert.equal(toggle().checked, true);
    assert.ok(
      field(key).textContent.includes(prova.orders[0].labelKey),
      "o rotulo declarado em settings.config",
    );
    assert.ok(
      field(key).textContent.includes(prova.orders[0].descriptionKey),
      "e a ajuda",
    );
    await click(toggle());
    await waitFor(() => prova.calls.length === 1, "o PATCH do interruptor");
    assert.deepEqual(prova.calls[0], { [key]: false });
    await waitFor(
      () => field(key).querySelector(".skit-fst--saved"),
      "Salvo no proprio campo",
    );
    assert.equal(toggle().checked, false);
    assert.ok(
      $(".skit-savesum").textContent.includes("settings.kit.save.savedAt"),
      "e no resumo, com a hora",
    );
    // Recusa do servidor: o interruptor volta ao gravado, o motivo aparece e
    // "Tentar de novo" reenvia o que foi PEDIDO.
    prova.control.fail = "Fora do ar.";
    await click(toggle());
    await waitFor(
      () => field(key).querySelector(".skit-field__error"),
      "o motivo no campo",
    );
    assert.equal(
      toggle().checked,
      false,
      "o interruptor mostra o valor gravado",
    );
    assert.ok(field(key).textContent.includes("Fora do ar."));
    assert.ok(
      $(".skit-savesum").textContent.includes("settings.kit.save.error"),
    );
    prova.control.fail = null;
    await click(field(key).querySelector(".skit-field__retry"));
    await waitFor(() => prova.calls.length === 3, "o reenvio");
    assert.deepEqual(prova.calls[2], { [key]: true }, "com o valor pedido");
    await waitFor(() => toggle().checked === true);

    // NUMERO: grava ao sair do campo; fora do limite ou contra a regra
    // cruzada, o motivo aparece no campo e nada sai da tela.
    await click(
      drawer().querySelector('button[aria-label="settings.kit.drawer.close"]'),
    );
    await click($('[data-card="producao"] .skit-card__open'));
    await waitFor(
      () => field("lateOrderThresholdMinutes"),
      "os numeros do grupo",
    );
    const number = (name) => field(name).querySelector('input[type="number"]');
    const blur = (node) =>
      act(async () =>
        node.dispatchEvent(
          new window.FocusEvent("focusout", { bubbles: true }),
        ),
      );
    assert.equal(number("lateOrderThresholdMinutes").value, "20");
    assert.equal(number("lateOrderThresholdMinutes").getAttribute("min"), "1");
    await input(number("lateOrderThresholdMinutes"), "25");
    await blur(number("lateOrderThresholdMinutes"));
    await waitFor(() => prova.calls.length === 4, "o PATCH do numero");
    assert.deepEqual(prova.calls[3], { lateOrderThresholdMinutes: 25 });
    await waitFor(() =>
      field("lateOrderThresholdMinutes").querySelector(".skit-fst--saved"),
    );
    // Vazio vai como "informe um numero", nunca como zero.
    await input(number("lateOrderThresholdMinutes"), "");
    await blur(number("lateOrderThresholdMinutes"));
    await waitFor(() =>
      field("lateOrderThresholdMinutes").querySelector(".skit-field__error"),
    );
    assert.ok(
      field("lateOrderThresholdMinutes").textContent.includes(
        "settings.fieldErrors.empty",
      ),
    );
    assert.equal(
      number("lateOrderThresholdMinutes").getAttribute("aria-invalid"),
      "true",
    );
    assert.equal(
      Boolean(
        field("lateOrderThresholdMinutes").querySelector(".skit-field__retry"),
      ),
      false,
    );
    // Regra cruzada: critico (35) abaixo do atraso pedido.
    await input(number("criticalOrderThresholdMinutes"), "10");
    await blur(number("criticalOrderThresholdMinutes"));
    await waitFor(() =>
      field("criticalOrderThresholdMinutes").querySelector(
        ".skit-field__error",
      ),
    );
    assert.ok(
      field("criticalOrderThresholdMinutes").textContent.includes(
        "settings.rules.criticalBelowLate",
      ),
    );
    assert.equal(
      prova.calls.length,
      4,
      "nenhum PATCH para valor que o servidor recusaria",
    );
    await input(number("criticalOrderThresholdMinutes"), "50");
    await blur(number("criticalOrderThresholdMinutes"));
    await waitFor(() => prova.calls.length === 5);
    assert.deepEqual(prova.calls[4], { criticalOrderThresholdMinutes: 50 });
  } finally {
    await screen.unmount();
    prova.client.clear();
  }

  // Quem so le ve os mesmos campos, travados, e nada grava.
  const reader = provaTab({ canManage: false });
  const readOnly = await mount(
    reader.ProvaTab,
    {},
    withProviders(reader.client),
  );
  try {
    await waitFor(() =>
      readOnly.element.querySelector('[data-card="pedidos"]'),
    );
    assert.ok(
      readOnly.element
        .querySelector(".skit-savesum")
        .textContent.includes("settings.kit.save.readonly"),
    );
    await click(
      readOnly.element.querySelector('[data-card="pedidos"] .skit-card__open'),
    );
    await waitFor(
      () =>
        readOnly.element.querySelectorAll('.skit-drawer input[role="switch"]')
          .length === 4,
    );
    const switches = [
      ...readOnly.element.querySelectorAll('.skit-drawer input[role="switch"]'),
    ];
    assert.ok(switches.every((node) => node.disabled));
    await click(switches[0]);
    assert.deepEqual(reader.calls, []);
  } finally {
    await readOnly.unmount();
    reader.client.clear();
  }
});

test("opening a panel preserves the board and hidden panel render counts", async () => {
  const { KitShell, def, renders } = shellHarness();
  const idle = window.requestIdleCallback;
  window.requestIdleCallback = (run) => setTimeout(run, 0);
  window.cancelIdleCallback = (handle) => clearTimeout(handle);
  const screen = await mount(KitShell, {
    def,
    saveState: "saved",
    prewarm: ["simples"],
  });
  try {
    // Os paineis leves montam ESCONDIDOS quando a aba fica ociosa.
    await waitFor(
      () => screen.element.querySelector('[data-panel-host="simples"]'),
      "o painel leve monta no ocioso",
    );
    assert.equal(
      screen.element.querySelector('[data-panel-host="simples"]').hidden,
      true,
    );
    assert.equal(
      screen.element.querySelector(".skit-drawer").hidden,
      true,
      "montar nao abre a gaveta",
    );
    assert.equal(
      Boolean(screen.element.querySelector('[data-panel-host="rascunho"]')),
      false,
      "so os pedidos",
    );
    // Abrir OUTRO painel: o quadro nao redesenha, e o painel escondido tambem nao.
    const boardBefore = renders.board;
    const hiddenBefore = renders.simples;
    await click(
      screen.element.querySelector('[data-card="rascunho"] .skit-card__open'),
    );
    await waitFor(
      () =>
        screen.element.querySelector('[data-panel-host="rascunho"]')?.hidden ===
        false,
      "o corpo aparece",
    );
    assert.equal(
      renders.board,
      boardBefore,
      "abrir um painel nao redesenha os cartoes do quadro",
    );
    assert.equal(
      renders.simples,
      hiddenBefore,
      "nem o painel que esta montado e escondido",
    );
    // E o corpo do painel anterior nunca aparece no lugar do novo.
    assert.equal(
      screen.element.querySelector('[data-panel-host="simples"]').hidden,
      true,
    );
  } finally {
    window.requestIdleCallback = idle;
    await screen.unmount();
  }
});
