import assert from "node:assert/strict";
import test from "node:test";

import {
  crossPlatformGeometryTolerance,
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
