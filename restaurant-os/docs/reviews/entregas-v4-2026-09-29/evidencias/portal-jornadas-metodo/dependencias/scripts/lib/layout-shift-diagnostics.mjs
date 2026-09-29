/**
 * This factory is also serialized into Chromium with Function#toString.
 * Keep it self-contained: no module bindings or DOM work that can force layout.
 * Diagnostic limits and serialization failures must never change the CLS sum.
 */
export function createLayoutShiftRecorder(quality) {
  const diagnostics = {
    totalEntries: 0,
    truncatedEntries: 0,
    serializationErrors: 0,
    entries: [],
  };
  quality.layoutShiftDiagnostics = diagnostics;

  return (entry) => {
    // Preserve the existing metric, including every non-input shift after the
    // diagnostic cap. No rounding, sampling, reset, or changed observation window.
    if (!entry.hadRecentInput) quality.cls += entry.value;

    diagnostics.totalEntries += 1;
    if (diagnostics.entries.length >= 50) {
      diagnostics.truncatedEntries += 1;
      return;
    }
    try {
      const sources = [];
      for (const source of entry.sources ?? []) {
        sources.push(serializeSource(source));
        if (sources.length === 5) break;
      }
      diagnostics.entries.push({
        value: entry.value,
        startTime: entry.startTime,
        hadRecentInput: entry.hadRecentInput,
        sources,
      });
    } catch {
      // Attribution is best-effort. The metric above has already been recorded,
      // and this entry must not prevent later entries in the observer batch.
      diagnostics.serializationErrors += 1;
    }
  };

  function serializeSource(source) {
    const node = source.node;
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    const classes = [];
    for (const className of element?.classList ?? []) {
      classes.push(boundedString(className, 80));
      if (classes.length === 8) break;
    }
    return {
      node: element
        ? {
            tag: boundedString(element.tagName, 64)?.toLowerCase() ?? null,
            id: boundedString(element.id, 120),
            classes,
          }
        : null,
      previousRect: serializeRect(source.previousRect),
      currentRect: serializeRect(source.currentRect),
    };
  }

  function boundedString(value, limit) {
    return typeof value === "string" ? value.slice(0, limit) : null;
  }

  function serializeRect(rect) {
    if (!rect) return null;
    const result = {};
    for (const key of ["x", "y", "width", "height"]) {
      const value = rect[key];
      result[key] = Number.isFinite(value) ? value : null;
    }
    return result;
  }
}
