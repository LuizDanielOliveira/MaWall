import assert from "node:assert/strict";
import test from "node:test";
import {
  act,
  click,
  deferred,
  flush,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const media = loadComponent("lib/product-media-upload.ts");
const photo = () => new File(["photo"], "dish.png", { type: "image/png" });
const video = () => new File(["video"], "dish.mp4", { type: "video/mp4" });

test("cancel during photo encoding settles before the callback and ignores its late result", async () => {
  const previousImage = globalThis.Image;
  const previousCreateElement = document.createElement;
  const encoding = deferred();
  let encoderCallback;
  let loadedImage;
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ drawImage() {} }),
    toBlob(callback) {
      encoderCallback = callback;
      encoding.resolve();
    },
  };
  globalThis.Image = class {
    naturalWidth = 2400;
    naturalHeight = 1800;
    constructor() {
      loadedImage = this;
    }
    set src(value) {
      this.source = value;
      if (value) queueMicrotask(() => this.onload?.());
    }
  };
  document.createElement = function (tag, ...args) {
    return tag === "canvas"
      ? canvas
      : previousCreateElement.call(this, tag, ...args);
  };
  const controller = new AbortController();
  let outcome = "pending";
  const result = media.prepareProductPhoto(photo(), controller.signal).then(
    () => {
      outcome = "resolved";
    },
    (error) => {
      outcome = error.name;
    },
  );
  try {
    await encoding.promise;
    controller.abort();
    await flush();
    assert.equal(
      outcome,
      "AbortError",
      "cancel must not wait for the encoder callback or its15s timeout",
    );
    assert.equal(canvas.width, 0);
    assert.equal(canvas.height, 0);
    assert.equal(loadedImage.source, "");
    encoderCallback(new Blob(["late encoded photo"], { type: "image/webp" }));
    await flush();
    assert.equal(
      outcome,
      "AbortError",
      "a late encoder result cannot revive the cancelled upload",
    );
  } finally {
    controller.abort();
    encoderCallback?.(null);
    await result;
    if (previousImage === undefined) delete globalThis.Image;
    else globalThis.Image = previousImage;
    document.createElement = previousCreateElement;
  }
});

test("file limits reject unsupported, empty and oversized files before requesting an upload", () => {
  assert.doesNotThrow(() =>
    media.validateProductMediaFile(photo(), "PRODUCT_PHOTO"),
  );
  assert.doesNotThrow(() =>
    media.validateProductMediaFile(video(), "PRODUCT_VIDEO"),
  );
  for (const value of [
    { type: "image/svg+xml", size: 10 },
    { type: "image/png", size: 0 },
    { type: "image/png", size: 20 * 1024 * 1024 + 1 },
  ])
    assert.throws(() => media.validateProductMediaFile(value, "PRODUCT_PHOTO"));
  assert.throws(() =>
    media.validateProductMediaFile(
      { type: "video/mp4", size: 50 * 1024 * 1024 + 1 },
      "PRODUCT_VIDEO",
    ),
  );
  assert.throws(() => media.validateProductMediaFile(video(), "PRODUCT_PHOTO"));
  assert.equal(media.productUploadErrorKey({ status: 403 }), "permission");
  assert.equal(
    media.productUploadErrorKey({
      payload: { code: "MEDIA_STORAGE_NOT_CONFIGURED" },
    }),
    "configuration",
  );
});

