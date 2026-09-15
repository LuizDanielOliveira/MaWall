import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  act,
  click,
  input,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";
import { duplicateProductPanel } from "../components/menu/menu.panel.js";

const gallery = loadComponent("lib/product-gallery.ts");
const corpus = JSON.parse(
  readFileSync(
    new URL(
      "../../../../scripts/fixtures/product-gallery-urls.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const A = "https://images.example.com/a";
const B = "https://images.example.com/b";
const C = "https://images.example.com/c";
const t = (key, values = {}) =>
  `${key}${values.position ? ` ${values.position}` : ""}`;
const translation = { __esModule: true, default: { t } };
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": translation,
});
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const { ProductForm } = loadComponent("components/menu/ProductForm.tsx", {
  "react-i18next": { useTranslation: () => ({ t }) },
  "../../i18n": translation,
  "../../ui/formatters": formatting,
  "../../lib/image-probe": { useImageProbe: () => ({ status: "idle" }) },
});
const product = {
  name: "Prato da casa",
  priceCents: 4900,
  costCents: 1000,
  preparationTimeMinutes: 10,
  imageUrl: A,
  isActive: true,
  isAvailable: true,
  type: "SIMPLE",
};

async function form(values = product, extra = {}) {
  const saved = [];
  const props = {
    values,
    editing: true,
    categories: [],
    stations: [],
    saving: false,
    onSave: async (payload) => {
      saved.push(payload);
      return true;
    },
    onCancel() {},
    ...extra,
  };
  const app = await mount(ProductForm, props);
  return {
    ...app,
    saved,
    props,
    draft: () =>
      app.element.querySelector('.product-gallery input[type="url"]'),
    rows: () =>
      Array.from(app.element.querySelectorAll(".product-gallery__list li")),
    save: () => click(app.element.querySelector('button[type="submit"]')),
  };
}

test("gallery URL policy matches the shared API corpus and canonicalizes without discarding signed queries", () => {
  for (const value of corpus.accepted)
    assert.ok(gallery.canonicalGalleryImageUrl(value), value);
  for (const value of corpus.rejected)
    assert.equal(gallery.canonicalGalleryImageUrl(value), null, value);
  const credentialed = new URL("https://images.example.com/a");
  credentialed.username = "gallery-test";
  credentialed.password = "fixture-only";
  assert.equal(gallery.canonicalGalleryImageUrl(credentialed.toString()), null);
  for (const value of [
    "https://images.example.com/" + "a".repeat(2048),
    null,
    12,
  ])
    assert.equal(gallery.canonicalGalleryImageUrl(value), null);
  assert.equal(
    gallery.canonicalGalleryImageUrl(
      " HTTPS://IMAGES.EXAMPLE.COM.:443/x/../dish?b=2&a=1 ",
    ),
    "https://images.example.com/dish?b=2&a=1",
  );
});

test("gallery rejects canonical duplicates, a repeated cover and more than seven extras", () => {
  assert.deepEqual(
    gallery.validateProductGallery([A, "https://IMAGES.EXAMPLE.COM.:443/a"]),
    { ok: false, error: "duplicate" },
  );
  assert.deepEqual(gallery.validateProductGallery([A], A), {
    ok: false,
    error: "duplicate",
  });
  assert.equal(
    gallery.validateProductGallery(
      Array.from({ length: 8 }, (_, i) => `${A}/${i}`),
    ).error,
    "limit",
  );
  assert.equal(
    gallery.validateProductGallery(
      Array.from({ length: 7 }, (_, i) => `${A}/${i}`),
    ).ok,
    true,
  );
  assert.deepEqual(
    gallery.validateProductGallery([B], "http://legacy.example.com/cover"),
    { ok: true, images: [B] },
  );
});

test("cover swap preserves seven extras, source arrays, and refuses loss of a legacy cover", () => {
  const originals = Array.from({ length: 7 }, (_, i) => `${B}/${i}`);
  const next = gallery.promoteGalleryImage(A, originals, 4);
  assert.equal(next.ok, true);
  assert.equal(next.cover, originals[4]);
  assert.equal(next.images.length, 7);
  assert.equal(next.images[4], A);
  assert.equal(originals[4], `${B}/4`);
  assert.deepEqual(
    gallery.promoteGalleryImage("http://legacy.example.com/cover", [B], 0),
    { ok: false, error: "legacyCover" },
  );
  assert.deepEqual(gallery.promoteGalleryImage("", [B], 0), {
    ok: true,
    cover: B,
    images: [],
  });
});

test("optional payload preserves legacy omission and known clearing; duplication owns its own photo array", () => {
  assert.deepEqual(gallery.productGalleryInput([], false), {});
  assert.deepEqual(gallery.productGalleryInput([], true), {
    galleryImageUrls: [],
  });
  const original = {
    ...product,
    galleryImageUrls: [B, C],
    videoUrl: "https://images.example.com/dish.mp4",
  };
  const duplicated = duplicateProductPanel(original, "Cópia");
  assert.deepEqual(duplicated.values.galleryImageUrls, [B, C]);
  assert.notEqual(
    duplicated.values.galleryImageUrls,
    original.galleryImageUrls,
  );
  duplicated.values.galleryImageUrls.reverse();
  assert.deepEqual(original.galleryImageUrls, [B, C]);
  assert.equal(duplicated.values.videoUrl, original.videoUrl);
});

test("mounted legacy save omits gallery, while known gallery clearing sends an empty array and preserves video", async () => {
  for (const known of [false, true]) {
    const app = await form({
      ...product,
      imageUrl: "http://legacy.example.com/cover",
      videoUrl: "https://images.example.com/dish.mp4",
      ...(known ? { galleryImageUrls: [B] } : {}),
    });
    try {
      if (known)
        await click(app.rows()[0].querySelector('[data-action="remove"]'));
      await app.save();
      assert.equal(app.saved.length, 1);
      assert.equal(Object.hasOwn(app.saved[0], "galleryImageUrls"), known);
      if (known) assert.deepEqual(app.saved[0].galleryImageUrls, []);
      assert.equal(app.saved[0].imageUrl, "http://legacy.example.com/cover");
      assert.equal(
        app.saved[0].videoUrl,
        "https://images.example.com/dish.mp4",
      );
    } finally {
      await app.unmount();
    }
  }
});

test("Enter adds a photo without submitting the product and canonical duplicate never creates another preview", async () => {
  const app = await form();
  try {
    await input(app.draft(), " HTTPS://IMAGES.EXAMPLE.COM.:443/b ");
    const event = new window.KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => {
      app.draft().dispatchEvent(event);
    });
    assert.equal(event.defaultPrevented, true);
    assert.equal(app.saved.length, 0);
    assert.deepEqual(
      app.rows().map((row) => row.dataset.url),
      [B],
    );
    assert.equal(document.activeElement, app.draft());
    await input(app.draft(), B);
    await click(app.element.querySelector(".product-gallery__add button"));
    assert.equal(app.rows().length, 1);
    assert.match(
      app.element.querySelector('[role="alert"]').textContent,
      /duplicate/,
    );
  } finally {
    await app.unmount();
  }
});

