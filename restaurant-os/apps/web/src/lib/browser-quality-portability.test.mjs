import assert from "node:assert/strict";
import test from "node:test";

import {
  crossPlatformGeometryTolerance,
  crossPlatformLongFlowGeometryTolerance,
  crossPlatformScopedGeometryTolerance,
  mergeStructuralBaselineEntries,
  structuralContractDifferences,
} from "../../../../scripts/lib/structural-visual-contract.mjs";

const anchor = (rect4, overrides = {}) => ({
  tag: "section",
  id: "quality-anchor",
  classes: ["quality-surface"],
  rect4,
  backgroundColor: "rgb(255, 255, 255)",
  color: "rgb(16, 27, 22)",
  borderColor: "rgba(16, 27, 22, 0.13)",
  borderRadius: "24px",
  ...overrides,
});

test("accepts bounded Chromium geometry drift across operating systems", () => {
  const expected = {
    path: "/app/overview",
    visibleSectionCount: 7,
    visualAnchors: [
      anchor({ x: 324, y: 1_688, width: 996, height: 324 }),
      anchor({ x: 220, y: 684, width: 180, height: 40 }),
    ],
  };
  const actual = {
    ...expected,
    visualAnchors: [
      anchor({ x: 324, y: 1_668, width: 996, height: 308 }),
      anchor({ x: 228, y: 684, width: 184, height: 40 }),
    ],
  };

  assert.deepEqual(structuralContractDifferences(expected, actual), []);
});

test("rejects geometry changes beyond the explicit portability budget", () => {
  const expected = {
    visualAnchors: [anchor({ x: 100, y: 200, width: 300, height: 400 })],
  };
  const actual = {
    visualAnchors: [
      anchor({
        x: 100 + crossPlatformGeometryTolerance.x + 1,
        y: 200,
        width: 300,
        height: 400,
      }),
    ],
  };

  assert.match(
    structuralContractDifferences(expected, actual).join("\n"),
    /rect4\.x/,
  );
});

test("accepts cumulative vertical drift deep in a cross-platform long flow", () => {
  const expected = {
    path: "/app/overview",
    viewport: "mobile",
    visualAnchors: [
      anchor({ x: 16, y: 3_680, width: 358, height: 100 }),
      anchor(
        { x: 0, y: 0, width: 390, height: 5_372 },
        { tag: "main", id: "main-content" },
      ),
    ],
  };
  const actual = {
    ...expected,
    visualAnchors: [
      anchor({ x: 16, y: 3_632, width: 358, height: 48 }),
      anchor(
        { x: 0, y: 0, width: 390, height: 5_320 },
        { tag: "main", id: "main-content" },
      ),
    ],
  };

  assert.deepEqual(structuralContractDifferences(expected, actual), []);
});

test("keeps long-flow drift bounded and top-of-page geometry strict", () => {
  const expected = {
    path: "/app/overview",
    viewport: "mobile",
    visualAnchors: [
      anchor({ x: 16, y: 3_680, width: 358, height: 100 }),
      anchor({ x: 16, y: 200, width: 358, height: 100 }),
    ],
  };
  const actual = {
    ...expected,
    visualAnchors: [
      anchor({
        x: 16 + crossPlatformGeometryTolerance.x + 1,
        y:
          3_680 +
          crossPlatformLongFlowGeometryTolerance.y +
          1,
        width: 358 + crossPlatformGeometryTolerance.width + 1,
        height: 100,
      }),
      anchor({
        x: 16,
        y: 200 + crossPlatformGeometryTolerance.y + 1,
        width: 358,
        height: 100,
      }),
    ],
  };
  const differences = structuralContractDifferences(expected, actual).join("\n");

  assert.match(differences, /visualAnchors\[0\]\.rect4\.x/);
  assert.match(differences, /visualAnchors\[0\]\.rect4\.y/);
  assert.match(differences, /visualAnchors\[0\]\.rect4\.width/);
  assert.match(differences, /visualAnchors\[1\]\.rect4\.y/);
});

