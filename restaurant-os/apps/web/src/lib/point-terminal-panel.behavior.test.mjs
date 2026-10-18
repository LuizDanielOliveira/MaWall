import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  deferred,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { loadCatalogWithParts } from "./locale-catalog.mjs";

/*
 * O PAINEL DA MAQUININHA — montado (auditoria de testes, item 12, fase 2,
 * continuacao).
 *
 * `point-terminal-panel-contract.test.mjs` lia o painel, o servico, o porto,
 * o controller, a folha e os dois catalogos como texto. O lado do SERVIDOR ja
 * era executado: `payment-terminals.reconcile.spec` (discover reconcilia o
 * modo e devolve o retrato; provedor fora do ar vira 503 com o setimo motivo),
 * `payment-terminals.release-wall.spec` (a parede deixa ver e desfazer) e o
 * teto do apelido no DTO, agora afirmado la tambem. Aqui o `PointTerminalPanel`
 * real roda com o react-query real:
 *
 *   - trocar a maquininha ativa (reativar outra ou parear uma nova) pede
 *     confirmacao dizendo qual sai do ar, e "manter" nao chama nada;
 *   - sob a parede de release a lista e o desemparelhar ficam; procurar,
 *     parear e reativar somem; enquanto a autoridade nao chegou, nada e lido;
 *   - o discover ADOTA o retrato do servidor (o modo real aparece na linha);
 *   - a recusa do provedor sai traduzida, e a frase do modo autonomo aponta o
 *     botao que existe nesta tela;
 *   - o modo autonomo tem saida, o apelido respeita o teto e a busca vazia
 *     fecha;
 *   - os subcomponentes nao remontam a cada tecla (o foco nao se perde), a
 *     confirmacao recebe o foco, o radiogroup anda por setas e a dica e ligada
 *     ao campo;
 *   - o progresso e o bloqueio sao escopados ao aparelho da acao.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const i18next = require("i18next");

// jsdom nao tem `CSS.escape`; os navegadores tem. Os ids dos testes sao simples.
globalThis.CSS ??= { escape: (value) => String(value) };

const keyT = (key, values) =>
  values ? `${key} ${Object.values(values).join(" ")}` : key;

const terminal = (publicId, overrides = {}) => ({
  publicId,
  label: publicId === "term-a" ? "Salao" : "Balcao",
  deviceId: `PAX_${publicId.toUpperCase().replace("-", "_")}`,
  acceptsRemoteOrders: true,
  active: false,
  lastSeenAt: "2026-10-10T10:00:00Z",
  ...overrides,
});
const READY = {
  status: "ready",
  releaseCapabilitiesKnown: true,
  releaseCapabilities: { TERMINAL_PAYMENTS: true },
};

test("indicadores separam aparelhos registrados de disponibilidade e nao comprovam conexao", async () => {
  const view = await panel({
    terminals: [terminal("term-a", { active: true })],
    flags: { ...READY, releaseCapabilities: { TERMINAL_PAYMENTS: false } },
  });
  try {
    await waitFor(() => view.element.querySelector(".pws-facts"));
    const values = [...view.element.querySelectorAll(".pws-facts dd")].map(
      (node) => node.textContent,
    );
    assert.deepEqual(values, [
      "1",
      "Salao",
      "settings.personalWorkspace.receiving.blocked",
    ]);
    assert.equal(
      view.element.querySelector('[aria-current="step"]').textContent,
      "2settings.personalWorkspace.receiving.terminal",
    );
    assert.deepEqual(
      view.calls.map((call) => call[0]),
      ["list"],
    );
    assert.ok(
      view.element.textContent.includes(
        "settings.personalWorkspace.receiving.deviceHint",
      ),
    );
  } finally {
    await view.cleanup();
  }
});

async function panel({
  terminals = [],
  flags = READY,
  translate = keyT,
  api: overrides = {},
} = {}) {
  const calls = [];
  const state = { flags, retrato: { accountLinked: true, terminals } };
  const record =
    (name, answer) =>
    async (_token, ...args) => {
      calls.push([name, ...args]);
      return answer(...args);
    };
  const api = {
    paymentTerminals: {
      list: record("list", () => state.retrato),
      discover: record("discover", () => ({
        devices: [],
        panel: state.retrato,
      })),
      pair: record("pair", () => state.retrato),
      activate: record("activate", () => state.retrato),
      unpair: record("unpair", () => ({ ...state.retrato, unpaired: null })),
      ...overrides,
    },
  };
  const { PointTerminalPanel } = loadComponent(
    "components/settings/PointTerminalPanel.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "../../lib/api": { api },
      "../../app/use-effective-feature-flags": {
        useEffectiveFeatureFlags: () => state.flags,
      },
      "../../ui/formatters": { formatDateTime: (iso) => iso },
    },
  );
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(
    PointTerminalPanel,
    { token: "fixture", canManage: true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  const all = (selector) => [...view.element.querySelectorAll(selector)];
  const q = (selector) => view.element.querySelector(selector);
  const row = (publicId) => q(`[data-ptp-device="${publicId}"]`);
  const button = (root, text) =>
    [...(root ?? view.element).querySelectorAll("button")].find(
      (node) => node.textContent.trim() === text,
    ) ?? null;
  return {
    ...view,
    calls,
    state,
    client,
    q,
    all,
    row,
    button,
    names: () => calls.map(([name]) => name),
    async ready() {
      await waitFor(() => q(".ptp__card"), "o painel nao carregou");
    },
    async cleanup() {
      await view.unmount();
      client.clear();
    },
  };
}

async function translator(locale) {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng: locale,
    resources: {
      [locale]: {
        translation: await loadCatalogWithParts(locale, ["settings"]),
      },
    },
    interpolation: { escapeValue: false },
  });
  return i18n.t.bind(i18n);
}

/* ------------------------- trocar a maquininha ativa ------------------------- */

