import { useEffect, useState } from "react";

/** Wall-clock deadlines keep their meaning after sleep or a background tab. */
export function useAuthDeadline(deadline: number | null, active = true) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!deadline || !active) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      clearTimeout(timer);
      const current = Date.now();
      setNow(current);
      if (current < deadline && document.visibilityState !== "hidden") {
        timer = setTimeout(tick, Math.min(1000, deadline - current));
      }
    };
    tick();
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
    };
  }, [deadline, active]);
  return deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0;
}
