import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  act,
  click,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const t = (key) => key;
const i18n = { __esModule: true, default: { t, language: "pt-BR" } };
const formatting = loadComponent("ui/formatters.ts", { "../i18n": i18n });
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const money = loadComponent("components/menu/menu.utils.ts", {
  "../../i18n": i18n,
  "../../ui/formatters": formatting,
  "../../lib/operator-error": {
    i18nTranslate: () => t,
    operatorErrorMessage: () => "unused",
  },
});

async function fixture() {
  let upload;
  const saves = [];
  const { ModifierForm } = loadComponent(
    "components/modifiers/ModifierForm.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t }) },
      "../menu/menu.utils": money,
      "../menu/ProductMediaUpload": {
        ProductMediaUpload(props) {
          upload = props;
          return React.createElement("div", { "data-media-boundary": true });
        },
      },
    },
  );
  const app = await mount(ModifierForm, {
    modifier: null,
    saving: false,
    onSave: async (body) => {
      saves.push(body);
      return false;
    },
    onCancel() {},
  });
  return {
    ...app,
    saves,
    field(key) {
      return [...app.element.querySelectorAll("label")]
        .find((label) => label.textContent.trim().startsWith(key))
        ?.querySelector("input");
    },
    error() {
      return app.element.querySelector(".modifier-form-error")?.textContent;
    },
    async busy(value) {
      await act(async () => upload.onBusyChange(value));
    },
    async confirm(url) {
      await act(async () => {
        upload.onUploaded(url);
        upload.onBusyChange(false);
      });
    },
    async submit() {
      await click(app.element.querySelector('button[type="submit"]'));
    },
    async implicitSubmit() {
      await act(async () => {
        app.element.querySelector("form").dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
      });
    },
  };
}

test("confirmed media removes only the wait feedback before the next submit", async () => {
  const app = await fixture();
  try {
    await input(app.field("modifiers.optionForm.name"), "Camarão prova");
    await input(app.field("modifiers.optionForm.price"), "5,50");
    await app.busy(true);
    assert.equal(app.element.querySelector('button[type="submit"]').disabled, true);
    await app.implicitSubmit();
    assert.equal(app.error(), "menu.productForm.upload.wait");
    assert.equal(app.saves.length, 0);
    await app.confirm("https://media.example.invalid/confirmed.webp");
    assert.equal(app.error(), undefined);
    await app.submit();
    assert.deepEqual(app.saves, [{
      name: "Camarão prova",
      description: null,
      priceCents: 550,
      sortOrder: 0,
      isActive: true,
      imageUrl: "https://media.example.invalid/confirmed.webp",
    }]);
  } finally {
    await app.unmount();
  }
});

for (const error of ["nameRequired", "priceInvalid"]) {
  test(`media busy transitions preserve ${error} validation feedback`, async () => {
    const app = await fixture();
    try {
      if (error === "priceInvalid") {
        await input(app.field("modifiers.optionForm.name"), "Camarão prova");
        await input(app.field("modifiers.optionForm.price"), "preço inválido");
      }
      await app.submit();
      const expected = `modifiers.optionForm.errors.${error}`;
      assert.equal(app.error(), expected);
      await app.busy(true);
      await app.busy(false);
      assert.equal(app.error(), expected);
      assert.equal(app.saves.length, 0);
    } finally {
      await app.unmount();
    }
  });
}
