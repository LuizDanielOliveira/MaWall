import { kdsVisualAnchorIdentities } from "./kds-visual-identity.mjs";
import { menuVisualAnchorIdentities } from "./menu-visual-identity.mjs";

export const crossPlatformGeometryTolerance = Object.freeze({
  x: 8,
  y: 24,
  width: 8,
  height: 24,
});

export const crossPlatformLongFlowGeometryTolerance = Object.freeze({
  y: 56,
  height: 56,
});

// O gate de contenção móvel tem dois pontos cujo tamanho é intrínseco ao texto:
// a marca e o bloco explicativo que empurra os atalhos. Chrome no Windows e no
// Linux rasteriza essa fonte com quebras diferentes, embora conteúdo, estilos,
// controles e limites permaneçam idênticos. Restrinja a folga extra a essa
// única composição; x e height continuam usando o orçamento global estrito.
export const crossPlatformScopedGeometryTolerance = Object.freeze({
  "mobile:/app/floor": Object.freeze({ y: 40, width: 32 }),
});

const longFlowThreshold = 1_024;

const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right);

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Replaces only the entries measured by an explicitly scoped browser run.
 *
 * A partial run must never manufacture a new baseline or discard evidence for
 * routes it did not execute. The caller still owns schema metadata and disk
 * writes; this pure boundary only validates and deterministically merges the
 * entry map.
 */
export function mergeStructuralBaselineEntries(baseline, replacements) {
  if (baseline?.version !== 2 || !isRecord(baseline.entries)) {
    throw new Error("STRUCTURAL_BASELINE_SCHEMA_UNSUPPORTED");
  }
  if (!isRecord(replacements) || Object.keys(replacements).length === 0) {
    throw new Error("STRUCTURAL_BASELINE_EMPTY_REPLACEMENTS");
  }

  return Object.fromEntries(
    Object.entries({ ...baseline.entries, ...replacements }).sort(
      ([left], [right]) => left.localeCompare(right),
    ),
  );
}

function geometryTolerance(axis, expectedRect, actualRect, context) {
  const baseTolerance = crossPlatformGeometryTolerance[axis];
  // Font rasterization can accumulate a few quantized line-height steps on
  // long documents. Keep the wider budget vertical-only, fixed and available
  // only after the flow is already well below the viewport.
  const isLongFlowAnchor =
    Math.max(
      expectedRect.y ?? 0,
      actualRect.y ?? 0,
      expectedRect.height ?? 0,
      actualRect.height ?? 0,
    ) >= longFlowThreshold;

  const longFlowTolerance =
    isLongFlowAnchor &&
    Object.hasOwn(crossPlatformLongFlowGeometryTolerance, axis)
      ? crossPlatformLongFlowGeometryTolerance[axis]
      : baseTolerance;

  const scopeKey =
    context?.expectedPath === context?.actualPath &&
    context?.expectedViewport === context?.actualViewport
      ? `${context.expectedViewport}:${context.expectedPath}`
      : null;
  const scopedTolerance = scopeKey
    ? crossPlatformScopedGeometryTolerance[scopeKey]?.[axis]
    : undefined;

  return Math.max(longFlowTolerance, scopedTolerance ?? baseTolerance);
}

function visualAnchorDifferences(expected, actual, context) {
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
  const kdsPath =
    context?.expectedPath === context?.actualPath ? context.expectedPath : null;
  const expectedKdsIds = kdsVisualAnchorIdentities(expected, kdsPath);
  const actualKdsIds = kdsVisualAnchorIdentities(actual, kdsPath);
  const expectedMenuIds = menuVisualAnchorIdentities(expected, kdsPath);
  const actualMenuIds = menuVisualAnchorIdentities(actual, kdsPath);
  for (let index = 0; index < expected.length; index += 1) {
    const expectedAnchor = expected[index] ?? {};
    const actualAnchor = actual[index] ?? {};
    const { rect4: expectedRect, ...expectedIdentity } = expectedAnchor;
    const { rect4: actualRect, ...actualIdentity } = actualAnchor;

    // Both sides must describe the full known KDS relationship. Only the
    // incidental client mount counter varies; keep raw evidence untouched.
    if (expectedKdsIds.size === 6 && actualKdsIds.size === 6) {
      if (expectedKdsIds.has(expectedAnchor))
        expectedIdentity.id = expectedKdsIds.get(expectedAnchor);
      if (actualKdsIds.has(actualAnchor))
        actualIdentity.id = actualKdsIds.get(actualAnchor);
    }

    // Menu has two nested three-tab relationships. Normalize only when both
    // complete, distinct namespaces are present on each side of the comparison.
    if (expectedMenuIds.size === 8 && actualMenuIds.size === 8) {
      if (expectedMenuIds.has(expectedAnchor))
        expectedIdentity.id = expectedMenuIds.get(expectedAnchor);
      if (actualMenuIds.has(actualAnchor))
        actualIdentity.id = actualMenuIds.get(actualAnchor);
    }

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

    for (const axis of Object.keys(crossPlatformGeometryTolerance)) {
      const tolerance = geometryTolerance(
        axis,
        expectedRect,
        actualRect,
        context,
      );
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
        ...visualAnchorDifferences(expected?.[key], actual?.[key], {
          expectedPath: expected?.path,
          actualPath: actual?.path,
          expectedViewport: expected?.viewport,
          actualViewport: actual?.viewport,
        }),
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
