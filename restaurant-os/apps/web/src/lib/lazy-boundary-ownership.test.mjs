import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  LAZY_BOUNDARY_MODULES,
  createLazyBoundaryReceipt,
  lazyBoundaryLeaked,
  lazyBoundaryOwnershipPlugin,
  readLazyBoundaryOwners,
  scriptAssetDigest,
  verifyLazyBoundaryReceipt,
} from "../../build-lazy-boundaries.mjs";

const root = resolve("fixture-web");
const identities = { "Panel-": "src/Panel.tsx", "helper-": "src/helper.ts" };
const chunk = (code, ...sources) => ({
  type: "chunk",
  code,
  modules: Object.fromEntries(
    sources.map((source) => [resolve(root, source), {}]),
  ),
});
const assetsOf = (bundle) =>
  Object.fromEntries(
    Object.entries(bundle).map(([name, output]) => [name, output.code]),
  );
function mergedFixture() {
  const bundle = {
    "assets/index-entry.js": chunk('import("./optional-renamed.js")'),
    "assets/optional-renamed.js": chunk(
      "export const panel=1, helper=2;",
      ...Object.values(identities),
    ),
    "assets/runtime.js": chunk("export const runtime=3;"),
  };
  return {
    bundle,
    assets: assetsOf(bundle),
    receipt: createLazyBoundaryReceipt(bundle, root, identities),
  };
}

test("separate chunks can be renamed without losing source identity", () => {
  const bundle = {
    "assets/unknown-a.js": chunk("export const panel=1;", identities["Panel-"]),
    "assets/unknown-b.js": chunk(
      "export const helper=2;",
      identities["helper-"],
    ),
  };
  const owners = verifyLazyBoundaryReceipt(
    createLazyBoundaryReceipt(bundle, root, identities),
    assetsOf(bundle),
    identities,
  );
  assert.deepEqual(owners.get("Panel-"), ["unknown-a.js"]);
  assert.deepEqual(owners.get("helper-"), ["unknown-b.js"]);
});

test("inlined sources retain their containing lazy chunk", () => {
  const { receipt, assets } = mergedFixture();
  const owners = verifyLazyBoundaryReceipt(receipt, assets, identities);
  assert.deepEqual(owners.get("helper-"), ["optional-renamed.js"]);
  assert.equal(
    lazyBoundaryLeaked(
      owners,
      "helper-",
      new Set(["index-entry.js", "runtime.js"]),
    ),
    false,
  );
});

test("inlining into a startup chunk fails the lazy boundary for every affected source", () => {
  const { receipt, assets } = mergedFixture();
  const owners = verifyLazyBoundaryReceipt(receipt, assets, identities);
  const reached = new Set(["index-entry.js", "optional-renamed.js"]);
  assert.equal(lazyBoundaryLeaked(owners, "Panel-", reached), true);
  assert.equal(lazyBoundaryLeaked(owners, "helper-", reached), true);
});

test("all owners are checked when a source occurs in multiple outputs", () => {
  const { bundle } = mergedFixture();
  bundle["assets/index-entry.js"] = chunk(
    "export const helper=2;",
    identities["helper-"],
  );
  const owners = verifyLazyBoundaryReceipt(
    createLazyBoundaryReceipt(bundle, root, identities),
    assetsOf(bundle),
    identities,
  );
  assert.deepEqual(owners.get("helper-"), [
    "index-entry.js",
    "optional-renamed.js",
  ]);
  assert.equal(
    lazyBoundaryLeaked(owners, "helper-", new Set(["index-entry.js"])),
    true,
  );
});

test("a source absent from the build cannot produce an empty proof", () => {
  assert.throws(
    () =>
      createLazyBoundaryReceipt(
        { "assets/lazy.js": chunk("panel", identities["Panel-"]) },
        root,
        identities,
      ),
    /source missing/,
  );
});

test("changed, removed, added or renamed JS invalidates an old receipt", () => {
  const { receipt, assets } = mergedFixture();
  for (const changed of [
    { ...assets, "assets/runtime.js": "different runtime" },
    { ...assets, "assets/new.js": "new code" },
    Object.fromEntries(
      Object.entries(assets).filter(([name]) => name !== "assets/runtime.js"),
    ),
    Object.fromEntries(
      Object.entries(assets).map(([name, code]) => [
        name === "assets/runtime.js" ? "assets/renamed.js" : name,
        code,
      ]),
    ),
  ])
    assert.throws(
      () => verifyLazyBoundaryReceipt(receipt, changed, identities),
      /stale/,
    );
});