test("reativar outra maquininha pede confirmacao dizendo qual sai do ar", async () => {
  const view = await panel({
    terminals: [terminal("term-a", { active: true }), terminal("term-b")],
  });
  try {
    await view.ready();
    await click(
      view.button(
        view.row("term-b"),
        "settings.pointTerminal.actions.activate",
      ),
    );
    const dialog = view.q("[data-ptp-switch-confirm]");
    assert.ok(dialog, "a troca abre a confirmacao");
    assert.equal(dialog.getAttribute("role"), "alertdialog");
    assert.ok(document.activeElement === dialog, "a confirmacao recebe o foco");
    assert.match(
      dialog.textContent,
      /settings\.pointTerminal\.switchActive\.body Salao Balcao/,
    );
    assert.deepEqual(view.names(), ["list"], "nada sai antes de confirmar");

    await click(
      view.button(dialog, "settings.pointTerminal.actions.keepCurrent"),
    );
    assert.equal(dialog.hasAttribute("inert"), true);
    assert.equal(dialog.getAttribute("aria-hidden"), "true");
    await click(
      view.button(dialog, "settings.pointTerminal.switchActive.confirm Balcao"),
    );
    assert.deepEqual(view.names(), ["list"], "manter a atual nao chama nada");

    await click(
      view.button(
        view.row("term-b"),
        "settings.pointTerminal.actions.activate",
      ),
    );
    await click(
      view.button(
        view.q("[data-ptp-switch-confirm]"),
        "settings.pointTerminal.switchActive.confirm Balcao",
      ),
    );
    await waitFor(() => view.names().includes("activate"));
    assert.deepEqual(view.calls.at(-1), ["activate", "term-b"]);
    await waitFor(
      () =>
        !view.q("[data-ptp-switch-confirm]") ||
        view.q("[data-ptp-switch-confirm]").hasAttribute("inert"),
    );
    await act(() => new Promise((resolve) => setTimeout(resolve, 180)));
    assert.equal(view.q("[data-ptp-switch-confirm]"), null);
  } finally {
    await view.cleanup();
  }
});

