// Injected into a NEW generated runner. Executed command/trace helpers stay frozen.
function commandVisualProbe(config) {
  const guard = globalThis.__canonicalCommandGuard;
  if (!guard || !['dispatch-open', 'dispatch-confirm', 'collect'].includes(guard.phase)) throw Error('COMMAND_VISUAL_PHASE_MISSING');
  const phase = guard.phase;
  const expected = guard.expected;
  const normalize = node => node?.textContent?.trim().replace(/\s+/g, ' ') ?? '';
  const initialButton = document.querySelector(config.selector);
  if (!initialButton) throw Error('COMMAND_VISUAL_TARGET_MISSING');
  const originalLabel = normalize(initialButton);
  const identities = new WeakMap(); let nextIdentity = 0;
  const visible = (selector, kind, predicate = () => true) => {
    for (const element of document.querySelectorAll(selector)) {
      if (!element.isConnected || element.closest('[hidden],[aria-hidden="true"],[inert]') || !predicate(element)) continue;
      const rect = element.getBoundingClientRect();
      if (!(rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight)) continue;
      let shown = true;
      for (let node = element; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility) || Number(style.opacity) === 0) { shown = false; break; }
      }
      if (!shown) continue;
      if (!identities.has(element)) identities.set(element, ++nextIdentity);
      return {node: identities.get(element), kind, text: normalize(element).slice(0, 240), rect: {left: rect.left, top: rect.top, width: rect.width, height: rect.height}};
    }
    return null;
  };
  const card = `.rd-panel .rd-dock-scroll [data-run-id=${JSON.stringify(expected.collect.id)}]`;
  const row = `.rd-panel .rd-dock-scroll .rd-row[data-delivery-id=${JSON.stringify(expected.dispatch.id)}]`;
  const completed = suffix => guard.requests.some(request => request.path === suffix && request.method === 'POST' && request.status === 200);
  const sampleState = () => {
    if (phase === 'dispatch-open') {
      const headerMatches = normalize(document.querySelector('.rd-route-planner header strong')).includes(expected.dispatch.code);
      const terminal = headerMatches && visible('.rd-route-planner footer .is-primary', 'route-ready', button => !button.disabled && Boolean(document.querySelector('.rd-route-options [role="radio"]')));
      const loading = headerMatches && visible('.rd-route-loading', 'visible-route-loading', node => /Calculando/.test(normalize(node)));
      // A new, readable panel is feedback even before route data; it is not route-ready.
      const panel = headerMatches && visible('.rd-route-planner header strong', 'visible-planner-heading');
      return {feedback: loading || terminal || panel || null, terminal: terminal || null};
    }
    if (phase === 'dispatch-confirm') {
      const busy = visible('.rd-route-planner footer .is-primary', 'visible-dispatching', button => button.disabled && normalize(button) !== originalLabel && /^Despachando/.test(normalize(button)));
      // The original API fixture does not mutate its snapshot. A closed planner
      // after this exact successful POST is a local terminal, not persisted dispatch.
      const closed = !document.querySelector('.rd-route-planner') && completed('/api/delivery/' + encodeURIComponent(expected.dispatch.id) + '/dispatch');
      const terminal = closed && visible(row, 'planner-closed-after-exact-response');
      return {feedback: busy || terminal || null, terminal: terminal || null};
    }
    const busy = visible(card + ' .rd-collect-cta', 'visible-collecting', button => button.disabled && button.getAttribute('aria-busy') === 'true' && normalize(button) !== originalLabel && /^Recolhendo/.test(normalize(button)));
    const terminal = completed('/api/delivery/runs/' + encodeURIComponent(expected.collect.id) + '/collect') && visible(card + ' .rd-collect-done', 'visible-collected', node => normalize(node).length > 0);
    return {feedback: busy || terminal || null, terminal: terminal || null};
  };
  if (phase === 'dispatch-open' && document.querySelector('.rd-route-planner')) throw Error('COMMAND_PLANNER_PREEXISTS');
  if (phase === 'dispatch-confirm' && !document.querySelector('.rd-route-planner')) throw Error('COMMAND_PLANNER_MISSING_BEFORE_CONFIRM');
  const before = sampleState();
  if (before.feedback || before.terminal) throw Error('COMMAND_FEEDBACK_PREEXISTS:' + phase);
  const state = {phase, originalLabel, moving: Boolean(guard.measurementMoving), armedAt: performance.now(), before, gestures: [], wheel: [], firstFeedback: null, firstTerminal: null, timeline: [], overflow: false, preGestureStateViolation: false, sampling: {calls: 0, totalMs: 0, maxMs: 0, method: 'MutationObserver plus bounded rAF; all measured overhead retained; no discount'}};
  let lastSignature = null, active = true, frame = 0, timeout;
  const observe = () => {
    const started = performance.now();
    const current = sampleState(), at = performance.now();
    if (current.feedback && !state.firstFeedback) state.firstFeedback = {at, observation: current.feedback};
    if (current.terminal && !state.firstTerminal) state.firstTerminal = {at, observation: current.terminal};
    // Coordinates may change during the moving-map cell, but a matching node,
    // text and state do not need a new timeline entry on every sampled frame.
    const stable = value => value && {node: value.node, kind: value.kind, text: value.text};
    const signature = JSON.stringify({feedback: stable(current.feedback), terminal: stable(current.terminal)});
    if (signature !== lastSignature) {
      if (state.timeline.length >= 128) state.overflow = true;
      else state.timeline.push({at, ...current});
      lastSignature = signature;
    }
    const cost = performance.now() - started;
    state.sampling.calls++; state.sampling.totalMs += cost; state.sampling.maxMs = Math.max(state.sampling.maxMs, cost);
  };
  const onGesture = event => {
    if (event.type === 'pointerdown') {
      const now = sampleState();
      if (now.feedback || now.terminal) state.preGestureStateViolation = true;
    }
    state.gestures.push({name: event.type, stamp: event.timeStamp, trusted: event.isTrusted, mapBusy: document.querySelector('.rd-page')?.getAttribute('data-map-busy') ?? null, mapPaneClass: document.querySelector('.leaflet-map-pane')?.className ?? null});
  };
  for (const type of ['pointerdown', 'pointerup', 'click']) document.addEventListener(type, onGesture, true);
  const onWheel = event => state.wheel.push({stamp: event.timeStamp, trusted: event.isTrusted, deltaY: event.deltaY, onMap: event.target instanceof Element && Boolean(event.target.closest('.rd-map.leaflet-container'))});
  document.addEventListener('wheel', onWheel, true);
  const observer = new MutationObserver(observe);
  state.stop = () => {active = false; observer.disconnect(); cancelAnimationFrame(frame); clearTimeout(timeout); for (const type of ['pointerdown', 'pointerup', 'click']) document.removeEventListener(type, onGesture, true); document.removeEventListener('wheel', onWheel, true);};
  globalThis.__commandVisualMeasurement?.stop();
  globalThis.__commandVisualMeasurement = state;
  observe();
  observer.observe(document, {childList: true, subtree: true, attributes: true, characterData: true});
  const sampleFrame = () => {if (!active) return; observe(); frame = requestAnimationFrame(sampleFrame);};
  frame = requestAnimationFrame(sampleFrame);
  timeout = setTimeout(state.stop, config.timeoutMs);
}

