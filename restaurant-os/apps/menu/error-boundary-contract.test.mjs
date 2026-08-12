import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("global and Menu Checkout Done boundaries preserve the public journey", async () => {
  const [main, app, boundary] = await Promise.all([
    read("./src/main.tsx"),
    read("./src/App.tsx"),
    read("./src/components/PublicErrorBoundary.tsx"),
  ]);
  assert.match(main, /PublicErrorBoundary[\s\S]*?surface="public-application"/);
  for (const surface of ["public-menu", "public-checkout", "public-done"]) {
    assert.match(app, new RegExp(`surface="${surface}"`));
  }
  assert.match(
    boundary,
    /Seu pedido e os dados já preenchidos continuam guardados/,
  );
  assert.match(boundary, /Falar com o restaurante/);
  assert.match(boundary, /diagnostic\?\.fingerprint/);
});

test("public GET does not force content-type and every public response is versioned", async () => {
  const api = await read("./src/api.ts");
  assert.match(api, /accept: ["']application\/json["']/);
  assert.match(api, /requestInit\.body === undefined/);
  for (const schema of [
    "storeResponseV1",
    "menuResponseV1",
    "statusResponseV1",
    "quoteResponseV1",
    "orderResponseV1",
    "trackedOrderResponseV1",
  ]) {
    assert.match(api, new RegExp(`schema: ${schema}`));
  }
});
