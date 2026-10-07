/** Real production bundle + isolated Chromium + synthetic HTTP identity responses. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { findBrowserExecutable } from "../../../scripts/lib/headless-browser.mjs";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(web, "dist");
const output = resolve(process.argv[2] || "../../../.local/login-v5-browser");
await mkdir(output, { recursive: true });
const report = {
  fixture: "synthetic HTTP, real production web bundle",
  cases: [],
  exceptions: [],
  requests: [],
};
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".json": "application/json",
};
const server = createServer(async (request, response) => {
  let file = resolve(dist, `.${new URL(request.url, "http://local").pathname}`);
  if (!file.startsWith(`${dist}${sep}`)) file = resolve(dist, "index.html");
  try {
    const bytes = await readFile(file);
    response.setHeader(
      "Content-Type",
      mime[extname(file)] || "application/octet-stream",
    );
    response.end(bytes);
  } catch {
    response.setHeader("Content-Type", "text/html");
    response.end(await readFile(resolve(dist, "index.html")));
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(resolve(output, "chrome-"));
const browser = spawn(
  findBrowserExecutable(),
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
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.sequence = 0;
    this.pending = new Map();
    this.listeners = new Map();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (!message.id) {
        this.listeners.get(message.method)?.(message.params);
        return;
      }
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      clearTimeout(request.timer);
      message.error
        ? request.reject(new Error(message.error.message))
        : request.resolve(message.result);
    });
  }
  send(method, params = {}) {
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 15000);
      this.pending.set(id, { resolve, reject, timer });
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
let mode = "mfa",
  authenticated = false,
  delivery = true;
const user = {
  id: "qa-login-v5",
  tenantId: "qa-tenant",
  branchId: null,
  email: "ana@example.com",
  name: "Ana Ribeiro",
  roles: [],
  permissions: [],
  mustChangePassword: false,
};
try {
  let port;
  for (let attempt = 0; attempt < 100; attempt += 1) {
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
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await cdp.send("Network.enable");
  cdp.on("Runtime.exceptionThrown", (event) =>
    report.exceptions.push(event.exceptionDetails.text),
  );
  cdp.on("Fetch.requestPaused", async (event) => {
    try {
      const url = new URL(event.request.url);
      const path = url.pathname;
      let status = 200,
        body;
      if (event.request.method === "OPTIONS") {
        status = 204;
        body = null;
      } else if (path.endsWith("/auth/me")) {
        status = authenticated ? 200 : 401;
        body = authenticated
          ? { ...user, mustChangePassword: mode === "temporary" }
          : { code: "INVALID_CREDENTIALS" };
      } else if (path.endsWith("/auth/refresh")) {
        status = 401;
        body = { code: "AUTH_SESSION_EXPIRED" };
      } else if (path.endsWith("/auth/login")) {
        if (mode === "lock") {
          status = 429;
          body = { code: "ACCOUNT_TEMPORARILY_LOCKED", retryAfterSeconds: 3 };
        } else if (mode === "bad-password") {
          status = 401;
          body = { code: "INVALID_CREDENTIALS" };
        } else if (["success", "temporary"].includes(mode)) {
          authenticated = true;
          body = {
            mfaRequired: false,
            user: { ...user, mustChangePassword: mode === "temporary" },
          };
        } else
          body = {
            mfaRequired: true,
            challengeToken: "synthetic-mfa",
            expiresAt: new Date(
              Date.now() + (mode === "expired" ? -1000 : 300000),
            ).toISOString(),
          };
      } else if (path.endsWith("/auth/mfa/login/complete")) {
        authenticated = true;
        body = { mfaRequired: false, user };
      } else if (path.endsWith("/auth/password-reset/request"))
        body = delivery
          ? {
              accepted: true,
              expiresAt: new Date(Date.now() + 1800000).toISOString(),
            }
          : { accepted: false, code: "PASSWORD_RESET_EMAIL_UNAVAILABLE" };
      else if (path.endsWith("/auth/account-action/complete")) {
        if (mode === "invalid-link") {
          status = 400;
          body = {
            statusCode: 400,
            message: "Link invalido, expirado ou ja utilizado.",
          };
        } else body = { success: true };
      } else if (path.includes("/api/") || url.origin !== base) body = {};
      else {
        await cdp.send("Fetch.continueRequest", { requestId: event.requestId });
        return;
      }
      report.requests.push({ path, method: event.request.method, status });
      await cdp.send("Fetch.fulfillRequest", {
        requestId: event.requestId,
        responseCode: status,
        responseHeaders: [
          { name: "Content-Type", value: "application/json" },
          { name: "Access-Control-Allow-Origin", value: base },
          { name: "Access-Control-Allow-Credentials", value: "true" },
          {
            name: "Access-Control-Allow-Methods",
            value: "GET, POST, PUT, PATCH, DELETE, OPTIONS",
          },
          {
            name: "Access-Control-Allow-Headers",
            value:
              Object.entries(event.request.headers).find(
                ([name]) =>
                  name.toLowerCase() === "access-control-request-headers",
              )?.[1] || "Content-Type, X-CSRF-Token, Authorization",
          },
        ],
        body:
          body === null
            ? ""
            : Buffer.from(JSON.stringify(body)).toString("base64"),
      });
    } catch (error) {
      report.exceptions.push(error.message);
    }
  });
  await cdp.send("Fetch.enable", {
    patterns: [{ urlPattern: "*/api/*", requestStage: "Request" }],
  });
  async function wait(selector) {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (
        await cdp.evaluate(
          (selector) => Boolean(document.querySelector(selector)),
          selector,
        )
      )
        return;
      await pause(50);
    }
    throw new Error(`Missing UI: ${selector}`);
  }
  let navigation = 0;
  async function navigate(
    path = "/",
    width = 1440,
    height = 900,
    reduced = false,
    pixelRatio = width <= 820 ? 2 : 1,
  ) {
    authenticated = false;
    const mobile = width <= 820 || (width <= 1024 && height <= 540);
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: pixelRatio,
      mobile,
    });
    await cdp.send("Emulation.setTouchEmulationEnabled", {
      enabled: mobile,
    });
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [
        {
          name: "prefers-reduced-motion",
          value: reduced ? "reduce" : "no-preference",
        },
      ],
    });
    await cdp.evaluate(() => {
      document.documentElement.dataset.qaOldPage = "true";
    });
    const target = new URL(path, base);
    target.searchParams.set("_qa", String(++navigation));
    await cdp.send("Page.navigate", { url: target.href });
    await wait(':root:not([data-qa-old-page]) [data-login-version="5"]');
    await cdp.evaluate(async () => {
      await document.fonts.ready;
    });
    await cdp.send("Emulation.resetPageScaleFactor");
  }
  async function fill(selector, value) {
    await wait(selector);
    await cdp.evaluate(
      (selector, value) => {
        const element = document.querySelector(selector);
        element.focus();
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        ).set.call(element, value);
        element.dispatchEvent(new Event("input", { bubbles: true }));
      },
      selector,
      value,
    );
  }
  async function click(selector) {
    await cdp.evaluate(
      (selector) => document.querySelector(selector).click(),
      selector,
    );
  }
  async function credentials() {
    await fill("#login-email", user.email);
    await fill("#login-password", "synthetic-password-123");
    await click('[type="submit"]');
  }
  async function snapshot(name, settled = true) {
    if (settled) {
      await pause(1400);
      await cdp.evaluate(async () => {
        const active = document
          .getAnimations()
          .filter((animation) => animation.playState === "running");
        await Promise.race([
          Promise.all(
            active.map((animation) => animation.finished.catch(() => {})),
          ),
          new Promise((resolve) => setTimeout(resolve, 2000)),
        ]);
      });
    }
    const geometry = await cdp.evaluate(() => ({
      rootClientWidth: document.documentElement.clientWidth,
      width: window.visualViewport?.width ?? innerWidth,
      height: window.visualViewport?.height ?? innerHeight,
      layoutWidth: innerWidth,
      layoutHeight: innerHeight,
      shellScrollWidth: document.querySelector(".login-shell").scrollWidth,
      shellScrollHeight: document.querySelector(".login-shell").scrollHeight,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      frameRight: document.querySelector(".login-frame").getBoundingClientRect()
        .right,
      visualWidth: document
        .querySelector(".login-visual")
        .getBoundingClientRect().width,
      formWidth: document
        .querySelector(".login-access-inner")
        .getBoundingClientRect().width,
      submitBottom: document
        .querySelector(".login-submit")
        ?.getBoundingClientRect().bottom,
      stage: document.querySelector(".login-access")?.dataset.authStage,
      scene: document.querySelector(".login-human-scene-image")?.currentSrc,
      fonts: [
        document.fonts.check('600 16px "Auth Sora"'),
        document.fonts.check('500 16px "Auth Jakarta"'),
      ],
      animationNames: document
        .getAnimations()
        .filter((animation) => animation.playState === "running")
        .map((animation) => ({
          name: animation.animationName,
          timing: animation.effect?.getComputedTiming(),
          time: animation.currentTime,
        })),
      animations: document
        .getAnimations()
        .filter((animation) => animation.playState === "running").length,
      panelColor: getComputedStyle(document.querySelector(".login-access"))
        .backgroundColor,
      textColor: getComputedStyle(document.querySelector(".login-access"))
        .color,
      button: getComputedStyle(
        document.querySelector(".login-submit") ||
          document.querySelector(".login-link"),
      ).backgroundColor,
    }));
    assert.equal(
      geometry.panelColor,
      "rgb(251, 249, 245)",
      `${name}: V5 paper panel survives global theme`,
    );
    assert.equal(
      geometry.textColor,
      "rgb(33, 27, 28)",
      `${name}: V5 text has the intended contrast`,
    );
    assert.equal(
      geometry.rootClientWidth,
      geometry.width,
      `${name}: no empty global scrollbar gutter`,
    );
    assert.ok(
      Math.abs(geometry.frameRight - geometry.width) <= 1,
      `${name}: scene fills the viewport`,
    );
    if (name === "small-mobile")
      assert.ok(
        geometry.submitBottom <= geometry.height,
        "small-mobile: login action remains visible",
      );
    assert.ok(
      geometry.scrollWidth <= geometry.layoutWidth + 1 &&
        geometry.shellScrollWidth <= geometry.width + 1,
      `${name}: no horizontal overflow`,
    );
    assert.ok(
      geometry.scrollHeight <= geometry.layoutHeight + 1 &&
        geometry.shellScrollHeight <= geometry.height + 1,
      `${name}: no page-level scroll`,
    );
    assert.ok(geometry.fonts.every(Boolean), `${name}: local V5 fonts loaded`);
    if (["wide-desktop", "desktop", "notebook"].includes(name)) {
      assert.ok(
        Math.abs(geometry.visualWidth / geometry.width - 0.66) < 0.005,
        `${name}: scene fills two thirds of the width`,
      );
      assert.ok(geometry.formWidth >= 350, `${name}: form remains comfortable`);
    }
    if (settled)
      assert.equal(
        geometry.animations,
        0,
        `${name}: idle animation cost ends ${JSON.stringify(geometry.animationNames)}`,
      );
    const screenshot = await cdp.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    await writeFile(
      resolve(output, `${name}.png`),
      Buffer.from(screenshot.data, "base64"),
    );
    report.cases.push({ name, ...geometry });
    console.log(`PASS ${name}`);
  }
  for (const [name, width, height] of [
    ["wide-desktop", 1920, 920],
    ["desktop", 1440, 900],
    ["notebook", 1366, 768],
    ["compact-desktop", 1024, 768],
    ["mobile", 390, 844],
    ["mobile-se", 375, 667],
    ["mobile-android", 360, 640],
    ["small-mobile", 320, 568],
    ["tablet", 820, 1180],
    ["landscape", 812, 375],
    ["wide-phone-landscape", 932, 430],
  ]) {
    await navigate("/", width, height);
    await snapshot(name);
  }
  await navigate("/", 1440, 900, true);
  await snapshot("reduced-motion");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await navigate("/", 1440, 900, false, 2);
  await snapshot("retina-constrained-cpu");
  await cdp.evaluate(() => {
    document.documentElement.dataset.rosPower = "lite";
  });
  await snapshot("retina-low-power");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await navigate("/", 390, 844);
  await pause(1500);
  assert.equal(
    await cdp.evaluate(
      () => document.activeElement instanceof HTMLInputElement,
    ),
    false,
    "mobile arrival does not open the keyboard",
  );
  const touch = await cdp.evaluate(() => {
    const targets = [
      ...document.querySelectorAll(
        ".login-submit, .login-eye, .login-check, .login-link",
      ),
    ];
    const check = document
      .querySelector(".login-check")
      .getBoundingClientRect();
    return {
      heights: targets.map((element) => element.getBoundingClientRect().height),
      inputFont: parseFloat(
        getComputedStyle(document.querySelector("#login-email")).fontSize,
      ),
      x: check.x + check.width / 2,
      y: check.y + check.height / 2,
    };
  });
  assert.ok(
    touch.heights.every((height) => height >= 44),
    "mobile controls have 44px touch targets",
  );
  assert.ok(touch.inputFont >= 16, "mobile inputs avoid automatic text zoom");
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: touch.x, y: touch.y }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await wait('[name="remember"]:checked');
  assert.equal(
    await cdp.evaluate(
      () => document.querySelector('[name="remember"]').checked,
    ),
    true,
    "remember toggles by touching its label",
  );
  await snapshot("mobile-touch");
  await navigate("/", 390, 440, true);
  await fill("#login-password", "synthetic-password-123");
  await snapshot("mobile-keyboard-resized");
  await navigate("/", 390, 844, true);
  await fill("#login-password", "synthetic-password-123");
  await cdp.evaluate(() => {
    for (const [key, value] of Object.entries({
      height: 390,
      offsetTop: 0,
      scale: 1,
    }))
      Object.defineProperty(window.visualViewport, key, {
        configurable: true,
        value,
      });
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  await wait('.login-shell[data-auth-keyboard="true"]');
  const keyboard = await cdp.evaluate(() => {
    const field = document.querySelector("#login-password");
    return {
      height: document.querySelector(".login-shell").getBoundingClientRect()
        .height,
      image: getComputedStyle(document.querySelector(".login-visual")).display,
      value: field.value,
      focused: document.activeElement === field,
      fieldBottom: field.getBoundingClientRect().bottom,
    };
  });
  assert.equal(
    keyboard.height,
    390,
    "visual-only keyboard limits the identity frame",
  );
  assert.equal(keyboard.image, "none", "keyboard hides the decorative scene");
  assert.ok(
    keyboard.focused && keyboard.fieldBottom <= 390,
    "password remains focused and visible",
  );
  assert.equal(
    keyboard.value,
    "synthetic-password-123",
    "viewport change preserves entered credentials",
  );
  await cdp.evaluate(() =>
    document
      .querySelector('[type="submit"]')
      .scrollIntoView({ block: "nearest" }),
  );
  assert.ok(
    await cdp.evaluate(
      () =>
        document.querySelector('[type="submit"]').getBoundingClientRect()
          .bottom <= 390,
    ),
    "submit remains reachable above the keyboard",
  );
  report.cases.push({
    name: "mobile-visual-keyboard",
    fixture: "synthetic visualViewport sample; Safari layout behavior",
    ...keyboard,
  });
  console.log("PASS mobile-visual-keyboard");
  await cdp.evaluate(() => {
    Object.defineProperty(window.visualViewport, "scale", {
      configurable: true,
      value: 2,
    });
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  for (
    let i = 0;
    i < 40 &&
    (await cdp.evaluate(
      () => !!document.querySelector('[data-auth-keyboard="true"]'),
    ));
    i++
  )
    await pause(50);
  assert.equal(
    await cdp.evaluate(() =>
      document
        .querySelector(".login-shell")
        .style.getPropertyValue("--auth-viewport-height"),
    ),
    "",
    "pinch zoom does not shrink the layout",
  );
  report.cases.push({
    name: "mobile-pinch-zoom",
    fixture: "synthetic visualViewport scale",
  });
  console.log("PASS mobile-pinch-zoom");
  await cdp.evaluate(() => {
    for (const key of ["height", "offsetTop", "scale"])
      delete window.visualViewport[key];
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  for (const [name, width, height] of [
    ["keyboard-focus-desktop", 1440, 900],
    ["keyboard-focus-mobile", 390, 844],
  ]) {
    await navigate("/", width, height, true);
    await pause(1500);
    await fill("#login-email", user.email);
    for (const selector of ["#login-email", "#login-password"]) {
      if (selector === "#login-password") {
        for (const type of ["keyDown", "keyUp"])
          await cdp.send("Input.dispatchKeyEvent", {
            type,
            key: "Tab",
            code: "Tab",
            windowsVirtualKeyCode: 9,
          });
      }
      await pause(200);
      const focus = await cdp.evaluate((selector) => {
        const input = document.querySelector(selector);
        const inner = getComputedStyle(input);
        const outer = getComputedStyle(input.closest(".login-field-control"));
        return {
          active: document.activeElement === input,
          visible: input.matches(":focus-visible"),
          outline: inner.outlineStyle,
          border: inner.borderTopWidth,
          shadow: inner.boxShadow,
          outerShadow: outer.boxShadow,
        };
      }, selector);
      assert.ok(
        focus.active && focus.visible,
        `${name}: ${selector} has keyboard focus`,
      );
      assert.equal(focus.outline, "none", `${name}: no inner outline`);
      assert.equal(focus.border, "0px", `${name}: no inner border`);
      assert.equal(focus.shadow, "none", `${name}: no global inner focus ring`);
      assert.notEqual(
        focus.outerShadow,
        "none",
        `${name}: wrapper retains visible focus`,
      );
    }
    await snapshot(name);
  }
  await cdp.send("DOM.enable");
  await cdp.send("CSS.enable");
  const { root: documentNode } = await cdp.send("DOM.getDocument");
  for (const selector of ["#login-email", "#login-password"]) {
    const { nodeId } = await cdp.send("DOM.querySelector", {
      nodeId: documentNode.nodeId,
      selector,
    });
    await cdp.send("CSS.forcePseudoState", {
      nodeId,
      forcedPseudoClasses: ["autofill", "focus", "focus-visible"],
    });
    await pause(300);
    const autofill = await cdp.evaluate((selector) => {
      const input = document.querySelector(selector);
      const style = getComputedStyle(input);
      return {
        matches: input.matches(":autofill"),
        outline: style.outlineStyle,
        shadow: style.boxShadow,
      };
    }, selector);
    assert.ok(
      autofill.matches,
      `${selector}: browser autofill pseudo-state enabled`,
    );
    assert.equal(
      autofill.outline,
      "none",
      `${selector}: autofill has no inner outline`,
    );
    assert.ok(
      autofill.shadow.includes("inset") && !autofill.shadow.includes(", rgba"),
      `${selector}: autofill uses only the inset background`,
    );
    await cdp.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
  }
  report.cases.push({
    name: "autofill-focus",
    fixture: "Chromium forced autofill pseudo-state",
  });
  console.log("PASS autofill-focus");
  await cdp.send("Emulation.setEmulatedMedia", {
    features: [{ name: "forced-colors", value: "active" }],
  });
  const contrast = await cdp.evaluate(() => {
    const style = getComputedStyle(
      document.querySelector("#login-password").closest(".login-field-control"),
    );
    return {
      outline: style.outlineStyle,
      width: style.outlineWidth,
      shadow: style.boxShadow,
    };
  });
  assert.equal(
    contrast.outline,
    "solid",
    "high contrast: wrapper retains focus outline",
  );
  assert.equal(contrast.width, "2px");
  assert.equal(contrast.shadow, "none");
  report.cases.push({ name: "high-contrast-focus", ...contrast });
  console.log("PASS high-contrast-focus");
  mode = "mfa";
  await navigate("/", 390, 844, true);
  await credentials();
  await wait('[data-auth-stage="mfa"]');
  await snapshot("mobile-mfa");
  await fill("#login-mfa-code", "123456");
  for (
    let attempt = 0;
    attempt < 100 &&
    (await cdp.evaluate(
      () => !!document.querySelector('[data-auth-stage="mfa"]'),
    ));
    attempt++
  )
    await pause(50);
  assert.ok(
    report.requests.some(
      (request) =>
        request.path.endsWith("/auth/mfa/login/complete") &&
        request.method === "POST" &&
        request.status === 200,
    ),
    "mobile MFA completes through the API contract",
  );
  assert.equal(
    await cdp.evaluate(
      () => !!document.querySelector('[data-auth-stage="mfa"]'),
    ),
    false,
    "mobile MFA releases the authenticated application",
  );
  report.cases.push({
    name: "mobile-mfa-completed",
    fixture: "synthetic HTTP identity",
  });
  console.log("PASS mobile-mfa-completed");
  await navigate("/auth/set-password#token=synthetic-token", 390, 844, true);
  assert.equal(
    await cdp.evaluate(
      () => document.activeElement instanceof HTMLInputElement,
    ),
    false,
    "mobile password setup lets the user open the keyboard",
  );
  await snapshot("mobile-new-password");
  await navigate();
  await credentials();
  await wait('[data-auth-stage="mfa"]');
  await snapshot("mfa");
  await click(".login-mfa-tools .login-link");
  await snapshot("recovery-code");
  mode = "expired";
  await navigate("/", 390, 844);
  await credentials();
  await wait('[data-auth-stage="mfa"]');
  await snapshot("mfa-expired");
  assert.equal(
    await cdp.evaluate(
      () => document.querySelector('[type="submit"]').disabled,
    ),
    true,
  );
  mode = "mfa";
  await navigate("/?recover=1", 390, 844);
  await snapshot("forgot");
  await fill("#login-email", user.email);
  await click('[type="submit"]');
  await wait('[data-auth-stage="sent"]');
  await snapshot("email-confirmation");
  delivery = false;
  await navigate("/?recover=1");
  await fill("#login-email", user.email);
  await click('[type="submit"]');
  await wait('[role="alert"]');
  await snapshot("email-unavailable");
  delivery = true;
  mode = "lock";
  await navigate();
  await credentials();
  await wait('[role="alert"]');
  await snapshot("server-lock", false);
  mode = "reset";
  await navigate("/auth/set-password#token=synthetic-token");
  await snapshot("new-password");
  assert.equal(
    await cdp.evaluate(() => location.hash),
    "",
    "one-time token scrubbed from URL",
  );
  await fill("#new-password", "tulipa-vapor-canoa-89");
  await fill("#confirm-password", "tulipa-vapor-canoa-89");
  await click('[type="submit"]');
  await wait('[data-auth-stage="reset-done"]');
  await snapshot("password-updated");
  mode = "invalid-link";
  await navigate("/auth/set-password#token=synthetic-token");
  await fill("#new-password", "synthetic-password-123");
  await fill("#confirm-password", "synthetic-password-123");
  await click('[type="submit"]');
  await wait('[data-auth-stage="invalid-link"]');
  await snapshot("expired-link");
  mode = "temporary";
  await navigate();
  await credentials();
  await wait('[data-auth-stage="temporary-password"]');
  await snapshot("temporary-password");
  await click(".login-submit");
  await wait('[data-auth-stage="temporary-password-sent"]');
  await snapshot("temporary-email");
  mode = "success";
  await navigate();
  await credentials();
  await wait(".login-welcome");
  await snapshot("welcome", false);
  assert.equal(
    report.exceptions.length,
    0,
    "browser has no uncaught exceptions",
  );
  await writeFile(
    resolve(output, "browser-report.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(`PASS ${report.cases.length} real-browser cases`);
} catch (error) {
  report.failure = error.message;
  if (cdp) {
    report.failedUI = await cdp
      .evaluate(() => ({
        stage: document.querySelector(".login-access")?.dataset.authStage,
        message: document.querySelector('[role="alert"]')?.textContent,
        innerWidth,
        innerHeight,
        viewport: {
          width: visualViewport.width,
          height: visualViewport.height,
          scale: visualViewport.scale,
        },
        rootWidth: document.documentElement.clientWidth,
      }))
      .catch(() => null);
    const shot = await cdp
      .send("Page.captureScreenshot", { format: "png" })
      .catch(() => null);
    if (shot)
      await writeFile(
        resolve(output, "failure.png"),
        Buffer.from(shot.data, "base64"),
      );
  }
  console.error(
    JSON.stringify({
      failure: report.failure,
      ui: report.failedUI,
      exceptions: report.exceptions,
    }),
  );
  throw error;
} finally {
  await writeFile(
    resolve(output, "browser-report.json"),
    JSON.stringify(report, null, 2),
  );
  cdp?.socket.close();
  browser.kill();
  await new Promise((done) => server.close(done));
}
