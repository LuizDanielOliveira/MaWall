import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  productCoverImage,
  productGalleryImageUrl,
  productImageUrls,
} from "./state/product-media.ts";
import { menuResponseV1 } from "./public-response-schemas.ts";

const cases = JSON.parse(
  readFileSync(
    new URL(
      "../../../scripts/fixtures/product-gallery-urls.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as { accepted: string[]; rejected: string[] };
const image = "https://cdn.example.com/dish.jpg";

test("gallery URL policy matches the shared API cases without guessing file extensions", () => {
  for (const value of cases.accepted) {
    const normalized = new URL(value.trim());
    normalized.hostname = normalized.hostname.replace(/\.$/, "");
    assert.equal(productGalleryImageUrl(value), normalized.toString());
  }
  for (const value of [
    ...cases.rejected,
    null,
    undefined,
    42,
    {},
    `https://cdn.example.com/${"é".repeat(1024)}`,
  ]) {
    assert.equal(productGalleryImageUrl(value), null, String(value));
  }
  const credentials = new URL(image);
  credentials.username = "viewer";
  assert.equal(productGalleryImageUrl(credentials.toString()), null);
});

test("cover, gallery and canonical duplicates yield at most eight coherent photos", () => {
  const extras = Array.from(
    { length: 10 },
    (_, index) => `https://cdn.example.com/dish-${index}`,
  );
  assert.deepEqual(
    productImageUrls({
      imageUrl: image,
      galleryImageUrls: ["https://CDN.example.com.:443/dish.jpg", ...extras],
    }),
    [image, ...extras.slice(0, 7)],
  );
  assert.equal(
    productCoverImage({ imageUrl: " ", galleryImageUrls: extras }),
    extras[0],
  );
  assert.equal(productCoverImage({ imageUrl: image }), image);
  assert.equal(productCoverImage({ imageUrl: null }), null);
  assert.deepEqual(
    productImageUrls({ imageUrl: "/legacy-photo.jpg", galleryImageUrls: [] }),
    ["/legacy-photo.jpg"],
  );
});

test("gallery response accepts missing old fields and empty arrays but rejects invalid new contracts", () => {
  const payload = (fields: object) => ({
    etag: "e",
    categories: [
      {
        id: "c",
        name: "Pratos",
        items: [
          {
            id: "p",
            name: "Prato",
            description: null,
            imageUrl: image,
            available: true,
            priceCents: 1200,
            modifierGroups: [],
            ...fields,
          },
        ],
      },
    ],
  });
  for (const fields of [
    {},
    { galleryImageUrls: [] },
    { galleryImageUrls: cases.accepted },
    { galleryImageUrls: [image], videoUrl: "https://cdn.example.com/dish.mp4" },
  ]) {
    assert.doesNotThrow(() => menuResponseV1.parse(payload(fields)));
  }
  for (const galleryImageUrls of [
    null,
    "wrong",
    {},
    [false],
    [""],
    [image, "https://CDN.example.com.:443/dish.jpg"],
    Array.from({ length: 8 }, (_, i) => `${image}?${i}`),
    ...cases.rejected.map((url) => [url]),
  ]) {
    assert.throws(() => menuResponseV1.parse(payload({ galleryImageUrls })));
  }
});
