import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

/*
 * O CONTRATO DO MASCOTE DA SINAPSE, pelo codigo (o jsdom nao desenha canvas
 * nem roda WebAssembly): o que o app escreve no arquivo Rive, quem pode
 * importar o runtime e a aprovacao do hash da exportacao gratuita. A abertura
 * oficial do Rive deve aparecer inteira, sem supressao ou recorte.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const contract = read("../components/brain/sinapse-mascot-contract.ts");
const feature = read("../components/brain/sinapse-mascot-enabled.ts");
const assetPolicy = read("../components/brain/sinapse-mascot-asset-policy.ts");
const runtime = read("../components/brain/sinapse-mascot-runtime.ts");
const mascot = read("../components/brain/SinapseMascot.tsx");
const navIcon = read("../components/brain/SinapseNavIcon.tsx");
const navMascot = read("../components/brain/SinapseNavMascot.tsx");
const statusStore = read("../components/brain/sinapse-mascot-status.ts");
const home = read("../components/brain/SinapseHome.tsx");
const chat = read("../components/brain/BrainChat.tsx");
const shell = read("../components/layout/AppShell.tsx");
const css = read("../components/brain/sinapse-mascot.css");

const rivFile = new URL(
  "../../public/assets/sinapse/sinapse-mascot.riv",
  import.meta.url,
);
const stillFile = new URL(
  "../../public/assets/sinapse/sinapse-mascot-still.webp",
  import.meta.url,
);

test("the app writes exactly the view model contract of the Rive file", () => {
  for (const status of ["idle", "focused", "thinking", "searching", "responding", "success", "error"]) {
    assert.match(contract, new RegExp(`\\| "${status}"`), `status ${status}`);
  }
  for (const [kind, name] of [
    ["enum", "status"],
    ["enum", "variant"],
    ["number", "lookX"],
    ["number", "lookY"],
    ["boolean", "hovered"],
    ["boolean", "pressed"],
    ["number", "motionIntensity"],
    ["boolean", "reducedMotion"],
  ]) {
    assert.match(runtime, new RegExp(`model\\.${kind}\\("${name}"\\)`), `${kind} ${name}`);
  }
  assert.match(contract, /"greet" \| "blink" \| "tap" \| "celebrate"/);
  assert.match(contract, /SINAPSE_MASCOT_ARTBOARD = "Mascot"/);
  assert.match(contract, /SINAPSE_MASCOT_STATE_MACHINE = "Mascot"/);
});

test("the Rive runtime is one lazy chunk, served by the app itself", () => {
  for (const [name, source] of [["SinapseMascot", mascot], ["SinapseNavIcon", navIcon], ["SinapseNavMascot", navMascot], ["contract", contract], ["status", statusStore]]) {
    assert.doesNotMatch(source, /from "@rive-app\//, `${name} must not import the runtime statically`);
  }
  assert.match(mascot, /import\("\.\/sinapse-mascot-runtime"\)/);
  // The lite runtime renders this approved opening as a black square; the
  // full official canvas runtime is required to display the Rive wordmark.
  assert.match(runtime, /from "@rive-app\/canvas"/);
  assert.doesNotMatch(runtime, /canvas-lite/);
  assert.match(runtime, /rive\.wasm\?url/);
  assert.match(runtime, /RuntimeLoader\.setWasmUrl\(/);
  assert.match(runtime, /RuntimeLoader\.setWasmFallbackUrl\(/);
  assert.match(runtime, /enableRiveAssetCDN: false/);
  assert.doesNotMatch(runtime, /unpkg|jsdelivr|cdn\.rive/);
});

test("the mascot is decorative, never the only signal, and falls back to a still image", () => {
  assert.match(mascot, /"aria-hidden": "true"/);
  assert.match(mascot, /alt: ""/);
  assert.match(mascot, /SINAPSE_MASCOT_STILL_URL/);
  assert.ok(existsSync(stillFile), "the transparent still image ships with the app");
  // a failed runtime, WASM or file keeps the image: the load promise is caught
  assert.match(mascot, /\.catch\(\(\) => \{/);
  // the sidebar chunk failing to load must not reach the shell error boundary
  assert.match(navIcon, /\.catch\(\(\) => \(\{ default: StaticNavIcon \}\)\)/);
  // the entry chunk only carries the switch: the live icon and its state arrive on demand
  assert.match(navIcon, /import\("\.\/SinapseNavMascot"\)/);
  assert.doesNotMatch(navIcon, /sinapse-mascot-status|from "\.\/SinapseMascot"/);
  assert.match(navMascot, /createElement\(SinapseMascot, \{ variant: "sidebar", status, intensity: 0\.6 \}\)/);
  // the chat still says in words what the mascot shows
  assert.match(chat, /aria-live="polite"/);
});

test("no continuous loop for people who asked for less motion or are not looking", () => {
  assert.match(mascot, /prefersReducedMotion/);
  assert.match(mascot, /useSyncExternalStore\(\s*subscribePowerMode,\s*isLowPowerMode,/);
  assert.match(mascot, /isDocumentVisible/);
  assert.match(mascot, /IntersectionObserver/);
  assert.match(mascot, /setPaused\(resting\)/);
  // geometry only: the motion lives in the .riv, not in CSS
  assert.doesNotMatch(css, /@keyframes|animation:/);
});

test("the application state outranks decoration", () => {
  // success only when the server confirmed an action; a cancelled answer is not an error
  assert.match(chat, /if \(!controller\.signal\.aborted\) mascot\.mark\("error"/);
  assert.match(chat, /onDone=\{\(\) => \{[\s\S]{0,160}mascot\.mark\("success"/);
  assert.equal((chat.match(/mascot\.mark\("success"/g) ?? []).length, 1);
  assert.match(chat, /mascot\.reset\(\);/);
  assert.match(statusStore, /base === "thinking" \|\| base === "searching" \|\| base === "responding"\s+\? base/);
  assert.match(chat, /turns\.find\(\(turn\) => turn\.requestId === activeRequestId && turn\.pending\)/);
  assert.match(chat, /activeTurn\?\.streamClaims\?\.length\s+\? "responding"/);
  // looking outside for the answer is its own state, taken from the real progress steps
  assert.match(chat, /searchingWeb\(activeTurn\?\.steps \?\? \[\]\)\s+\? "searching"/);
});

test("the mascot takes the sphere's place without touching the screen around it", () => {
  assert.match(home, /SINAPSE_MASCOT_ACTIVE \? \(/);
  assert.match(home, /<SinapseMascot\s+ref=\{orbRef\}/);
  assert.match(home, /<SinapseOrb ref=\{orbRef\} state=\{orbState\} size="hero" \/>/);
  assert.match(home, /data-sinapse-mascot-zone/);
  assert.match(shell, /id: "ai",\s+group: "system",\s+icon: <SinapseNavIcon \/>/);
  assert.match(navIcon, /<span className="ros-sinapse-mark" aria-hidden="true" \/>/);
  assert.match(chat, /useSinapseGaze\(rootRef, still, turns\.at\(-1\)\?\.id\)/);
  assert.match(css, /\.bchat-mascot\.is-sidebar \{[^}]*overflow: hidden/);
});

test("the mascot cannot be switched on with a file the runtime will not play", () => {
  assert.match(feature, /export const SINAPSE_MASCOT_ENABLED = (?:true|false);/);
  assert.match(contract, /export \{ SINAPSE_MASCOT_ENABLED \} from "\.\/sinapse-mascot-enabled";/);
  assert.match(navIcon, /import \{ SINAPSE_MASCOT_ENABLED \} from "\.\/sinapse-mascot-enabled";/);
  const enabled = /export const SINAPSE_MASCOT_ENABLED = true;/.test(feature);
  if (!existsSync(rivFile)) {
    assert.equal(enabled, false, "no .riv in public/assets/sinapse: the flag must stay off");
    return;
  }
  const bytes = readFileSync(rivFile);
  assert.equal(bytes.subarray(0, 4).toString("latin1"), "RIVE", "not a Rive file");
  // The user accepted the official opening for one exact free-plan export.
  // A new marked file is not implicitly approved and the opening cannot be cropped.
  const marked = ["Watermark", "NuRiveBrandmark", "NuRiveWordmark"]
    .some((mark) => bytes.includes(Buffer.from(mark)));
  if (marked) {
    const approved = /SINAPSE_MASCOT_APPROVED_SPLASH_SHA256: string \| null =\s*"([a-f0-9]{64})"/.exec(assetPolicy)?.[1];
    assert.equal(createHash("sha256").update(bytes).digest("hex"), approved);
    assert.match(runtime, /hash === SINAPSE_MASCOT_APPROVED_SPLASH_SHA256/);
    assert.match(runtime, /if \(!approvedSplash\) throw new Error/);
    assert.match(mascot, /" is-rive-splash"/);
    assert.match(css, /\.bchat-mascot\.is-rive-splash \.bchat-mascot-stage \{\s*inset: 0;\s*inline-size: 100%;\s*block-size: 100%;/);
    assert.match(css, /\.bchat-mascot\.is-rive-splash \.bchat-mascot-stage \{\s*opacity: 1;/);
  }
  for (const name of ["SinapseMascot", "status", "searching", "variant", "lookX", "lookY", "hovered", "pressed", "motionIntensity", "reducedMotion", "greet", "blink", "tap", "celebrate"]) {
    assert.ok(bytes.includes(Buffer.from(name)), `view model name missing in the .riv: ${name}`);
  }
});
