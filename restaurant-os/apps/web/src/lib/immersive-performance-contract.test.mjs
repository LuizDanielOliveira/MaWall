import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [policy, platform, platformStyles, brain, brainStyles] =
  await Promise.all([
    readFile(new URL("./immersive-performance.ts", import.meta.url), "utf8"),
    readFile(new URL("../pages/PlatformUniverse.tsx", import.meta.url), "utf8"),
    readFile(new URL("../pages/platform-accounts.css", import.meta.url), "utf8"),
    readFile(
      new URL("../components/brain/CerebroImersivo.tsx", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../components/brain/sinapse-live.css", import.meta.url),
      "utf8",
    ),
  ]);

test("immersive render policy caps DPR and reacts to motion and visibility", () => {
  assert.match(policy, /MOBILE_DPR_CAP\s*=\s*1\.25/);
  assert.match(policy, /DESKTOP_DPR_CAP\s*=\s*1\.75/);
  assert.match(policy, /prefers-reduced-motion:\s*reduce/);
  assert.match(policy, /document\.addEventListener\("visibilitychange"/);
  assert.match(
    policy,
    /shouldAnimate:\s*isDocumentVisible\s*&&\s*!prefersReducedMotion/,
  );
});

test("platform universe switches its fiber loop to on-demand rendering", () => {
  assert.match(platform, /useImmersiveRenderPolicy\(\)/);
  assert.match(platform, /dpr=\{dpr\}/);
  assert.match(
    platform,
    /frameloop=\{shouldAnimate\s*\?\s*"always"\s*:\s*"demand"\}/,
  );
  assert.match(platform, /speed=\{shouldAnimate\s*\?\s*0\.4\s*:\s*0\}/);
  assert.doesNotMatch(platform, /dpr=\{\[1,\s*2\]\}/);
  assert.doesNotMatch(platform, /setInterval\s*\(/);
  assert.doesNotMatch(platform, /setTick/);
  assert.match(platform, /if \(!continuous\) invalidate\(\)/);
  assert.match(platform, /continuous=\{shouldAnimate\}/);
  assert.match(
    platformStyles,
    /@media \(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.pu-live\.on::before[\s\S]*?animation:\s*none/,
  );
});

test("Sinapse live graph is event-driven DOM/SVG and owns no render loop", () => {
  assert.doesNotMatch(brain, /@react-three|from\s+["']three|<Canvas/);
  assert.match(brain, /className="slg-graph-panel"/);
  assert.match(brain, /<svg/);
  assert.match(brain, /visibleHubs\.slice\(0,\s*24\)/);
  assert.match(brain, /document\.addEventListener\("visibilitychange"/);
  assert.match(brain, /prefers-reduced-motion:\s*reduce/);
  assert.match(brain, /sessionStorage\.getItem\("ros-sinapse-demo"\)/);
  assert.doesNotMatch(brain, /Math\.random\s*\(/);
  assert.doesNotMatch(brain, /requestAnimationFrame\s*\(/);
  assert.doesNotMatch(brain, /cancelAnimationFrame\s*\(/);
  assert.match(
    brainStyles,
    /@media \(prefers-reduced-motion:\s*reduce\)[\s\S]*?animation-duration:\s*0\.01ms/,
  );
  assert.match(
    brainStyles,
    /\.slg-packet-flight\.is-snapshot\s*\{[\s\S]*?animation:\s*none/,
  );
  assert.match(brainStyles, /animation-play-state:\s*paused/);
});
