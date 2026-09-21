/** Real browser/file inputs/encoder/form; isolated API and R2 doubles. No production upload. */
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import {
  authenticatedQualityFixtureScript,
  availablePort,
  captureOutput,
  CdpClient,
  launchBrowser,
  requestJson,
  startCompressedPreview,
  stopPreview,
  waitForBrowserJson,
} from "./check-web-browser-quality.mjs";

let browser, preview, profile, cdp;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
try {
  const port = await availablePort();
  preview = await startCompressedPreview(port);
  const debuggingPort = await availablePort();
  profile = await mkdtemp(join(tmpdir(), "mawall-media-ui-"));
  browser = launchBrowser({ debuggingPort, userDataDirectory: profile });
  const origin = `http://127.0.0.1:${debuggingPort}`;
  const engine = await waitForBrowserJson({
    url: `${origin}/json/version`,
    timeoutMs: 60_000,
    code: "MEDIA_BROWSER_NOT_READY",
    browser,
    browserOutput: captureOutput(browser),
  });
  const target = await requestJson(`${origin}/json/new?about:blank`, {
    method: "PUT",
  });
  cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  await Promise.all(
    ["Page", "Runtime", "Network", "DOM"].map((name) =>
      cdp.send(`${name}.enable`),
    ),
  );
  await cdp.send("Network.setBypassServiceWorker", { bypass: true });
  await cdp.send("Network.setBlockedURLs", {
    urls: ["*kaspersky-labs.com*", "*kis.v2.scr*"],
  });
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: authenticatedQualityFixtureScript(),
  });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(${mediaFixture.toString()})()`,
  });
  const puts = [],
    interceptionErrors = [];
  await cdp.send("Fetch.enable", {
    patterns: [{ urlPattern: "https://audit.r2.cloudflarestorage.com/*" }],
  });
  // Intercept only the deliberately nonexistent test R2 host. No request can
  // reach the customer's bucket. XMLHttpRequest remains the browser's real one.
  cdp.socket.addEventListener("message", (event) => {
    const message = JSON.parse(String(event.data));
    if (message.method !== "Fetch.requestPaused") return;
    const { requestId, request } = message.params;
    (async () => {
      if (request.method === "PUT") {
        const headers = Object.fromEntries(
          Object.entries(request.headers).map(([k, v]) => [k.toLowerCase(), v]),
        );
        puts.push({
          method: request.method,
          type: headers["content-type"],
          ifNoneMatch: headers["if-none-match"],
          credentials: Boolean(headers.cookie || headers.authorization),
        });
      }
      await cdp.send("Fetch.fulfillRequest", {
        requestId,
        responseCode: 200,
        responseHeaders: [
          { name: "Access-Control-Allow-Origin", value: "*" },
          {
            name: "Access-Control-Allow-Methods",
            value: "PUT,GET,HEAD,OPTIONS",
          },
          {
            name: "Access-Control-Allow-Headers",
            value: "content-type,if-none-match",
          },
        ],
        body: "",
      });
    })().catch((error) => interceptionErrors.push(error.message));
  });
  await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/app/menu` });
  await until(() =>
    Boolean(document.querySelector('button[aria-label^="Ações de "]')),
  );
  await click('button[aria-label^="Ações de "]');
  await until(
    () =>
      document.querySelectorAll(".menu-product-form input[type=file]")
        .length === 3,
  );
  const assets = await evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#d5a547";
    ctx.fillRect(0, 0, 64, 64);
    const png = canvas.toDataURL("image/png").split(",")[1];
    const stream = canvas.captureStream(10),
      chunks = [];
    const recorder = new MediaRecorder(stream, {
      mimeType: "video/webm;codecs=vp8",
    });
    const blob = await new Promise((resolve) => {
      recorder.ondataavailable = (event) => chunks.push(event.data);
      recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
      recorder.start();
      setTimeout(() => recorder.stop(), 350);
    });
    stream.getTracks().forEach((track) => track.stop());
    const video = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(",")[1]);
      reader.readAsDataURL(blob);
    });
    return { png, video };
  });
  const photos = [
    join(profile, "cover.png"),
    join(profile, "gallery-a.png"),
    join(profile, "gallery-b.png"),
  ];
  for (const path of photos)
    await writeFile(path, Buffer.from(assets.png, "base64"));
  const video = join(profile, "product.webm");
  await writeFile(video, Buffer.from(assets.video, "base64"));
  await selectFiles(0, [photos[0]]);
  await until(
    () =>
      globalThis.__mediaUi.confirmations.length === 1 &&
      !document.querySelector(".menu-product-form button[type=submit]")
        .disabled,
  );
  await selectFiles(1, photos.slice(1));
  await until(
    () =>
      globalThis.__mediaUi.confirmations.length === 3 &&
      !document.querySelector(".menu-product-form button[type=submit]")
        .disabled,
  );
  await selectFiles(2, [video]);
  await until(
    () =>
      globalThis.__mediaUi.confirmations.length === 4 &&
      !document.querySelector(".menu-product-form button[type=submit]")
        .disabled,
  );
  assert.equal(
    await evaluate(() =>
      Boolean(
        document.querySelector(
          ".menu-product-form video[controls][playsinline]",
        ),
      ),
    ),
    true,
  );
  await click(".menu-product-form button[type=submit]");
  await until(() => globalThis.__mediaUi.saved !== null);
  const result = await evaluate(() => globalThis.__mediaUi);
  assert.equal(result.saved.galleryImageUrls.length, 2);
  assert.match(result.saved.imageUrl, /\/1\.webp$/);
  assert.match(result.saved.videoUrl, /\/4\.webm$/);
  assert.deepEqual(
    result.tickets.map((x) => x.kind),
    ["PRODUCT_PHOTO", "PRODUCT_PHOTO", "PRODUCT_PHOTO", "PRODUCT_VIDEO"],
  );
  assert.deepEqual(
    result.tickets.map((x) => x.contentType),
    ["image/webp", "image/webp", "image/webp", "video/webm"],
  );
  assert.ok(result.tickets.every((x) => x.byteSize > 0));
  assert.equal(puts.length, 4);
  assert.ok(puts.every((x) => x.ifNoneMatch === "*" && !x.credentials));
  assert.deepEqual(interceptionErrors, []);
  assert.deepEqual(result.errors, []);
  console.log(
    JSON.stringify(
      {
        gate: "product-media-browser",
        status: "passed",
        artifact: JSON.parse(
          await readFile(
            new URL("../apps/web/dist/version.json", import.meta.url),
            "utf8",
          ),
        ),
        browser: engine.Browser,
        real: "native file inputs, PNG decoding/WebP encoding, MediaRecorder WebM, XMLHttpRequest, form state and save payload",
        doubled:
          "authenticated API, signed URL authorization/confirmation, R2 response and product persistence; not a production upload",
        evidence: {
          tickets: result.tickets,
          puts,
          cover: true,
          galleryPhotos: result.saved.galleryImageUrls.length,
          video: true,
        },
      },
      null,
      2,
    ),
  );
} finally {
  cdp?.close();
  browser?.kill("SIGTERM");
  await stopPreview(preview);
  if (profile) {
    assert.equal(
      dirname(resolve(profile)).toLowerCase(),
      resolve(tmpdir()).toLowerCase(),
    );
    assert.ok(basename(profile).startsWith("mawall-media-ui-"));
    await rm(profile, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 200,
    }).catch(() => undefined);
  }
}
async function evaluate(fn) {
  const result = await cdp.send("Runtime.evaluate", {
    expression: `(${fn.toString()})()`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails)
    throw Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
async function until(fn) {
  const end = Date.now() + 15_000;
  while (Date.now() < end) {
    if (await evaluate(fn)) return;
    await delay(80);
  }
  throw Error(
    `MEDIA_TIMEOUT:${fn.toString()}:${await evaluate(() => document.querySelector(".menu-form-panel")?.innerText ?? document.body.innerText.slice(0, 1200))}`,
  );
}
async function click(selector) {
  const result = await cdp.send("Runtime.evaluate", {
    expression: `(() => {
    const el=document.querySelector(${JSON.stringify(selector)}); el.scrollIntoView({block:'center'});
    const r=el.getBoundingClientRect(), x=r.left+r.width/2, y=r.top+r.height/2;
    if (!el.contains(document.elementFromPoint(x,y))) throw Error('covered control'); return {x,y};
  })()`,
    returnByValue: true,
  });
  if (result.exceptionDetails)
    throw Error(JSON.stringify(result.exceptionDetails));
  for (const type of ["mousePressed", "mouseReleased"])
    await cdp.send("Input.dispatchMouseEvent", {
      type,
      ...result.result.value,
      button: "left",
      clickCount: 1,
    });
}
async function selectFiles(index, files) {
  const { root } = await cdp.send("DOM.getDocument");
  const { nodeIds } = await cdp.send("DOM.querySelectorAll", {
    nodeId: root.nodeId,
    selector: ".menu-product-form input[type=file]",
  });
  await cdp.send("DOM.setFileInputFiles", { nodeId: nodeIds[index], files });
}
function mediaFixture() {
  sessionStorage.setItem("ros-quality-audit", "realtime-off");
  localStorage.setItem("ros-theme", "light");
  const state = (globalThis.__mediaUi = {
    tickets: [],
    confirmations: [],
    saved: null,
    errors: [],
  });
  addEventListener("error", (event) =>
    state.errors.push(String(event.message)),
  );
  addEventListener("unhandledrejection", (event) =>
    state.errors.push(String(event.reason)),
  );
  const original = fetch.bind(globalThis);
  const json = (body) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
      }),
    );
  globalThis.fetch = async (input, init = {}) => {
    const path = new URL(
      typeof input === "string" ? input : input.url,
      location.origin,
    ).pathname;
    if (path === "/api/v1/media/product-uploads") {
      const body = JSON.parse(init.body);
      state.tickets.push(body);
      const key = `${state.tickets.length}.${body.kind === "PRODUCT_VIDEO" ? "webm" : "webp"}`;
      return json({
        storageKey: key,
        uploadUrl: `https://audit.r2.cloudflarestorage.com/${key}`,
        requiredHeaders: {
          "Content-Type": body.contentType,
          "If-None-Match": "*",
        },
      });
    }
    if (path === "/api/v1/media/product-uploads/confirm") {
      const body = JSON.parse(init.body);
      state.confirmations.push(body);
      return json({
        publicUrl: `https://audit.r2.cloudflarestorage.com/${body.storageKey}`,
      });
    }
    if (
      path.startsWith("/api/products/") &&
      ["PUT", "PATCH"].includes(init.method)
    ) {
      state.saved = JSON.parse(init.body);
      return json({ id: path.split("/").at(-1), ...state.saved });
    }
    return original(input, init);
  };
}