test("sem maquininha ativa, reativar vai direto; parear com uma ativa pede confirmacao", async () => {
  const devices = [
    { id: "PAX_NOVA", label: "Nova do terraco", acceptsRemoteOrders: true },
  ];
  const lone = await panel({ terminals: [terminal("term-b")] });
  try {
    await lone.ready();
    await click(
      lone.button(
        lone.row("term-b"),
        "settings.pointTerminal.actions.activate",
      ),
    );
    await waitFor(() => lone.names().includes("activate"));
    assert.equal(lone.q("[data-ptp-switch-confirm]") == null, true);
  } finally {
    await lone.cleanup();
  }

  const view = await panel({
    terminals: [terminal("term-a", { active: true })],
    api: {
      discover: async () => ({
        devices,
        panel: {
          accountLinked: true,
          terminals: [terminal("term-a", { active: true })],
        },
      }),
    },
  });
  try {
    await view.ready();
    await click(view.button(null, "settings.pointTerminal.actions.rediscover"));
    await waitFor(() => view.q(".ptp__discover"));
    await click(view.button(null, "settings.pointTerminal.actions.pair"));
    const dialog = view.q("[data-ptp-switch-confirm]");
    assert.ok(dialog, "parear com uma ativa tambem e uma troca");
    assert.match(
      dialog.textContent,
      /switchActive\.body Salao Nova do terraco/,
    );
    assert.equal(view.names().includes("pair"), false);
    await click(
      view.button(
        dialog,
        "settings.pointTerminal.switchActive.confirm Nova do terraco",
      ),
    );
    await waitFor(() => view.names().includes("pair"));
    assert.deepEqual(view.calls.at(-1), [
      "pair",
      "PAX_NOVA",
      "Nova do terraco",
    ]);
  } finally {
    await view.cleanup();
  }
});

/* ---------------------------- a parede de release ---------------------------- */

test("sob a parede de release a lista e o desemparelhar ficam; procurar e reativar somem", async () => {
  const view = await panel({
    terminals: [
      terminal("term-a", { active: true, acceptsRemoteOrders: false }),
      terminal("term-b"),
    ],
    flags: {
      status: "ready",
      releaseCapabilitiesKnown: true,
      releaseCapabilities: { TERMINAL_PAYMENTS: false },
    },
  });
  try {
    await view.ready();
    assert.deepEqual(
      view.names(),
      ["list"],
      "a lista e lida mesmo com a parede",
    );
    const notice = view.q(".ptp__notice");
    assert.ok(notice, "faixa informativa, nao a pintura de erro");
    assert.equal(notice.getAttribute("role"), "status");
    assert.match(
      notice.textContent,
      /releaseOffExit/,
      "diz que da para desfazer",
    );
    assert.equal(view.q(".ptp__failure") == null, true);
    assert.equal(
      view.q(".ptp__head p").textContent,
      "settings.pointTerminal.subtitleReleaseOff",
    );
    for (const id of ["term-a", "term-b"]) {
      assert.ok(
        view.button(view.row(id), "settings.pointTerminal.actions.unpair"),
        `${id}: desemparelhar continua`,
      );
    }
    assert.ok(
      view.button(
        view.row("term-a"),
        "settings.pointTerminal.actions.enableRemote",
      ) == null,
    );
    assert.ok(
      view.button(
        view.row("term-b"),
        "settings.pointTerminal.actions.activate",
      ) == null,
    );
    assert.ok(
      view.button(null, "settings.pointTerminal.actions.rediscover") == null,
    );
  } finally {
    await view.cleanup();
  }
});

test("enquanto a autoridade nao chegou, nada e lido nem escondido como desligado", async () => {
  const view = await panel({
    terminals: [terminal("term-a", { active: true })],
    flags: { status: "pending" },
  });
  try {
    assert.ok(view.q(".ptp__loading"));
    assert.deepEqual(view.names(), [], "hold e carregamento, nao consulta");
    view.state.flags = READY;
    await view.render({ token: "fixture", canManage: true });
    await view.ready();
    assert.deepEqual(view.names(), ["list"]);
    assert.equal(
      view.q(".ptp__head p").textContent,
      "settings.pointTerminal.subtitle",
    );
    assert.equal(view.q(".ptp__notice") == null, true);
  } finally {
    await view.cleanup();
  }
});

