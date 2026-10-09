import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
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

test("installed video and poster bytes match their immutable cache versions", () => {
  for (const variant of Object.values(loginMotionAssets)) {
    for (const name of ["video", "poster"]) {
      const url = new URL(variant[name], "http://localhost");
      const bytes = readFileSync(
        new URL(`../../public${url.pathname}`, import.meta.url),
      );
      const version = createHash("sha256")
        .update(bytes)
        .digest("hex")
        .slice(0, 16);
      assert.equal(url.searchParams.get("v"), version, url.pathname);
    }
  }
});

async function fixture({
  mobile = false,
  lowBand = false,
  reduced = false,
  saveData = false,
  lite = false,
  blocked = false,
  policy = Promise.resolve(),
} = {}) {
  const queries = new Map();
  const idleCallbacks = new Map();
  let nextIdle = 0;
  let intersection;
  let hidden = false;
  const paused = new WeakMap();
  const playCalls = [];
  const originalMatchMedia = window.matchMedia;
  const originalIdle = window.requestIdleCallback;
  const originalCancelIdle = window.cancelIdleCallback;
  const originalIntersection = globalThis.IntersectionObserver;
  const originalHidden = Object.getOwnPropertyDescriptor(document, "hidden");
  const originalConnection = Object.getOwnPropertyDescriptor(
    navigator,
    "connection",
  );
  const mediaPrototype = window.HTMLMediaElement.prototype;
  const originalPlay = mediaPrototype.play;
  const originalPause = mediaPrototype.pause;
  const originalLoad = mediaPrototype.load;
  const originalPaused = Object.getOwnPropertyDescriptor(
    mediaPrototype,
    "paused",
  );
  const connection = new window.EventTarget();
  connection.saveData = saveData;
  Object.defineProperty(navigator, "connection", {
    configurable: true,
    value: connection,
  });
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  window.matchMedia = (query) => {
    if (!queries.has(query)) {
      const result = new window.EventTarget();
      result.matches = query.includes("reduced-motion")
        ? reduced
        : query.includes("max-height")
          ? lowBand
          : mobile;
      queries.set(query, result);
    }
    return queries.get(query);
  };
  window.requestIdleCallback = (callback) => {
    const id = ++nextIdle;
    idleCallbacks.set(id, callback);
    return id;
  };
  window.cancelIdleCallback = (id) => idleCallbacks.delete(id);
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
  Object.defineProperty(mediaPrototype, "paused", {
    configurable: true,
    get() {
      return paused.get(this) ?? true;
    },
  });
  mediaPrototype.play = function () {
    playCalls.push(this.getAttribute("src"));
    if (blocked)
      return Promise.reject(
        new window.DOMException("Gesture required", "NotAllowedError"),
      );
    paused.set(this, false);
    this.dispatchEvent(new window.Event("playing"));
    return Promise.resolve();
  };
  mediaPrototype.pause = function () {
    if (paused.get(this) === false) {
      paused.set(this, true);
      this.dispatchEvent(new window.Event("pause"));
    }
  };
  mediaPrototype.load = function () {
    paused.set(this, true);
  };
  if (lite) document.documentElement.dataset.rosPower = "lite";
  else delete document.documentElement.dataset.rosPower;
  const { LoginMotion } = loadComponent("auth/LoginMotion.tsx", {
    "react-i18next": { useTranslation: () => ({ t: (key) => key }) },
    "../lib/power-mode": { startPowerMode: () => policy },
  });
  const mounted = await mount(LoginMotion, {}, (child) =>
    React.createElement("div", { className: "login-shell" }, child),
  );
  const query = (selector) => mounted.element.querySelector(selector);
  return {
    ...mounted,
    query,
    playCalls,
    connection,
    async poster() {
      await act(async () =>
        query("img").dispatchEvent(new window.Event("load")),
      );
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
        const query = queries.get("(prefers-reduced-motion: reduce)");
        query.matches = value;
        query.dispatchEvent(new window.Event("change"));
      });
    },
    unblock() {
      blocked = false;
    },
    async unmount() {
      await mounted.unmount();
      window.matchMedia = originalMatchMedia;
      window.requestIdleCallback = originalIdle;
      window.cancelIdleCallback = originalCancelIdle;
      globalThis.IntersectionObserver = originalIntersection;
      if (originalHidden)
        Object.defineProperty(document, "hidden", originalHidden);
      else delete document.hidden;
      if (originalConnection)
        Object.defineProperty(navigator, "connection", originalConnection);
      else delete navigator.connection;
      mediaPrototype.play = originalPlay;
      mediaPrototype.pause = originalPause;
      mediaPrototype.load = originalLoad;
      Object.defineProperty(mediaPrototype, "paused", originalPaused);
      delete document.documentElement.dataset.rosPower;
    },
  };
}

