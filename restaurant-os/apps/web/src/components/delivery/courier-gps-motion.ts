export type CourierGpsSample = {
  lng: number;
  lat: number;
  at: string | null | undefined;
};

export type CourierGpsPose = {
  lng: number;
  lat: number;
  /** Derived only from two recent, distinct confirmed positions. */
  bearing: number | null;
};

type MarkerPort = {
  render: (pose: CourierGpsPose) => void;
  setMoving: (moving: boolean) => void;
  isVisible: () => boolean;
};
type ConfirmedPoint = { lng: number; lat: number; at: number | null };
type Motion = { from: CourierGpsPose; to: CourierGpsPose; start: number };
type Entry = {
  confirmed: ConfirmedPoint;
  pose: CourierGpsPose;
  motion: Motion | null;
  port: MarkerPort;
};
type Runtime = {
  now: () => number;
  /** Server-synchronized wall clock; animation time itself stays monotonic. */
  wallNow: () => number;
  requestFrame: (callback: () => void) => number;
  cancelFrame: (id: number) => void;
  canAnimate: () => boolean;
};

const DURATION_MS = 900;
const FRAME_MS = 1000 / 30;
const MAX_GAP_MS = 20_000;
const MAX_DISTANCE_METERS = 80;
const MIN_HEADING_METERS = 3;
const RAD = Math.PI / 180;
const longitudeDelta = (from: number, to: number) =>
  ((((to - from) % 360) + 540) % 360) - 180;
const normalizeLongitude = (lng: number) =>
  ((((lng + 180) % 360) + 360) % 360) - 180;

function confirmedPoint(sample: CourierGpsSample): ConfirmedPoint | null {
  if (
    !Number.isFinite(sample.lng) ||
    !Number.isFinite(sample.lat) ||
    Math.abs(sample.lng) > 180 ||
    Math.abs(sample.lat) > 90
  )
    return null;
  const stamp = typeof sample.at === "string" ? Date.parse(sample.at) : NaN;
  return {
    lng: sample.lng,
    lat: sample.lat,
    at: Number.isFinite(stamp) ? stamp : null,
  };
}

function segment(from: ConfirmedPoint, to: ConfirmedPoint) {
  const x =
    longitudeDelta(from.lng, to.lng) *
    RAD *
    Math.cos(((from.lat + to.lat) * RAD) / 2);
  const y = (to.lat - from.lat) * RAD;
  const distance = Math.hypot(x, y) * 6_371_000;
  const gap = from.at !== null && to.at !== null ? to.at - from.at : 0;
  // These are short display transitions, never an inferred route or prediction.
  // Large gaps/jumps (including reconnection) go directly to the confirmed point.
  const continuous =
    gap > 0 &&
    gap <= MAX_GAP_MS &&
    distance <= MAX_DISTANCE_METERS &&
    distance / (gap / 1000) <= 35;
  return { distance, continuous, bearing: Math.atan2(x, y) / RAD };
}

function poseAt(entry: Entry, now: number): CourierGpsPose {
  if (!entry.motion) return entry.pose;
  const { from, to, start } = entry.motion;
  const progress = Math.max(0, Math.min(1, (now - start) / DURATION_MS));
  if (progress === 1) return to;
  const eased = progress * progress * (3 - 2 * progress);
  return {
    lng: normalizeLongitude(
      from.lng + longitudeDelta(from.lng, to.lng) * eased,
    ),
    lat: from.lat + (to.lat - from.lat) * eased,
    bearing:
      from.bearing === null || to.bearing === null
        ? to.bearing
        : from.bearing + (to.bearing - from.bearing) * eased,
  };
}