async function armCommandVisualMeasurement(page, selector) {
  await evaluate(page, `(${commandVisualProbe.toString()})(${JSON.stringify({selector, timeoutMs: 15000})})`);
}

async function activateCommandCamera(page, selector, box) {
  const moving = await evaluate(page, 'Boolean(globalThis.__canonicalCommandGuard.measurementMoving)');
  if (!moving) return {required: false};
  // This follows trace startup. It adds only a trusted wheel gesture, no extra
  // pointerdown/up/click for the exact command-interaction join. The original
  // preceding fling+zoom remains identical on both artifacts. Zooming OUT by
  // one step also avoids exhausting the upper zoom bound across three commands.
  const target = await evaluate(page, `(() => {
    const map=document.querySelector('.rd-map.leaflet-container');
    if(!map)throw Error('COMMAND_WHEEL_MAP_MISSING');
    const rect=map.getBoundingClientRect();
    for(const [fx,fy] of [[.7,.75],[.6,.7],[.8,.8],[.5,.8],[.8,.5]]){
      const x=rect.left+rect.width*fx,y=rect.top+rect.height*fy,hit=document.elementFromPoint(x,y);
      if(hit&&map.contains(hit)&&!hit.closest('.leaflet-control,.leaflet-marker-icon,.leaflet-interactive'))return {x,y,fx,fy,tag:hit.tagName,className:typeof hit.className==='string'?hit.className:null};
    }
    throw Error('COMMAND_WHEEL_MAP_OCCLUDED');
  })()`);
  await mouse(page, 'mouseMoved', target.x, target.y);
  await mouse(page, 'mouseWheel', target.x, target.y, {deltaX: 0, deltaY: 120});
  const deadline = Date.now() + 1500;
  let active = false;
  while (Date.now() < deadline) {
    active = await evaluate(page, `Boolean(document.querySelector('.rd-page')?.getAttribute('data-map-busy')?.split(' ').includes('camera')&&document.querySelector('.leaflet-map-pane.leaflet-zoom-anim'))`);
    if (active) break;
    await delay(5);
  }
  if (!active) throw Error('COMMAND_CAMERA_NOT_ACTIVE_AFTER_NATIVE_WHEEL');
  const check = await evaluate(page, `(() => {
    const target=document.querySelector(${JSON.stringify(selector)}),hit=document.elementFromPoint(${box.x},${box.y});
    const rect=target?.getBoundingClientRect();
    return {hit:Boolean(target&&!target.disabled&&hit&&target.contains(hit)),centerUnchanged:Boolean(rect&&Math.abs(rect.left+rect.width/2-${box.x})<.5&&Math.abs(rect.top+rect.height/2-${box.y})<.5),camera:document.querySelector('.rd-page')?.getAttribute('data-map-busy')?.split(' ').includes('camera')??false,zoomAnimation:Boolean(document.querySelector('.leaflet-map-pane.leaflet-zoom-anim'))};
  })()`);
  if (!check.hit || !check.centerUnchanged || !check.camera || !check.zoomAnimation) throw Error('COMMAND_CAMERA_TARGET_NOT_READY:' + JSON.stringify(check));
  return {required: true, target, deltaY: 120, check, method: 'same native wheel after trace startup, camera+zoom class confirmed, original command target re-hit-tested without scrolling'};
}

