import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const { ProductPhotoBrief } = loadComponent(
  "components/menu/ProductPhotoBrief.tsx",
  {
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
  },
);
async function setup(t, overrides = {}) {
  const props = {
    name: "Prato real",
    imageUrl: "https://cdn.example.com/photo.jpg?signature=private",
    scope: {},
    disabled: false,
    ...overrides,
  };
  const app = await mount(ProductPhotoBrief, props);
  t.after(() => app.unmount());
  const open = () => click(app.element.querySelector("summary"));
  return { ...app, props, open };
}

test("ordinary rerenders with the same editing scope preserve the chosen draft and crop", async (t) => {
  const h = await setup(t);
  await h.open();
  await input(h.element.querySelector("input"), "Marca escolhida");
  await click(h.element.querySelectorAll("button")[1]);
  await h.render({
    ...h.props,
    name: "Nome revisado",
    imageUrl: "https://cdn.example.com/refreshed.jpg",
  });
  assert.equal(
    h.element.querySelector("summary").getAttribute("aria-expanded"),
    "true",
  );
  assert.equal(h.element.querySelector("input").value, "Marca escolhida");
  assert.ok(h.element.querySelector("figure").classList.contains("is-square"));
  assert.match(h.element.querySelector("textarea").value, /Nome revisado/);
});
test("brief requires opening, shows canonical crop and never submits its surrounding form or copies signed URL", async (t) => {
  const h = await setup(t);
  assert.equal(h.element.querySelector("img"), null);
  await h.open();
  assert.equal(
    h.element.querySelector("img").getAttribute("referrerpolicy"),
    "no-referrer",
  );
  assert.ok(
    [...h.element.querySelectorAll("button")].every((b) => b.type === "button"),
  );
  assert.ok(h.element.querySelector("textarea").value.includes("Prato real"));
  assert.ok(!h.element.querySelector("textarea").value.includes("signature"));
  await click(h.element.querySelectorAll("button")[1]);
  assert.ok(h.element.querySelector("figure").classList.contains("is-square"));
  assert.equal(
    h.element.querySelectorAll("button")[1].getAttribute("aria-pressed"),
    "true",
  );
  await input(h.element.querySelectorAll("input")[1], "Detalhe real da foto");
  assert.equal(h.element.querySelector("img").alt, "Detalhe real da foto");
});
test("changing product clears draft and ignores a late clipboard result from the previous product", async (t) => {
  const old = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  let finish;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    },
  });
  t.after(() => {
    if (old) Object.defineProperty(navigator, "clipboard", old);
    else delete navigator.clipboard;
  });
  const h = await setup(t);
  await h.open();
  await input(h.element.querySelector("input"), "Minha marca");
  await click([...h.element.querySelectorAll("button")].at(-1));
  await h.render({ ...h.props, name: "Segundo prato", scope: {} });
  assert.equal(
    h.element.querySelector("summary").getAttribute("aria-expanded"),
    "false",
  );
  await act(async () => finish());
  await h.open();
  assert.equal(h.element.querySelector("input").value, "");
  assert.equal(h.element.querySelector('[role="status"]').textContent, "");
});

test("Enter in brief inputs cannot trigger the surrounding product form; textarea and buttons retain native keys", async (t) => {
  const h = await setup(t);
  await h.open();
  for (const target of h.element.querySelectorAll("input,textarea,button")) {
    const event = new window.KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => target.dispatchEvent(event));
    assert.equal(event.defaultPrevented, target.tagName === "INPUT");
  }
});

test("late clipboard results never confirm text edited while copying, including a renamed product", async (t) => {
  const old = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  let finish;
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    },
  });
  t.after(() => {
    if (old) Object.defineProperty(navigator, "clipboard", old);
    else delete navigator.clipboard;
  });
  const h = await setup(t);
  await h.open();
  await click([...h.element.querySelectorAll("button")].at(-1));
  await input(h.element.querySelector("input"), "Marca revisada");
  await act(async () => finish());
  assert.equal(h.element.querySelector('[role="status"]').textContent, "");
  await click([...h.element.querySelectorAll("button")].at(-1));
  await h.render({ ...h.props, name: "Nome revisado" });
  await act(async () => finish());
  assert.equal(h.element.querySelector('[role="status"]').textContent, "");
  await click([...h.element.querySelectorAll("button")].at(-1));
  await act(async () => finish());
  assert.match(
    h.element.querySelector('[role="status"]').textContent,
    /copied$/,
  );
});

test("Escape closes logically before exit motion and restores summary focus; reopening cancels exit", async (t) => {
  const h = await setup(t);
  await h.open();
  const field = h.element.querySelector("input");
  field.focus();
  await act(async () =>
    field.dispatchEvent(
      new window.KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    ),
  );
  const body = h.element.querySelector(".product-photo-brief__body");
  assert.equal(document.activeElement, h.element.querySelector("summary"));
  assert.equal(body.getAttribute("aria-hidden"), "true");
  assert.equal(body.hasAttribute("inert"), true);
  await h.open();
  assert.equal(
    h.element.querySelector("summary").getAttribute("aria-expanded"),
    "true",
  );
  assert.equal(body.hasAttribute("inert"), false);
});
test("blocked clipboard retains selectable brief and invalid image never loads", async (t) => {
  const h = await setup(t, { imageUrl: "http://localhost/private" });
  await h.open();
  assert.equal(h.element.querySelector("img"), null);
  await click(h.element.querySelector("button"));
  assert.equal(
    h.element.querySelector('[role="status"]').textContent,
    "menu.productForm.photoBrief.copyFailed",
  );
  assert.equal(h.element.querySelector("textarea").readOnly, true);
  await h.render({ ...h.props, disabled: true });
  assert.ok(
    [...h.element.querySelectorAll("input,button")].every((el) => el.disabled),
  );
});