/* ------------------------ o provedor confirma o modo ------------------------ */

test("procurar adota o retrato do servidor: o modo real aparece na linha", async () => {
  const view = await panel({
    terminals: [terminal("term-a", { active: true })],
    api: {
      discover: async () => ({
        devices: [],
        panel: {
          accountLinked: true,
          terminals: [
            terminal("term-a", {
              active: true,
              acceptsRemoteOrders: false,
              lastSeenAt: "2026-10-11T09:30:00Z",
            }),
          ],
        },
      }),
    },
  });
  try {
    await view.ready();
    assert.match(
      view.row("term-a").textContent,
      /settings\.pointTerminal\.badges\.ready/,
    );
    await click(view.button(null, "settings.pointTerminal.actions.rediscover"));
    await waitFor(() =>
      /badges\.autonomous/.test(view.row("term-a").textContent),
    );
    assert.match(view.row("term-a").textContent, /2026-10-11T09:30:00Z/);
    assert.ok(view.q(".ptp__alarm[role=alert]"), "o modo autonomo grita");
    assert.match(
      view.q(".ptp__hint[role=status]").textContent,
      /discover\.reconciled/,
    );
  } finally {
    await view.cleanup();
  }
});

for (const [locale, confirmedBy] of [
  ["pt-BR", /^Confirmada pelo provedor em$/],
  ["en-US", /^Confirmed by the provider at$/],
]) {
  test(`a recusa do provedor sai traduzida e o rotulo diz o que o campo e (${locale})`, async () => {
    const t = await translator(locale);
    const refuse = (reason) => async () => {
      throw Object.assign(new Error("Service Unavailable"), {
        status: 503,
        payload: { code: "POINT_TERMINAL_UNAVAILABLE", reason },
      });
    };
    const view = await panel({
      translate: t,
      terminals: [
        terminal("term-a", { active: true, acceptsRemoteOrders: false }),
      ],
      api: {
        discover: refuse("PROVIDER_UNREACHABLE"),
        activate: refuse("TERMINAL_NOT_ACCEPTING"),
      },
    });
    try {
      await view.ready();
      const lastSeen = view
        .all(".ptp__facts dt")
        .map((node) => node.textContent.trim());
      assert.ok(
        lastSeen.some((text) => confirmedBy.test(text)),
        lastSeen.join("|"),
      );

      const findLabel = t("settings.pointTerminal.actions.rediscover");
      await click(view.button(null, findLabel));
      await waitFor(() => view.q(".ptp__failure"));
      const unreachable = view.q(".ptp__failure").textContent;
      assert.equal(
        unreachable,
        t("settings.pointTerminal.unavailable.PROVIDER_UNREACHABLE"),
      );
      assert.doesNotMatch(unreachable, /settings\.|Service Unavailable/);

      const enableLabel = t("settings.pointTerminal.actions.enableRemote");
      await click(view.button(view.row("term-a"), enableLabel));
      await waitFor(() => view.q(".ptp__failure").textContent !== unreachable);
      const notAccepting = view.q(".ptp__failure").textContent;
      assert.ok(
        notAccepting.includes(enableLabel),
        `a frase aponta o botao desta tela: "${enableLabel}" em "${notAccepting}"`,
      );
      assert.doesNotMatch(
        notAccepting,
        /aplicativo do Mercado Pago|Mercado Pago app/,
      );
    } finally {
      await view.cleanup();
    }
  });
}

/* ------------------- saida do autonomo, apelido e busca vazia ------------------- */

