import { NATIVE_MASCOT_DATA } from "./sinapse-mascot-native-data";
import type {
  SinapseMascotStatus,
  SinapseMascotTrigger,
  SinapseMascotVariant,
} from "./sinapse-mascot-contract";

export type MascotPose = Record<string, number>;
type Clip = {
  frames: number;
  loop: boolean;
  channels: Record<string, number | number[]>;
};
const clips: Record<string, Clip> = NATIVE_MASCOT_DATA.clips;
const decoded = new Map<number, Float64Array>();
const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
export const restValue = (channel: string) =>
  /\.s[xy]$/.test(channel) ? 100 : 0;
export const poseValue = (pose: MascotPose, channel: string) =>
  pose[channel] ?? restValue(channel);
export const finiteClamp = (n: number, low: number, high: number) =>
  Number.isFinite(n) ? Math.max(low, Math.min(high, n)) : low;

function decodeTrack(index: number): Float64Array {
  const cached = decoded.get(index);
  if (cached) return cached;
  const text = NATIVE_MASCOT_DATA.tracks[index],
    values: number[] = [];
  let at = 0,
    frame = 0,
    value = 0;
  const read = () => {
    let result = 0,
      shift = 0,
      digit: number;
    do {
      digit = alphabet.indexOf(text[at++]);
      result += (digit & 31) * 2 ** shift;
      shift += 5;
    } while (digit & 32);
    return result & 1 ? -Math.floor(result / 2) : Math.floor(result / 2);
  };
  while (at < text.length) {
    frame += read();
    value += read();
    const first = read(),
      second = read();
    values.push(
      frame,
      value / 100,
      first === -1 ? 1 / 3 : first / 100000,
      second === -1 ? 2 / 3 : second / 100000,
    );
  }
  const result = Float64Array.from(values);
  decoded.set(index, result);
  return result;
}

function sampleTrack(index: number, frame: number): number {
  const track = decodeTrack(index),
    count = track.length / 4;
  if (frame <= track[0]) return track[1];
  if (frame >= track[track.length - 4]) return track[track.length - 3];
  let left = 0,
    right = count - 1;
  while (right - left > 1) {
    const middle = (left + right) >>> 1;
    if (track[middle * 4] <= frame) left = middle;
    else right = middle;
  }
  const i = left * 4,
    j = right * 4,
    u = (frame - track[i]) / (track[j] - track[i]);
  const blend =
    3 * (1 - u) ** 2 * u * track[i + 2] +
    3 * (1 - u) * u ** 2 * track[i + 3] +
    u ** 3;
  return track[i + 1] + (track[j + 1] - track[i + 1]) * blend;
}

/** Deterministic sampling also makes the original timing independently testable. */
export function sampleMascotClip(name: string, frame: number): MascotPose {
  const clip = clips[name];
  if (!clip) return {};
  const t = clip.loop
    ? ((frame % clip.frames) + clip.frames) % clip.frames
    : Math.max(0, Math.min(clip.frames, frame));
  const pose: MascotPose = {};
  for (const [channel, value] of Object.entries(clip.channels))
    pose[channel] =
      typeof value === "number" ? value : sampleTrack(value[0], t);
  return pose;
}

const blendPose = (a: MascotPose, b: MascotPose, mix: number): MascotPose => {
  const out: MascotPose = { ...b };
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
    out[key] =
      poseValue(a, key) + (poseValue(b, key) - poseValue(a, key)) * mix;
  return out;
};
const ease = (t: number) => t * t * (3 - 2 * t);
const busy = (status: SinapseMascotStatus) =>
  ["thinking", "searching", "responding"].includes(status);

export class NativeMascotModel {
  status: SinapseMascotStatus;
  readonly variant: SinapseMascotVariant;
  private stateFrame = 0;
  private totalFrame = 0;
  private previous: MascotPose = {};
  private transition = 0;
  private reaction = "";
  private reactionFrame = 0;
  private reactionFrom: MascotPose = {};
  private reactionBlend = 0;
  private blinkFrame = -1;
  private hovered = false;
  private hoverFrame = 0;
  private hoverWeight = 0;
  private pressed = false;
  private intensity = 1;
  private lookX = 0;
  private lookY = 0;
  private gaze = { x: 0, y: 0, lean: 0, big: 0, small: 0 };

  constructor(
    status: SinapseMascotStatus,
    variant: SinapseMascotVariant,
    intensity: number,
  ) {
    this.status = status;
    this.variant = variant;
    this.setIntensity(intensity);
    if (status === "success")
      this.startReaction(variant === "hero" ? "celebrate" : "sb_celebrate");
    if (status === "error") this.startReaction("err_gesture");
  }

