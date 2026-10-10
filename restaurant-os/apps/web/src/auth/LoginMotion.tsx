import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { loginMotionAssets } from "./login-motion-assets";
import { createMotionWorker } from "./brand-motion/create-motion-worker";
import type { BrandMotionPlayer, MotionOps } from "./brand-motion/player";
import "./brand-motion/login-motion.css";

type DataConnection = EventTarget & { saveData?: boolean };
type MotionMessage =
  | {
      type: "key";
      frame: number;
      total: number;
      keys: string[];
      layers: string[];
    }
  | { type: "patches"; first: number; ops: MotionOps[] }
  | { type: "done" }
  | { type: "error"; message?: string };

const FRAME_MS = 1000 / 30;
/** Markup parsed per animation frame while the opening frame mounts under the poster. */
const MOUNT_CHARS = 12_000;
/**
 * Late ticks apply the missed frames together (composed, one paint), up to half a
 * second of them. A longer stall (the main thread was blocked that long) resumes
 * in place: applying seconds of frames at once would itself be a long task.
 */
const MAX_CATCH_UP = 15;
/**
 * The next frame's rAF is armed by a timer this long before it is due: no
 * animation frame (and no rendering pass) runs in between, at 60, 120 or 144 Hz.
 * On a busy or throttled CPU timers fire late; frames that land late move the
 * arming earlier (up to one frame: a plain rAF every vsync), and it relaxes back.
 */
const ARM_EARLY_MS = 6;
const ARM_LATE_MS = 8;
/** Per on-time frame; slow, so a busy or throttled CPU settles on one rAF per vsync. */
const ARM_RELAX_MS = 0.25;
/* Inline glyphs (Lucide's pause/play geometry): two icon chunks fewer in the
   shared preload map that every route of the app downloads. */
const ICON = {
  width: 16,
  height: 16,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};
const PauseGlyph = () => (
  <svg {...ICON}>
    <rect x="14" y="4" width="4" height="16" rx="1" />
    <rect x="6" y="4" width="4" height="16" rx="1" />
  </svg>
);
const PlayGlyph = () => (
  <svg {...ICON}>
    <polygon points="6 3 20 12 6 21 6 3" />
  </svg>
);

/** How long a tap on the illustration keeps the pause control visible (touch has no hover). */
const TOUCH_REVEAL_MS = 4000;
/**
 * A login left open all day (a restaurant terminal): after this long without any
 * interaction the film finishes its loop, parks on the opening frame and costs
 * nothing (no rAF, no timer, only passive input listeners) until someone moves.
 */
const IDLE_MS = 60_000;
/**
 * Self-protection: the film may never cost a device its smoothness. Over each
 * window, if more than this share of the frames had to be skipped (composed into
 * a later tick), and it happens in consecutive windows, the device cannot keep
 * 30 fps here: back to the still poster for this page view.
 */
const SLOW_WINDOW_MS = 3000;
const SLOW_SHARE = 0.4;
const SLOW_WINDOWS = 2;
const INPUTS = [
  "pointermove",
  "pointerdown",
  "keydown",
  "wheel",
  "touchstart",
] as const;

/**
 * The brand motion is a live vector illustration: a worker computes the film once
 * (src/auth/brand-motion) and this component only applies each frame's DOM
 * operations to inline SVG (one root per film layer, in a shadow root). The vector
 * poster (the same opening frame) is the LCP and stays whenever motion is not
 * allowed. scripts/bench-login-motion.mjs measures the cost.
 */