test("a maquininha ativa em modo autonomo tem botao de saida, sem confirmacao de troca", async () => {
  const view = await panel({
    terminals: [
      terminal("term-a", { active: true, acceptsRemoteOrders: false }),
    ],
  });
  try {
    await view.ready();
    await click(
      view.button(
        view.row("term-a"),
        "settings.pointTerminal.actions.enableRemote",
      ),
    );
    await waitFor(() => view.names().includes("activate"));
    assert.deepEqual(view.calls.at(-1), ["activate", "term-a"]);
    assert.equal(view.q("[data-ptp-switch-confirm]") == null, true);
  } finally {
    await view.cleanup();
  }
});

test("o apelido tem o teto do servidor, e a busca sem aparelho fecha", async () => {
  const long = "Maquininha do salao principal perto da janela grande";
  let found = [{ id: "PAX_LONGA", label: long, acceptsRemoteOrders: true }];
  const view = await panel({
    api: {
      discover: async () => ({
        devices: found,
        panel: { accountLinked: true, terminals: [] },
      }),
    },
  });
  try {
    await view.ready();
    await click(view.button(null, "settings.pointTerminal.actions.discover"));
    await waitFor(() => view.q(".ptp__discover input"));
    const field = view.q(".ptp__discover input");
    assert.equal(field.maxLength, 40);
    assert.equal(
      field.value,
      long.slice(0, 40),
      "o nome do provedor e cortado no teto",
    );
    assert.match(
      view.q(".ptp__counter").textContent,
      /settings\.pointTerminal\.labelCounter 40 40/,
    );
    await click(
      view.button(
        view.q(".ptp__discover"),
        "settings.pointTerminal.actions.cancel",
      ),
    );
    assert.equal(view.q(".ptp__discover") == null, true);

    found = [];
    await click(view.button(null, "settings.pointTerminal.actions.discover"));
    await waitFor(() => view.q(".ptp__discover"));
    assert.match(view.q(".ptp__discover").textContent, /discover\.empty/);
    const close = view.button(
      view.q(".ptp__discover"),
      "settings.pointTerminal.actions.cancel",
    );
    assert.ok(close, "a busca vazia tem como fechar");
    await click(close);
    assert.equal(view.q(".ptp__discover") == null, true);
  } finally {
    await view.cleanup();
  }
});

/* ------------------------------ foco e teclado ------------------------------ */

test("digitar o apelido nao remonta a lista nem a confirmacao aberta", async () => {
  const view = await panel({
    terminals: [terminal("term-a", { active: true })],
    api: {
      discover: async () => ({
        devices: [{ id: "PAX_X", label: "X", acceptsRemoteOrders: true }],
        panel: {
          accountLinked: true,
          terminals: [terminal("term-a", { active: true })],
        },
      }),
    },
  });
  try {
    await view.ready();
    await click(view.button(null, "settings.pointTerminal.actions.rediscover"));
    await waitFor(() => view.q(".ptp__discover input"));
    const ask = view.button(
      view.row("term-a"),
      "settings.pointTerminal.actions.unpair",
    );
    await click(ask);
    const confirm = view.q(".ptp__confirm");
    assert.ok(
      document.activeElement === confirm,
      "a confirmacao recebe o foco",
    );
    assert.equal(confirm.getAttribute("role"), "alertdialog");
    const label = document.getElementById(
      confirm.getAttribute("aria-labelledby"),
    );
    assert.match(label.textContent, /unpair\.warning/);
    assert.equal(ask.getAttribute("aria-controls"), confirm.id);
    assert.ok(
      view.button(confirm, "settings.pointTerminal.actions.keepPaired"),
      "'Manter pareada' na confirmacao",
    );

    const before = {
      row: view.row("term-a"),
      confirm,
      field: view.q(".ptp__discover input"),
    };
    before.field.focus();
    await input(before.field, "Terraco");
    await input(before.field, "Terraco 2");
    assert.ok(
      view.row("term-a") === before.row,
      "a linha do aparelho nao remonta",
    );
    assert.ok(
      view.q(".ptp__confirm") === before.confirm,
      "a confirmacao nao remonta",
    );
    assert.ok(view.q(".ptp__discover input") === before.field);
    assert.ok(document.activeElement === before.field, "o foco fica no campo");
  } finally {
    await view.cleanup();
  }
});

