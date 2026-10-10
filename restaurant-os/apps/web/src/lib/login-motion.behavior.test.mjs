import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import {
  React,
  act,
  click,
  deferred,
  flush,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const { loginMotionAssets } = loadComponent("auth/login-motion-assets.ts");
const brand = new URL("../../public/assets/brand/", import.meta.url);

test("the vector poster bytes match the immutable cache version and no video ships", () => {
  const url = new URL(loginMotionAssets.poster, "http://localhost");
  const bytes = readFileSync(new URL(`../../public${url.pathname}`, import.meta.url));
  const version = createHash("sha256").update(bytes).digest("hex").slice(0, 16);
  assert.equal(url.searchParams.get("v"), version, url.pathname);
  assert.equal(loginMotionAssets.frame, 382, "the poster is the frame the motion opens on");
  assert.equal(loginMotionAssets.viewBox, "0 0 1440 1440");
  assert.deepEqual(
    readdirSync(brand).filter((name) => /^login-motion/.test(name)),
    ["login-motion-poster.svg"],
  );
  assert.ok(!readdirSync(brand).some((name) => name.endsWith(".mp4")));
});

class FakeWorker extends window.EventTarget {
  constructor() {
    super();
    this.posted = [];
    this.terminated = false;
  }
  postMessage(message) {
    this.posted.push(message);
  }
  terminate() {
    this.terminated = true;
  }
  emit(data) {
    this.dispatchEvent(new window.MessageEvent("message", { data }));
  }
}

const KEY = {
  type: "key",
  frame: 382,
  total: 480,
  keys: ["janela.S1", "rosca", "ficha"],
  layers: [
    '<rect x="1" y="1" width="20" height="20" fill="#f9e6dd"/>',
    '<circle cx="5" cy="5" r="3"/>',
    '<g transform="translate(1 1)"><path d="M0 0H4"/></g>',
  ],
};
// Frames 383..386: one attribute in "rosca", then a node born in "ficha", then two
// quiet frames. Layer 0 is never touched.
const PATCHES = {
  type: "patches",
  first: 383,
  ops: [[1, 0, "0", "cx", "6"], [2, 4, "", 1, '<path d="M1 1"/>'], [], [1, 0, "0", "r", "4"]],
};

async function fixture({
  lowBand = false,
  reduced = false,
  saveData = false,
  lite = false,
  noWorker = false,
  preference = "auto",
  policy = Promise.resolve(),
} = {}) {
  const queries = new Map();
  const idleCallbacks = new Map();
  const frames = new Map();
  // window.setTimeout only (React and the harness keep Node's own timers): the loop
  // arms each 30 fps frame with one of these instead of ticking every vsync.
  const timers = new Map();
  let nextId = 0;
  let intersection;
  let hidden = false;
  const workers = [];
  const originals = {
    matchMedia: window.matchMedia,
    idle: window.requestIdleCallback,
    setTimeout: window.setTimeout,
    clearTimeout: window.clearTimeout,
    cancelIdle: window.cancelIdleCallback,
    raf: globalThis.requestAnimationFrame,
    cancelRaf: globalThis.cancelAnimationFrame,
    intersection: globalThis.IntersectionObserver,
    worker: Object.getOwnPropertyDescriptor(globalThis, "Worker"),
    hidden: Object.getOwnPropertyDescriptor(document, "hidden"),
    connection: Object.getOwnPropertyDescriptor(navigator, "connection"),
  };
  const connection = new window.EventTarget();
  connection.saveData = saveData;
  Object.defineProperty(navigator, "connection", { configurable: true, value: connection });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  if (noWorker) delete globalThis.Worker;
  else Object.defineProperty(globalThis, "Worker", { configurable: true, writable: true, value: FakeWorker });
  window.matchMedia = (query) => {
    if (!queries.has(query)) {
      const result = new window.EventTarget();
      result.matches = query.includes("reduced-motion") ? reduced : lowBand;
      queries.set(query, result);
    }
    return queries.get(query);
  };
  window.requestIdleCallback = (callback) => {
    const id = ++nextId;
    idleCallbacks.set(id, callback);
    return id;
  };
  window.cancelIdleCallback = (id) => idleCallbacks.delete(id);
  window.setTimeout = (callback) => {
    const id = ++nextId;
    timers.set(id, callback);
    return id;
  };
  window.clearTimeout = (id) => timers.delete(id);
  globalThis.requestAnimationFrame = (callback) => {
    const id = ++nextId;
    frames.set(id, callback);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => frames.delete(id);
  globalThis.IntersectionObserver = class {
    constructor(callback) {
      intersection = callback;
    }
    observe() {
      intersection([{ isIntersecting: true }]);
    }
    disconnect() {
      intersection = undefined;
    }
  };
  if (lite) document.documentElement.dataset.rosPower = "lite";
  else delete document.documentElement.dataset.rosPower;
  const { LoginMotion } = loadComponent("auth/LoginMotion.tsx", {
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "../lib/power-mode": {
      startPowerMode: () => policy,
      readPowerPreference: () => preference,
    },
    "./brand-motion/create-motion-worker": {
      createMotionWorker: () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker;
      },
    },
  });
  const mounted = await mount(LoginMotion, {}, (child) =>
    React.createElement(
      "div",
      { className: "login-shell" },
      React.createElement("section", { className: "login-visual" }, child),
    ),
  );
  const query = (selector) => mounted.element.querySelector(selector);
  return {
    ...mounted,
    query,
    /** The live layers: one <svg data-k> each, in the host's shadow root or, without a proven shadow root, in the host. */
    layers: () => {
      const host = query(".login-motion-live");
      return [...(host.shadowRoot ?? host).querySelectorAll("svg[data-k]")];
    },
    workers,
    pendingFrames: () => frames.size,
    /** rAFs plus armed timers: what keeps the loop alive. */
    scheduled: () => frames.size + timers.size,
    async poster() {
      await act(async () => query("img").dispatchEvent(new window.Event("load")));
    },
    async idle() {
      await act(async () => {
        for (const [id, callback] of [...idleCallbacks]) {
          idleCallbacks.delete(id);
          callback();
        }
      });
      await flush();
    },
    /** A vsync at `time`: armed timers fire first (time has passed), then the rAFs. */
    async frame(time) {
      await act(async () => {
        for (const [id, callback] of [...timers]) {
          timers.delete(id);
          callback();
        }
        const due = [...frames];
        frames.clear();
        for (const [, callback] of due) callback(time);
      });
      await flush();
    },
    async emit(data, worker = workers.at(-1)) {
      await act(async () => worker.emit(data));
    },
    async visible(value) {
      await act(async () => {
        hidden = !value;
        document.dispatchEvent(new window.Event("visibilitychange"));
      });
    },
    async intersect(value) {
      await act(async () => intersection([{ isIntersecting: value }]));
    },
    async reduced(value) {
      await act(async () => {
        const media = queries.get("(prefers-reduced-motion: reduce)");
        media.matches = value;
        media.dispatchEvent(new window.Event("change"));
      });
    },
    async unmount() {
      await mounted.unmount();
      window.matchMedia = originals.matchMedia;
      window.requestIdleCallback = originals.idle;
      window.cancelIdleCallback = originals.cancelIdle;
      window.setTimeout = originals.setTimeout;
      window.clearTimeout = originals.clearTimeout;
      globalThis.requestAnimationFrame = originals.raf;
      globalThis.cancelAnimationFrame = originals.cancelRaf;
      globalThis.IntersectionObserver = originals.intersection;
      if (originals.worker) Object.defineProperty(globalThis, "Worker", originals.worker);
      else delete globalThis.Worker;
      if (originals.hidden) Object.defineProperty(document, "hidden", originals.hidden);
      else delete document.hidden;
      if (originals.connection) Object.defineProperty(navigator, "connection", originals.connection);
      else delete navigator.connection;
      delete document.documentElement.dataset.rosPower;
    },
  };
}

/** Poster painted, browser idle, worker answered with the opening frame, mounted. */
async function live(f) {
  await f.poster();
  await f.idle();
  await f.emit(KEY);
  await f.emit(PATCHES);
  await f.frame(1000);
}

test("the poster paints first; the worker starts after poster, policy and idle, and mounts under it", async () => {
  const f = await fixture();
  try {
    assert.equal(f.query("img").className, "login-motion-art login-motion-poster");
    assert.equal(f.query("img").getAttribute("src"), loginMotionAssets.poster);
    assert.equal(f.query("img").getAttribute("fetchpriority"), "high");
    assert.equal(f.query(".login-motion-live").className, "login-motion-art login-motion-live");
    assert.equal(f.query(".login-motion-scene").getAttribute("aria-hidden"), "true");
    assert.equal(f.query("video"), null);
    await f.idle();
    assert.equal(f.workers.length, 0, "no worker before the poster painted");
    await f.poster();
    assert.equal(f.workers.length, 0, "the poster and form get the idle time first");
    await f.idle();
    assert.equal(f.workers.length, 1);
    assert.deepEqual(f.workers[0].posted, [{ type: "start", start: 382 }]);
    assert.equal(f.layers().length, 0);
    await f.emit(KEY);
    assert.equal(f.query(".login-motion-scene").dataset.live, undefined, "mounting, poster still on top");
    await f.frame(1000);
    const groups = f.layers();
    // jsdom cannot hit-test, so the clip probe proves nothing and the layers stay
    // in the host itself (the same drawing); Chromium takes the shadow root (bench)
    assert.equal(f.query(".login-motion-live").shadowRoot, null);
    assert.equal(f.query(".login-motion-live").children.length, KEY.keys.length);
    assert.deepEqual(groups.map((g) => g.getAttribute("data-k")), KEY.keys);
    // One <svg> root per layer, all on the master's coordinates.
    assert.deepEqual(groups.map((g) => [g.tagName, g.getAttribute("viewBox")]), KEY.keys.map(() => ["svg", "0 0 1440 1440"]));
    assert.equal(groups[1].innerHTML, '<circle cx="5" cy="5" r="3"></circle>');
    assert.equal(f.query(".login-motion-scene").dataset.live, "true");
    assert.ok(f.query("img"), "the poster stays in the DOM for every fallback");
    assert.equal(f.query("button").getAttribute("aria-label"), "auth.loginV5.pause");
    await f.emit({ type: "done" });
    assert.equal(f.workers[0].terminated, true, "the film lives in the worker only while computing");
  } finally {
    await f.unmount();
  }
});

test("reduced motion, Save-Data, a chosen lite mode, the 140 px band and no Worker keep the poster", async () => {
  for (const settings of [
    { reduced: true },
    { saveData: true },
    { lite: true, preference: "lite" },
    { lowBand: true },
    { noWorker: true },
  ]) {
    const f = await fixture(settings);
    try {
      await f.poster();
      await f.idle();
      assert.equal(f.workers.length, 0, JSON.stringify(settings));
      assert.equal(f.query("button"), null);
      assert.equal(f.layers().length, 0);
      assert.ok(f.query("img"));
    } finally {
      await f.unmount();
    }
  }
});

test("the automatic lite mode of a Mac still plays the film; only a chosen lite keeps the poster", async () => {
  // data-ros-power="lite" set by the device heuristic (lib/power-mode), no stored choice
  const f = await fixture({ lite: true });
  try {
    await live(f);
    assert.equal(f.workers.length, 1);
    assert.equal(f.query(".login-motion-scene").dataset.live, "true");
    assert.equal(f.layers().length, 3);
    assert.ok(f.query("button"), "the pause control exists while it plays");
  } finally {
    await f.unmount();
  }
});

test("a device that cannot keep 30 fps gives the film up: back to the poster, no retry", async () => {
  const f = await fixture();
  try {
    await f.poster();
    await f.idle();
    await f.emit(KEY);
    await f.emit({ type: "patches", first: 383, ops: Array.from({ length: 480 }, () => []) });
    await f.frame(1000); // mounted, revealed
    await f.frame(1000); // anchors the clock
    // On time for 4 s: one frame per tick, nothing skipped, the film stays.
    let time = 1000;
    for (let i = 0; i < 120; i += 1) await f.frame((time += 34));
    assert.equal(f.query(".login-motion-scene").dataset.live, "true");
    // Then every tick comes 100 ms late (3 frames composed, 2 of 3 skipped): after two
    // consecutive 3 s windows the film stops itself.
    for (let i = 0; i < 80 && f.scheduled(); i += 1) await f.frame((time += 100));
    assert.equal(f.scheduled(), 0, "no rAF and no timer left");
    assert.equal(f.query(".login-motion-scene").dataset.live, undefined, "the poster is back");
    assert.equal(f.layers().length, 0);
    assert.equal(f.query("button"), null);
    await f.idle();
    assert.equal(f.workers.length, 1, "no second worker: it does not retry");
  } finally {
    await f.unmount();
  }
});

test("the canonical device policy must settle before any worker starts", async () => {
  const pending = deferred();
  const f = await fixture({ policy: pending.promise });
  try {
    await f.poster();
    await f.idle();
    assert.equal(f.workers.length, 0);
    assert.equal(f.query("button"), null);
    await act(async () => pending.resolve("full"));
    await flush();
    await f.idle();
    assert.equal(f.workers.length, 1);
  } finally {
    await f.unmount();
  }
});

test("each frame touches only the groups that changed, at 30 fps, never lagging", async () => {
  const f = await fixture();
  try {
    await live(f);
    const [still, ring, chip] = f.layers();
    const svg = f.query(".login-motion-live");
    const stillChild = still.firstElementChild;
    const touched = new Set();
    const observer = new window.MutationObserver((records) => {
      for (const record of records)
        touched.add(
          (record.target.closest?.("[data-k]") ?? record.target).getAttribute("data-k"),
        );
    });
    observer.observe(svg, { subtree: true, attributes: true, childList: true });
    await f.frame(1000); // anchors the clock
    await f.frame(1016); // half a frame at 60 Hz: nothing
    await act(async () => observer.takeRecords());
    assert.equal(ring.firstElementChild.getAttribute("cx"), "5");
    await f.frame(1034); // 383
    for (const record of observer.takeRecords())
      touched.add(record.target.closest("[data-k]").getAttribute("data-k"));
    assert.deepEqual([...touched], ["rosca"]);
    assert.equal(ring.firstElementChild.getAttribute("cx"), "6");
    assert.equal(still.firstElementChild, stillChild, "untouched group keeps its nodes");
    // A late tick (100 ms) applies 384, 385 and 386 together: one paint, no lag.
    await f.frame(1134);
    assert.equal(chip.innerHTML, '<g transform="translate(1 1)"><path d="M0 0H4"></path></g><path d="M1 1"></path>');
    assert.equal(ring.firstElementChild.getAttribute("r"), "4");
    // The worker has not sent 387 yet: hold, then pick up on time, not behind.
    await f.frame(1300);
    await f.emit({ type: "patches", first: 387, ops: [[1, 0, "0", "cx", "9"]] });
    await f.frame(1316);
    assert.equal(ring.firstElementChild.getAttribute("cx"), "6");
    await f.frame(1334);
    assert.equal(ring.firstElementChild.getAttribute("cx"), "9");
    observer.disconnect();
    assert.equal(f.scheduled(), 1, "one rAF or one armed timer while playing, never both");
  } finally {
    await f.unmount();
  }
});

test("hidden tabs, offscreen panels and the phone keyboard pause; an explicit pause persists", async () => {
  const f = await fixture();
  try {
    await live(f);
    assert.equal(f.scheduled(), 1);
    await f.visible(false);
    assert.equal(f.scheduled(), 0);
    await f.visible(true);
    assert.equal(f.scheduled(), 1);
    await f.intersect(false);
    assert.equal(f.scheduled(), 0);
    await f.intersect(true);
    await act(async () => {
      f.query(".login-shell").dataset.authKeyboard = "true";
    });
    await flush();
    assert.equal(f.scheduled(), 0);
    await act(async () => {
      delete f.query(".login-shell").dataset.authKeyboard;
    });
    await flush();
    assert.equal(f.scheduled(), 1);
    await click(f.query("button"));
    assert.equal(f.scheduled(), 0);
    assert.equal(f.query("button").getAttribute("aria-label"), "auth.loginV5.play");
    await f.visible(false);
    await f.visible(true);
    assert.equal(f.scheduled(), 0, "the person's pause outlives visibility changes");
    await click(f.query("button"));
    assert.equal(f.scheduled(), 1);
    assert.equal(f.query("button").getAttribute("aria-label"), "auth.loginV5.pause");
    await f.reduced(true);
    assert.equal(f.scheduled(), 0);
    assert.equal(f.workers[0].terminated, true);
    assert.equal(f.layers().length, 0);
    assert.equal(f.query(".login-motion-scene").dataset.live, undefined);
    assert.equal(f.query("button"), null);
  } finally {
    await f.unmount();
  }
});

test("a worker failure restores the poster and removes the control", async () => {
  for (const failure of ["message", "event"]) {
    const f = await fixture();
    try {
      await live(f);
      await act(async () => {
        if (failure === "message") f.workers[0].emit({ type: "error", message: "boom" });
        else f.workers[0].dispatchEvent(new window.Event("error"));
      });
      assert.equal(f.workers[0].terminated, true);
      assert.equal(f.layers().length, 0);
      assert.equal(f.query(".login-motion-scene").dataset.live, undefined);
      assert.equal(f.query("button"), null);
      await f.idle();
      assert.equal(f.workers.length, 1, "no retry loop");
    } finally {
      await f.unmount();
    }
  }
});

test("a tap on the illustration reveals the hidden pause control on touch screens", async () => {
  const f = await fixture();
  try {
    await live(f);
    const visual = f.query(".login-visual");
    const tap = (pointerType) => {
      const event = new window.Event("pointerdown");
      event.pointerType = pointerType;
      visual.dispatchEvent(event);
    };
    tap("mouse");
    assert.equal(visual.dataset.motionReveal, undefined, "a mouse uses :hover");
    tap("touch");
    assert.equal(visual.dataset.motionReveal, "true");
    assert.equal(visual.dataset.motionArmed, undefined, "the revealing tap cannot press the control");
    // that tap ends in a click the browser aimed at the panel; only then the control takes taps
    await act(async () => visual.dispatchEvent(new window.Event("click")));
    assert.equal(visual.dataset.motionArmed, "true");
    assert.equal(f.query("button").getAttribute("aria-label"), "auth.loginV5.pause", "not paused by the revealing tap");
  } finally {
    await f.unmount();
  }
  assert.ok(!existsSync(new URL("../../public/assets/brand/login-motion.mp4", import.meta.url)));
});

test("an exception while the film runs falls back to the poster instead of freezing, with no retry", async () => {
  // a malformed operation reaches a frame
  const broken = await fixture();
  try {
    await live(broken);
    await broken.emit({ type: "patches", first: 387, ops: [[1, 99, "0"]] });
    await broken.frame(1000);
    await broken.frame(1134);
    assert.equal(broken.query(".login-motion-scene").dataset.live, "true");
    await broken.frame(1168);
    assert.equal(broken.query(".login-motion-scene").dataset.live, undefined, "the poster is back");
    assert.equal(broken.layers().length, 0);
    assert.equal(broken.query("button"), null);
    assert.equal(broken.workers[0].terminated, true);
    assert.equal(broken.scheduled(), 0, "nothing keeps running half applied");
    await broken.idle();
    assert.equal(broken.workers.length, 1, "no retry");
  } finally {
    await broken.unmount();
  }
  // the opening frame itself cannot mount (more layers than keys)
  const mountFails = await fixture();
  try {
    await mountFails.poster();
    await mountFails.idle();
    await mountFails.emit({ ...KEY, layers: [...KEY.layers, '<rect width="1" height="1"/>'] });
    await mountFails.frame(1000);
    assert.equal(mountFails.query(".login-motion-scene").dataset.live, undefined);
    assert.equal(mountFails.layers().length, 0);
    assert.equal(mountFails.workers[0].terminated, true);
    assert.equal(mountFails.scheduled(), 0);
  } finally {
    await mountFails.unmount();
  }
});

test("a minute without input: the film ends its lap, parks on the opening frame at zero cost and wakes on input", async () => {
  const f = await fixture();
  try {
    await f.poster();
    await f.idle();
    await f.emit(KEY);
    // a whole loop: 383 moves the ring, the last patch (into 382) puts it back
    const loop = Array.from({ length: 480 }, () => []);
    loop[0] = [1, 0, "0", "cx", "6"];
    loop[479] = [1, 0, "0", "cx", "5"];
    await f.emit({ type: "patches", first: 383, ops: loop });
    await f.frame(1000); // mounted, revealed
    const ring = () => f.layers()[1].firstElementChild;
    await f.frame(1000); // anchors the clock and the last input
    await f.frame(1034); // 383
    assert.equal(ring().getAttribute("cx"), "6");
    // 61 s later without input: the stall resumes in place, and the lap drains
    let time = 62_000;
    await f.frame(time);
    for (let stride = 0; stride < 600 && f.scheduled(); stride += 1) {
      time += 34; // on time, one frame a tick: the pace watchdog stays quiet
      await f.frame(time);
    }
    assert.equal(f.scheduled(), 0, "parked: no rAF and no timer");
    assert.equal(ring().getAttribute("cx"), "5", "parked on the opening frame");
    assert.equal(f.query(".login-motion-scene").dataset.live, "true", "still the live drawing, not the poster");
    assert.equal(f.query("button").getAttribute("aria-label"), "auth.loginV5.pause", "not the person's pause");
    // any input wakes it, from the opening frame
    await act(async () => window.dispatchEvent(new window.Event("pointermove")));
    assert.equal(f.scheduled(), 1);
    await f.frame(time + 10);
    await f.frame(time + 44);
    assert.equal(ring().getAttribute("cx"), "6", "resumed from 382 to 383");
    // the person's pause stays a pause: input does not resume it
    await click(f.query("button"));
    assert.equal(f.scheduled(), 0);
    await act(async () => window.dispatchEvent(new window.Event("pointermove")));
    await act(async () => document.dispatchEvent(new window.Event("focusin")));
    assert.equal(f.scheduled(), 0);
    assert.equal(f.query("button").getAttribute("aria-label"), "auth.loginV5.play");
  } finally {
    await f.unmount();
  }
});
