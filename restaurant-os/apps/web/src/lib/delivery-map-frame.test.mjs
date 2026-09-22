import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

// Execute the production geometry helper without importing currency/UI code.
const source = await readFile(
  new URL("../components/delivery/geo-sim.ts", import.meta.url),
  "utf8",
);
const start = source.indexOf("export function framePadding(");
const end = source.indexOf("export const escapeHtml", start);
assert.ok(start >= 0 && end > start);
const { outputText } = ts.transpileModule(source.slice(start, end), {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
  },
});
const { framePadding } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);

function usefulCenter(padding, size) {
  return {
    x: (padding.left + size.width - padding.right) / 2,
    y: (padding.top + size.height - padding.bottom) / 2,
  };
}

test("a 74% mobile dock keeps the selected point above the actual panel", () => {
  const size = { width: 390, height: 700 };
  const frame = { top: 80, right: 16, bottom: 700 * 0.74 + 16, left: 16 };
  const padding = framePadding(frame, size, 32);
  const center = usefulCenter(padding, size);
  assert.ok(padding.bottom >= frame.bottom, "never discard the bottom dock");
  assert.ok(center.y > frame.top);
  assert.ok(center.y < size.height - frame.bottom);
  assert.ok(size.height - padding.top - padding.bottom >= 64);
});

test("when vertical chrome cannot fit, the bottom dock wins over top controls", () => {
  const size = { width: 320, height: 420 };
  const frame = { top: 80, right: 16, bottom: 340, left: 16 };
  const padding = framePadding(frame, size, 32);
  assert.equal(padding.bottom, frame.bottom);
  assert.ok(padding.top < frame.top);
  assert.ok(usefulCenter(padding, size).y < size.height - frame.bottom);
  assert.equal(size.height - padding.top - padding.bottom, 64);
});

test("desktop retains all measured obstructions and requested clearance", () => {
  const size = { width: 1440, height: 900 };
  const frame = { top: 92, right: 84, bottom: 76, left: 420 };
  const padding = framePadding(frame, size, 32);
  assert.deepEqual(padding, { top: 124, right: 116, bottom: 108, left: 452 });
  assert.ok(usefulCenter(padding, size).x > frame.left);
});

test("a narrow tablet preserves the left dock before the opposite margin", () => {
  const size = { width: 500, height: 650 };
  const frame = { top: 80, right: 84, bottom: 24, left: 380 };
  const padding = framePadding(frame, size, 32);
  assert.equal(padding.left, frame.left);
  assert.ok(padding.right < frame.right);
  assert.ok(usefulCenter(padding, size).x > frame.left);
});

test("hidden and extremely small hosts never yield negative or impossible padding", () => {
  const frame = { top: 80, right: 84, bottom: 500, left: 420 };
  for (const width of [0, 1, 40, 64, 256, 390, 1024]) {
    for (const height of [0, 1, 40, 64, 256, 420, 700]) {
      const padding = framePadding(frame, { width, height }, 32);
      for (const side of Object.values(padding)) {
        assert.ok(Number.isFinite(side) && side >= 0);
      }
      assert.ok(padding.left + padding.right <= width);
      assert.ok(padding.top + padding.bottom <= height);
      assert.ok(width - padding.left - padding.right >= Math.min(64, width));
      assert.ok(height - padding.top - padding.bottom >= Math.min(64, height));
    }
  }
});
