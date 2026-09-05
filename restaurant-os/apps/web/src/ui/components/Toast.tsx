import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  ToastContext,
  type ToastApi,
  type ToastSeverity,
} from "./toast-context";
import "./toast.css";

type ToastItem = {
  id: number;
  message: string;
  severity: ToastSeverity;
  leaving: boolean;
  animateEntry: boolean;
};
type PauseReason = "hover" | "focus";
type ToastClock = {
  remaining: number;
  startedAt: number;
  timer?: number;
  pauses: Set<PauseReason>;
};

const MAX_VISIBLE = 4;
const LEAVE_MS = 160;
const DEFAULT_DURATION: Record<ToastSeverity, number> = {
  success: 3200,
  info: 3200,
  warning: 5000,
  danger: 6000,
};
const reducedMotion = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** Event-owned clocks: React may replay renders/updaters without starting timers. */
function createToastManager(publish: (items: ToastItem[]) => void) {
  let items: ToastItem[] = [];
  let nextId = 1;
  let connection: "new" | "connected" | "disconnected" = "new";
  let hidden = false;
  const clocks = new Map<number, ToastClock>();

  function stop(clock: ToastClock) {
    if (clock.timer === undefined) return;
    window.clearTimeout(clock.timer);
    clock.timer = undefined;
    clock.remaining = Math.max(
      0,
      clock.remaining - (window.performance.now() - clock.startedAt),
    );
  }
  function update(next: ToastItem[]) {
    items = next;
    publish(next);
  }
  function remove(id: number) {
    const clock = clocks.get(id);
    if (clock) stop(clock);
    clocks.delete(id);
    update(items.filter((item) => item.id !== id));
  }
  function schedule(id: number) {
    const clock = clocks.get(id);
    const item = items.find((entry) => entry.id === id);
    if (
      !clock ||
      !item ||
      clock.timer !== undefined ||
      connection !== "connected"
    )
      return;
    if (!item.leaving && (hidden || clock.pauses.size > 0)) return;
    clock.startedAt = window.performance.now();
    clock.timer = window.setTimeout(() => {
      clock.timer = undefined;
      clock.remaining = 0;
      if (item.leaving) remove(id);
      else dismiss(id);
    }, clock.remaining);
  }
  function dismiss(id: number) {
    const clock = clocks.get(id);
    const item = items.find((entry) => entry.id === id);
    if (!clock || !item || item.leaving || connection === "disconnected")
      return;
    stop(clock);
    if (reducedMotion()) {
      remove(id);
      return;
    }
    clock.remaining = LEAVE_MS;
    update(
      items.map((entry) =>
        entry.id === id
          ? { ...entry, leaving: true, animateEntry: false }
          : entry,
      ),
    );
    schedule(id);
  }

  const show: ToastApi["show"] = (message, severity = "info", options) => {
    if (connection === "disconnected") return;
    const requestedDuration = options?.duration ?? DEFAULT_DURATION[severity];
    const duration = Number.isFinite(requestedDuration)
      ? Math.max(0, requestedDuration)
      : DEFAULT_DURATION[severity];
    const existing = items.find(
      (item) => item.message === message && item.severity === severity,
    );
    if (existing) {
      const clock = clocks.get(existing.id)!;
      stop(clock);
      clock.remaining = duration;
      if (existing.leaving) {
        update(
          items.map((item) =>
            item.id === existing.id ? { ...item, leaving: false } : item,
          ),
        );
      }
      schedule(existing.id);
      return;
    }
    const id = nextId++;
    const next = [
      ...items,
      { id, message, severity, leaving: false, animateEntry: true },
    ];
    const evicted = next.splice(0, Math.max(0, next.length - MAX_VISIBLE));
    for (const item of evicted) {
      const clock = clocks.get(item.id);
      if (clock) stop(clock);
      clocks.delete(item.id);
    }
    clocks.set(id, { remaining: duration, startedAt: 0, pauses: new Set() });
    update(next);
    schedule(id);
  };

  return {
    api: {
      show,
      success: (message) => show(message, "success"),
      info: (message) => show(message, "info"),
      warning: (message) => show(message, "warning"),
      danger: (message) => show(message, "danger"),
    } satisfies ToastApi,
    dismiss,
    pause(id: number, reason: PauseReason, paused: boolean) {
      const clock = clocks.get(id);
      const item = items.find((entry) => entry.id === id);
      if (!clock || !item) return;
      if (!item.leaving) stop(clock);
      if (paused) clock.pauses.add(reason);
      else clock.pauses.delete(reason);
      if (!item.leaving) schedule(id);
    },
    setHidden(value: boolean) {
      hidden = value;
      for (const item of items) {
        const clock = clocks.get(item.id)!;
        if (!item.leaving) stop(clock);
        schedule(item.id);
      }
    },
    connect() {
      connection = "connected";
      hidden = document.hidden;
      for (const item of items) schedule(item.id);
    },
    disconnect() {
      connection = "disconnected";
      for (const clock of clocks.values()) stop(clock);
    },
  };
}

