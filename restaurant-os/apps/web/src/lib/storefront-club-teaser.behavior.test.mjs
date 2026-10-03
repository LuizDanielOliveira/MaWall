import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  React,
  act,
  click,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const initial = {
  enabled: true,
  eyebrow: "CLUBE DA CASA",
  title: "Seu pedido vale recompensas",
  description: "Troque seus pontos.",
  imageUrl: null,
  backgroundFrom: "#173F36",
  backgroundTo: "#0C2B25",
  textColor: "#FFFFFF",
  accentColor: "#F8CD81",
  buttonLabel: "Conhecer o Clube",
  destination: "ACCOUNT",
  showPoints: true,
  showRate: true,
};

/*
 * O EDITOR LE O CATALOGO DE VERDADE, e nao um `t` que devolve a chave.
 *
 * Os rotulos sairam do componente para `storefrontV5.club` (catraca de i18n).
 * Com o catalogo real, os mesmos seletores por texto ("Titulo", "Fundo
 * inicial") provam ao mesmo tempo que o campo existe e que a chave existe —
 * uma chave esquecida apareceria aqui como rotulo cru e o teste falharia.
 */
const catalog = loadComponent(
  "i18n/locales/parts/pt-BR.storefrontV5.ts",
).default;
const lookup = (key) =>
  key
    .split(".")
    .reduce((node, part) => (node == null ? undefined : node[part]), catalog);
// Plural como o i18next: com `count`, a forma `_one`/`_other` da chave.
const t = (key, values) => {
  let value = lookup(key);
  if (typeof value !== "string" && values && "count" in values)
    value = lookup(`${key}_${values.count === 1 ? "one" : "other"}`);
  if (typeof value !== "string") throw new Error(`chave ausente: ${key}`);
  return value.replace(/\{\{(\w+)\}\}/g, (_, name) => String(values?.[name] ?? ""));
};

/*
 * O editor usa o kit da casa nova (campo, escolha segmentada, linha de
 * interruptor), que formata pela regiao da filial: o modulo de formatacao
 * entra configurado, e nao o i18n de verdade da aplicacao.
 */
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t } },
});
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});

async function fixture() {
  const mediaCallbacks = [];
  const commits = [];
  const { StorefrontClubTeaserEditor } = loadComponent(
    "components/settings/StorefrontClubTeaserEditor.tsx",
    {
      "../../../ui/formatters": formatting,
      "react-i18next": { useTranslation: () => ({ t }) },
      "../../ui/components/StoreMediaField": {
        StoreMediaField: (props) => {
          mediaCallbacks.push(props);
          return React.createElement("span", {
            "data-testid": "real-editor-media-boundary",
          });
        },
      },
    },
  );
  function Controller() {
    const [data, setData] = React.useState({
      imageStorageActive: true,
      loyaltyTeaser: initial,
    });
    return React.createElement(StorefrontClubTeaserEditor, {
      data,
      disabled: false,
      states: {},
      onDraft: (patch) => setData((current) => ({ ...current, ...patch })),
      onCommit: async (patch) => {
        commits.push(patch);
        setData((current) => ({ ...current, ...patch }));
        return true;
      },
    });
  }
  const app = await mount(Controller);
  return { ...app, mediaCallbacks, commits };
}

const field = (app, label) => {
  const item = [...app.element.querySelectorAll("label")].find(
    (element) => element.textContent.trim() === label,
  );
  return app.element.querySelector(`[id="${item.htmlFor}"]`);
};

test("an upload callback captured before title/color edits commits the newest complete banner draft", async () => {
  const app = await fixture();
  try {
    const uploadCallback = app.mediaCallbacks[0].onChange;
    const ids = [...app.element.querySelectorAll("[id]")].map(
      (element) => element.id,
    );
    assert.equal(
      new Set(ids).size,
      ids.length,
      "form fields and editor heading have distinct IDs",
    );
    for (const label of app.element.querySelectorAll("label[for]")) {
      assert.ok(
        app.element
          .querySelector(`[id="${label.htmlFor}"]`)
          ?.matches("input, select, textarea"),
        "native labels resolve to their form control",
      );
    }
    await input(field(app, "Título"), "Clube da Praia");
    await input(field(app, "Fundo inicial"), "#1b4553");
    await input(field(app, "Texto do botão"), "Ver recompensas");
    assert.equal(app.commits.length, 0);
    await act(async () =>
      uploadCallback("https://media.example.test/club-new.webp"),
    );
    assert.equal(app.commits.length, 1);
    assert.deepEqual(app.commits[0].loyaltyTeaser, {
      ...initial,
      title: "Clube da Praia",
      backgroundFrom: "#1B4553",
      buttonLabel: "Ver recompensas",
      imageUrl: "https://media.example.test/club-new.webp",
    });
    assert.equal(field(app, "Título").value, "Clube da Praia");
  } finally {
    await app.unmount();
  }
});