async function captureCommandGesture(page, selector, box) {
  await armCommandVisualMeasurement(page, selector);
  const frameId = (await page.send('Page.getFrameTree')).frameTree.frame.id;
  const capture = await beginInteractionTrace(page);
  const tracePath = resolve(commandPresentationFolder, 'gesture-' + (++commandPresentationSequence) + '.json');
  await mkdir(commandPresentationFolder, {recursive: true});
  let sample;
  let motion;
  try {
    motion = await activateCommandCamera(page, selector, box);
    await click(page, box.x, box.y);
    await delay(350);
    sample = await evaluate(page, '({gestures:globalThis.__commandVisualMeasurement.gestures,wheel:globalThis.__commandVisualMeasurement.wheel,moving:globalThis.__commandVisualMeasurement.moving})');
  } finally {
    await capture.stop(tracePath);
  }
  if (sample.moving) {
    const down = sample.gestures.filter(event => event.name === 'pointerdown');
    if (down.length !== 1 || !down[0].mapBusy?.split(' ').includes('camera') || !down[0].mapPaneClass?.split(' ').includes('leaflet-zoom-anim') || sample.wheel.length !== 1 || !sample.wheel[0].trusted || !sample.wheel[0].onMap || sample.wheel[0].deltaY !== 120 || sample.wheel[0].stamp >= down[0].stamp) throw Error('COMMAND_NOT_DURING_NATIVE_CAMERA_MOTION:' + JSON.stringify(sample));
  }
  const presentation = await inspectInteractionTrace(tracePath, sample, frameId);
  return {presentation, nativeGesture: sample, motion};
}

function joinCommandFeedback(tap, observed) {
  const traced = tap.presentation;
  const down = traced?.paired.find(event => event.type === 'pointerdown');
  const clickProof = traced?.proofs.find(event => event.type === 'click');
  const native = tap.nativeGesture?.gestures ?? [];
  const trusted = ['pointerdown', 'pointerup', 'click'].every(type => native.filter(event => event.name === type && event.trusted).length === 1) && native.length === 3;
  let proof = {confirmed: false, reason: 'exact-gesture-presentation-not-proven'};
  if (!traced?.presentationConfirmed || !trusted || !clickProof?.confirmed) return proof;
  const originUs = down.startUs - down.stamp * 1000;
  const presentationUs = clickProof.presentationUs;
  const pagePresentationMs = (presentationUs - originUs) / 1000;
  if (![originUs, presentationUs, pagePresentationMs, down.startUs, tap.at].every(Number.isFinite) || pagePresentationMs < tap.at) return {...proof, reason: 'nonfinite-or-negative-clock'};
  const atPresentation = observed.timeline.filter(entry => entry.at <= pagePresentationMs).at(-1);
  const observation = atPresentation?.terminal ?? atPresentation?.feedback;
  if (!observation || !Number.isFinite(atPresentation.at) || atPresentation.at < tap.at) return {...proof, reason: 'no-visible-new-feedback-before-exact-presentation', originUs, presentationUs, pagePresentationMs};
  return {confirmed: true, kind: observation.kind, observation, observedAt: atPresentation.at, observedUs: originUs + atPresentation.at * 1000, originUs, presentationUs, pagePresentationMs, durationMs: (presentationUs - down.startUs) / 1000, maximumInteractionEndpointMs: traced.maximumEventEndpointMs, nextObservationAt: observed.timeline.find(entry => entry.at > pagePresentationMs)?.at ?? null, reason: 'new-visible-dom-state-before-same-exact-click-presentation'};
}

