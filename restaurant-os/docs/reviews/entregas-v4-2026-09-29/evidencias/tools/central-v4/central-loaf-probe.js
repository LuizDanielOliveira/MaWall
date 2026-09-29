(() => {
  const windows = Object.create(null);
  let active = null;
  let overflow = 0;
  const classify = (url) => {
    if (!url) return 'unknown';
    try {
      const parsed = new URL(url, location.href);
      if (parsed.origin === location.origin && parsed.pathname.startsWith('/assets/')) return 'app-or-sdk';
      if (parsed.origin === location.origin) return 'local-other';
      return 'external';
    } catch { return 'unknown'; }
  };
  const serialize = (entry) => ({
    startTime: entry.startTime, duration: entry.duration,
    blockingDuration: entry.blockingDuration, renderStart: entry.renderStart,
    styleAndLayoutStart: entry.styleAndLayoutStart,
    firstUIEventTimestamp: entry.firstUIEventTimestamp,
    paintTime: entry.paintTime, presentationTime: entry.presentationTime,
    scripts: (entry.scripts || []).map(script => ({
      startTime: script.startTime, duration: script.duration,
      executionStart: script.executionStart,
      forcedStyleAndLayoutDuration: script.forcedStyleAndLayoutDuration,
      pauseDuration: script.pauseDuration,
      invoker: script.invoker, invokerType: script.invokerType,
      sourceURL: script.sourceURL, sourceFunctionName: script.sourceFunctionName,
      sourceCharPosition: script.sourceCharPosition,
      windowAttribution: script.windowAttribution,
      sourceClass: classify(script.sourceURL),
    })),
  });
  const receive = entries => {
    if (!active) return;
    for (const entry of entries) {
      if (entry.startTime < active.startedAt) continue;
      if (active.entries.length >= 256) { overflow++; continue; }
      active.entries.push(serialize(entry));
    }
  };
  const supported = PerformanceObserver.supportedEntryTypes.includes('long-animation-frame');
  const observer = supported ? new PerformanceObserver(list => receive(list.getEntries())) : null;
  observer?.observe({type:'long-animation-frame', buffered:false});
  window.__centralLoafProbe = {
    start(name) { receive(observer?.takeRecords() || []); active = {startedAt:performance.now(),entries:[]}; windows[name] = active; },
    end() { receive(observer?.takeRecords() || []); if (active) active.endedAt=performance.now(); active = null; },
    read() { return {supported, overflow, windows, method:'Long Animation Frame attribution collected alongside the exact gesture window. Own app and bundled SDK share the local asset class; cross-origin privacy restrictions may omit scripts. Durations remain unmodified, including host/instrumentation overhead. Not a paint/INP substitute.'}; },
  };
})();