test("reordering keeps keyboard focus on the moved photo and persists its new order", async () => {
  const app = await form({ ...product, galleryImageUrls: [B, C] });
  try {
    await click(app.rows()[0].querySelector('[data-action="down"]'));
    assert.deepEqual(
      app.rows().map((row) => row.dataset.url),
      [C, B],
    );
    assert.equal(document.activeElement.closest("li").dataset.url, B);
    assert.equal(
      document.activeElement.disabled,
      false,
      "focus must not land on the now-disabled last-position arrow",
    );
    await app.save();
    assert.deepEqual(app.saved[0].galleryImageUrls, [C, B]);
  } finally {
    await app.unmount();
  }
});

test("removing a photo focuses the next action, then returns focus to the link field after the last removal", async () => {
  const app = await form({ ...product, galleryImageUrls: [B, C] });
  try {
    await click(app.rows()[0].querySelector('[data-action="remove"]'));
    assert.equal(document.activeElement.closest("li").dataset.url, C);
    await click(app.rows()[0].querySelector('[data-action="remove"]'));
    assert.equal(document.activeElement, app.draft());
    assert.equal(app.rows().length, 0);
  } finally {
    await app.unmount();
  }
});

test("making an extra the cover swaps the prior cover, with no product submission", async () => {
  const app = await form({ ...product, galleryImageUrls: [B, C] });
  try {
    await click(app.rows()[1].querySelector('[data-action="cover"]'));
    assert.deepEqual(
      app.rows().map((row) => row.dataset.url),
      [B, A],
    );
    assert.equal(app.saved.length, 0);
    await app.save();
    assert.equal(app.saved[0].imageUrl, C);
    assert.deepEqual(app.saved[0].galleryImageUrls, [B, A]);
  } finally {
    await app.unmount();
  }
});

