/** Isolated Chromium checks of the real local login and generated H.264 motion.
 * Usage: node check-login-motion.mjs [base URL] [output folder] [encoding-report.json]
 * LOGIN_MOTION_CASES may select a comma-separated set of individual scenarios.
 * LOGIN_MOTION_METADATA_ONLY=1 validates artifact receipts without a browser.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { findBrowserExecutable } from "../lib/headless-browser.mjs";

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const base = new URL(process.argv[2] || "http://localhost:5173/");
const output = resolve(
  process.argv[3] ||
    resolve(workspace, ".local/dev/design/login-motion/browser"),
);
const encodingReportPath = process.argv[4] && resolve(process.argv[4]);
const encoding = encodingReportPath
  ? JSON.parse(await readFile(encodingReportPath, "utf8"))
  : undefined;
// The larger 60fps delivery is an explicit product choice. Preserve the older
// download/decode ceilings for older receipts rather than silently widening all.
const deliveryProfile =
  encoding?.fps === 60
    ? {
        name: "approved 60fps",
        desktopWidth: 1440,
        desktopMaxBytes: 9_000_000,
        mobileMaxBytes: 3_000_000,
      }
    : {
        name: "baseline up to 30fps",
        desktopMaxWidth: 1280,
        desktopMaxBytes: 2_000_000,
        mobileMaxBytes: 700_000,
      };
const encodedOutputs = new Map(
  (encoding?.outputs || []).map((entry) => [entry.name, entry]),
);
const assetIntegrity = [];

function verifyAssetUrl(actual, name, context) {
  assert.ok(actual, `${context}: asset URL is available`);
  const receipt = encodedOutputs.get(name);
  const target = new URL(receipt?.url || `/assets/brand/${name}`, base);
  const received = new URL(actual, base);
  assert.equal(
    received.origin,
    target.origin,
    `${context}: asset stays on the tested origin`,
  );
  assert.equal(
    received.pathname,
    target.pathname,
    `${context}: asset path matches the receipt`,
  );
  // Older archived receipts did not record URL versions. Preserve their path
  // fallback explicitly; new receipts must match the exact hash query as well.
  if (receipt?.url)
    assert.equal(
      received.href,
      target.href,
      `${context}: exact versioned asset URL matches the receipt`,
    );
}
const motionRois = encoding?.motionRois || encoding?.motion_rois;
const compositionRois = encoding?.compositionRois || encoding?.composition_rois;
for (const [group, rois] of Object.entries({ motionRois, compositionRois })) {
  if (!rois) continue;
  for (const [name, bounds] of Object.entries(rois)) {
    assert.ok(
      Array.isArray(bounds) &&
        bounds.length === 4 &&
        bounds.every(
          (value) => Number.isFinite(value) && value >= 0 && value <= 1,
        ),
      `${group}/${name}: ROI has normalized image bounds`,
    );
    assert.ok(
      bounds[2] > bounds[0] && bounds[3] > bounds[1],
      `${group}/${name}: ROI has positive area`,
    );
  }
}
const mobilePosterName = [...encodedOutputs.keys()].find((name) =>
  /^login-motion-poster-\d+w\.webp$/.test(name),
);
if (encoding) {
  assert.ok(
    [24, 30, 60].includes(encoding.fps),
    "manifest has an explicitly supported delivery frame rate",
  );
  assert.ok(
    Number.isInteger(encoding.frames) && encoding.frames > 0,
    "manifest has a complete integer frame count",
  );
  assert.ok(
    (encoding.fps === 60 ? [8, 10] : [8]).includes(encoding.durationSeconds),
    "delivery includes an explicitly approved eight- or ten-second 60fps loop; legacy rates remain eight seconds",
  );
  assert.equal(
    encoding.frames,
    encoding.fps * encoding.durationSeconds,
    "manifest includes every useful frame of the approved animation sequence",
  );
  assert.ok(
    Math.abs(encoding.durationSeconds - encoding.frames / encoding.fps) < 0.001,
    "manifest frame count and duration agree",
  );
  if (encoding.durationSeconds === 10 || encoding.renderTimeline) {
    const render = encoding.renderTimeline;
    assert.ok(
      render,
      "ten-second delivery retains its verified render timeline",
    );
    assert.equal(render.frames, encoding.frames, "render frame count agrees");
    assert.equal(render.fps, encoding.fps, "render frame rate agrees");
    assert.ok(
      Number.isFinite(render.durationSeconds) &&
        Math.abs(render.durationSeconds - render.frames / render.fps) < 0.001 &&
        Math.abs(render.durationSeconds - encoding.durationSeconds) < 0.001,
      "render duration is calculated from the complete rendered frame sequence",
    );
    if (
      encoding.durationSeconds === 10 ||
      render.frameStart !== undefined ||
      render.frameEnd !== undefined
    ) {
      assert.equal(
        render.frameStart,
        1,
        "saved render starts at useful frame one",
      );
      assert.equal(
        render.frameEnd,
        encoding.frames,
        "saved render excludes the loop endpoint",
      );
      assert.equal(
        render.savedRangeVerified,
        true,
        "saved render range verified",
      );
    }
    if (encoding.durationSeconds === 10)
      assert.equal(
        render.requestedSequenceVerified,
        true,
        "ten-second render requested each useful frame exactly once",
      );
  }
  if (encoding.fps === 60) {
    const validation = encoding.validation;
    assert.equal(
      validation?.status,
      "passed",
      "60fps source has a passed Blender validation receipt",
    );
    assert.equal(
      validation.sourceStableDuringAudit,
      true,
      "60fps source remained unchanged during validation",
    );
    assert.equal(
      validation.sourceSHA256,
      encoding.sourceSHA256,
      "60fps encode and Blender validation identify the same source",
    );
    assert.equal(
      validation.sampling?.fps,
      encoding.fps,
      "validated source frame rate matches delivery",
    );
    assert.deepEqual(
      validation.sampling?.useful_frames,
      [1, encoding.frames],
      "validated useful frame range matches the delivered clip",
    );
    assert.equal(
      validation.sampling?.exclusive_endpoint,
      encoding.frames + 1,
      "loop endpoint is excluded from useful frames",
    );
    assert.ok(
      Number.isFinite(validation.sampling.duration_seconds) &&
        Math.abs(
          validation.sampling.duration_seconds - encoding.frames / encoding.fps,
        ) < 0.001,
      "validated source duration matches the delivered timeline",
    );
    if (
      encoding.durationSeconds === 10 ||
      validation.sampling.full_cycle_samples !== undefined ||
      validation.sampling.subframes !== undefined
    ) {
      assert.equal(
        validation.sampling.full_cycle_samples,
        encoding.frames * 4,
        "Blender audit sampled the complete cycle at quarter-frame intervals",
      );
      assert.deepEqual(
        validation.sampling.subframes,
        [0, 0.25, 0.5, 0.75],
        "Blender audit uses all four required subframes",
      );
    }
  }
  for (const name of [
    "login-motion.mp4",
    "login-motion-mobile.mp4",
    "login-motion-poster.webp",
    mobilePosterName,
  ]) {
    const expected = encodedOutputs.get(name);
    assert.ok(
      expected &&
        expected.bytes > 0 &&
        expected.width > 0 &&
        expected.height > 0,
      `complete encoding metadata for ${name}`,
    );
    const assetPath = resolve(workspace, "apps/web/public/assets/brand", name);
    const actual = await stat(assetPath);
    assert.equal(
      actual.size,
      expected.bytes,
      `${name}: tested asset matches the encoding receipt`,
    );
    const versioned =
      expected.url !== undefined || expected.sha256 !== undefined;
    if (versioned) {
      assert.match(
        expected.sha256 || "",
        /^[0-9a-f]{64}$/,
        `${name}: complete SHA256 receipt is present`,
      );
      assert.equal(
        expected.url,
        `/assets/brand/${name}?v=${expected.sha256.slice(0, 16)}`,
        `${name}: URL version derives from this asset's SHA256`,
      );
      const actualSha256 = createHash("sha256")
        .update(await readFile(assetPath))
        .digest("hex");
      assert.equal(
        actualSha256,
        expected.sha256,
        `${name}: delivered file bytes match the SHA256 receipt`,
      );
    }
    assetIntegrity.push({
      name,
      bytes: actual.size,
      sha256: expected.sha256,
      url: expected.url || `/assets/brand/${name}`,
      versionVerified: versioned,
      legacyUrlFallback: !versioned,
    });
  }
  for (const name of ["login-motion.mp4", "login-motion-mobile.mp4"]) {
    const expected = encodedOutputs.get(name);
    assert.equal(
      expected.fps,
      encoding.fps,
      `${name}: encoded frame rate matches the render receipt`,
    );
    assert.equal(
      expected.frames,
      encoding.frames,
      `${name}: encoded frame count matches the render receipt`,
    );
    assert.equal(
      expected.decodedFrames,
      encoding.frames,
      `${name}: every rendered frame fully decoded`,
    );
    assert.ok(
      Math.abs(expected.durationSeconds - encoding.durationSeconds) < 0.001,
      `${name}: encoded timeline matches the render receipt`,
    );
    if (encoding.fps === 60) {
      assert.equal(
        expected.width,
        name.includes("mobile") ? 720 : 1440,
        `${name}: approved 60fps delivery width is exact`,
      );
      assert.equal(
        expected.height,
        name.includes("mobile") ? 480 : 1440,
        `${name}: approved 60fps delivery height is exact`,
      );
    }
    assert.equal(
      expected.fullDecodePassed,
      true,
      `${name}: encoder decoded the entire clip`,
    );
    assert.equal(
      expected.faststart,
      true,
      `${name}: MP4 metadata arrives before frames`,
    );
    assert.equal(
      expected.audio,
      false,
      `${name}: decorative clip carries no audio stream`,
    );
    assert.ok(
      expected.bytes <=
        (name.includes("mobile")
          ? deliveryProfile.mobileMaxBytes
          : deliveryProfile.desktopMaxBytes),
      `${name}: ${deliveryProfile.name} download budget remains enforced`,
    );
  }
}
if (process.env.LOGIN_MOTION_METADATA_ONLY === "1") {
  assert.ok(
    encoding,
    "metadata-only verification requires encoding-report.json",
  );
  console.log(
    JSON.stringify(
      {
        passed: true,
        fixture: "Artifact receipt validation only; no browser or GPU",
        encodingReportPath,
        deliveryProfile,
        assetIntegrity,
      },
      null,
      2,
    ),
  );
  process.exit(0);
}
await mkdir(output, { recursive: true });
const profile = await mkdtemp(resolve(output, "chrome-"));
const selectedCases = new Set(
  (process.env.LOGIN_MOTION_CASES || "").split(",").filter(Boolean),
);
const pause = (milliseconds) =>
  new Promise((done) => setTimeout(done, milliseconds));
const report = {
  fixture:
    "Real local Vite login, real generated MP4 decoding, synthetic unauthenticated API responses; no account or DB access",
  url: base.href,
  startedAt: new Date().toISOString(),
  browser: findBrowserExecutable(),
  encodingReportPath,
  encoding,
  deliveryProfile,
  assetIntegrity,
  cases: [],
  playbackMeasurements: [],
  exceptions: [],
  blockedExternalRequests: [],
  limitations: [],
};
const browser = spawn(
  report.browser,
  [
    "--headless=new",
    "--no-first-run",
    "--disable-background-networking",
    "--disable-extensions",
    "--disable-sync",
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "about:blank",
  ],
  { windowsHide: true, stdio: "ignore" },
);

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.pending = new Map();
    this.listeners = new Map();
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(String(data));
      if (!message.id) {
        this.listeners.get(message.method)?.(message.params);
        return;
      }
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    });
  }
  send(method, params = {}) {
    const id = ++this.sequence;
    return new Promise((resolveRequest, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 20000);
      this.pending.set(id, { resolve: resolveRequest, reject, timer });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }
  on(method, listener) {
    this.listeners.set(method, listener);
  }
  async evaluate(fn, ...args) {
    const result = await this.send("Runtime.evaluate", {
      expression: `(${fn.toString()})(...${JSON.stringify(args)})`,
      returnByValue: true,
      awaitPromise: true,
    });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
    return result.result.value;
  }
}

let cdp;
let startupScript;
let navigation = 0;
let invalidVideo = false;
let delayPowerModule = false;
let requestRecords = new Map();
let currentCase;

async function waitFor(fn, message, milliseconds = 25000) {
  const deadline = Date.now() + milliseconds;
  do {
    if (await cdp.evaluate(fn)) return;
    await pause(100);
  } while (Date.now() < deadline);
  throw new Error(`Timeout: ${message}`);
}

async function navigate({
  width = 1440,
  height = 900,
  reduced = false,
  saveData = false,
  lite = false,
  full = false,
  mac = false,
  mobile = width <= 820,
  dpr = mobile ? 2 : 1,
  cpu = 1,
  videoError = false,
  powerModuleDelay = false,
} = {}) {
  // No persistent auth/browser state is shared with the human user's tabs.
  await cdp.send("Page.navigate", { url: "about:blank" });
  await pause(50);
  if (startupScript)
    await cdp.send("Page.removeScriptToEvaluateOnNewDocument", {
      identifier: startupScript,
    });
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: dpr,
    mobile,
  });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: mobile });
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [
      {
        name: "prefers-reduced-motion",
        value: reduced ? "reduce" : "no-preference",
      },
    ],
  });
  const source = `(() => {
    try {
      localStorage.clear();
      if (${lite}) localStorage.setItem("ros-power", "lite");
      else if (${full}) localStorage.setItem("ros-power", "full");
    } catch {}
    if (${mac}) {
      Object.defineProperty(navigator, "platform", { configurable: true, value: "MacIntel" });
      Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, value: 0 });
      Object.defineProperty(navigator, "userAgentData", { configurable: true, value: {
        platform: "macOS", mobile: false,
        getHighEntropyValues: async () => ({ platform: "macOS", architecture: "x86" }),
      } });
    }
    if (${saveData}) {
      if (navigator.connection) Object.defineProperty(navigator.connection, "saveData", { configurable: true, get: () => true });
      else Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true, addEventListener() {}, removeEventListener() {} } });
    }
    window.__motionVisibility = [];
    document.addEventListener("visibilitychange", () => {
      setTimeout(() => window.__motionVisibility.push({ hidden: document.hidden, paused: document.querySelector(".login-motion-video")?.paused }), 0);
    });
  })();`;
  startupScript = (
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source })
  ).identifier;
  requestRecords = new Map();
  invalidVideo = videoError;
  delayPowerModule = powerModuleDelay;
  const target = new URL(base);
  target.searchParams.set("_motion_qa", String(++navigation));
  await cdp.send("Page.navigate", { url: target.href });
  await waitFor(
    () =>
      Boolean(
        document.querySelector(
          'section.login-visual[data-auth-visual="cinematic-test"]',
        ),
      ),
    "motion login mounted",
  );
  await waitFor(() => {
    const poster = document.querySelector(".login-motion-poster");
    return poster?.complete && poster.naturalWidth > 0;
  }, "motion poster decoded");
  await cdp.evaluate(async () => {
    await document.fonts.ready;
  });
  await cdp.send("Emulation.resetPageScaleFactor");
  await pause(300);
}

function mediaRequests() {
  return [...requestRecords.values()]
    .filter((request) => /\.mp4(?:\?|$)/i.test(request.url))
    .map((request) => ({
      ...request,
      receivedBytes: Math.max(
        request.receivedBytes || 0,
        request.completedBytes || 0,
      ),
    }));
}

async function inspect() {
  return cdp.evaluate(() => {
    const video = document.querySelector(".login-motion-video");
    const poster = document.querySelector(".login-motion-poster");
    const control = document.querySelector(".login-motion-control");
    const scene = document.querySelector(".login-motion-scene");
    const shell = document.querySelector(".login-shell");
    const visual = document.querySelector(".login-visual");
    const rect = control?.getBoundingClientRect();
    const quality = video?.getVideoPlaybackQuality?.();
    const grade = scene && getComputedStyle(scene, "::after");
    const geometry = (element) => {
      if (!element) return null;
      const bounds = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
        fit: style.objectFit,
        position: style.objectPosition,
      };
    };
    return {
      viewport: {
        width: visualViewport?.width ?? innerWidth,
        height: visualViewport?.height ?? innerHeight,
        layoutWidth: innerWidth,
        layoutHeight: innerHeight,
        dpr: devicePixelRatio,
      },
      rootWidth: document.documentElement.clientWidth,
      rootScrollWidth: document.documentElement.scrollWidth,
      shellScrollWidth: shell?.scrollWidth,
      shellScrollHeight: shell?.scrollHeight,
      frameRight: document
        .querySelector(".login-frame")
        ?.getBoundingClientRect().right,
      visualWidth: visual?.getBoundingClientRect().width,
      visualDisplay: visual && getComputedStyle(visual).display,
      cinematicStyle: {
        marker: visual?.dataset.authVisual,
        color: visual && getComputedStyle(visual).color,
        brandColor:
          document.querySelector(".login-brand") &&
          getComputedStyle(document.querySelector(".login-brand")).color,
        titleColor:
          document.querySelector(".login-visual-copy h2") &&
          getComputedStyle(document.querySelector(".login-visual-copy h2"))
            .color,
        emphasisColor:
          document.querySelector(".login-visual-copy em") &&
          getComputedStyle(document.querySelector(".login-visual-copy em"))
            .color,
        panelBackground:
          document.querySelector(".login-access") &&
          getComputedStyle(document.querySelector(".login-access"))
            .backgroundColor,
        panelColor:
          document.querySelector(".login-access") &&
          getComputedStyle(document.querySelector(".login-access")).color,
        grade: grade && {
          content: grade.content,
          background: grade.backgroundImage,
          pointerEvents: grade.pointerEvents,
          position: grade.position,
        },
      },
      sceneHasFrame: scene?.dataset.hasFrame,
      sceneGeometry: geometry(scene),
      poster: {
        source: poster?.currentSrc,
        width: poster?.naturalWidth,
        height: poster?.naturalHeight,
        complete: poster?.complete,
        opacity: poster && getComputedStyle(poster).opacity,
        geometry: geometry(poster),
      },
      video: video
        ? {
            src: video.getAttribute("src"),
            currentSrc: video.currentSrc,
            width: video.videoWidth,
            height: video.videoHeight,
            readyState: video.readyState,
            duration: video.duration,
            currentTime: video.currentTime,
            muted: video.muted,
            playsInline: video.playsInline,
            loop: video.loop,
            controls: video.controls,
            autoplay: video.autoplay,
            preload: video.preload,
            paused: video.paused,
            geometry: geometry(video),
            error: video.error && {
              code: video.error.code,
              message: video.error.message,
            },
            quality: quality && {
              total: quality.totalVideoFrames,
              dropped: quality.droppedVideoFrames,
              corrupted: quality.corruptedVideoFrames,
            },
          }
        : null,
      control: control
        ? {
            text: control.textContent,
            label: control.getAttribute("aria-label"),
            width: rect.width,
            height: rect.height,
            focused: control === document.activeElement,
            pressed: control.getAttribute("aria-pressed"),
            display: getComputedStyle(control).display,
            color: getComputedStyle(control).color,
            background: getComputedStyle(control).backgroundColor,
          }
        : null,
      rootPower: document.documentElement.dataset.rosPower,
      reduced: matchMedia("(prefers-reduced-motion: reduce)").matches,
      saveData: navigator.connection?.saveData,
      hidden: document.hidden,
      keyboard: shell?.dataset.authKeyboard,
      loginPresent: Boolean(
        document.querySelector("#login-email") &&
        document.querySelector("#login-password") &&
        document.querySelector(".login-submit"),
      ),
    };
  });
}

async function screenshot(name) {
  const result = await cdp.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
  });
  await writeFile(
    resolve(output, `${name}.png`),
    Buffer.from(result.data, "base64"),
  );
}

function verifyLayout(state, name) {
  assert.ok(state.loginPresent, `${name}: login controls remain available`);
  assert.ok(
    state.rootScrollWidth <= state.viewport.layoutWidth + 1,
    `${name}: root has no horizontal overflow`,
  );
  assert.ok(
    state.shellScrollWidth <= state.viewport.width + 1,
    `${name}: auth shell has no horizontal overflow`,
  );
  assert.ok(
    Math.abs(state.frameRight - state.viewport.width) <= 1,
    `${name}: visual/form frame fills actual viewport`,
  );
}

function verifySceneGeometry(state, name) {
  assert.equal(
    state.poster.width,
    state.video.width,
    `${name}: poster and video have matching intrinsic width`,
  );
  assert.equal(
    state.poster.height,
    state.video.height,
    `${name}: poster and video have matching intrinsic height`,
  );
  for (const key of ["x", "y", "width", "height"]) {
    assert.ok(
      Math.abs(state.poster.geometry[key] - state.video.geometry[key]) <= 1,
      `${name}: poster/video ${key} cannot shift the hero`,
    );
  }
  assert.equal(
    state.poster.geometry.fit,
    state.video.geometry.fit,
    `${name}: poster/video share the same scaling rule`,
  );
  assert.equal(
    state.poster.geometry.position,
    state.video.geometry.position,
    `${name}: poster/video share the same crop anchor`,
  );
}

function verifyEncodedMedia(state, requests, mobile, name) {
  const clipName = mobile ? "login-motion-mobile.mp4" : "login-motion.mp4";
  const expected = encodedOutputs.get(clipName);
  const posterName = mobile ? mobilePosterName : "login-motion-poster.webp";
  if (expected) {
    assert.equal(
      state.video.width,
      expected.width,
      `${name}: actual decoder width matches the encoding receipt`,
    );
    assert.equal(
      state.video.height,
      expected.height,
      `${name}: actual decoder height matches the encoding receipt`,
    );
    assert.ok(
      Math.abs(state.video.duration - expected.durationSeconds) <=
        1 / expected.fps,
      `${name}: decoded duration matches the rendered timeline`,
    );
    verifyAssetUrl(state.poster.source, posterName, `${name}: selected poster`);
    verifyAssetUrl(state.video.src, clipName, `${name}: assigned video`);
    verifyAssetUrl(state.video.currentSrc, clipName, `${name}: decoded video`);
    for (const request of requests) {
      verifyAssetUrl(request.url, clipName, `${name}: real media request`);
      if (request.range === "bytes=0-" && request.contentLength) {
        assert.equal(
          Number(request.contentLength),
          expected.bytes,
          `${name}: real range response contains the expected clip bytes`,
        );
      }
    }
  }
  if (mobile) {
    assert.ok(
      state.video.width <= 720,
      `${name}: Retina mobile stays within its dedicated 720px decode budget`,
    );
    assert.equal(
      state.video.width / state.video.height,
      1.5,
      `${name}: mobile composition remains exactly 3:2`,
    );
    assert.ok(
      /login-motion-poster-\d+w\.webp$/.test(
        new URL(state.poster.source, base).pathname,
      ),
      `${name}: mobile selects its dedicated matching poster`,
    );
  } else {
    assert.ok(
      deliveryProfile.desktopWidth
        ? state.video.width === deliveryProfile.desktopWidth
        : state.video.width >= 960 &&
            state.video.width <= deliveryProfile.desktopMaxWidth,
      `${name}: desktop keeps its intended detailed render within the decode budget`,
    );
    assert.equal(
      state.video.width,
      state.video.height,
      `${name}: desktop composition remains square`,
    );
  }
  verifySceneGeometry(state, name);
}

async function measureNativePlayback(name, constrained = false) {
  assert.ok(
    encoding?.fps,
    `${name}: encoding receipt is required to verify actual delivery cadence`,
  );
  // Exclude startup and the first compositor frames. Count native delivery over
  // a stable window, rather than treating the file's declared fps as playback.
  await pause(1000);
  const raw = await cdp.evaluate(async (sampleMs) => {
    const video = document.querySelector(".login-motion-video");
    if (!video?.getVideoPlaybackQuality || !video.requestVideoFrameCallback)
      throw new Error("native frame delivery instrumentation is unavailable");
    const frames = [];
    let callback;
    const onFrame = (_, metadata) => {
      frames.push({
        mediaTime: metadata.mediaTime,
        presentedFrames: metadata.presentedFrames,
        expectedDisplayTime: metadata.expectedDisplayTime,
        processingDuration: metadata.processingDuration,
        width: metadata.width,
        height: metadata.height,
      });
      callback = video.requestVideoFrameCallback(onFrame);
    };
    const before = video.getVideoPlaybackQuality();
    const startTime = video.currentTime;
    const startWall = performance.now();
    callback = video.requestVideoFrameCallback(onFrame);
    await new Promise((done) => setTimeout(done, sampleMs));
    video.cancelVideoFrameCallback(callback);
    const after = video.getVideoPlaybackQuality();
    let mediaAdvance = video.currentTime - startTime;
    if (mediaAdvance < 0) mediaAdvance += video.duration;
    return {
      wallSeconds: (performance.now() - startWall) / 1000,
      mediaAdvance,
      paused: video.paused,
      total: after.totalVideoFrames - before.totalVideoFrames,
      dropped: after.droppedVideoFrames - before.droppedVideoFrames,
      corrupted: after.corruptedVideoFrames - before.corruptedVideoFrames,
      cumulativeCorrupted: after.corruptedVideoFrames,
      frames,
    };
  }, 2500);
  // The emulated Mac uses this Windows Chromium compositor, so its ordinary
  // limit is identical. CPU 4x is an artificial stress profile, explicitly
  // distinguished from the ordinary 5% ceiling and physical device evidence.
  const maxDroppedFraction = constrained ? 0.15 : 0.05;
  const expectedFps = encoding.fps;
  const droppedFraction = raw.total > 0 ? raw.dropped / raw.total : 1;
  const deliveredFps = (raw.total - raw.dropped) / raw.wallSeconds;
  const first = raw.frames[0];
  const last = raw.frames.at(-1);
  const compositorFps =
    first && last && last.expectedDisplayTime > first.expectedDisplayTime
      ? ((last.presentedFrames - first.presentedFrames) * 1000) /
        (last.expectedDisplayTime - first.expectedDisplayTime)
      : 0;
  const measurement = {
    name,
    fixture: constrained
      ? "Windows Chromium DPR2 / CPU4x artificial stress"
      : "Windows Chromium ordinary playback; Mac hints do not emulate Mac hardware",
    expectedFps,
    maxDroppedFraction,
    droppedFraction,
    deliveredFps,
    compositorFps,
    ...raw,
  };
  report.playbackMeasurements.push(measurement);
  const summary = JSON.stringify({
    expectedFps,
    total: raw.total,
    dropped: raw.dropped,
    corrupted: raw.corrupted,
    deliveredFps,
    compositorFps,
    droppedFraction,
  });
  assert.ok(
    !raw.paused && raw.mediaAdvance > 2,
    `${name}: native playback remains active during the stable sample: ${summary}`,
  );
  assert.ok(
    raw.total >= expectedFps,
    `${name}: stable sample contains at least one second of native frames: ${summary}`,
  );
  assert.equal(
    raw.cumulativeCorrupted,
    0,
    `${name}: no corrupted frames at any point: ${summary}`,
  );
  assert.ok(
    droppedFraction <= maxDroppedFraction,
    `${name}: steady native dropped-frame ratio is within ${maxDroppedFraction * 100}%: ${summary}`,
  );
  const minimumFps =
    expectedFps * (1 - maxDroppedFraction) - 2 / raw.wallSeconds;
  assert.ok(
    deliveredFps >= minimumFps,
    `${name}: real frame delivery sustains the receipt cadence within its drop allowance: ${summary}`,
  );
  assert.ok(
    compositorFps >= minimumFps,
    `${name}: native compositor presents the receipt cadence, beyond declared metadata: ${summary}`,
  );
  assert.ok(
    raw.frames.length >= 3,
    `${name}: repeated native frame callbacks were observed`,
  );
  const sourceName = name.startsWith("mobile-")
    ? "login-motion-mobile.mp4"
    : "login-motion.mp4";
  const expected = encodedOutputs.get(sourceName);
  for (let index = 0; index < raw.frames.length; index++) {
    const frame = raw.frames[index];
    assert.equal(
      frame.width,
      expected.width,
      `${name}: presented frame uses the receipt width`,
    );
    assert.equal(
      frame.height,
      expected.height,
      `${name}: presented frame uses the receipt height`,
    );
    if (index === 0) continue;
    let step = frame.mediaTime - raw.frames[index - 1].mediaTime;
    if (step < 0) step += encoding.durationSeconds;
    const frameUnits = step * expectedFps;
    assert.ok(
      frameUnits > 0 && Math.abs(frameUnits - Math.round(frameUnits)) < 0.02,
      `${name}: native media timestamps lie on the rendered frame grid`,
    );
  }
  console.log(`PLAYBACK ${name} ${summary}`);
  return measurement;
}

async function sampleVideoFrame(time, name) {
  const frameTolerance = 0.5 / (encoding?.fps || 30) + 0.0001;
  const sampledPixels = await cdp.evaluate(
    async (target, frameTolerance) => {
      const video = document.querySelector(".login-motion-video");
      video.pause();
      let frameMetadata;
      if (Math.abs(video.currentTime - target) > 0.0001 || video.seeking) {
        const presented =
          typeof video.requestVideoFrameCallback === "function"
            ? new Promise((done, reject) => {
                let callback;
                const timer = setTimeout(() => {
                  video.cancelVideoFrameCallback(callback);
                  reject(new Error("native requested frame was not presented"));
                }, 5000);
                const onFrame = (_, metadata) => {
                  if (Math.abs(metadata.mediaTime - target) <= frameTolerance) {
                    clearTimeout(timer);
                    frameMetadata = {
                      mediaTime: metadata.mediaTime,
                      presentedFrames: metadata.presentedFrames,
                      width: metadata.width,
                      height: metadata.height,
                    };
                    done();
                  } else callback = video.requestVideoFrameCallback(onFrame);
                };
                callback = video.requestVideoFrameCallback(onFrame);
              })
            : Promise.resolve();
        const seeked = new Promise((done, reject) => {
          const timer = setTimeout(() => {
            video.removeEventListener("seeked", completed);
            reject(new Error("native video seek timed out"));
          }, 5000);
          function completed() {
            clearTimeout(timer);
            done();
          }
          video.addEventListener("seeked", completed, { once: true });
          video.currentTime = target;
        });
        await Promise.all([presented, seeked]);
      }
      await new Promise((done) =>
        requestAnimationFrame(() => requestAnimationFrame(done)),
      );
      const canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = 256;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(video, 0, 0, 256, 256);
      const frame = Array.from(context.getImageData(0, 0, 256, 256).data);
      context.drawImage(
        document.querySelector(".login-motion-poster"),
        0,
        0,
        256,
        256,
      );
      let nativePosterChannelDelta;
      if (target === 0) {
        // Canvas video and bitmap downscaling may use different mipmap filters.
        // Compare native pixels 1:1 for color; small samples only detect motion.
        const nativeCanvas = document.createElement("canvas");
        nativeCanvas.width = video.videoWidth;
        nativeCanvas.height = video.videoHeight;
        const nativeContext = nativeCanvas.getContext("2d", {
          willReadFrequently: true,
        });
        nativeContext.drawImage(video, 0, 0);
        const nativeFrame = nativeContext.getImageData(
          0,
          0,
          nativeCanvas.width,
          nativeCanvas.height,
        ).data;
        nativeContext.drawImage(
          document.querySelector(".login-motion-poster"),
          0,
          0,
        );
        const nativePoster = nativeContext.getImageData(
          0,
          0,
          nativeCanvas.width,
          nativeCanvas.height,
        ).data;
        let difference = 0;
        for (let index = 0; index < nativeFrame.length; index += 4) {
          difference +=
            Math.abs(nativeFrame[index] - nativePoster[index]) +
            Math.abs(nativeFrame[index + 1] - nativePoster[index + 1]) +
            Math.abs(nativeFrame[index + 2] - nativePoster[index + 2]);
        }
        nativePosterChannelDelta =
          difference / (nativeCanvas.width * nativeCanvas.height * 3);
      }
      return {
        frame,
        poster: Array.from(context.getImageData(0, 0, 256, 256).data),
        frameMetadata,
        nativePosterChannelDelta,
      };
    },
    time,
    frameTolerance,
  );
  const state = await inspect();
  assert.ok(
    Math.abs(state.video.currentTime - time) < 0.1,
    `${name}: screenshot samples the requested decoded frame`,
  );
  assert.equal(
    state.sceneHasFrame,
    "true",
    `${name}: decoded frame is displayed instead of the poster`,
  );
  verifyLayout(state, name);
  verifySceneGeometry(state, name);
  await screenshot(name);
  return {
    pixels: sampledPixels.frame,
    posterPixels: sampledPixels.poster,
    frameMetadata: sampledPixels.frameMetadata,
    nativePosterChannelDelta: sampledPixels.nativePosterChannelDelta,
    state,
  };
}

function meanPixelDelta(first, second) {
  let delta = 0;
  let channels = 0;
  for (let index = 0; index < first.length; index += 1) {
    if (index % 4 === 3) continue;
    delta += Math.abs(first[index] - second[index]);
    channels += 1;
  }
  return delta / channels;
}

function visibleVideoBounds(state) {
  if (state.video.geometry.fit === "contain") return [0, 0, 1, 1];
  assert.equal(
    state.video.geometry.fit,
    "cover",
    "motion uses a supported stable scaling rule",
  );
  const { width, height, position } = state.video.geometry;
  const scale = Math.max(
    width / state.video.width,
    height / state.video.height,
  );
  const drawnWidth = state.video.width * scale;
  const drawnHeight = state.video.height * scale;
  const anchors = position
    .split(/\s+/)
    .map((part) => Number.parseFloat(part) / 100);
  assert.ok(
    anchors.length === 2 && anchors.every(Number.isFinite),
    "video crop anchor is measurable",
  );
  const left = Math.max(0, drawnWidth - width) * anchors[0];
  const top = Math.max(0, drawnHeight - height) * anchors[1];
  return [
    left / drawnWidth,
    top / drawnHeight,
    (left + width) / drawnWidth,
    (top + height) / drawnHeight,
  ];
}

function verifySceneFill(state, name) {
  assert.equal(
    state.video.geometry.fit,
    "cover",
    `${name}: cinematic kitchen fills its visible panel without letterboxing`,
  );
  const { width, height } = state.video.geometry;
  const scale = Math.max(
    width / state.video.width,
    height / state.video.height,
  );
  const drawnWidth = state.video.width * scale;
  const drawnHeight = state.video.height * scale;
  assert.ok(
    drawnWidth >= width - 1 && drawnHeight >= height - 1,
    `${name}: decoded artwork covers the complete hero bounds`,
  );
  const visible = visibleVideoBounds(state);
  const mobile = state.video.src?.includes("login-motion-mobile.mp4");
  const subjects = ["plate", "pot"].map((subject) => {
    const original = compositionRois?.[subject];
    assert.ok(original, `${name}: receipt projects the ${subject} composition`);
    const mapped = mapRegionToClip(original, mobile);
    const center = [(mapped[0] + mapped[2]) / 2, (mapped[1] + mapped[3]) / 2];
    assert.ok(
      center[0] >= visible[0] &&
        center[0] <= visible[2] &&
        center[1] >= visible[1] &&
        center[1] <= visible[3],
      `${name}: responsive crop retains the ${subject} composition center`,
    );
    const width = Math.max(
      0,
      Math.min(mapped[2], visible[2]) - Math.max(mapped[0], visible[0]),
    );
    const height = Math.max(
      0,
      Math.min(mapped[3], visible[3]) - Math.max(mapped[1], visible[1]),
    );
    return {
      name: subject,
      original,
      mapped,
      center,
      projectedEnvelopeVisibleFraction:
        (width * height) / ((mapped[2] - mapped[0]) * (mapped[3] - mapped[1])),
    };
  });
  return {
    drawnWidth,
    drawnHeight,
    visibleVideoBounds: visible,
    letterboxArea: 0,
    subjects,
  };
}

function mapRegionToClip(original, mobile) {
  const mapped = [...original];
  if (mobile) {
    const sourceHeight = encoding.sourceResolution?.[1];
    const crop = encoding.mobileCrop;
    assert.ok(
      sourceHeight > 0 && crop?.height > 0 && Number.isFinite(crop.y),
      "mobile receipt supplies its exact source crop",
    );
    mapped[1] = (mapped[1] * sourceHeight - crop.y) / crop.height;
    mapped[3] = (mapped[3] * sourceHeight - crop.y) / crop.height;
  }
  return mapped;
}

function measureAmbientMotion(first, second, state, mobile) {
  assert.ok(
    motionRois && Object.keys(motionRois).length > 0,
    "cinematic receipt supplies projected ambient-motion regions",
  );
  const visible = visibleVideoBounds(state);
  const sampleSize = Math.round(Math.sqrt(first.length / 4));
  const regions = [];
  for (const [name, original] of Object.entries(motionRois)) {
    const mapped = mapRegionToClip(original, mobile);
    const bounds = [
      Math.max(0, visible[0], mapped[0]),
      Math.max(0, visible[1], mapped[1]),
      Math.min(1, visible[2], mapped[2]),
      Math.min(1, visible[3], mapped[3]),
    ];
    if (bounds[2] <= bounds[0] || bounds[3] <= bounds[1]) {
      regions.push({ name, visible: false, original, mapped });
      continue;
    }
    let difference = 0;
    let pixels = 0;
    for (
      let y = Math.floor(bounds[1] * sampleSize);
      y < Math.ceil(bounds[3] * sampleSize);
      y += 1
    ) {
      for (
        let x = Math.floor(bounds[0] * sampleSize);
        x < Math.ceil(bounds[2] * sampleSize);
        x += 1
      ) {
        const index = (y * sampleSize + x) * 4;
        difference +=
          Math.abs(first[index] - second[index]) +
          Math.abs(first[index + 1] - second[index + 1]) +
          Math.abs(first[index + 2] - second[index + 2]);
        pixels += 1;
      }
    }
    regions.push({
      name,
      visible: true,
      original,
      mapped,
      bounds,
      sampledPixels: pixels,
      meanChannelDelta: difference / (pixels * 3),
    });
  }
  assert.ok(
    regions.some((region) => region.visible && region.sampledPixels >= 16),
    "the rendered hero shows an ambient-motion region after responsive cropping",
  );
  // The requested scene deliberately keeps almost all pixels still. Use the
  // same 0.3 RGB change threshold inside producer-declared visible regions,
  // rather than requiring the camera or the whole kitchen to move.
  assert.ok(
    regions.some(
      (region) =>
        region.visible &&
        region.sampledPixels >= 16 &&
        region.meanChannelDelta > 0.3,
    ),
    `visible ambient motion exceeds the unchanged local threshold: ${JSON.stringify(regions)}`,
  );
  return { visibleVideoBounds: visible, regions };
}

function parseCssColor(color) {
  const channels = color.match(/[\d.]+/g)?.map(Number);
  assert.ok(channels?.length >= 3, `computed color can be measured: ${color}`);
  return channels;
}

function contrastRatio(first, second) {
  const luminance = (rgb) =>
    rgb
      .slice(0, 3)
      .map((value) => {
        const channel = value / 255;
        return channel <= 0.04045
          ? channel / 12.92
          : ((channel + 0.055) / 1.055) ** 2.4;
      })
      .reduce(
        (sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index],
        0,
      );
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function verifyCinematicStyling(state, name) {
  assert.equal(
    state.cinematicStyle.marker,
    "cinematic-test",
    `${name}: final cinematic stylesheet marker is active`,
  );
  assert.ok(
    state.cinematicStyle.grade?.background.includes("linear-gradient") &&
      state.cinematicStyle.grade.content !== "none",
    `${name}: actual computed cinematic grading overlays the clip`,
  );
  assert.equal(
    state.cinematicStyle.grade.pointerEvents,
    "none",
    `${name}: decorative grading never intercepts inputs`,
  );
  assert.equal(
    state.cinematicStyle.brandColor,
    "rgb(248, 245, 239)",
    `${name}: branding uses the readable light cinematic palette`,
  );
  assert.equal(
    state.cinematicStyle.titleColor,
    "rgb(248, 245, 239)",
    `${name}: hero copy uses the readable light cinematic palette`,
  );
  const panelContrast = contrastRatio(
    parseCssColor(state.cinematicStyle.panelColor),
    parseCssColor(state.cinematicStyle.panelBackground),
  );
  assert.ok(
    panelContrast >= 4.5,
    `${name}: login text retains readable contrast beside the dark artwork`,
  );
  const controlBackground = parseCssColor(state.control.background);
  const alpha = controlBackground[3] ?? 1;
  const brightestBackground = controlBackground
    .slice(0, 3)
    .map((value) => value * alpha + 255 * (1 - alpha));
  const controlContrast = contrastRatio(
    parseCssColor(state.control.color),
    brightestBackground,
  );
  assert.ok(
    controlContrast >= 4.5,
    `${name}: pause icon remains readable even over a white video highlight`,
  );
  return { panelContrast, minimumControlContrast: controlContrast };
}

async function playing() {
  await waitFor(() => {
    const video = document.querySelector(".login-motion-video");
    return Boolean(
      video &&
      !video.paused &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      document.querySelector(".login-motion-scene")?.dataset.hasFrame ===
        "true" &&
      document.querySelector(".login-motion-control .lucide-pause"),
    );
  }, "native MP4 decoded and playing");
}

async function verifyStatic(reason) {
  await pause(2200);
  const state = await inspect();
  assert.equal(
    mediaRequests().length,
    0,
    `${reason}: no MP4 request while motion is disallowed`,
  );
  assert.ok(
    !state.video?.src && !state.video?.currentSrc,
    `${reason}: no video source`,
  );
  assert.ok(
    state.poster.complete && state.poster.width > 0,
    `${reason}: real decoded poster`,
  );
  verifyAssetUrl(
    state.poster.source,
    state.viewport.layoutWidth <= 820
      ? mobilePosterName
      : "login-motion-poster.webp",
    `${reason}: static poster`,
  );
  assert.ok(
    !state.control || state.control.display === "none",
    `${reason}: no unusable playback control`,
  );
  verifyLayout(state, reason);
  return state;
}

async function runCase(name, task) {
  if (selectedCases.size && !selectedCases.has(name)) return;
  currentCase = name;
  const started = Date.now();
  try {
    const details = await task();
    await screenshot(name);
    report.cases.push({
      name,
      passed: true,
      elapsedMs: Date.now() - started,
      details,
      mediaRequests: mediaRequests(),
    });
    console.log(`PASS ${name}`);
  } catch (error) {
    const details = await inspect().catch(() => null);
    await screenshot(`${name}-failure`).catch(() => {});
    report.cases.push({
      name,
      passed: false,
      elapsedMs: Date.now() - started,
      failure: error.message,
      details,
      mediaRequests: mediaRequests(),
    });
    console.error(`FAIL ${name}: ${error.message}`);
  }
  await writeFile(
    resolve(output, "browser-report.json"),
    JSON.stringify(report, null, 2),
  );
}

try {
  let port;
  for (let attempt = 0; attempt < 150; attempt += 1) {
    try {
      port = Number(
        (await readFile(resolve(profile, "DevToolsActivePort"), "utf8")).split(
          "\n",
        )[0],
      );
      break;
    } catch {
      await pause(100);
    }
  }
  assert.ok(port, "isolated browser started");
  const targets = await (
    await fetch(`http://127.0.0.1:${port}/json/list`)
  ).json();
  const socket = new WebSocket(
    targets.find((target) => target.type === "page").webSocketDebuggerUrl,
  );
  await new Promise((done, reject) => {
    socket.addEventListener("open", done, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  cdp = new Cdp(socket);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  cdp.on("Runtime.exceptionThrown", (event) =>
    report.exceptions.push({
      case: currentCase,
      text: event.exceptionDetails.text,
      exception: event.exceptionDetails.exception?.description,
    }),
  );
  cdp.on("Network.requestWillBeSent", (event) =>
    requestRecords.set(event.requestId, {
      url: event.request.url,
      type: event.type,
      range: event.request.headers.Range || event.request.headers.range,
    }),
  );
  cdp.on("Network.responseReceived", (event) => {
    const request = requestRecords.get(event.requestId);
    if (request)
      Object.assign(request, {
        status: event.response.status,
        mime: event.response.mimeType,
        contentLength:
          event.response.headers["Content-Length"] ||
          event.response.headers["content-length"],
      });
  });
  cdp.on("Network.dataReceived", (event) => {
    const request = requestRecords.get(event.requestId);
    if (request)
      request.receivedBytes =
        (request.receivedBytes || 0) + event.encodedDataLength;
  });
  cdp.on("Network.loadingFinished", (event) => {
    const request = requestRecords.get(event.requestId);
    if (request) request.completedBytes = event.encodedDataLength;
  });
  cdp.on("Network.loadingFailed", (event) => {
    const request = requestRecords.get(event.requestId);
    if (request) request.failure = event.errorText;
  });
  cdp.on("Fetch.requestPaused", async (event) => {
    try {
      const url = new URL(event.request.url);
      if (url.pathname.startsWith("/api/")) {
        const status =
          event.request.method === "OPTIONS"
            ? 204
            : /\/auth\/(me|refresh)$/.test(url.pathname)
              ? 401
              : 200;
        const body = status === 401 ? { code: "AUTH_SESSION_EXPIRED" } : {};
        await cdp.send("Fetch.fulfillRequest", {
          requestId: event.requestId,
          responseCode: status,
          responseHeaders: [
            { name: "Content-Type", value: "application/json" },
            { name: "Access-Control-Allow-Origin", value: base.origin },
            { name: "Access-Control-Allow-Credentials", value: "true" },
            { name: "Access-Control-Allow-Methods", value: "GET,POST,OPTIONS" },
            {
              name: "Access-Control-Allow-Headers",
              value: "Content-Type,X-CSRF-Token,Authorization",
            },
          ],
          body:
            status === 204
              ? ""
              : Buffer.from(JSON.stringify(body)).toString("base64"),
        });
      } else if (invalidVideo && /\.mp4$/i.test(url.pathname)) {
        await cdp.send("Fetch.fulfillRequest", {
          requestId: event.requestId,
          responseCode: 200,
          responseHeaders: [{ name: "Content-Type", value: "video/mp4" }],
          body: Buffer.from(
            "Intentional invalid media fixture: not an MP4 bitstream.",
          ).toString("base64"),
        });
      } else if (!["localhost", "127.0.0.1"].includes(url.hostname)) {
        report.blockedExternalRequests.push({
          case: currentCase,
          url: url.origin + url.pathname,
        });
        await cdp.send("Fetch.failRequest", {
          requestId: event.requestId,
          errorReason: "BlockedByClient",
        });
      } else {
        // A stored Lite preference must win before an asynchronously imported
        // power-mode module arrives. This delays the actual Vite module response.
        if (
          delayPowerModule &&
          /\/lib\/power-mode\.js(?:\?|$)/.test(event.request.url)
        )
          await pause(1800);
        await cdp.send("Fetch.continueRequest", { requestId: event.requestId });
      }
    } catch (error) {
      report.exceptions.push({
        case: currentCase,
        text: `Fetch handler: ${error.message}`,
      });
    }
  });
  await cdp.send("Fetch.enable", {
    patterns: [{ urlPattern: "http*://*/*", requestStage: "Request" }],
  });

  for (const [name, width, height] of [
    ["desktop-1920", 1920, 920],
    ["compact-desktop-821", 821, 900],
    ["compact-desktop-1024", 1024, 768],
    ["mobile-390", 390, 844],
    ["mobile-320", 320, 568],
    ["mobile-landscape-812", 812, 375],
  ])
    await runCase(name, async () => {
      await navigate({ width, height });
      if (name === "mobile-landscape-812") {
        await pause(1000);
        const state = await inspect();
        verifyLayout(state, name);
        assert.equal(
          state.visualDisplay,
          "none",
          "short landscape preserves the form by hiding decoration",
        );
        assert.equal(
          mediaRequests().length,
          0,
          "hidden landscape scene downloads no MP4",
        );
        assert.ok(
          state.video.paused &&
            !state.video.src &&
            state.video.readyState === 0,
          "hidden scene has no active decoder",
        );
        return state;
      }
      await playing();
      const state = await inspect();
      verifyLayout(state, name);
      assert.ok(
        state.video.muted && state.video.playsInline && state.video.loop,
        "video is muted, inline and looped",
      );
      assert.equal(
        state.video.controls,
        false,
        "native controls do not obscure the scene",
      );
      assert.equal(
        state.video.preload,
        "none",
        "poster and form load before deferred video source",
      );
      assert.ok(
        state.control &&
          state.control.width >= 44 &&
          state.control.height >= 44,
        "pause control has a 44px touch target",
      );
      assert.ok(
        state.control.label?.trim() && !/^auth\./.test(state.control.label),
        "pause control has a translated accessible name",
      );
      assert.ok(
        state.video.duration >= 4 && state.video.duration <= 12,
        "short motion loop is decoded",
      );
      assert.ok(
        state.poster.width > 0 && state.poster.complete,
        "poster stays decoded for fallback",
      );
      const startTime = state.video.currentTime;
      const nativePlayback = await measureNativePlayback(name);
      const later = await inspect();
      assert.ok(
        later.video.currentTime !== startTime,
        "native playback time advances",
      );
      const requests = mediaRequests();
      assert.ok(requests.length > 0, "media is genuinely fetched");
      if (width <= 820) {
        assert.ok(
          requests.every((request) =>
            /login-motion-mobile\.mp4/.test(request.url),
          ),
          "mobile fetches only the smaller motion asset",
        );
      } else {
        assert.ok(
          requests.every((request) => /\/login-motion\.mp4/.test(request.url)),
          "desktop uses desktop asset",
        );
      }
      verifyEncodedMedia(state, requests, width <= 820, name);
      const cinematicContrast = verifyCinematicStyling(state, name);
      const sceneFill = verifySceneFill(state, name);
      if (width > 820 && width <= 1100) {
        assert.equal(
          state.video.geometry.position,
          "40% 55%",
          `${name}: compact desktop anchors the plate and pot within the filled scene`,
        );
      }
      if (width <= 820) {
        assert.equal(
          state.video.geometry.position,
          "50% 58%",
          `${name}: mobile retains the crop approved for the plate and pot`,
        );
      }
      return { ...later, cinematicContrast, sceneFill, nativePlayback };
    });

  for (const [name, width, height] of [
    ["desktop-motion-frame-samples", 1920, 920],
    ["mobile-motion-frame-samples", 390, 844],
  ])
    await runCase(name, async () => {
      await navigate({ width, height });
      await playing();
      const initial = await inspect();
      verifyEncodedMedia(initial, mediaRequests(), width <= 820, name);
      const firstFrame = await sampleVideoFrame(0, `${name}-poster-match`);
      const downsampledPosterChannelDelta = meanPixelDelta(
        firstFrame.pixels,
        firstFrame.posterPixels,
      );
      const posterChannelDelta = firstFrame.nativePosterChannelDelta;
      const signedChannelDelta = [0, 1, 2].map((channel) => {
        let sum = 0;
        for (let index = channel; index < firstFrame.pixels.length; index += 4)
          sum += firstFrame.pixels[index] - firstFrame.posterPixels[index];
        return sum / (firstFrame.pixels.length / 4);
      });
      console.log(
        `FRAME ${name} ${JSON.stringify({ posterChannelDelta, downsampledPosterChannelDelta, signedChannelDelta, firstFrameMetadata: firstFrame.frameMetadata, videoCornerRGB: firstFrame.pixels.slice(0, 3), posterCornerRGB: firstFrame.posterPixels.slice(0, 3) })}`,
      );
      const sampled = [];
      for (const time of [2, 5]) {
        assert.ok(
          time < initial.video.duration,
          `${name}: requested frame lies inside the real timeline`,
        );
        sampled.push(await sampleVideoFrame(time, `${name}-${time}s`));
      }
      assert.ok(
        posterChannelDelta <= 4,
        `${name}: real decoded first frame and WebP poster match within compression tolerance (mean RGB delta ${posterChannelDelta.toFixed(3)})`,
      );
      const meanChannelDelta = meanPixelDelta(
        sampled[0].pixels,
        sampled[1].pixels,
      );
      const ambientMotion = measureAmbientMotion(
        sampled[0].pixels,
        sampled[1].pixels,
        sampled[0].state,
        width <= 820,
      );
      return {
        fixture:
          "Native decoded frames at 0s, 2s and 5s; native poster match and producer-declared ambient ROI checks after source/responsive crops",
        posterChannelDelta,
        downsampledPosterChannelDelta,
        signedChannelDelta,
        firstFrameMetadata: firstFrame.frameMetadata,
        meanChannelDelta,
        ambientMotion,
        frames: sampled.map(({ state }) => state),
      };
    });

  await runCase("pause-resume-keyboard-control", async () => {
    await navigate();
    await playing();
    await cdp.evaluate(() => document.activeElement?.blur());
    let reached = false;
    for (let attempt = 0; attempt < 18; attempt += 1) {
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Tab",
        code: "Tab",
        windowsVirtualKeyCode: 9,
      });
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Tab",
        code: "Tab",
        windowsVirtualKeyCode: 9,
      });
      reached = await cdp.evaluate(
        () =>
          document.activeElement ===
          document.querySelector(".login-motion-control"),
      );
      if (reached) break;
    }
    assert.ok(reached, "motion control is reachable with actual Tab key");
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      text: "\r",
      unmodifiedText: "\r",
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
    });
    await waitFor(
      () =>
        Boolean(
          document.querySelector(".login-motion-video")?.paused &&
          document.querySelector(".login-motion-control .lucide-play"),
        ),
      "Enter pauses media and updates its control",
    );
    const paused = await inspect();
    await pause(600);
    const still = await inspect();
    assert.ok(
      Math.abs(still.video.currentTime - paused.video.currentTime) < 0.1,
      "paused media does not keep advancing",
    );
    assert.ok(
      still.control.label?.trim() && !/^auth\./.test(still.control.label),
      "play label is translated",
    );
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      text: "\r",
      unmodifiedText: "\r",
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
    });
    await playing();
    const resumed = await inspect();
    assert.notEqual(
      resumed.control.label,
      paused.control.label,
      "pause/play labels reflect current state",
    );
    return { paused, resumed };
  });

  await runCase("native-loop-wrap", async () => {
    await navigate();
    await playing();
    await cdp.evaluate(() => {
      const video = document.querySelector(".login-motion-video");
      video.currentTime = video.duration - 0.25;
    });
    await waitFor(
      () => {
        const video = document.querySelector(".login-motion-video");
        return !video.paused && video.currentTime < 2;
      },
      "native decoded video loops back to its beginning",
      5000,
    );
    const state = await inspect();
    assert.equal(
      state.sceneHasFrame,
      "true",
      "loop wrap does not flash back to the poster",
    );
    return state;
  });

  for (const [name, options] of [
    ["reduced-motion-initial", { reduced: true }],
    ["save-data-initial", { saveData: true }],
    ["lite-mode-initial", { lite: true, powerModuleDelay: true }],
    ["mac-intel-conservative-initial", { mac: true, powerModuleDelay: true }],
  ])
    await runCase(name, async () => {
      await navigate(options);
      return verifyStatic(name);
    });

  await runCase("reduced-motion-runtime", async () => {
    await navigate();
    await playing();
    const before = await inspect();
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await waitFor(
      () => !document.querySelector(".login-motion-video")?.getAttribute("src"),
      "runtime reduced motion releases video source",
    );
    const after = await inspect();
    assert.ok(
      after.video?.paused &&
        after.video.readyState === 0 &&
        after.video.width === 0 &&
        after.sceneHasFrame !== "true",
      "runtime policy releases decoding and returns to poster",
    );
    assert.ok(
      after.poster.complete && after.poster.width > 0,
      "runtime static poster is decoded",
    );
    const requestsAtStop = mediaRequests().length;
    await pause(1000);
    assert.equal(
      mediaRequests().length,
      requestsAtStop,
      "restricted motion does not restart media downloads",
    );
    return { before, after };
  });

  await runCase("lite-mode-runtime", async () => {
    await navigate();
    await playing();
    await cdp.evaluate(() =>
      document.documentElement.setAttribute("data-ros-power", "lite"),
    );
    await waitFor(
      () => !document.querySelector(".login-motion-video")?.getAttribute("src"),
      "runtime lite mode releases video source",
    );
    const state = await inspect();
    assert.ok(
      state.sceneHasFrame !== "true" && state.poster.width > 0,
      "lite mode restores static poster",
    );
    return state;
  });

  await runCase("mac-explicit-full", async () => {
    await navigate({ mac: true, full: true, powerModuleDelay: true });
    await playing();
    const nativePlayback = await measureNativePlayback("mac-explicit-full");
    const state = await inspect();
    assert.notEqual(
      state.rootPower,
      "lite",
      "explicit full preference overrides the conservative Mac baseline",
    );
    assert.ok(
      !state.video.paused && state.video.width > 0,
      "explicit full Mac choice plays the motion",
    );
    verifyLayout(state, "mac-explicit-full");
    verifyEncodedMedia(state, mediaRequests(), false, "mac-explicit-full");
    return {
      fixture:
        "emulated MacIntel non-touch browser hints; actual Chromium decode, not physical Mac/Safari",
      ...state,
      nativePlayback,
    };
  });

  await runCase("mobile-visual-keyboard-pause", async () => {
    await navigate({ width: 390, height: 844 });
    await playing();
    await cdp.evaluate(() => {
      document.querySelector("#login-password").focus();
      for (const [key, value] of Object.entries({
        height: 390,
        offsetTop: 0,
        scale: 1,
      })) {
        Object.defineProperty(visualViewport, key, {
          configurable: true,
          value,
        });
      }
      visualViewport.dispatchEvent(new Event("resize"));
    });
    await waitFor(
      () =>
        document.querySelector(".login-shell")?.dataset.authKeyboard ===
          "true" && document.querySelector(".login-motion-video")?.paused,
      "hidden keyboard scene pauses decoding",
    );
    const during = await inspect();
    assert.equal(during.visualDisplay, "none", "keyboard hides visual panel");
    assert.ok(during.loginPresent, "keyboard retains form controls");
    await cdp.evaluate(() => {
      for (const key of ["height", "offsetTop", "scale"])
        delete visualViewport[key];
      visualViewport.dispatchEvent(new Event("resize"));
    });
    await playing();
    return {
      fixture:
        "synthetic visualViewport height; actual video pause/play and DOM layout",
      during,
      after: await inspect(),
    };
  });

  await runCase("invalid-video-fallback", async () => {
    await navigate({ videoError: true });
    const requestDeadline = Date.now() + 25000;
    while (mediaRequests().length === 0 && Date.now() < requestDeadline) {
      await pause(100);
    }
    assert.ok(
      mediaRequests().length > 0,
      "invalid media was actually requested before fallback verification",
    );
    await waitFor(
      () =>
        !document.querySelector(".login-motion-control") &&
        !document.querySelector(".login-motion-video")?.getAttribute("src"),
      "invalid MP4 triggers static fallback",
    );
    const state = await inspect();
    assert.ok(
      state.poster.width > 0 &&
        state.poster.complete &&
        state.sceneHasFrame !== "true",
      "decode failure preserves poster",
    );
    verifyLayout(state, "invalid-video-fallback");
    return {
      fixture:
        "HTTP video/mp4 response containing invalid bitstream, native media error",
      ...state,
    };
  });

  await runCase("retina-cpu-constrained", async () => {
    await navigate({ width: 1440, height: 900, dpr: 2, cpu: 4 });
    await playing();
    const before = await inspect();
    const nativePlayback = await measureNativePlayback(
      "retina-cpu-constrained",
      true,
    );
    const state = await inspect();
    verifyLayout(state, "retina-cpu-constrained");
    assert.notEqual(
      state.video.currentTime,
      before.video.currentTime,
      "video advances under CPU throttling",
    );
    assert.ok(
      state.video.quality?.total > 0,
      "Chromium reports actual decoded frames",
    );
    return {
      fixture:
        "Windows Chromium; DPR 2 and CDP CPU throttle 4x, not physical Mac/Safari certification",
      ...state,
      nativePlayback,
    };
  });

  await runCase("page-visibility-pause", async () => {
    await navigate();
    await playing();
    // Real tab activation, not overriding document.hidden or firing a synthetic event.
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: false });
    const other = await cdp.send("Target.createTarget", { url: "about:blank" });
    try {
      await cdp.send("Target.activateTarget", { targetId: other.targetId });
      await pause(800);
      const hidden = await inspect();
      if (!hidden.hidden) {
        const limitation =
          "Headless Chromium tab activation did not expose document.hidden; visibility event behavior requires a foreground browser or device verification.";
        report.limitations.push(limitation);
        return { verified: false, limitation, state: hidden };
      }
      assert.equal(hidden.video.paused, true, "background tab pauses video");
      await cdp.send("Page.bringToFront");
      await playing();
      const resumed = await inspect();
      await cdp.evaluate(() =>
        document.querySelector(".login-motion-control").click(),
      );
      await waitFor(
        () =>
          Boolean(
            document.querySelector(".login-motion-video")?.paused &&
            document.querySelector(".login-motion-control .lucide-play"),
          ),
        "user pause committed before tab switch",
      );
      await cdp.send("Target.activateTarget", { targetId: other.targetId });
      await pause(300);
      await cdp.send("Page.bringToFront");
      await pause(300);
      const userPausedAfterReturn = await inspect();
      assert.ok(
        !userPausedAfterReturn.hidden && userPausedAfterReturn.video.paused,
        "explicit user pause survives leaving and returning to the tab",
      );
      return { verified: true, hidden, resumed, userPausedAfterReturn };
    } finally {
      await cdp.send("Target.closeTarget", { targetId: other.targetId });
      await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    }
  });

  assert.equal(report.exceptions.length, 0, "no uncaught browser exceptions");
  const failed = report.cases.filter((test) => !test.passed);
  report.finishedAt = new Date().toISOString();
  report.passed = failed.length === 0;
  console.log(
    `${report.passed ? "PASS" : "FAIL"} ${report.cases.length - failed.length}/${report.cases.length} motion browser cases; exceptions=${report.exceptions.length}`,
  );
  if (failed.length) process.exitCode = 1;
} catch (error) {
  report.failure = error.message;
  console.error(error);
  process.exitCode = 1;
} finally {
  await writeFile(
    resolve(output, "browser-report.json"),
    JSON.stringify(report, null, 2),
  );
  cdp?.socket.close();
  browser.kill();
}