export function LoginMotion() {
  const { t } = useTranslation();
  const sceneRef = useRef<HTMLDivElement>(null);
  const liveRef = useRef<HTMLDivElement>(null);
  const posterRef = useRef<HTMLImageElement>(null);
  const syncRef = useRef<(interactive?: boolean) => void>(() => {});
  const userPausedRef = useRef(false);
  const posterReadyRef = useRef(false);
  const [paused, setPaused] = useState(false);
  const [live, setLive] = useState(false);
  const [canControl, setCanControl] = useState(false);

  useEffect(() => {
    const scene = sceneRef.current;
    const host = liveRef.current;
    if (!scene || !host || typeof window.matchMedia !== "function") return;
    const shell = scene.closest<HTMLElement>(".login-shell");
    const visual = scene.closest<HTMLElement>(".login-visual");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    // The 140 px phone band keeps the still poster: pause would cover the art.
    const lowBand = window.matchMedia(
      "(max-width: 820px) and (max-height: 700px)",
    );
    const connection = (
      navigator as Navigator & { connection?: DataConnection }
    ).connection;
    let inView = typeof IntersectionObserver === "undefined";
    let policyReady = false;
    // Only a lite mode the person CHOSE keeps the poster. The automatic lite of a
    // Mac that cannot prove an Apple chip (lib/power-mode) exists to stop
    // decorations that restyle forever; this film patches a few attributes,
    // parks itself when idle and gives up on its own if the device lags.
    let powerPreference: (() => string) | undefined;
    // No module worker, no live illustration: the vector poster stays.
    let failed = typeof Worker !== "function";
    let disposed = false;
    let scheduled: (() => void) | undefined;
    let worker: Worker | undefined;
    let player: BrandMotionPlayer | undefined;
    // The player code loads beside the worker, never in the login's initial bundle;
    // patches that arrive before it are kept in order.
    let playerModule: Promise<typeof import("./brand-motion/player")> | undefined;
    let pendingPatches: Array<[number, MotionOps[]]> = [];
    let mounting = 0;
    let looping = 0;
    let arming = 0;
    let running = false;
    let early = ARM_EARLY_MS;
    // Pace watchdog (SLOW_*): frames applied and frames skipped in the window.
    let windowStart = -1;
    let windowFrames = 0;
    let windowSkipped = 0;
    let slowWindows = 0;
    // Inactivity: rAF time of the last input (-1 = take the next tick's), whether
    // the loop is finishing its lap to park, and whether it is parked.
    let lastInput = -1;
    let draining = false;
    let parked = false;
    let revealed = false;
    let anchor = -1;
    let advanced = 0;
    let revealTimer = 0;
    // Also covers a poster already decoded from the browser cache.
    posterReadyRef.current = Boolean(
      posterRef.current?.complete && posterRef.current.naturalWidth > 0,
    );

    const restricted = () =>
      !policyReady ||
      reducedMotion.matches ||
      lowBand.matches ||
      connection?.saveData === true ||
      powerPreference?.() === "lite";
    const visible = () =>
      inView && !document.hidden && shell?.dataset.authKeyboard !== "true";
    const cancelStart = () => {
      scheduled?.();
      scheduled = undefined;
    };
    const stopLoop = () => {
      running = false;
      if (looping) cancelAnimationFrame(looping);
      looping = 0;
      window.clearTimeout(arming);
      arming = 0;
    };
    const release = () => {
      cancelStart();
      stopLoop();
      if (mounting) cancelAnimationFrame(mounting);
      mounting = 0;
      worker?.terminate();
      worker = undefined;
      player = undefined;
      playerModule = undefined;
      pendingPatches = [];
      revealed = false;
      parked = false;
      draining = false;
      lastInput = -1;
      host.shadowRoot?.replaceChildren();
      host.replaceChildren();
      setLive(false);
    };
    const fail = () => {
      failed = true;
      release();
      setCanControl(false);
    };
    // Anything that throws while the film runs (a malformed operation, a layer
    // node an extension removed) must not freeze it half applied: back to the
    // poster, worker gone, no retry.
    const guarded =
      <A extends unknown[]>(step: (...args: A) => void) =>
      (...args: A) => {
        try {
          step(...args);
        } catch {
          fail();
        }
      };
    // 30 fps on any display: a frame is applied only when its time has come, and a
    // late tick applies every missed frame in one task (one paint), never lagging.
    const tick = guarded((now: number) => {
      looping = 0;
      if (!running || !player) return;
      if (lastInput < 0) lastInput = now;
      if (!draining && now - lastInput > IDLE_MS) draining = true;
      if (anchor < 0) {
        anchor = now;
        advanced = 0;
      } else {
        const behind = Math.floor((now - anchor + 2) / FRAME_MS) - advanced;
        if (behind > MAX_CATCH_UP) {
          anchor = now;
          advanced = 0;
          windowStart = -1;
        } else if (behind > 0) {
          // idle: finish the lap and stop exactly on the opening frame
          const target = draining
            ? Math.min(
                behind,
                (loginMotionAssets.frame - player.frame + player.total) %
                  player.total,
              )
            : behind;
          const moved = player.advance(target);
          advanced += moved;
          // The worker has not delivered those frames yet: hold, never lag behind.
          if (moved < target) {
            anchor = now;
            advanced = 0;
          } else {
            const late = now - (anchor + advanced * FRAME_MS);
            early =
              behind > 1 || late > ARM_LATE_MS
                ? Math.min(FRAME_MS, early + late)
                : Math.max(ARM_EARLY_MS, early - ARM_RELAX_MS);
            if (windowStart < 0) {
              windowStart = now;
              windowFrames = 0;
              windowSkipped = 0;
            } else {
              windowFrames += moved;
              windowSkipped += moved - 1;
              if (now - windowStart >= SLOW_WINDOW_MS) {
                slowWindows =
                  windowSkipped > SLOW_SHARE * windowFrames ? slowWindows + 1 : 0;
                windowStart = now;
                windowFrames = 0;
                windowSkipped = 0;
                if (slowWindows >= SLOW_WINDOWS) {
                  fail();
                  return;
                }
              }
            }
          }
        }
      }
      if (draining && player.frame === loginMotionAssets.frame) {
        // parked: no rAF, no timer until an input (onInput) wakes it
        stopLoop();
        draining = false;
        parked = true;
        return;
      }
      const wait = anchor + (advanced + 1) * FRAME_MS - now - early;
      if (wait > 1) arming = window.setTimeout(armed, wait);
      else looping = requestAnimationFrame(tick);
    });
    // Between frames: parse what the next frame inserts, then ask for its rAF.
    const armed = guarded(() => {
      arming = 0;
      if (!running) return;
      player?.prepareNext();
      looping = requestAnimationFrame(tick);
    });
    const play = () => {
      if (running || !revealed || parked) return;
      running = true;
      anchor = -1;
      windowStart = -1;
      early = ARM_EARLY_MS;
      looping = requestAnimationFrame(tick);
    };
    // The opening frame mounts in slices UNDER the opaque poster; the swap is one
    // attribute, with everything already painted.
    const mount = guarded(() => {
      mounting = 0;
      if (!player) return;
      if (!player.mountStep(MOUNT_CHARS)) {
        mounting = requestAnimationFrame(mount);
        return;
      }
      revealed = true;
      setLive(true);
      sync();
    });
    const onMessage = guarded((event: MessageEvent<MotionMessage>) => {
      const data = event.data;
      if (disposed || !worker) return;
      if (data.type === "key") {
        const loading = playerModule;
        if (!loading) return fail();
        const { keys, frame, total, layers } = data;
        void loading.then(
          guarded(({ BrandMotionPlayer: Player }) => {
            // A release in between (policy change, unmount) discards this result.
            if (disposed || playerModule !== loading || player) return;
            player = new Player(host, keys, frame, total, loginMotionAssets.viewBox);
            player.setKeyframe(layers);
            for (const [first, ops] of pendingPatches) player.addPatches(first, ops);
            pendingPatches = [];
            mounting = requestAnimationFrame(mount);
          }),
        );
      } else if (data.type === "patches") {
        if (player) player.addPatches(data.first, data.ops);
        else pendingPatches.push([data.first, data.ops]);
      } else if (data.type === "done") {
        worker.terminate();
        worker = undefined;
      } else fail();
    });
    // Any input keeps the film alive; a parked film resumes from the opening frame.
    const onInput = () => {
      lastInput = -1;
      draining = false;
      if (!parked) return;
      parked = false;
      sync();
    };
    const start = () => {
      scheduled = undefined;
      if (
        disposed ||
        worker ||
        player ||
        playerModule ||
        failed ||
        restricted() ||
        !visible() ||
        userPausedRef.current
      )
        return;
      try {
        worker = createMotionWorker();
      } catch {
        fail();
        return;
      }
      const loading = import("./brand-motion/player");
      playerModule = loading;
      loading.catch(() => {
        if (playerModule === loading) fail();
      });
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", fail);
      worker.addEventListener("messageerror", fail);
      // The worker opens on the poster's frame: poster → motion has no jump.
      worker.postMessage({ type: "start", start: loginMotionAssets.frame });
    };
    const sync = (interactive = false) => {
      if (disposed) return;
      const limited = restricted();
      setCanControl(!limited && !failed && posterReadyRef.current);
      if (limited) {
        if (worker || player || playerModule) release();
        cancelStart();
        return;
      }
      if (!visible() || userPausedRef.current) {
        cancelStart();
        stopLoop();
        return;
      }
      if (!posterReadyRef.current || failed) return;
      if (revealed) {
        play();
        return;
      }
      // The worker is already preparing the opening frame.
      if (worker || player || playerModule) return;
      if (interactive) {
        cancelStart();
        start();
        return;
      }
      if (scheduled) return;
      // Give the poster and the form first use of the network and main thread.
      if (typeof window.requestIdleCallback === "function") {
        const handle = window.requestIdleCallback(start, { timeout: 1500 });
        scheduled = () => window.cancelIdleCallback(handle);
      } else {
        const handle = window.setTimeout(start, 180);
        scheduled = () => window.clearTimeout(handle);
      }
    };
    syncRef.current = sync;
    // Touch has no hover: a tap on the illustration shows the pause control. That
    // tap only shows it: the control takes taps once the tap that revealed it has
    // ended in its click, which the browser already aimed at the panel (a touch
    // click is hit-tested after touchend, when the control would be live already).
    let touching = false;
    const onPointerDown = (event: PointerEvent) => {
      if (!visual || event.pointerType === "mouse") return;
      touching = true;
      visual.dataset.motionReveal = "true";
      window.clearTimeout(revealTimer);
      revealTimer = window.setTimeout(() => {
        delete visual.dataset.motionReveal;
        delete visual.dataset.motionArmed;
      }, TOUCH_REVEAL_MS);
    };
    const onClick = () => {
      if (!visual || !touching) return;
      touching = false;
      if (visual.dataset.motionReveal === "true") visual.dataset.motionArmed = "true";
    };
    visual?.addEventListener("pointerdown", onPointerDown);
    visual?.addEventListener("click", onClick);
    for (const type of INPUTS)
      window.addEventListener(type, onInput, { capture: true, passive: true });
    // focus moving into the form (keyboard, autofill, a password manager)
    document.addEventListener("focusin", onInput, { passive: true });
    const refresh = () => sync();
    const policyObserver = new MutationObserver(refresh);
    policyObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-ros-power"],
    });
    if (shell)
      policyObserver.observe(shell, {
        attributes: true,
        attributeFilter: ["data-auth-keyboard"],
      });
    const intersection =
      typeof IntersectionObserver === "undefined"
        ? undefined
        : new IntersectionObserver(
            ([entry]) => {
              inView = entry.isIntersecting;
              sync();
            },
            { threshold: 0.05 },
          );
    intersection?.observe(scene);
    reducedMotion.addEventListener("change", refresh);
    lowBand.addEventListener("change", refresh);
    document.addEventListener("visibilitychange", refresh);
    connection?.addEventListener("change", refresh);
    sync();
    // Resolve the existing device policy before any decorative work starts.
    // This chunk stays local to the login experiment instead of every route.
    void import("../lib/power-mode")
      .then(({ startPowerMode, readPowerPreference }) => {
        if (disposed) return;
        powerPreference = () => readPowerPreference();
        return startPowerMode();
      })
      .then(() => {
        if (disposed) return;
        policyReady = true;
        sync();
      })
      .catch(() => {
        // A failed or unresolved device policy keeps the vector poster.
      });
    return () => {
      release();
      disposed = true;
      syncRef.current = () => {};
      window.clearTimeout(revealTimer);
      if (visual) {
        delete visual.dataset.motionReveal;
        delete visual.dataset.motionArmed;
      }
      visual?.removeEventListener("pointerdown", onPointerDown);
      visual?.removeEventListener("click", onClick);
      for (const type of INPUTS)
        window.removeEventListener(type, onInput, { capture: true });
      document.removeEventListener("focusin", onInput);
      intersection?.disconnect();
      policyObserver.disconnect();
      reducedMotion.removeEventListener("change", refresh);
      lowBand.removeEventListener("change", refresh);
      document.removeEventListener("visibilitychange", refresh);
      connection?.removeEventListener("change", refresh);
    };
  }, []);

  return (
    <>
      <div
        ref={sceneRef}
        className="login-motion-scene"
        data-live={live ? "true" : undefined}
        aria-hidden="true"
      >
        <div ref={liveRef} className="login-motion-art login-motion-live" />
        <img
          ref={posterRef}
          className="login-motion-art login-motion-poster"
          src={loginMotionAssets.poster}
          width={loginMotionAssets.size}
          height={loginMotionAssets.size}
          alt=""
          fetchPriority="high"
          decoding="async"
          draggable={false}
          onLoad={() => {
            posterReadyRef.current = true;
            syncRef.current();
          }}
        />
      </div>
      {canControl && (
        <button
          type="button"
          className="login-motion-control"
          aria-label={t(paused ? "auth.loginV5.play" : "auth.loginV5.pause")}
          onClick={() => {
            const pause = !userPausedRef.current;
            userPausedRef.current = pause;
            setPaused(pause);
            syncRef.current(!pause);
          }}
        >
          {paused ? (
            <PlayGlyph />
          ) : (
            <PauseGlyph />
          )}
        </button>
      )}
    </>
  );
}