test("accepts only the measured cross-OS text flow drift in the mobile screen gate", () => {
  const expected = {
    path: "/app/floor",
    viewport: "mobile",
    visualAnchors: [
      anchor(
        { x: 20, y: 20, width: 196, height: 32 },
        { tag: "header", id: null, classes: ["ros-screen-gate-brand"] },
      ),
      anchor(
        { x: 20, y: 496, width: 352, height: 236 },
        { tag: "nav", id: null, classes: ["ros-screen-gate-consultation"] },
      ),
    ],
  };
  const actual = {
    ...expected,
    visualAnchors: [
      anchor(
        { x: 20, y: 20, width: 168, height: 32 },
        { tag: "header", id: null, classes: ["ros-screen-gate-brand"] },
      ),
      anchor(
        { x: 20, y: 460, width: 352, height: 236 },
        { tag: "nav", id: null, classes: ["ros-screen-gate-consultation"] },
      ),
    ],
  };

  assert.deepEqual(structuralContractDifferences(expected, actual), []);
});

test("rejects screen-gate drift beyond its scoped portability budget", () => {
  const expected = {
    path: "/app/floor",
    viewport: "mobile",
    visualAnchors: [
      anchor({ x: 20, y: 20, width: 196, height: 32 }),
      anchor({ x: 20, y: 496, width: 352, height: 236 }),
    ],
  };
  const actual = {
    ...expected,
    visualAnchors: [
      anchor({
        x: 20,
        y: 20,
        width:
          196 +
          crossPlatformScopedGeometryTolerance["mobile:/app/floor"].width +
          1,
        height: 32,
      }),
      anchor({
        x: 20,
        y:
          496 + crossPlatformScopedGeometryTolerance["mobile:/app/floor"].y + 1,
        width: 352,
        height: 236,
      }),
    ],
  };
  const differences = structuralContractDifferences(expected, actual).join("\n");

  assert.match(differences, /visualAnchors\[0\]\.rect4\.width/);
  assert.match(differences, /visualAnchors\[1\]\.rect4\.y/);
});

test("keeps anchor identity, style and non-visual structure exact", () => {
  const expected = {
    visibleSectionCount: 7,
    visualAnchors: [anchor({ x: 100, y: 200, width: 300, height: 400 })],
  };
  const actual = {
    visibleSectionCount: 6,
    visualAnchors: [
      anchor(
        { x: 100, y: 200, width: 300, height: 400 },
        { backgroundColor: "rgb(0, 0, 0)" },
      ),
    ],
  };
  const differences = structuralContractDifferences(expected, actual).join("\n");

  assert.match(differences, /visibleSectionCount/);
  assert.match(differences, /identity\/style/);
});

test("scoped baseline merge replaces only measured entries and stays sorted", () => {
  const retained = { signatureSha256: "sha256:retained", contract: {} };
  const replacement = { signatureSha256: "sha256:new", contract: {} };
  const entries = mergeStructuralBaselineEntries(
    {
      version: 2,
      entries: {
        "wide:/app/overview": retained,
        "desktop:/app/help": {
          signatureSha256: "sha256:old",
          contract: {},
        },
      },
    },
    { "desktop:/app/help": replacement },
  );

  assert.deepEqual(Object.keys(entries), [
    "desktop:/app/help",
    "wide:/app/overview",
  ]);
  assert.equal(entries["desktop:/app/help"], replacement);
  assert.equal(entries["wide:/app/overview"], retained);
});

test("scoped baseline merge fails closed on missing history or empty scope", () => {
  assert.throws(
    () => mergeStructuralBaselineEntries({ version: 2 }, { "desktop:/app/help": {} }),
    /STRUCTURAL_BASELINE_SCHEMA_UNSUPPORTED/,
  );
  assert.throws(
    () => mergeStructuralBaselineEntries({ version: 2, entries: {} }, {}),
    /STRUCTURAL_BASELINE_EMPTY_REPLACEMENTS/,
  );
});