test("the poster and form precede video loading and mobile downloads one small source", async () => {
  const f = await fixture({ mobile: true });
  try {
    assert.equal(f.query("video").getAttribute("src"), null);
    assert.equal(f.query("video").getAttribute("preload"), "none");
    assert.equal(f.query("video").muted, true);
    assert.equal(f.query("video").getAttribute("playsinline"), "");
    const mobilePoster = f.query("picture source");
    assert.equal(
      mobilePoster.getAttribute("media"),
      "(max-width: 820px), (pointer: coarse)",
    );
    assert.equal(
      mobilePoster.getAttribute("srcset"),
      loginMotionAssets.mobile.poster,
    );
    assert.equal(
      mobilePoster.getAttribute("width"),
      String(loginMotionAssets.mobile.width),
    );
    assert.equal(
      mobilePoster.getAttribute("height"),
      String(loginMotionAssets.mobile.height),
    );
    // The mobile band crops a 3:2 strip of the square master.
    assert.equal(
      loginMotionAssets.mobile.width * 2,
      loginMotionAssets.mobile.height * 3,
    );
    await f.idle();
    assert.equal(f.playCalls.length, 0);
    await f.poster();
    assert.equal(f.query("video").getAttribute("src"), null);
    await f.idle();
    assert.deepEqual(f.playCalls, [loginMotionAssets.mobile.video]);
    assert.equal(f.query(".login-motion-scene").dataset.hasFrame, "true");
    assert.equal(
      f.query("button").getAttribute("aria-label"),
      "auth.loginV5.pause",
    );
  } finally {
    await f.unmount();
  }
});

test("reduced motion, Save-Data, lite mode and the 140 px phone band download no video", async () => {
  for (const settings of [
    { reduced: true },
    { saveData: true },
    { lite: true },
    // The 140 px phone band shows the still poster: pause would cover the art.
    { mobile: true, lowBand: true },
  ]) {
    const f = await fixture(settings);
    try {
      await f.poster();
      await f.idle();
      assert.equal(f.query("video").getAttribute("src"), null);
      assert.equal(f.playCalls.length, 0);
      assert.equal(f.query("button"), null);
      assert.ok(f.query("img"));
    } finally {
      await f.unmount();
    }
  }
});

test("the canonical device policy must settle before any video can load", async () => {
  const pending = deferred();
  const f = await fixture({ policy: pending.promise });
  try {
    await f.poster();
    await f.idle();
    assert.equal(f.query("video").getAttribute("src"), null);
    assert.equal(f.playCalls.length, 0);
    assert.equal(f.query("button"), null);
    await act(async () => pending.resolve("full"));
    await flush();
    await f.idle();
    assert.deepEqual(f.playCalls, [loginMotionAssets.desktop.video]);
  } finally {
    await f.unmount();
  }
});

test("hidden tabs, offscreen scenes and the mobile keyboard pause; explicit pause persists", async () => {
  const f = await fixture();
  try {
    await f.poster();
    await f.idle();
    await f.visible(false);
    assert.equal(f.query("video").paused, true);
    await f.visible(true);
    await f.idle();
    assert.equal(f.query("video").paused, false);
    await f.intersect(false);
    assert.equal(f.query("video").paused, true);
    await f.intersect(true);
    await f.idle();
    await act(async () => {
      f.query(".login-shell").dataset.authKeyboard = "true";
    });
    await flush();
    assert.equal(f.query("video").paused, true);
    await act(async () => {
      delete f.query(".login-shell").dataset.authKeyboard;
    });
    await flush();
    await f.idle();
    await click(f.query("button"));
    assert.equal(f.query("video").paused, true);
    await f.visible(false);
    await f.visible(true);
    await f.idle();
    assert.equal(f.query("video").paused, true);
    await click(f.query("button"));
    assert.equal(f.query("video").paused, false);
    await f.reduced(true);
    assert.equal(f.query("video").getAttribute("src"), null);
    assert.equal(f.query(".login-motion-scene").dataset.hasFrame, undefined);
  } finally {
    await f.unmount();
  }
});

test("autoplay rejection offers gesture playback and a media error restores the poster", async () => {
  const f = await fixture({ blocked: true });
  try {
    await f.poster();
    await f.idle();
    assert.equal(f.query(".login-motion-scene").dataset.hasFrame, undefined);
    assert.equal(
      f.query("button").getAttribute("aria-label"),
      "auth.loginV5.play",
    );
    f.unblock();
    await click(f.query("button"));
    assert.equal(f.query("video").paused, false);
    await act(async () =>
      f.query("video").dispatchEvent(new window.Event("error")),
    );
    assert.equal(f.query("video").getAttribute("src"), null);
    assert.equal(f.query(".login-motion-scene").dataset.hasFrame, undefined);
    assert.equal(f.query("button"), null);
  } finally {
    await f.unmount();
  }
});