test("invalid URLs never get previews, a broken image has a labeled fallback, and gallery IDs are unique", async () => {
  const app = await form({ ...product, galleryImageUrls: [B] });
  const second = await form();
  try {
    const ids = Array.from(document.querySelectorAll("[id]"))
      .map((element) => element.id)
      .filter((id) => id.includes("-url") || id.includes("-hint"));
    assert.equal(new Set(ids).size, ids.length);
    const photo = app.element.querySelector(".product-gallery__preview");
    assert.equal(photo.getAttribute("loading"), "lazy");
    await act(async () => {
      photo.dispatchEvent(new Event("error"));
    });
    assert.ok(
      app.element.querySelector(
        '.product-gallery__preview[role="img"][aria-label]',
      ),
    );
    await input(app.draft(), "https://127.0.0.1/photo");
    await click(app.element.querySelector(".product-gallery__add button"));
    assert.equal(app.element.querySelector('img[src*="127.0.0.1"]'), null);
    assert.equal(app.rows().length, 1);
  } finally {
    await app.unmount();
    await second.unmount();
  }
});

test("seven photos cap additions, and a pending link cannot be silently lost by Save", async () => {
  const app = await form({
    ...product,
    galleryImageUrls: Array.from({ length: 7 }, (_, i) => `${B}/${i}`),
  });
  try {
    await input(app.draft(), C);
    assert.equal(
      app.element.querySelector(".product-gallery__add button").disabled,
      true,
    );
    await app.save();
    assert.equal(app.saved.length, 0);
    assert.match(
      app.element.querySelector(".menu-form-error").textContent,
      /pending/,
    );
  } finally {
    await app.unmount();
  }
});

test("legacy cover promotion explains the refusal and preserves all photos", async () => {
  const legacy = "http://legacy.example.com/cover";
  const app = await form({
    ...product,
    imageUrl: legacy,
    galleryImageUrls: [B],
  });
  try {
    await click(app.rows()[0].querySelector('[data-action="cover"]'));
    assert.match(
      app.element.querySelector('[role="alert"]').textContent,
      /legacyCover/,
    );
    assert.deepEqual(
      app.rows().map((row) => row.dataset.url),
      [B],
    );
    await app.save();
    assert.equal(app.saved[0].imageUrl, legacy);
    assert.deepEqual(app.saved[0].galleryImageUrls, [B]);
  } finally {
    await app.unmount();
  }
});

test("switching products resets unsaved gallery drafts and errors instead of attaching them to another product", async () => {
  const app = await form({ ...product, galleryImageUrls: [B] });
  try {
    await input(app.draft(), B);
    await click(app.element.querySelector(".product-gallery__add button"));
    assert.ok(app.element.querySelector('[role="alert"]'));
    await app.render({
      ...app.props,
      values: {
        ...product,
        name: "Outro produto",
        imageUrl: C,
        galleryImageUrls: [],
      },
    });
    assert.equal(app.draft().value, "");
    assert.equal(app.rows().length, 0);
    assert.equal(app.element.querySelector('[role="alert"]'), null);
    await app.save();
    assert.equal(app.saved[0].name, "Outro produto");
    assert.equal(app.saved[0].imageUrl, C);
    assert.deepEqual(app.saved[0].galleryImageUrls, []);
  } finally {
    await app.unmount();
  }
});

test("the gallery disables mutations during saving and fills an empty cover without losing the remaining order", async () => {
  const app = await form({
    ...product,
    imageUrl: null,
    galleryImageUrls: [B, C],
  });
  try {
    await click(app.rows()[0].querySelector('[data-action="cover"]'));
    assert.deepEqual(
      app.rows().map((row) => row.dataset.url),
      [C],
    );
    await app.render({ ...app.props, saving: true });
    assert.equal(
      app.element.querySelector(".product-gallery__fields").disabled,
      true,
    );
    await click(app.rows()[0].querySelector('[data-action="remove"]'));
    assert.equal(app.rows().length, 1);
  } finally {
    await app.unmount();
  }
});
