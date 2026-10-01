import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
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

async function fixture() {
  const mediaCallbacks = [];
  const commits = [];
  const { StorefrontClubTeaserEditor } = loadComponent(
    "components/settings/StorefrontClubTeaserEditor.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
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