async function finishCommandVisualMeasurement(page, tap, latencyMs) {
  if (!tap) throw Error('COMMAND_VISUAL_GESTURE_MISSING');
  const deadline = Date.now() + latencyMs + 8000;
  let terminal = false;
  while (Date.now() < deadline) {
    terminal = await evaluate(page, 'Boolean(globalThis.__commandVisualMeasurement.firstTerminal)');
    if (terminal) break;
    await delay(40);
  }
  const observed = await evaluate(page, `(() => {const state=globalThis.__commandVisualMeasurement;state.stop();const {stop,...serializable}=state;return serializable;})()`);
  if (!terminal || observed.overflow || observed.preGestureStateViolation || ![tap.at, observed.firstFeedback?.at, observed.firstTerminal?.at].every(Number.isFinite) || observed.firstFeedback.at < tap.at || observed.firstTerminal.at < tap.at) throw Error('COMMAND_VISIBLE_OUTCOME_INVALID:' + JSON.stringify(observed));
  const feedbackPresentation = joinCommandFeedback(tap, observed);
  return {observed, feedbackDomMs: observed.firstFeedback.at - tap.at, terminalDomMs: observed.firstTerminal.at - tap.at, feedbackPresentation, limit: 'Visible DOM observation is not paint by itself. Presentation requires same exact native gesture and no fallback; API fixture terminal remains local. Trace and sampler overhead is included.'};
}

function commandPresentationSummary(cells) {
  const nearest = values => values.slice().sort((a,b) => a-b)[Math.ceil(values.length * .95)-1] ?? null;
  const actions = ['dispatch-open', 'dispatch-confirm', 'collect'];
  const get = (run, action) => action === 'dispatch-open' ? run.dispatch.open : action === 'dispatch-confirm' ? run.dispatch.confirm : run.collect;
  return {
    method: 'Separate new instrumented canonical matrix on BOTH artifacts; 1 excluded warmup +5 retained per latency/motion cell; nearest-rank p95 (five => maximum). No sampling retries, null substitution, overhead discount or pooling across positions/cells. Legacy nearby EventTiming is diagnostic. Missing proof is unknown, not a functional failure or pass.',
    rawTraceFolder: commandPresentationFolder,
    cells: cells.flatMap(cell => actions.map(action => {
      const values = cell.runs.map(run => get(run, action));
      const proofs = values.map(value => value.visual?.feedbackPresentation);
      const complete = values.length === 5 && proofs.every(proof => proof?.confirmed && Number.isFinite(proof.durationMs)) && values.every(value => Number.isFinite(value.interaction?.presentation?.maximumEventEndpointMs));
      const durations = complete ? proofs.map(proof => proof.durationMs) : [];
      return {latencyMs: cell.latencyMs, moving: cell.moving, action, samples: values.length, presented: proofs.filter(proof => proof?.confirmed).length, coverageComplete: complete, feedbackPresentationP95Ms: complete ? nearest(durations) : null, feedbackPresentationMaxMs: complete ? Math.max(...durations) : null, interactionEndpointP95Ms: complete ? nearest(values.map(value => value.interaction.presentation.maximumEventEndpointMs)) : null, localBudget200MsPassed: complete ? nearest(durations) <= 200 && nearest(values.map(value => value.interaction.presentation.maximumEventEndpointMs)) <= 200 : null, feedbackDomP95Ms: values.length === 5 ? nearest(values.map(value => value.visual.feedbackDomMs)) : null, terminalDomP95Ms: values.length === 5 ? nearest(values.map(value => value.visual.terminalDomMs)) : null, cameraReasonAtPointerdownCount: values.filter(value => value.interaction?.nativeGesture?.gestures.find(event => event.name === 'pointerdown')?.mapBusy?.split(' ').includes('camera')).length, motionLimit: 'moving requires a trusted native wheel after trace startup, active camera reason and Leaflet zoom-animation class at the exact command pointerdown; identical algorithm before/after; no presumption from scenario name', missing: proofs.map((proof,index) => proof?.confirmed ? null : {run:index+1,reason:proof?.reason??'missing-proof'}).filter(Boolean)};
    })),
  };
}