/** Portal outside inert dialog roots, with one stable node per visible message. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [items, setItems] = useState<ToastItem[]>([]);
  const slots = useRef(new Map<number, HTMLDivElement>());
  const previousTops = useRef(new Map<number, number>());
  const [manager] = useState(() =>
    createToastManager((next) => {
      previousTops.current = new Map(
        [...slots.current].map(([id, node]) => [
          id,
          node.getBoundingClientRect().top,
        ]),
      );
      setItems(next);
    }),
  );

  useEffect(() => {
    manager.connect();
    const onVisibility = () => manager.setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      manager.disconnect();
    };
  }, [manager]);

  useLayoutEffect(() => {
    const animations = new Set<Animation>();
    const preference = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (!document.hidden && !preference?.matches) {
      for (const [id, node] of slots.current) {
        const before = previousTops.current.get(id);
        if (before === undefined || typeof node.animate !== "function")
          continue;
        const delta = before - node.getBoundingClientRect().top;
        if (Math.abs(delta) < 0.5) continue;
        const animation = node.animate(
          [
            { transform: `translateY(${delta}px)` },
            { transform: "translateY(0)" },
          ],
          { duration: 200, easing: "ease-out", fill: "none" },
        );
        animations.add(animation);
        animation.onfinish = () => {
          animations.delete(animation);
          animation.onfinish = null;
        };
      }
    }
    previousTops.current.clear();
    const cancel = () => {
      for (const animation of animations) {
        animation.onfinish = null;
        animation.cancel();
      }
      animations.clear();
    };
    const onVisibility = () => {
      if (document.hidden) cancel();
    };
    const onPreference = () => {
      if (preference?.matches) cancel();
    };
    document.addEventListener("visibilitychange", onVisibility);
    preference?.addEventListener("change", onPreference);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      preference?.removeEventListener("change", onPreference);
      cancel();
    };
  }, [items]);

  return (
    <ToastContext.Provider value={manager.api}>
      {children}
      {typeof document !== "undefined" &&
        createPortal(
          <div
            className="ros-toast-viewport"
            data-ui-version="2"
            data-ui-scope="portal"
          >
            {items.map((item) => (
              <div
                key={item.id}
                className="ros-toast-slot"
                ref={(node) => {
                  if (node) slots.current.set(item.id, node);
                  else slots.current.delete(item.id);
                }}
                onMouseEnter={() => manager.pause(item.id, "hover", true)}
                onMouseLeave={() => manager.pause(item.id, "hover", false)}
                onFocusCapture={() => manager.pause(item.id, "focus", true)}
                onBlurCapture={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget))
                    manager.pause(item.id, "focus", false);
                }}
              >
                <div
                  className={`ros-toast ros-toast--${item.severity}${item.animateEntry ? " ros-toast--entering" : ""}${item.leaving ? " ros-toast--leaving" : ""}`}
                  role={
                    item.severity === "danger" || item.severity === "warning"
                      ? "alert"
                      : "status"
                  }
                >
                  <span className="ros-toast-message">{item.message}</span>
                  <button
                    type="button"
                    className="ros-toast-close"
                    aria-label={t("ui.toast.close")}
                    onClick={() => manager.dismiss(item.id)}
                  >
                    ×
                  </button>
                </div>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
}
