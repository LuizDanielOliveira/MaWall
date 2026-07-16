import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [policy, platform, platformStyles, brain, globalStyles] =
  await Promise.all([
    readFile(new URL("./immersive-performance.ts", import.meta.url), "utf8"),
    readFile(new URL("../pages/PlatformUniverse.tsx", import.meta.url), "utf8"),
    readFile(new URL("../pages/platform-accounts.css", import.meta.url), "utf8"),
    readFile(
      new URL("../components/brain/CerebroImersivo.tsx", import.meta.url),
      "utf8",
    ),
    readFile(new URL("../styles.css", import.meta.url), "utf8"),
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

test("brain canvases share one scheduler and never own competing RAF loops", () => {
  assert.match(brain, /useImmersiveFrameScheduler\(shouldAnimate\)/);
  assert.match(brain, /renderer\.setPixelRatio\(dpr\)/);
  assert.match(brain, /subscribeFrame\(drawStars\)/);
  assert.match(brain, /subscribeFrame\(animate\)/);
  assert.doesNotMatch(brain, /requestAnimationFrame\s*\(/);
  assert.doesNotMatch(brain, /cancelAnimationFrame\s*\(/);
  assert.match(policy, /const subscribersRef = useRef\(new Set/);
  assert.match(policy, /for \(const subscriber of subscribersRef\.current\)/);
  assert.match(
    globalStyles,
    /@media \(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.brain-immersive/,
  );
});
