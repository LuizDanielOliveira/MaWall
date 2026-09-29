(() => {
  const nativeRaf = window.requestAnimationFrame;
  const identities = new WeakMap();
  const limit = 25000;
  let active = null;
  const windows = [];
  let nextIdentity = 0;
  const classify = callback => {
    let meta = identities.get(callback);
    if (meta) return meta;
    const start = performance.now();
    const stack = new Error().stack || '';
    const callsite = stack.split('\n').find(line => /https?:/.test(line)) || '';
    const origin = /https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/assets\//.test(callsite)
      ? 'application-and-sdk'
      : /https?:/.test(callsite) ? 'host-or-external' : 'instrument-or-unknown';
    meta = { id: ++nextIdentity, origin, callsite, classificationMs: performance.now() - start };
    identities.set(callback, meta);
    if (active) {
      active.classificationCount++;
      active.classificationMs += meta.classificationMs;
      if (active.callsites.size < 200) active.callsites.add(callsite);
    }
    return meta;
  };
  window.requestAnimationFrame = function(callback) {
    const schedulingStart = performance.now();
    const meta = classify(callback);
    const id = nativeRaf.call(window, function(timestamp) {
      const start = performance.now();
      try { return callback.call(this, timestamp); }
      finally {
        const end = performance.now();
        if (active) {
          let frame = active.frames.get(timestamp);
          if (!frame && active.frames.size < limit) {
            frame = {timestamp, callbacks:0, totalMs:0, applicationMs:0, externalMs:0, instrumentOrUnknownMs:0, maxCallbackMs:0};
            active.frames.set(timestamp,frame);
          }
          if (!frame) active.overflow = true;
          else {
            const duration = end - start;
            frame.callbacks++;
            frame.totalMs += duration;
            frame.maxCallbackMs = Math.max(frame.maxCallbackMs,duration);
            if (meta.origin === 'application-and-sdk') frame.applicationMs += duration;
            else if (meta.origin === 'host-or-external') frame.externalMs += duration;
            else frame.instrumentOrUnknownMs += duration;
          }
          active.recordingMs += performance.now() - end;
        }
      }
    });
    if (active) active.schedulingWrapperMs += performance.now() - schedulingStart;
    return id;
  };
  window.__centralFrameProbe = {
    start(name) {
      if (active) throw Error('Frame probe window already active');
      active = {name,start:performance.now(),frames:new Map(),callsites:new Set(),classificationMs:0,classificationCount:0,schedulingWrapperMs:0,recordingMs:0,overflow:false};
    },
    end() {
      if (!active) throw Error('No active frame probe window');
      const value = active;
      active = null;
      windows.push({...value,end:performance.now(),frames:[...value.frames.values()],callsites:[...value.callsites]});
    },
    read() {
      return {method:'Integral callback durations grouped by shared native rAF timestamp; never split across BeginFrame boundaries. Registration stack classifies callback once per function identity, with classification and wrapper overhead reported separately. App includes bundled SDK. Short instrumented diagnostic only, not primary latency benchmark.',windows};
    }
  };
})();
//# sourceURL=central-frame-observer.js
