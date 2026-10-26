import test from "node:test";
import assert from "node:assert/strict";
import {
  act,
  click,
  deferred,
  flush,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { importJournalKey } from "./marketing-import-journal.js";
import { inspectOcrDimensions, validateOcrFile } from "./marketing-import-ocr.js";

async function setup(t, options = {}) {
  window.sessionStorage.clear();
  options.seed?.(window.sessionStorage);
  let transition;
  let pending = false;
  const requests = [];
  let created = 0;
  const catalog = options.catalog ?? {
    products: [],
    categories: [{ id: "category", name: "Lanches" }],
  };
  const { MarketingMenuImport } = loadComponent(
    "components/marketing-import/MarketingMenuImport.tsx",
    {
      "../../lib/authorization-session": {
        authenticationTransitionPending: () => pending,
        readAuthenticationTransition: () => [
          pending ? 1 : 0,
          "userA/tenantA/branchA",
        ],
        onAuthenticationTransition: (listener) => {
          transition = listener;
          return () => {};
        },
      },
      "../../lib/marketing-import-api": {
        loadImportCatalog: async (...args) => {
          const loaded = options.load ? await options.load(...args) : catalog;
          return { currency: "BRL", ...loaded };
        },
        createImportedProduct: async (...args) => {
          requests.push(args);
          return options.create
            ? options.create(...args)
            : { id: `product-${requests.length}` };
        },
      },
      "../../lib/marketing-import-ocr.js": {
        validateOcrFile: options.validateImage ?? (() => {}),
        inspectOcrDimensions: options.inspectImage ?? (async () => ({ width: 400, height: 300 })),
        recognizeMenuImage: options.ocr ?? (async () => "Burger 29,90"),
      },
    },
  );
  const props = {
    token: "test-token",
    scopeKey: "userA/tenantA/branchA",
    authorizationFingerprint: "userA/tenantA/branchA",
    canCreate: true,
    onCreated: () => {
      created += 1;
    },
    ...options.props,
  };
  const app = await mount(MarketingMenuImport, props);
  t.after(() => app.unmount());
  const button = (text) =>
    [...app.element.querySelectorAll("button")].find((item) =>
      item.textContent.includes(text),
    );
  const parse = async (text = "Burger;29,90;Lanches;Carne") => {
    await input(app.element.querySelector("textarea"), text);
    await click(button("Revisar itens"));
  };
  const approve = async () => {
    for (const fieldset of app.element.querySelectorAll("fieldset"))
      await click(fieldset.querySelectorAll("[type=checkbox]")[1]);
    await click(app.element.querySelector(".marketing-import__confirm input"));
  };
  return {
    ...app,
    props,
    requests,
    button,
    parse,
    approve,
    get created() {
      return created;
    },
    verified: async () => {
      await act(async () => transition());
    },
    transition: async () => {
      await act(async () => {
        pending = true;
        transition();
      });
    },
  };
}

test("review and final confirmation are required; creates inactive without inferred costs and exposes next step", async (t) => {
  let next = 0;
  const h = await setup(t, {
    props: {
      onReviewMenu: () => {
        next += 1;
      },
    },
  });
  await h.parse();
  assert.equal(h.button("Cadastrar").disabled, true);
  await h.approve();
  assert.equal(h.button("Cadastrar").disabled, false);
  await click(h.button("Cadastrar"));
  assert.equal(h.requests.length, 1);
  assert.equal(h.created, 1);
  const [, body, key] = h.requests[0];
  assert.equal(body.priceCents, 2990);
  assert.equal(body.isActive, false);
  assert.equal(body.isAvailable, false);
  assert.equal("costCents" in body, false);
  assert.match(key, /^[0-9a-f-]{36}$/i);
  assert.match(h.element.textContent, /ainda não foram publicados/);
  await click(h.button("Conferir e ativar"));
  assert.equal(next, 1);
  assert.ok(
    [...h.element.querySelectorAll("button")].every(
      (button) => button.type === "button",
    ),
  );
});
test("missing prices and inactive duplicates cannot be approved", async (t) => {
  const h = await setup(t, {
    catalog: {
      products: [{ name: "X Bacon", isActive: false }],
      categories: [],
    },
  });
  await h.parse("X-Bacon;29,90\nBurger;");
  assert.match(h.element.textContent, /Já existe/);
  assert.match(h.element.textContent, /maior que zero/);
  assert.ok(
    [...h.element.querySelectorAll("fieldset")].every(
      (fieldset) => fieldset.querySelectorAll("[type=checkbox]")[1].disabled,
    ),
  );
  assert.equal(h.requests.length, 0);
});
test("editing a reviewed price clears approval and never turns missing price into zero", async (t) => {
  const h = await setup(t);
  await h.parse();
  await h.approve();
  await input(h.element.querySelector("fieldset input[inputmode=decimal]"), "");
  assert.equal(
    h.element.querySelector("fieldset").querySelectorAll("[type=checkbox]")[1]
      .checked,
    false,
  );
  assert.equal(h.button("Cadastrar").disabled, true);
  assert.equal(h.requests.length, 0);
});
test("same-scope session verification preserves the reviewed draft", async (t) => {
  const h = await setup(t, {
    props: { scopeKey: "userA/tenantA/branchA/sessionVersion:42" },
  });
  await h.parse();
  await h.approve();
  await h.verified();
  assert.equal(h.button("Cadastrar").disabled, false);
  assert.equal(
    h.element.querySelector("fieldset input:not([type=checkbox])").value,
    "Burger",
  );
});
test("storage failure blocks writes before any mutation leaves the browser", async (t) => {
  const h = await setup(t);
  await h.parse();
  await h.approve();
  const prototype = Object.getPrototypeOf(window.sessionStorage);
  const original = prototype.setItem;
  prototype.setItem = () => {
    throw new DOMException("Quota exceeded", "QuotaExceededError");
  };
  t.after(() => {
    prototype.setItem = original;
  });
  await click(h.button("Cadastrar"));
  assert.equal(h.requests.length, 0);
  assert.match(h.element.textContent, /nenhum item foi enviado/);
});
test("catalog is rechecked at confirmation and a newly created duplicate stops the write", async (t) => {
  let loads = 0;
  const h = await setup(t, {
    load: async () => ({
      products: ++loads === 1 ? [] : [{ id: "existing", name: "Burger" }],
      categories: [],
    }),
  });
  await h.parse("Burger;29,90");
  await h.approve();
  await click(h.button("Cadastrar"));
  assert.equal(h.requests.length, 0);
  assert.match(h.element.textContent, /Já existe/);
});
test("partial failure stops batch and retries frozen payload with same key, without resending successful items", async (t) => {
  let call = 0;
  const h = await setup(t, {
    create: async () => {
      call += 1;
      if (call === 2) throw new Error("network timeout");
      return { id: `p${call}` };
    },
  });
  await h.parse("Burger;29,90\nFries;12,90\nJuice;9,90");
  await h.approve();
  await click(h.button("Cadastrar"));
  assert.equal(h.requests.length, 2);
  assert.equal(h.element.querySelectorAll("fieldset").length, 1);
  assert.match(h.element.textContent, /Envio ainda não confirmado/);
  await click(h.button("Tentar confirmar"));
  assert.equal(h.requests.length, 3);
  assert.deepEqual(h.requests[2][1], h.requests[1][1]);
  assert.equal(h.requests[2][2], h.requests[1][2]);
  assert.notEqual(h.requests[2][2], h.requests[0][2]);
});
test("authorization transition aborts an in-flight request and prevents later items or stale success", async (t) => {
  const response = deferred();
  const h = await setup(t, { create: () => response.promise });
  await h.parse("Burger;29\nFries;12");
  await h.approve();
  await click(h.button("Cadastrar"));
  await waitFor(() => h.requests.length === 1);
  await h.transition();
  assert.equal(h.requests[0][3].aborted, true);
  await act(async () => response.resolve({ id: "old" }));
  await flush();
  assert.equal(h.requests.length, 1);
  assert.equal(h.created, 0);
  assert.match(h.element.textContent, /sessão ou filial mudou/);
});
test("changing tenant or branch discards source and ignores old catalog results", async (t) => {
  const first = deferred();
  let calls = 0;
  const h = await setup(t, {
    load: () =>
      ++calls === 1
        ? first.promise
        : Promise.resolve({ products: [], categories: [] }),
  });
  await h.render({ ...h.props, scopeKey: "userA/tenantB/branchB" });
  await act(async () =>
    first.resolve({
      products: [{ name: "Private old tenant" }],
      categories: [],
    }),
  );
  await flush();
  assert.equal(h.element.querySelector("textarea").value, "");
  assert.ok(!h.element.textContent.includes("Private old tenant"));
  assert.equal(h.requests.length, 0);
});
test("catalog lookup failure blocks creation instead of treating the catalog as empty", async (t) => {
  const h = await setup(t, {
    load: async () => {
      throw new Error("403");
    },
  });
  await h.parse();
  assert.match(h.element.textContent, /conferir o catálogo completo/);
  assert.equal(h.button("Cadastrar").disabled, true);
  assert.equal(h.requests.length, 0);
});
test("formula-like input and HTML are rendered as text, never executed", async (t) => {
  const h = await setup(t);
  await h.parse(
    'nome;preço;descrição\n"<img src=x onerror=alert(1)>";29;"=2+2"',
  );
  assert.equal(h.element.querySelector("img"), null);
  assert.match(h.element.textContent, /fórmulas/);
  assert.equal(h.button("Cadastrar").disabled, true);
});
test("another branch currency blocks creation instead of silently reinterpreting reais", async (t) => {
  const h = await setup(t, {
    catalog: { products: [], categories: [], currency: "USD" },
  });
  await h.parse("Burger;R$ 29,90");
  assert.match(h.element.textContent, /moeda desta filial é diferente/);
  assert.equal(h.button("Cadastrar").disabled, true);
  assert.equal(h.requests.length, 0);
});
test("currency is checked again immediately before creating products", async (t) => {
  let loads = 0;
  const h = await setup(t, {
    load: async () => ({
      products: [],
      categories: [],
      currency: ++loads === 1 ? "BRL" : "EUR",
    }),
  });
  await h.parse("Burger;29,90");
  await h.approve();
  await click(h.button("Cadastrar"));
  assert.equal(h.requests.length, 0);
  assert.match(h.element.textContent, /moeda desta filial é diferente/);
});
test("reopening an uncertain receipt reuses its original command and payload", async (t) => {
  const attempt = {
    key: "12345678-1234-1234-1234-123456789abc",
    startedAt: Date.now() - 1000,
    status: "uncertain",
    payload: {
      name: "Recovered Burger",
      priceCents: 2990,
      type: "SIMPLE",
      isActive: false,
      isAvailable: false,
    },
  };
  const h = await setup(t, {
    seed: (storage) =>
      storage.setItem(
        importJournalKey("userA/tenantA/branchA"),
        JSON.stringify([attempt]),
      ),
  });
  await click(h.button("Tentar confirmar"));
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0][2], attempt.key);
  assert.deepEqual(h.requests[0][1], attempt.payload);
  assert.match(h.element.textContent, /Cadastrado e desativado/);
});
test("canceling image recognition aborts it and ignores a late result", async (t) => {
  const pending = deferred();
  let signal;
  const h = await setup(t, {
    ocr: (_file, options) => {
      signal = options.signal;
      return pending.promise;
    },
  });
  const fileInput = h.element.querySelector("input[type=file]");
  Object.defineProperty(fileInput, "files", {
    configurable: true,
    value: [new File(["synthetic"], "menu.png", { type: "image/png" })],
  });
  await act(async () =>
    fileInput.dispatchEvent(new window.Event("change", { bubbles: true })),
  );
  await flush();
  assert.ok(h.button("Cancelar leitura"));
  await click(h.button("Cancelar leitura"));
  assert.equal(signal.aborted, true);
  await act(async () => pending.resolve("Late private menu 99,90"));
  await flush();
  assert.equal(h.element.querySelector("textarea").value, "");
  assert.equal(h.requests.length, 0);
  assert.match(h.element.textContent, /Leitura cancelada/);
});

