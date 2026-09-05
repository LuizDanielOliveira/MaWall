import assert from "node:assert/strict";
import test from "node:test";
import { runInNewContext } from "node:vm";

import { createLayoutShiftRecorder } from "../lib/layout-shift-diagnostics.mjs";

const shift = (value, overrides = {}) => ({
  value,
  startTime: 125.25,
  hadRecentInput: false,
  sources: [],
  ...overrides,
});

test("preserves the original sum exactly and records excluded input shifts only as diagnostics", () => {
  const quality = { cls: 0.03125 };
  const entries = [
    shift(0.2872),
    shift(0.9, { hadRecentInput: true }),
    shift(0.00111111111),
    shift(0),
    shift(0.0123456789),
  ];
  let expected = quality.cls;
  for (const entry of entries) {
    if (!entry.hadRecentInput) expected += entry.value;
  }
  const record = createLayoutShiftRecorder(quality);
  for (const entry of entries) record(entry);

  assert.equal(quality.cls, expected);
  assert.equal(quality.layoutShiftDiagnostics.totalEntries, entries.length);
  assert.deepEqual(quality.layoutShiftDiagnostics.entries, entries);
});

test("caps attribution at 50 entries without truncating any later metric contributions", () => {
  const quality = { cls: 0 };
  const record = createLayoutShiftRecorder(quality);
  const entries = Array.from({ length: 125 }, (_, index) =>
    shift(index / 1000, { hadRecentInput: index % 9 === 0 }),
  );
  let expected = 0;
  for (const entry of entries) {
    if (!entry.hadRecentInput) expected += entry.value;
    record(entry);
  }

  assert.equal(quality.cls, expected);
  assert.equal(quality.layoutShiftDiagnostics.entries.length, 50);
  assert.equal(quality.layoutShiftDiagnostics.totalEntries, 125);
  assert.equal(quality.layoutShiftDiagnostics.truncatedEntries, 75);
  assert.equal(quality.layoutShiftDiagnostics.serializationErrors, 0);
});

test("a throwing source serializer preserves its shift and continues recording the next entry", () => {
  const quality = { cls: 0 };
  const record = createLayoutShiftRecorder(quality);
  const brokenSource = {
    get node() {
      throw new Error("detached attribution cannot be serialized");
    },
  };

  assert.doesNotThrow(() => {
    record(shift(0.2, { sources: [brokenSource] }));
    record(shift(0.3));
  });
  assert.equal(quality.cls, 0.5);
  assert.equal(quality.layoutShiftDiagnostics.totalEntries, 2);
  assert.equal(quality.layoutShiftDiagnostics.serializationErrors, 1);
  assert.equal(quality.layoutShiftDiagnostics.entries.length, 1);
  assert.equal(quality.layoutShiftDiagnostics.entries[0].value, 0.3);
});

test("serializes bounded structural identifiers and native rects without reading text, URLs, or forcing layout", () => {
  const quality = { cls: 0 };
  const record = createLayoutShiftRecorder(quality);
  const forbiddenRead = () => {
    throw new Error("must not collect content or force layout");
  };
  const element = {
    nodeType: 1,
    tagName: "SECTION",
    id: "i".repeat(200),
    classList: Array.from({ length: 12 }, (_, index) =>
      `${index}-`.padEnd(100, "c"),
    ),
    getBoundingClientRect: forbiddenRead,
    get textContent() {
      return forbiddenRead();
    },
    get innerHTML() {
      return forbiddenRead();
    },
    get href() {
      return forbiddenRead();
    },
    get src() {
      return forbiddenRead();
    },
  };
  const previousRect = {
    x: 72,
    y: 120.5,
    width: 940,
    height: 100,
    toJSON: forbiddenRead,
  };
  const currentRect = {
    x: 72,
    y: 420.5,
    width: 940,
    height: 100,
    toJSON: forbiddenRead,
  };
  record(
    shift(0.2872, {
      sources: Array.from({ length: 7 }, () => ({
        node: { nodeType: 3, parentElement: element },
        previousRect,
        currentRect,
      })),
    }),
  );

  const diagnostics = quality.layoutShiftDiagnostics;
  assert.equal(diagnostics.serializationErrors, 0);
  assert.equal(diagnostics.entries[0].sources.length, 5);
  assert.deepEqual(diagnostics.entries[0].sources[0], {
    node: {
      tag: "section",
      id: "i".repeat(120),
      classes: element.classList.slice(0, 8).map((name) => name.slice(0, 80)),
    },
    previousRect: { x: 72, y: 120.5, width: 940, height: 100 },
    currentRect: { x: 72, y: 420.5, width: 940, height: 100 },
  });
  assert.doesNotThrow(() => JSON.stringify(diagnostics));
});

test("the factory runs in an isolated injected browser context without module dependencies", () => {
  const injectedFactory = runInNewContext(
    `(${createLayoutShiftRecorder.toString()})`,
  );
  const quality = { cls: 0 };
  const record = injectedFactory(quality);

  record(
    shift(0.125, {
      sources: [{ node: null, previousRect: null, currentRect: null }],
    }),
  );
  record(shift(0.5, { hadRecentInput: true }));

  assert.equal(quality.cls, 0.125);
  assert.equal(quality.layoutShiftDiagnostics.entries.length, 2);
  assert.equal(quality.layoutShiftDiagnostics.entries[0].sources[0].node, null);
  assert.equal(quality.layoutShiftDiagnostics.serializationErrors, 0);
});