test("o radiogroup anda por setas com um so item tabulavel, e a dica e ligada ao campo", async () => {
  const devices = ["PAX_1", "PAX_2", "PAX_3"].map((id, index) => ({
    id,
    label: `Aparelho ${index + 1}`,
    acceptsRemoteOrders: true,
  }));
  const view = await panel({
    api: {
      discover: async () => ({
        devices,
        panel: { accountLinked: true, terminals: [] },
      }),
    },
  });
  try {
    await view.ready();
    await click(view.button(null, "settings.pointTerminal.actions.discover"));
    await waitFor(() => view.q("[role=radiogroup]"));
    const group = view.q("[role=radiogroup]");
    const radios = () => view.all("[role=radio]");
    const tabbable = () =>
      radios()
        .filter((node) => node.tabIndex === 0)
        .map((node) => node.dataset.deviceId);
    assert.deepEqual(tabbable(), ["PAX_1"]);
    for (const li of view.all(".ptp__found > li"))
      assert.equal(li.getAttribute("role"), "none");

    const press = async (key) => {
      await act(async () => {
        group.dispatchEvent(
          new window.KeyboardEvent("keydown", { key, bubbles: true }),
        );
      });
    };
    await press("ArrowDown");
    assert.deepEqual(tabbable(), ["PAX_2"]);
    assert.ok(document.activeElement === radios()[1]);
    assert.equal(radios()[1].getAttribute("aria-checked"), "true");
    assert.equal(view.q(".ptp__discover input").value, "Aparelho 2");
    await press("ArrowUp");
    await press("ArrowUp");
    assert.deepEqual(tabbable(), ["PAX_3"], "a seta da volta no fim da lista");

    const field = view.q(".ptp__discover input");
    const hint = document.getElementById(
      field.getAttribute("aria-describedby"),
    );
    assert.ok(hint, "a dica e ligada ao campo");
    assert.equal(hint.getAttribute("aria-live"), "polite");
    const pair = view.button(
      view.q(".ptp__discover"),
      "settings.pointTerminal.actions.pair",
    );
    assert.equal(pair.getAttribute("aria-describedby"), hint.id);
    await input(field, "  ");
    assert.equal(
      hint.textContent,
      "settings.pointTerminal.errors.labelRequired",
    );
    assert.equal(pair.disabled, true);
    assert.equal(field.getAttribute("aria-invalid"), "true");
  } finally {
    await view.cleanup();
  }
});

/* ------------------------- progresso escopado ao aparelho ------------------------- */

test("o progresso fica no aparelho da acao; os outros so esperam", async () => {
  const pending = deferred();
  const view = await panel({
    terminals: [terminal("term-a"), terminal("term-b")],
    api: {
      activate: async () => pending.promise,
    },
  });
  try {
    await view.ready();
    await click(
      view.button(
        view.row("term-a"),
        "settings.pointTerminal.actions.activate",
      ),
    );
    const busyA = view.button(
      view.row("term-a"),
      "settings.pointTerminal.actions.activating",
    );
    assert.ok(busyA, "rotulo de progresso na acao em voo");
    assert.equal(busyA.getAttribute("aria-busy"), "true");
    const idleB = view.button(
      view.row("term-b"),
      "settings.pointTerminal.actions.activate",
    );
    assert.ok(idleB, "o outro aparelho nao mostra progresso");
    assert.equal(idleB.getAttribute("aria-busy"), "false");
    assert.equal(idleB.disabled, true, "mas espera a acao terminar");
    for (const id of ["term-a", "term-b"])
      assert.equal(
        view.button(view.row(id), "settings.pointTerminal.actions.unpair")
          .disabled,
        true,
      );
    pending.resolve({
      accountLinked: true,
      terminals: [terminal("term-a", { active: true }), terminal("term-b")],
    });
    await waitFor(
      () =>
        view.button(
          view.row("term-b"),
          "settings.pointTerminal.actions.activate",
        )?.disabled === false,
    );
  } finally {
    await view.cleanup();
  }
});
