import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { productVideoSource } from "./state/product-media.ts";
import { isProductVideoUrl } from "../../web/src/lib/product-video.ts";
import { menuResponseV1 } from "./public-response-schemas.ts";

const cases = JSON.parse(
  readFileSync(
    new URL(
      "../../../scripts/fixtures/product-video-urls.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { accepted: string[]; rejected: string[] };

test("menu and admin agree with the API media URL cases", () => {
  for (const value of cases.accepted) {
    assert.equal(isProductVideoUrl(value), true, value);
    assert.equal(
      productVideoSource(value)?.src,
      new URL(value.trim()).toString(),
    );
  }
  for (const value of cases.rejected) {
    assert.equal(isProductVideoUrl(value), false, value);
    assert.equal(productVideoSource(value), null, value);
  }
  for (const [username, password] of [
    ["viewer", ""],
    ["", "example-credential"],
    ["viewer", "example-credential"],
  ]) {
    const credentialed = new URL(cases.accepted[0]);
    credentialed.username = username;
    credentialed.password = password;
    assert.equal(isProductVideoUrl(credentialed.href), false);
    assert.equal(productVideoSource(credentialed.href), null);
  }
  for (const value of [null, undefined, "", " ", 42, {}]) {
    assert.equal(productVideoSource(value), null);
  }
  assert.equal(
    productVideoSource(`https://cdn.example.com/${"a".repeat(2048)}.mp4`),
    null,
  );
  assert.equal(productVideoSource(cases.accepted[1])?.type, "video/webm");
  const expanded = `https://cdn.example.com/${"é".repeat(1024)}.mp4`;
  assert.equal(productVideoSource(expanded), null);
  assert.equal(isProductVideoUrl(expanded), false);
  assert.equal(productVideoSource(cases.accepted[2])?.type, "video/mp4");
});

test("menu parser accepts legacy, empty and video menus but rejects malformed video types", () => {
  const item = {
    id: "p1",
    name: "Prato",
    description: null,
    imageUrl: null,
    priceCents: 1000,
    available: true,
    modifierGroups: [],
  };
  const payload = (fields: object) => ({
    etag: "e1",
    categories: [{ id: "c1", name: "Pratos", items: [{ ...item, ...fields }] }],
  });
  for (const fields of [
    {},
    { videoUrl: null },
    { videoUrl: cases.accepted[0] },
  ]) {
    assert.doesNotThrow(() => menuResponseV1.parse(payload(fields)));
  }
  assert.throws(() => menuResponseV1.parse(payload({ videoUrl: {} })));
});

test("normal and hermetic menu builds allow direct videos without opening iframe policy", () => {
  for (const path of [
    "../vite.config.ts",
    "../../../scripts/lib/hermetic-vite-build.mjs",
  ]) {
    const source = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.ok(source.includes("\"media-src 'self' https:\""));
    assert.ok(!source.includes("frame-src https:"));
  }
});
