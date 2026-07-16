export const crossPlatformGeometryTolerance = Object.freeze({
  x: 8,
  y: 24,
  width: 8,
  height: 24,
});

const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right);

function visualAnchorDifferences(expected, actual) {
  if (!Array.isArray(expected) || !Array.isArray(actual)) {
    return [
      `visualAnchors expected ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`,
    ];
  }

  if (expected.length !== actual.length) {
    return [
      `visualAnchors count expected ${expected.length}, received ${actual.length}`,
    ];
  }

  const differences = [];
  for (let index = 0; index < expected.length; index += 1) {
    const expectedAnchor = expected[index] ?? {};
    const actualAnchor = actual[index] ?? {};
    const { rect4: expectedRect, ...expectedIdentity } = expectedAnchor;
    const { rect4: actualRect, ...actualIdentity } = actualAnchor;

    if (!sameJson(expectedIdentity, actualIdentity)) {
      differences.push(
        `visualAnchors[${index}] identity/style expected ${JSON.stringify(expectedIdentity)}, received ${JSON.stringify(actualIdentity)}`,
      );
      continue;
    }

    if (!expectedRect || !actualRect) {
      if (!sameJson(expectedRect, actualRect)) {
        differences.push(
          `visualAnchors[${index}].rect4 expected ${JSON.stringify(expectedRect)}, received ${JSON.stringify(actualRect)}`,
        );
      }
      continue;
    }

    for (const [axis, tolerance] of Object.entries(
      crossPlatformGeometryTolerance,
    )) {
      const expectedValue = expectedRect[axis];
      const actualValue = actualRect[axis];
      if (
        typeof expectedValue !== "number" ||
        typeof actualValue !== "number" ||
        Math.abs(expectedValue - actualValue) > tolerance
      ) {
        differences.push(
          `visualAnchors[${index}].rect4.${axis} expected ${JSON.stringify(expectedValue)}, received ${JSON.stringify(actualValue)} (tolerance ${tolerance}px)`,
        );
      }
    }
  }

  return differences;
}

export function structuralContractDifferences(expected, actual) {
  const differences = [];
  for (const key of new Set([
    ...Object.keys(expected ?? {}),
    ...Object.keys(actual ?? {}),
  ])) {
    if (key === "visualAnchors") {
      differences.push(
        ...visualAnchorDifferences(expected?.[key], actual?.[key]),
      );
      continue;
    }

    if (!sameJson(expected?.[key], actual?.[key])) {
      differences.push(
        `${key} expected ${JSON.stringify(expected?.[key])}, received ${JSON.stringify(actual?.[key])}`,
      );
    }
  }

  return differences.slice(0, 6);
}
