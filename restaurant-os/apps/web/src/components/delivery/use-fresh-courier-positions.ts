import { useEffect, useMemo, useReducer } from "react";
import type { DeliveryCourier } from "../../lib/api";
import {
  COURIER_POSITION_FRESH_MS,
  courierPositionState,
} from "./courier-report.js";

/** One deadline for the whole fleet, independent of successful polling/SSE.
 * Cache snapshots remain untouched. Deliveries/geometry never enter this work.
 */
export function useFreshCourierPositions(
  couriers: DeliveryCourier[],
  clockOffsetMs: number,
): DeliveryCourier[] {
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  // Rejected timestamps never become live just because time passed. A new
  // snapshot (or a new server clock reference) must establish eligibility.
  const snapshot = useMemo(
    () => ({ couriers, receivedAt: Date.now() + clockOffsetMs }),
    [couriers, clockOffsetMs],
  );
  const projection = useMemo(() => {
    const now = Date.now() + clockOffsetMs;
    let deadline = Infinity;
    let changed = false;
    const projected = snapshot.couriers.map((courier) => {
      if (!courier.position) return courier;
      if (
        courierPositionState(courier, snapshot.receivedAt)?.live &&
        courierPositionState(courier, now)?.live
      ) {
        deadline = Math.min(
          deadline,
          Date.parse(courier.lastPositionAt!) + COURIER_POSITION_FRESH_MS + 1,
        );
        return courier;
      }
      changed = true;
      return { ...courier, position: null };
    });
    return { couriers: changed ? projected : snapshot.couriers, deadline };
  }, [snapshot, clockOffsetMs, revision]);

  useEffect(() => {
    let timer: number | null = null;
    const cancel = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = null;
    };
    const resume = () => {
      cancel();
      if (!document.hidden) refresh();
    };
    // Hidden tabs do not reconcile expired markers. Resume revalidates against
    // actual server time and the original eligibility, never extends the TTL.
    if (!document.hidden && Number.isFinite(projection.deadline)) {
      timer = window.setTimeout(() => {
        timer = null;
        if (!document.hidden) refresh();
      }, Math.max(1, projection.deadline - (Date.now() + clockOffsetMs)));
    }
    document.addEventListener("visibilitychange", resume);
    return () => {
      cancel();
      document.removeEventListener("visibilitychange", resume);
    };
  }, [projection.deadline, clockOffsetMs, revision]);
  return projection.couriers;
}
