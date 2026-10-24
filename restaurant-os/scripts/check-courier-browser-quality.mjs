/**
 * Run the existing menu quality gate's courier journeys against a fixed copy of
 * apps/menu/dist. No build, storefront certification or baseline update.
 * Usage: node scripts/check-courier-browser-quality.mjs [--report=path.json]
 */
import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, resolve, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createSpaServer } from "../apps/menu/serve.mjs";
import {
  auditJourney,
  auditRatchet,
  JOURNEYS,
} from "./check-menu-browser-quality.mjs";
import {
  availablePort,
  CdpClient,
  launchBrowser,
  captureOutput,
  waitForBrowserJson,
  stopPreview,
} from "./check-web-browser-quality.mjs";
import {
  courierCaptureCases,
  serveCourierFixture,
  tokenOf,
} from "./capture-courier-portal.mjs";
import {
  clickSelector,
  delay,
  evaluate,
  requireCount as waitCount,
  stopBrowser,
  waitForDocument,
} from "./bench-delivery-dock.mjs";

/** Real compiled CSS; no inline override (the portal CSP forbids it). */
async function auditNavigationMotion(browserHttpUrl, dist) {
  const base = JSON.parse(
    await readFile(
      join(root, "apps/menu/src/courier/fixtures/run.json"),
      "utf8",
    ),
  );
  const view = courierCaptureCases
    .find((item) => item.id === "na-porta-v3")
    .view(base);
  const token = tokenOf("navigation_motion");
  const fixturePort = await availablePort();
  const fixtureServer = await serveCourierFixture(
    fixturePort,
    new Map([
      [
        token,
        {
          read: async () => ({ status: 200, body: structuredClone(view) }),
          get: async () => ({
            status: 200,
            body: { items: [], nextCursor: null },
          }),
        },
      ],
    ]),
    "/api/public/v1",
    dist,
  );
  let page;
  let target;
  try {
    target = await (
      await fetch(`${browserHttpUrl}/json/new?about:blank`, { method: "PUT" })
    ).json();
    page = await CdpClient.connect(target.webSocketDebuggerUrl);
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    const media = (value) =>
      page.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-reduced-motion", value }],
      });
    await media("no-preference");
    await page.send("Page.navigate", {
      url: `http://127.0.0.1:${fixturePort}/pedir/e/${token}`,
    });
    await waitForDocument(page);
    await waitCount(
      page,
      '[data-phase="ready"] .crun-main',
      (n) => n > 0,
      20_000,
    );
    const selector = '[data-action="nav-sheet"]';
    const sheet = '.crun-sheet[data-sheet="nav"]';
    await waitCount(page, selector, (n) => n > 0, 5_000);
    const read = async () =>
      JSON.parse(
        await evaluate(
          page,
          `JSON.stringify([...document.querySelectorAll('${sheet}')].map(d=>{const panel=d.querySelector('[role="dialog"]');return {modal:panel?.getAttribute('aria-modal'),label:document.getElementById(panel?.getAttribute('aria-labelledby'))?.textContent,providers:[...d.querySelectorAll('[data-action="navigate"]')].map(a=>a.dataset.provider),focusInside:panel?.contains(document.activeElement),animations:[...d.querySelectorAll('.crun-sheet__panel,.crun-sheet__scrim')].map(el=>{const s=getComputedStyle(el);return {part:el.className,name:s.animationName,duration:s.animationDuration}})}}))`,
        ),
      );
    const open = async () => {
      await clickSelector(page, selector);
      await waitCount(page, sheet, (n) => n === 1, 5_000);
      return read();
    };
    const close = async () => {
      // Escape exercises the dialog's keyboard dismissal; the panel can cover
      // the full-screen scrim's geometric center on short viewports.
      for (const type of ["keyDown", "keyUp"])
        await page.send("Input.dispatchKeyEvent", {
          type,
          key: "Escape",
          code: "Escape",
          windowsVirtualKeyCode: 27,
        });
      await waitCount(page, sheet, (n) => n === 0, 5_000);
      return read();
    };
    const closed = await read();
    const opened = await open();
    await delay(300);
    const activeAfterDuration = await evaluate(
      page,
      `document.getAnimations().filter(a=>a.effect?.target?.closest('${sheet}')).length`,
    );
    const closedAgain = await close();
    const focusRestored = await evaluate(
      page,
      `document.activeElement?.matches('${selector}')`,
    );
    await media("reduce");
    const reducedOpened = await open();
    const reducedClosed = await close();
    const failures = [];
    for (const [label, values] of Object.entries({
      closed,
      closedAgain,
      reducedClosed,
    })) {
      if (values.length)
        failures.push(`${label}: closed navigation sheet must be removed`);
    }
    for (const [label, values] of Object.entries({ opened, reducedOpened })) {
      if (
        values.length !== 1 ||
        values[0].modal !== "true" ||
        !values[0].label ||
        !values[0].focusInside ||
        values[0].providers.join(",") !== "google,waze"
      )
        failures.push(`${label}: navigation dialog, providers and focus required`);
    }
    if (
      !opened[0]?.animations.some(
        (value) => value.name === "crun-up" && value.duration === "0.25s",
      ) ||
      !opened[0]?.animations.some(
        (value) => value.name === "crun-fade" && value.duration === "0.2s",
      )
    )
      failures.push(
        "opened: navigation must preserve its 250ms panel/200ms scrim reveal",
      );
    if (
      reducedOpened[0]?.animations.length !== 2 ||
      reducedOpened[0].animations.some(
        (value) => value.name !== "none" || value.duration !== "0s",
      )
    )
      failures.push("reducedOpened: navigation sheet must have no animation");
    if (activeAfterDuration !== 0)
      failures.push("navigation reveal must finish after its duration");
    if (!focusRestored)
      failures.push("closedAgain: focus must return to the navigation trigger");
    return {
      closed,
      opened,
      closedAgain,
      reducedOpened,
      reducedClosed,
      activeAfterDuration,
      focusRestored,
      failures,
      limits:
        "Compiled CSS motion behavior in Chromium; not a long-duration memory acceptance.",
    };
  } finally {
    page?.close();
    if (target) await fetch(`${browserHttpUrl}/json/close/${target.id}`);
    await new Promise((done) => fixtureServer.close(done));
  }
}

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
if (args.some((arg) => !arg.startsWith("--report="))) {
  throw new Error(
    "Usage: check-courier-browser-quality.mjs [--report=path.json]",
  );
}
const report = resolve(
  root,
  args.find((arg) => arg.startsWith("--report="))?.slice(9) ??
    ".tmp/courier-browser-quality.json",
);
const workspace = await mkdtemp(join(tmpdir(), "mawall-courier-quality-"));
const snapshot = join(workspace, "dist");
let server;
let browser;
const evidence = {
  sourceSha: execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
  }).trim(),
  capturedAt: new Date().toISOString(),
  node: process.version,
  scope:
    "Portal courier only; same auditJourney, surfaceProbe and auditRatchet as existing menu gate. No storefront/PUB03 certification. Existing dist copied; no build and no baseline write.",
  results: [],
};
try {
  await cp(join(root, "apps/menu/dist"), snapshot, { recursive: true });
  const files = [];
  async function collect(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await collect(path);
      else files.push(path);
    }
  }
  await collect(snapshot);
  const digest = createHash("sha256");
  for (const file of files.sort()) {
    digest.update(file.slice(snapshot.length)).update(await readFile(file));
  }
  evidence.artifact = {
    sha256: digest.digest("hex"),
    files: files.length,
    courierBuiltAt: (
      await stat(join(snapshot, "courier.html"))
    ).mtime.toISOString(),
  };
  const port = await availablePort();
  server = createSpaServer(snapshot);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const debuggingPort = await availablePort();
  browser = launchBrowser({
    debuggingPort,
    userDataDirectory: join(workspace, "profile"),
  });
  const version = await waitForBrowserJson({
    url: `http://127.0.0.1:${debuggingPort}/json/version`,
    timeoutMs: 60_000,
    code: "COURIER_QUALITY_BROWSER",
    browser,
    browserOutput: captureOutput(browser),
  });
  evidence.browser = version.Browser;
  for (const id of ["courier-portal", "courier-portal-dark"]) {
    evidence.results.push(
      await auditJourney({
        browserHttpUrl: `http://127.0.0.1:${debuggingPort}`,
        previewUrl: `http://127.0.0.1:${port}`,
        journey: JOURNEYS.find((journey) => journey.id === id),
        viewport: {
          name: "mobile",
          width: 390,
          height: 844,
          deviceScaleFactor: 1,
        },
      }),
    );
  }
  evidence.ratchet = await auditRatchet(evidence.results, {
    update: false,
    scoped: true,
  });
  evidence.navigationMotion = await auditNavigationMotion(
    `http://127.0.0.1:${debuggingPort}`,
    snapshot,
  );
  evidence.failures = [
    ...evidence.results.flatMap((result) =>
      result.hardFailures.map((failure) => `${result.journey}: ${failure}`),
    ),
    ...evidence.ratchet.failures,
    ...evidence.navigationMotion.failures,
  ];
  evidence.status = evidence.failures.length ? "failed" : "passed";
} catch (error) {
  evidence.status = "error";
  evidence.error = String(error.stack ?? error);
} finally {
  evidence.cleanup = { status: "passed", failures: [] };
  const cleanup = async (label, action) => {
    try {
      await action();
    } catch (error) {
      evidence.cleanup.status = "failed";
      evidence.cleanup.failures.push({
        label,
        code: error.code ?? error.message,
      });
      evidence.status = "error";
    }
  };
  await cleanup("browser", async () => {
    await stopBrowser(browser);
    if (browser && browser.exitCode === null && browser.signalCode === null)
      throw new Error("BROWSER_EXIT_UNCONFIRMED");
  });
  if (server) await cleanup("server", () => stopPreview(server));
  await cleanup("temporary-workspace", async () => {
    const tempRoot = resolve(tmpdir()) + sep;
    if (!resolve(workspace).startsWith(tempRoot + "mawall-courier-quality-"))
      throw new Error("Unsafe temporary cleanup target");
    await rm(workspace, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 250,
    });
  });
  await mkdir(dirname(report), { recursive: true });
  await writeFile(report, JSON.stringify(evidence, null, 2) + "\n");
}
console.log(
  JSON.stringify(
    {
      status: evidence.status,
      report,
      failures: evidence.failures,
      error: evidence.error,
      results: evidence.results.map(
        ({ journey, measurement, hardFailures }) => ({
          journey,
          steps: measurement.steps,
          typedFields: measurement.typedFields,
          abandonment: measurement.abandonment,
          hardFailures,
        }),
      ),
    },
    null,
    2,
  ),
);
if (evidence.status !== "passed") process.exitCode = 1;