/** One finite scheduler for all GPS markers. It never extrapolates or polls. */
export function createCourierGpsMotion(runtime: Runtime) {
  const entries = new Map<string, Entry>();
  let frame: number | null = null;
  let disposed = false;
  let lastFrame = -Infinity;
  const cancel = () => {
    if (frame !== null) runtime.cancelFrame(frame);
    frame = null;
  };
  const finish = (entry: Entry) => {
    if (!entry.motion) return;
    entry.pose = entry.motion.to;
    entry.motion = null;
    entry.port.render(entry.pose);
    entry.port.setMoving(false);
  };
  const hasMotion = () => {
    for (const entry of entries.values()) if (entry.motion) return true;
    return false;
  };
  const schedule = () => {
    if (!disposed && frame === null && hasMotion())
      frame = runtime.requestFrame(tick);
  };
  const tick = () => {
    frame = null;
    if (disposed) return;
    const now = runtime.now();
    const animate = runtime.canAnimate();
    if (animate && now - lastFrame < FRAME_MS) {
      schedule();
      return;
    }
    lastFrame = now;
    for (const entry of entries.values()) {
      if (!entry.motion) continue;
      if (
        !animate ||
        !entry.port.isVisible() ||
        now >= entry.motion.start + DURATION_MS
      ) {
        finish(entry);
      } else {
        entry.pose = poseAt(entry, now);
        entry.port.render(entry.pose);
      }
    }
    schedule();
  };
  return {
    update(id: string, sample: CourierGpsSample, port: MarkerPort) {
      if (disposed) return false;
      const point = confirmedPoint(sample);
      if (!point) return false;
      const entry = entries.get(id);
      if (!entry) {
        const pose = { lng: point.lng, lat: point.lat, bearing: null };
        entries.set(id, { confirmed: point, pose, motion: null, port });
        port.render(pose);
        return true;
      }
      entry.port = port;
      const previous = entry.confirmed;
      // A response arriving late must never rewind the map. An unversioned
      // sample cannot replace an already versioned position either.
      if (previous.at !== null && (point.at === null || point.at < previous.at))
        return false;
      const unchanged =
        point.lng === previous.lng && point.lat === previous.lat;
      if (point.at === previous.at && previous.at !== null && !unchanged)
        return false;
      entry.confirmed = point;
      if (unchanged) return false;
      const now = runtime.now();
      const from = poseAt(entry, now);
      const movement = segment(previous, point);
      const wallNow = runtime.wallNow();
      const recent =
        previous.at !== null &&
        point.at !== null &&
        wallNow - previous.at <= 30_000 &&
        wallNow - point.at >= -2_000;
      const confirmedMovement = movement.continuous && recent;
      let bearing = confirmedMovement ? from.bearing : null;
      if (confirmedMovement && movement.distance >= MIN_HEADING_METERS) {
        bearing =
          from.bearing === null
            ? movement.bearing
            : from.bearing + longitudeDelta(from.bearing, movement.bearing);
      }
      const to = { lng: point.lng, lat: point.lat, bearing };
      const remainingDistance = segment(
        { ...previous, lng: from.lng, lat: from.lat },
        point,
      ).distance;
      const animate =
        confirmedMovement &&
        remainingDistance <= MAX_DISTANCE_METERS &&
        (movement.distance >= MIN_HEADING_METERS ||
          (entry.motion !== null && remainingDistance >= MIN_HEADING_METERS)) &&
        runtime.canAnimate() &&
        port.isVisible();
      entry.pose = from;
      entry.motion = { from, to, start: now };
      if (animate) {
        port.setMoving(true);
        schedule();
      } else {
        finish(entry);
        if (!hasMotion()) cancel();
      }
      return true;
    },
    /** Reapply visual bearing after map rotation or marker markup replacement. */
    refresh(id?: string) {
      if (disposed) return;
      for (const [key, entry] of entries) {
        if (id === undefined || id === key) entry.port.render(entry.pose);
      }
    },
    remove(id: string) {
      const entry = entries.get(id);
      if (entry?.motion) entry.port.setMoving(false);
      entries.delete(id);
      if (!hasMotion()) cancel();
    },
    /** Background/hidden/reduced-motion/camera work skips the remaining tween. */
    settle() {
      if (disposed) return;
      cancel();
      for (const entry of entries.values()) finish(entry);
    },
    dispose() {
      disposed = true;
      cancel();
      entries.clear();
    },
  };
}