test("changed source identities invalidate a receipt even with identical built bytes", () => {
  const { receipt, assets } = mergedFixture();
  assert.throws(
    () =>
      verifyLazyBoundaryReceipt(receipt, assets, {
        ...identities,
        "helper-": "src/other.ts",
      }),
    /stale/,
  );
});

test("missing receipt or owner, nonexistent file and unsafe path fail closed", () => {
  const { receipt, assets } = mergedFixture();
  assert.throws(
    () => verifyLazyBoundaryReceipt(null, assets, identities),
    /missing/,
  );
  for (const owner of [
    undefined,
    [],
    ["assets/missing.js"],
    ["../outside.js"],
    ["assets/optional-renamed.js", "assets/optional-renamed.js"],
  ]) {
    assert.throws(
      () =>
        verifyLazyBoundaryReceipt(
          { ...receipt, owners: { ...receipt.owners, "helper-": owner } },
          assets,
          identities,
        ),
      /owner missing or invalid/,
    );
  }
  const owners = verifyLazyBoundaryReceipt(receipt, assets, identities);
  assert.throws(
    () => lazyBoundaryLeaked(owners, "unregistered-", new Set()),
    /not registered/,
  );
});

test("digest is independent of enumeration order and compression sidecars", () => {
  const { assets } = mergedFixture();
  const reversed = Object.fromEntries(Object.entries(assets).reverse());
  assert.equal(
    scriptAssetDigest(assets),
    scriptAssetDigest({ ...reversed, "assets/runtime.js.br": "compressed" }),
  );
});

test("module paths use the same identity across Windows separator conventions", () => {
  const { bundle } = mergedFixture();
  bundle["assets/optional-renamed.js"].modules = Object.fromEntries(
    Object.values(identities).map((source) => [
      resolve(root, source).replaceAll("/", "\\"),
      {},
    ]),
  );
  const receipt = createLazyBoundaryReceipt(bundle, root, identities);
  assert.deepEqual(receipt.owners["helper-"], ["assets/optional-renamed.js"]);
});

test("plugin and reader round-trip an explicit root without publishing the receipt", (t) => {
  const temporaryRoot = mkdtempSync(join(tmpdir(), "mawall-lazy-boundaries-"));
  t.after(() => rmSync(temporaryRoot, { recursive: true, force: true }));
  const webRoot = join(temporaryRoot, "web");
  const dist = join(webRoot, "dist");
  mkdirSync(join(dist, "assets"), { recursive: true });
  const fileName = "assets/renamed-lazy.js";
  const code = "export const lazy = true;";
  const bundle = {
    [fileName]: {
      type: "chunk",
      code,
      modules: Object.fromEntries(
        Object.values(LAZY_BOUNDARY_MODULES).map((source) => [
          resolve(webRoot, source),
          {},
        ]),
      ),
    },
  };
  writeFileSync(join(dist, fileName), code);

  lazyBoundaryOwnershipPlugin(webRoot).writeBundle({}, bundle);
  const receipt = JSON.parse(
    readFileSync(join(webRoot, ".cache", "lazy-boundaries.json"), "utf8"),
  );
  assert.deepEqual(receipt, createLazyBoundaryReceipt(bundle, webRoot));
  const owners = readLazyBoundaryOwners(dist, webRoot);
  assert.equal(owners.size, Object.keys(LAZY_BOUNDARY_MODULES).length);
  for (const label of Object.keys(LAZY_BOUNDARY_MODULES)) {
    assert.deepEqual(owners.get(label), ["renamed-lazy.js"]);
  }
  assert.equal(existsSync(join(dist, "lazy-boundaries.json")), false);
  assert.equal(existsSync(join(dist, ".cache")), false);

  writeFileSync(join(dist, fileName), "export const lazy = false;");
  assert.throws(() => readLazyBoundaryOwners(dist, webRoot), /stale/);
});