class FakeXhr {
  static instances = [];
  constructor() {
    this.upload = {};
    this.headers = {};
    FakeXhr.instances.push(this);
  }
  open(method, url) {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(name, value) {
    this.headers[name] = value;
  }
  send(blob) {
    this.blob = blob;
  }
  abort() {
    this.onabort?.();
  }
  finish(status = 200) {
    this.status = status;
    this.onload();
  }
}

test("signed PUT reports progress, omits app credentials and waits for server confirmation before returning a public URL", async () => {
  const previous = globalThis.XMLHttpRequest;
  globalThis.XMLHttpRequest = FakeXhr;
  const confirmation = deferred();
  const calls = [];
  const stages = [];
  const helper = loadComponent("lib/product-media-upload.ts", {
    "./api": {
      api: {
        request: async (path, options) => {
          calls.push({ path, options });
          return path.endsWith("/confirm")
            ? confirmation.promise
            : {
                storageKey: "tenants/test/branches/test/product_video/file.mp4",
                uploadUrl:
                  "https://objects.example.com/upload?signature=test-only",
                requiredHeaders: {
                  "Content-Type": "video/mp4",
                  "If-None-Match": "*",
                },
              };
        },
      },
    },
  });
  try {
    let done = false;
    const task = helper
      .uploadProductMedia(video(), "PRODUCT_VIDEO", {
        signal: new AbortController().signal,
        onProgress: (stage, percent) => stages.push([stage, percent]),
      })
      .then((url) => {
        done = true;
        return url;
      });
    await flush();
    const xhr = FakeXhr.instances.at(-1);
    assert.equal(xhr.method, "PUT");
    assert.equal(xhr.withCredentials, false);
    assert.equal(xhr.headers["If-None-Match"], "*");
    assert.equal(xhr.headers["Content-Type"], "video/mp4");
    assert.equal(xhr.timeout, 180000);
    xhr.upload.onprogress({ lengthComputable: true, loaded: 1, total: 2 });
    assert.ok(
      stages.some(
        ([stage, percent]) => stage === "uploading" && percent === 50,
      ),
    );
    xhr.finish();
    await flush();
    assert.equal(done, false);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].path, "/v1/media/product-uploads");
    assert.equal(calls[0].options.body.byteSize, 5);
    assert.deepEqual(calls[1].options.body, {
      kind: "PRODUCT_VIDEO",
      storageKey: "tenants/test/branches/test/product_video/file.mp4",
    });
    confirmation.resolve({ publicUrl: "https://media.example.com/dish.mp4" });
    assert.equal(await task, "https://media.example.com/dish.mp4");
  } finally {
    globalThis.XMLHttpRequest = previous;
  }
});

test("cancel and timeout terminate PUT; failed transport cannot confirm or attach a URL", async () => {
  const previous = globalThis.XMLHttpRequest;
  globalThis.XMLHttpRequest = FakeXhr;
  const ticket = {
    uploadUrl: "https://objects.example.com/upload",
    requiredHeaders: {},
  };
  try {
    const controller = new AbortController();
    const task = media.putProductMedia(
      ticket,
      video(),
      controller.signal,
      () => {},
    );
    const rejected = assert.rejects(task, { name: "AbortError" });
    controller.abort();
    await rejected;
    const timed = media.putProductMedia(
      ticket,
      video(),
      new AbortController().signal,
      () => {},
    );
    const timedRejection = assert.rejects(timed, { code: "timeout" });
    FakeXhr.instances.at(-1).ontimeout();
    await timedRejection;
    assert.throws(() =>
      media.putProductMedia(
        { ...ticket, uploadUrl: "http://objects.example.com/upload" },
        video(),
        new AbortController().signal,
        () => {},
      ),
    );
  } finally {
    globalThis.XMLHttpRequest = previous;
  }
});

const t = (key) => key;
const translation = { __esModule: true, default: { t } };
const formatting = loadComponent("ui/formatters.ts", {
  "../i18n": translation,
});
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const product = {
  name: "Prato teste",
  priceCents: 1200,
  costCents: 0,
  preparationTimeMinutes: 10,
  type: "SIMPLE",
  imageUrl: "https://media.example.com/cover.webp",
  galleryImageUrls: [],
  isActive: true,
  isAvailable: true,
};

async function form() {
  const requests = [];
  const { ProductForm } = loadComponent("components/menu/ProductForm.tsx", {
    "react-i18next": { useTranslation: () => ({ t }) },
    "../../i18n": translation,
    "../../ui/formatters": formatting,
    "../../lib/image-probe": { useImageProbe: () => ({ status: "idle" }) },
    "../../lib/product-media-upload": {
      ...media,
      uploadProductMedia: (file, kind, options) => {
        const pending = deferred();
        options.onProgress("uploading", 20);
        options.signal.addEventListener(
          "abort",
          () => pending.reject(new DOMException("cancelled", "AbortError")),
          { once: true },
        );
        requests.push({ file, kind, options, ...pending });
        return pending.promise;
      },
    },
  });
  const saved = [];
  const props = {
    values: product,
    editing: true,
    categories: [],
    stations: [],
    saving: false,
    onSave: async (input) => {
      saved.push(input);
      return true;
    },
    onCancel() {},
  };
  const app = await mount(ProductForm, props);
  await click([...app.element.querySelectorAll('[role="tab"]')].find(tab => tab.textContent === "menu.editor.tabs.media"));
  return { ...app, props, requests, saved };
}