test("a delayed media draft callback also preserves intervening message edits before any save", async () => {
  const app = await fixture();
  try {
    const draftCallback = app.mediaCallbacks[0].onDraft;
    await input(field(app, "Título"), "Mais recompensas na filial");
    await input(
      field(app, "Descrição opcional"),
      "Novas escolhas para seus pontos.",
    );
    await act(async () =>
      draftCallback("https://media.example.test/preview.webp"),
    );
    assert.equal(field(app, "Título").value, "Mais recompensas na filial");
    assert.equal(
      field(app, "Descrição opcional").value,
      "Novas escolhas para seus pontos.",
    );
    assert.equal(
      app.mediaCallbacks.at(-1).value,
      "https://media.example.test/preview.webp",
    );
    assert.equal(app.commits.length, 0);
  } finally {
    await app.unmount();
  }
});

/*
 * "USAR VISUAL PADRAO" RESTAURA O BANNER QUE O CLIENTE VERIA.
 *
 * O padrao existe em tres lugares: o servidor (o que a loja publica serve
 * quando a filial nunca personalizou), a loja e este editor. Ao tirar os hex
 * e os textos do componente (catracas de token e de i18n), a copia do painel
 * passou a morar no catalogo e em `storefront-gradient-presets` — e a unica
 * coisa que segura as tres juntas e este teste.
 */
const serverDefaults = () => {
  const source = readFileSync(
    new URL(
      "../../../../services/api/src/public-store/storefront-loyalty-teaser.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const block = source.slice(
    source.indexOf("DEFAULT_LOYALTY_TEASER"),
    source.indexOf("});", source.indexOf("DEFAULT_LOYALTY_TEASER")),
  );
  const read = (key) => {
    const match = block.match(new RegExp(`\\b${key}: '([^']*)'`));
    assert.ok(match, `servidor sem ${key} no padrao do banner`);
    return match[1];
  };
  return Object.fromEntries(
    [
      "eyebrow",
      "title",
      "description",
      "backgroundFrom",
      "backgroundTo",
      "textColor",
      "accentColor",
      "buttonLabel",
    ].map((key) => [key, read(key)]),
  );
};

test("the default-look button drafts exactly the server's default banner", async () => {
  const app = await fixture();
  try {
    await input(field(app, "Título"), "Outro título");
    await click(
      [...app.element.querySelectorAll("button")].find(
        (button) => button.textContent === "Usar visual padrão",
      ),
    );
    const expected = serverDefaults();
    for (const [key, value] of Object.entries(expected)) {
      if (key in { eyebrow: 1, title: 1, description: 1, buttonLabel: 1 })
        assert.equal(field(app, catalog.storefrontV5.club.fields[key]).value, value, key);
    }
    for (const key of ["backgroundFrom", "backgroundTo", "textColor", "accentColor"])
      assert.equal(
        field(app, catalog.storefrontV5.club.colors[key]).value.toUpperCase(),
        expected[key],
        key,
      );
    assert.equal(app.commits.length, 0, "restoring the look is a draft, not a save");
  } finally {
    await app.unmount();
  }
});

test("both catalogs carry the store's pt-BR default copy, not a translation", () => {
  const english = loadComponent(
    "i18n/locales/parts/en-US.storefrontV5.ts",
  ).default;
  const expected = serverDefaults();
  for (const key of ["eyebrow", "title", "description", "buttonLabel"]) {
    assert.equal(catalog.storefrontV5.club.defaults[key], expected[key], key);
    assert.equal(english.storefrontV5.club.defaults[key], expected[key], key);
  }
  const presets = loadComponent("lib/storefront-gradient-presets.ts");
  for (const key of ["backgroundFrom", "backgroundTo", "textColor", "accentColor"])
    assert.equal(presets.STOREFRONT_CLUB_TEASER_COLORS[key], expected[key], key);
  // A tinta do botao segue a mesma regra da loja: ouro claro pede preto.
  assert.equal(presets.storefrontReadableInk(expected.accentColor), "#000000");
  assert.equal(presets.storefrontReadableInk("#173F36"), "#FFFFFF");
});
