import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import { loginMotionAssets } from "./login-motion-assets";

type DataConnection = EventTarget & { saveData?: boolean };

/** Blender renders once; the login decodes the silent H.264 loop natively. */
export function LoginMotion() {
  const { t } = useTranslation();
  const sceneRef = useRef<HTMLDivElement>(null);
  const posterRef = useRef<HTMLImageElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const syncRef = useRef<(interactive?: boolean) => void>(() => {});
  const userPausedRef = useRef(false);
  const posterReadyRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [hasFrame, setHasFrame] = useState(false);
  const [canControl, setCanControl] = useState(false);

  useEffect(() => {
    const scene = sceneRef.current;
    const video = videoRef.current;
    if (!scene || !video || typeof window.matchMedia !== "function") return;
    const shell = scene.closest<HTMLElement>(".login-shell");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const mobile = window.matchMedia("(max-width: 820px), (pointer: coarse)");
    // The 140 px phone band keeps the still poster: pause would cover the art.
    const lowBand = window.matchMedia("(max-width: 820px) and (max-height: 700px)");
    const connection = (
      navigator as Navigator & { connection?: DataConnection }
    ).connection;
    let inView = typeof IntersectionObserver === "undefined";
    let scheduled: (() => void) | undefined;
    let autoplayBlocked = false;
    let policyReady = false;
    let failed = false;
    let disposed = false;
    // Also covers a poster already decoded from the browser cache.
    posterReadyRef.current = Boolean(
      posterRef.current?.complete && posterRef.current.naturalWidth > 0,
    );
    video.muted = true;
    video.defaultMuted = true;

    const cancelStart = () => {
      scheduled?.();
      scheduled = undefined;
    };
    const restricted = () =>
      !policyReady ||
      reducedMotion.matches ||
      lowBand.matches ||
      connection?.saveData === true ||
      document.documentElement.dataset.rosPower === "lite";
    const visible = () =>
      inView && !document.hidden && shell?.dataset.authKeyboard !== "true";
    const release = () => {
      if (!video.hasAttribute("src")) return;
      video.removeAttribute("src");
      video.load();
      setHasFrame(false);
    };
    const start = () => {
      scheduled = undefined;
      if (
        disposed ||
        restricted() ||
        !visible() ||
        userPausedRef.current ||
        failed
      )
        return;
      if (!video.hasAttribute("src")) {
        // Pick once per loaded source, independent of Retina pixel density.
        video.src = mobile.matches
          ? loginMotionAssets.mobile.video
          : loginMotionAssets.desktop.video;
      }
      void video.play().catch((error: unknown) => {
        if (
          disposed ||
          (error instanceof DOMException && error.name === "AbortError") ||
          restricted() ||
          !visible() ||
          userPausedRef.current
        )
          return;
        // Safari may require a gesture. Keep the poster and offer Play.
        autoplayBlocked = true;
        setPlaying(false);
      });
    };
    const sync = (interactive = false) => {
      if (disposed) return;
      const limited = restricted();
      setCanControl(!limited && !failed && posterReadyRef.current);
      if (limited || !visible() || userPausedRef.current) {
        cancelStart();
        video.pause();
        if (limited) release();
        return;
      }
      if (!posterReadyRef.current || failed) return;
      if (interactive) {
        cancelStart();
        autoplayBlocked = false;
        start();
        return;
      }
      if (autoplayBlocked || scheduled || !video.paused) return;
      // Give the image and form first use of the network and main thread.
      if (typeof window.requestIdleCallback === "function") {
        const handle = window.requestIdleCallback(start, { timeout: 1500 });
        scheduled = () => window.cancelIdleCallback(handle);
      } else {
        const handle = window.setTimeout(start, 180);
        scheduled = () => window.clearTimeout(handle);
      }
    };
    syncRef.current = sync;
    const onPlaying = () => {
      if (restricted() || !visible() || userPausedRef.current) {
        video.pause();
        return;
      }
      setHasFrame(true);
      setPlaying(true);
    };
    const onPause = () => setPlaying(false);
    const onError = () => {
      failed = true;
      cancelStart();
      setPlaying(false);
      setCanControl(false);
      release();
    };
    video.addEventListener("playing", onPlaying);
    video.addEventListener("pause", onPause);
    video.addEventListener("error", onError);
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
    // Resolve the existing device policy before any decorative video request.
    // This chunk stays local to the login experiment instead of every route.
    void import("../lib/power-mode")
      .then(({ startPowerMode }) => {
        if (!disposed) return startPowerMode();
      })
      .then(() => {
        if (disposed) return;
        policyReady = true;
        sync();
      })
      .catch(() => {
        // A failed or unresolved device policy keeps the lightweight poster.
      });
    return () => {
      disposed = true;
      syncRef.current = () => {};
      cancelStart();
      intersection?.disconnect();
      policyObserver.disconnect();
      reducedMotion.removeEventListener("change", refresh);
      lowBand.removeEventListener("change", refresh);
      document.removeEventListener("visibilitychange", refresh);
      connection?.removeEventListener("change", refresh);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("error", onError);
      video.pause();
      if (video.hasAttribute("src")) {
        video.removeAttribute("src");
        video.load();
      }
    };
  }, []);

  return (
    <>
      <div
        ref={sceneRef}
        className="login-motion-scene"
        data-has-frame={hasFrame ? "true" : undefined}
        aria-hidden="true"
      >
        <picture>
          <source
            media="(max-width: 820px), (pointer: coarse)"
            srcSet={loginMotionAssets.mobile.poster}
            width={loginMotionAssets.mobile.width}
            height={loginMotionAssets.mobile.height}
          />
          <img
            ref={posterRef}
            className="login-motion-poster"
            src={loginMotionAssets.desktop.poster}
            width={loginMotionAssets.desktop.width}
            height={loginMotionAssets.desktop.height}
            alt=""
            fetchPriority="high"
            decoding="async"
            draggable={false}
            onLoad={() => {
              posterReadyRef.current = true;
              syncRef.current();
            }}
          />
        </picture>
        <video
          ref={videoRef}
          className="login-motion-video"
          width={loginMotionAssets.desktop.width}
          height={loginMotionAssets.desktop.height}
          muted
          loop
          playsInline
          preload="none"
          disablePictureInPicture
          disableRemotePlayback
          tabIndex={-1}
        />
      </div>
      {canControl && (
        <button
          type="button"
          className="login-motion-control"
          aria-label={t(playing ? "auth.loginV5.pause" : "auth.loginV5.play")}
          onClick={() => {
            userPausedRef.current = playing;
            syncRef.current(!playing);
          }}
        >
          {playing ? (
            <Pause size={16} aria-hidden="true" />
          ) : (
            <Play size={16} aria-hidden="true" />
          )}
        </button>
      )}
    </>
  );
}