async function select(element, files) {
  assert.ok(element);
  Object.defineProperty(element, "files", { configurable: true, value: files });
  await act(async () =>
    element.dispatchEvent(new window.Event("change", { bubbles: true })),
  );
  await flush();
}

test("gallery uploads sequentially, keeps every confirmed photo and prevents save while uploading", async () => {
  const app = await form();
  try {
    await select(app.element.querySelector('input[type="file"][multiple]'), [
      photo(),
      photo(),
    ]);
    assert.equal(app.requests.length, 1);
    assert.equal(
      app.element.querySelector('button[type="submit"]').disabled,
      true,
    );
    await click(app.element.querySelector('button[type="submit"]'));
    assert.equal(app.saved.length, 0);
    await act(async () =>
      app.requests[0].resolve("https://media.example.com/one.webp"),
    );
    await flush();
    assert.equal(app.requests.length, 2);
    await act(async () =>
      app.requests[1].resolve("https://media.example.com/two.webp"),
    );
    await flush();
    assert.equal(
      app.element.querySelector('button[type="submit"]').disabled,
      false,
    );
    await click(app.element.querySelector('button[type="submit"]'));
    assert.deepEqual(app.saved[0].galleryImageUrls, [
      "https://media.example.com/one.webp",
      "https://media.example.com/two.webp",
    ]);
  } finally {
    await app.unmount();
  }
});

test("gallery cancel stays available while controls are locked and releases the form", async () => {
  const app = await form();
  try {
    await select(app.element.querySelector('input[type="file"][multiple]'), [
      photo(),
    ]);
    const cancel = app.element.querySelector(".product-media-upload__cancel");
    assert.equal(cancel.closest("fieldset").hidden, false, "the real media tab is visible");
    assert.equal(cancel.matches(":disabled"), false);
    for (const control of cancel.closest("fieldset").querySelectorAll("input, button")) {
      if (control !== cancel) assert.equal(control.matches(":disabled"), true, "competing media changes stay locked while an upload runs");
    }
    cancel.focus();
    assert.equal(document.activeElement, cancel, "upload cancellation is keyboard accessible");
    await click(cancel);
    assert.equal(app.requests[0].options.signal.aborted, true);
    assert.equal(
      app.element.querySelector('button[type="submit"]').disabled,
      false,
    );
    assert.equal(
      app.element.querySelectorAll(".product-gallery__list li").length,
      0,
    );
  } finally {
    await app.unmount();
  }
});

test("switching product cancels stale uploads instead of applying the previous product's photo", async () => {
  const app = await form();
  try {
    await select(app.element.querySelector('input[type="file"]'), [photo()]);
    await app.render({
      ...app.props,
      values: {
        ...product,
        name: "Outro prato",
        imageUrl: "https://media.example.com/other.webp",
      },
    });
    assert.equal(app.requests[0].options.signal.aborted, true);
    await click(app.element.querySelector('button[type="submit"]'));
    assert.equal(app.saved[0].imageUrl, "https://media.example.com/other.webp");
  } finally {
    await app.unmount();
  }
});

test("mixed unsupported files are rejected as a batch before any upload; free gallery slots are enforced", async () => {
  const app = await form();
  try {
    const chooser = app.element.querySelector('input[type="file"][multiple]');
    await select(chooser, [photo(), video()]);
    assert.equal(app.requests.length, 0);
    assert.ok(app.element.querySelector('[role="alert"]'));
    await select(chooser, Array.from({ length: 8 }, photo));
    assert.equal(app.requests.length, 0);
  } finally {
    await app.unmount();
  }
});