  private stateClip() {
    if (this.variant === "sidebar") {
      if (
        this.status === "idle" ||
        this.status === "focused" ||
        this.status === "success"
      )
        return "sb_idle";
      if (busy(this.status)) return `sb_${this.status}`;
    }
    return this.status;
  }
  private statePose() {
    return blendPose(
      this.previous,
      sampleMascotClip(this.stateClip(), this.stateFrame),
      ease(Math.min(1, this.transition / 12)),
    );
  }
  private reactionPose() {
    const next = this.reaction
      ? sampleMascotClip(this.reaction, this.reactionFrame)
      : {};
    // The squeeze holds at frame 14, but its landing marks finish at frame 21.
    if (this.reaction === "press_in" && this.reactionFrame > 14) {
      const fade = Math.max(0, (21 - this.reactionFrame) / 7) ** 0.7;
      next["puffL.o"] = poseValue(next, "puffL.o") * fade;
      next["puffR.o"] = poseValue(next, "puffR.o") * fade;
    }
    return this.reactionBlend >= 4
      ? next
      : blendPose(this.reactionFrom, next, ease(this.reactionBlend / 4));
  }
  private startReaction(name: string) {
    this.reactionFrom = this.reactionPose();
    this.reaction = name;
    this.reactionFrame = 0;
    this.reactionBlend = 0;
  }
  setStatus(next: SinapseMascotStatus) {
    if (next === this.status) return;
    this.previous = this.statePose();
    this.status = next;
    this.stateFrame = 0;
    this.transition = 0;
    this.pressed = false;
    if (next === "error") {
      this.startReaction("err_gesture");
      this.blinkFrame = -1;
      // Failure immediately owns the visual result, even mid-celebration.
      for (const pose of [this.previous, this.reactionFrom]) {
        for (const key of Object.keys(pose))
          if (/^(?:C\d+|[SR]\d+|puffL|puffR)\./.test(key)) delete pose[key];
      }
    } else if (next === "success")
      this.startReaction(
        this.variant === "hero" ? "celebrate" : "sb_celebrate",
      );
    else if (this.reaction) this.startReaction("");
  }
  setLook(x: number, y: number) {
    this.lookX = finiteClamp(x, -1, 1);
    this.lookY = finiteClamp(y, -1, 1);
  }
  setIntensity(value: number) {
    this.intensity = finiteClamp(value, 0, 1);
  }
  setHovered(value: boolean) {
    if (value !== this.hovered) {
      this.hovered = value;
      if (value) this.hoverFrame = 0;
    }
  }
  setPressed(value: boolean) {
    if (
      value === this.pressed ||
      this.status === "error" ||
      this.status === "success"
    )
      return;
    if (value && this.reaction) return;
    this.pressed = value;
    this.startReaction(value ? "press_in" : "press_out");
  }
  fire(trigger: SinapseMascotTrigger) {
    if (trigger === "blink") {
      this.blinkFrame = 0;
      return;
    }
    if (
      this.reaction ||
      this.pressed ||
      this.status === "error" ||
      this.status === "success"
    )
      return;
    if (trigger === "greet" && (this.variant !== "hero" || busy(this.status)))
      return;
    this.startReaction(
      trigger === "celebrate" && this.variant === "sidebar"
        ? "sb_celebrate"
        : trigger,
    );
  }
  /** Only active foreground time reaches this clock; resume never fast-forwards. */
  advance(seconds: number): MascotPose {
    const dt = finiteClamp(seconds, 0, 0.1),
      step = dt * 60;
    this.stateFrame += step;
    this.totalFrame += step;
    this.transition += step;
    this.reactionFrame += step;
    this.reactionBlend += step;
    if (
      this.reaction &&
      this.reactionFrame >= clips[this.reaction].frames &&
      !(this.reaction === "press_in" && this.pressed)
    )
      this.startReaction("");
    if (this.blinkFrame >= 0) {
      this.blinkFrame += step;
      if (this.blinkFrame > 16) this.blinkFrame = -1;
    }
    const attention =
      this.hovered && !busy(this.status) && this.status !== "error";
    this.hoverFrame += attention ? step : 0;
    this.hoverWeight +=
      ((attention ? 1 : 0) - this.hoverWeight) * (1 - Math.exp(-dt / 0.12));
    const follow = (key: keyof typeof this.gaze, goal: number, lag: number) => {
      this.gaze[key] += (goal - this.gaze[key]) * (1 - Math.exp(-dt / lag));
    };
    follow("x", this.lookX * this.intensity, 0.16);
    follow("y", this.lookY * this.intensity, 0.16);
    follow("lean", this.lookX * this.intensity, 0.36);
    follow("big", this.lookX * this.intensity, 0.7);
    follow("small", this.lookX * this.intensity, 0.45);
    const blinking =
      this.blinkFrame >= 0
        ? sampleMascotClip("blink_once", this.blinkFrame)
        : this.reaction === "err_gesture"
          ? sampleMascotClip("blink_slow", this.reactionFrame)
          : sampleMascotClip(
              this.variant === "hero" ? "blink_auto" : "sb_blink_auto",
              this.totalFrame,
            );
    return {
      ...this.statePose(),
      ...this.reactionPose(),
      ...blinking,
      ...blendPose(
        {},
        sampleMascotClip("attn_hover", this.hoverFrame),
        this.hoverWeight,
      ),
      "lean.r": this.gaze.lean * 4,
      "face_look.x": this.gaze.x * 9,
      "face_look.y": this.gaze.y * 6,
      "lobeBig_look.r": this.gaze.big * 6,
      "lobeSmall_look.r": this.gaze.small * 8,
    };
  }
}