function pngHeader(width, height) {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  bytes.set([73, 72, 68, 82], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new File([bytes], "bounded-menu.png", { type: "image/png" });
}

function observePreviewUrls(t) {
  const create = URL.createObjectURL;
  const revoke = URL.revokeObjectURL;
  const created = [];
  const revoked = [];
  URL.createObjectURL = () => {
    const url = `blob:import-review-${created.length}`;
    created.push(url);
    return url;
  };
  URL.revokeObjectURL = url => revoked.push(url);
  t.after(() => { URL.createObjectURL = create; URL.revokeObjectURL = revoke; });
  return { created, revoked };
}

async function chooseImage(h, file) {
  const field = h.element.querySelector("input[type=file]");
  Object.defineProperty(field, "files", { configurable: true, value: [file] });
  await act(async () => field.dispatchEvent(new window.Event("change", { bubbles: true })));
  await flush();
}

for (const [kind, makeFile] of [
  ["oversized", () => pngHeader(4000, 4000)],
  ["malformed", () => new File(["not a PNG"], "invalid.png", { type: "image/png" })],
]) {
  test(`${kind} image headers never reach the preview or OCR engine`, async t => {
    const urls = observePreviewUrls(t);
    let recognized = 0;
    const h = await setup(t, { validateImage: validateOcrFile, inspectImage: inspectOcrDimensions,
      ocr: async () => { recognized += 1; return "Burger 29,90"; } });
    await chooseImage(h, makeFile());
    assert.deepEqual(urls.created, [], "an unsafe image must never become readable by an img element");
    assert.equal(h.element.querySelector("img"), null);
    assert.equal(recognized, 0);
    assert.ok(h.element.querySelector('[role="alert"]'));
  });
}

test("a validated image becomes a preview only after inspection and retains the normal OCR flow", async t => {
  const urls = observePreviewUrls(t);
  const inspected = deferred();
  const recognized = deferred();
  const file = pngHeader(400, 300);
  const h = await setup(t, { validateImage: validateOcrFile,
    inspectImage: async value => { await inspectOcrDimensions(value); return inspected.promise; },
    ocr: () => recognized.promise });
  await chooseImage(h, file);
  assert.deepEqual(urls.created, []);
  await act(async () => inspected.resolve({ width: 400, height: 300 }));
  await flush();
  assert.equal(h.element.querySelector("img")?.getAttribute("src"), urls.created[0]);
  assert.equal(urls.created.length, 1);
  await act(async () => recognized.resolve("Burger 29,90"));
  await flush();
  assert.equal(h.element.querySelector("textarea").value, "Burger 29,90");
  assert.equal(h.requests.length, 0);
});

test("an OCR failure removes and revokes its already validated preview", async t => {
  const urls = observePreviewUrls(t);
  const h = await setup(t, { ocr: async () => { throw new Error("synthetic OCR failure"); } });
  await chooseImage(h, pngHeader(400, 300));
  assert.equal(urls.created.length, 1);
  assert.deepEqual(urls.revoked, urls.created);
  assert.equal(h.element.querySelector("img"), null);
});

test("a canceled old inspection cannot publish a URL or clear a newer preview", async t => {
  const urls = observePreviewUrls(t);
  const inspected = deferred();
  let inspections = 0;
  const h = await setup(t, { inspectImage: () => ++inspections === 1 ? inspected.promise : Promise.resolve({ width: 400, height: 300 }) });
  await chooseImage(h, pngHeader(400, 300));
  await click(h.button("Cancelar leitura"));
  await chooseImage(h, pngHeader(200, 100));
  const latestUrl = h.element.querySelector("img")?.getAttribute("src");
  await act(async () => inspected.reject(new Error("late old validation")));
  await flush();
  assert.equal(urls.created.length, 1);
  assert.equal(h.element.querySelector("img")?.getAttribute("src"), latestUrl);
  assert.equal(urls.revoked.includes(latestUrl), false);
});

for (const interruption of ["unmount", "authorization"]) {
  test(`${interruption} during inspection prevents a late preview URL`, async t => {
    const urls = observePreviewUrls(t);
    const inspected = deferred();
    const h = await setup(t, { inspectImage: () => inspected.promise });
    await chooseImage(h, pngHeader(400, 300));
    if (interruption === "unmount") await h.unmount();
    else await h.transition();
    await act(async () => inspected.resolve({ width: 400, height: 300 }));
    await flush();
    assert.deepEqual(urls.created, []);
  });
}
