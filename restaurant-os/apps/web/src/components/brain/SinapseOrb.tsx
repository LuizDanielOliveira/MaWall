import { forwardRef } from "react";
import { SinapseMascot } from "./SinapseMascot";
import {
  SINAPSE_MASCOT_ACTIVE,
  type SinapseMascotStatus,
} from "./sinapse-mascot-contract";

/** Compatibility for older callers; every size uses the same blue character. */
export type OrbState =
  | "idle"
  | "listening"
  | "thinking"
  | "searching"
  | "speaking"
  | "done"
  | "still";

export type OrbSize = "hero" | "row" | "mini";

const STATUS: Record<OrbState, SinapseMascotStatus> = {
  idle: "idle",
  listening: "focused",
  thinking: "thinking",
  searching: "searching",
  speaking: "responding",
  done: "success",
  still: "idle",
};

export const SinapseOrb = forwardRef<
  HTMLSpanElement,
  { state: OrbState; size: OrbSize; className?: string }
>(function SinapseOrb({ state, size, className }, ref) {
  return (
    <SinapseMascot
      ref={ref}
      variant={size === "hero" ? "hero" : "sidebar"}
      status={STATUS[state]}
      paused={!SINAPSE_MASCOT_ACTIVE || state === "still" || size === "mini"}
      interactive={size === "hero"}
      className={
        size === "row"
          ? `bchat-response-mascot${className ? ` ${className}` : ""}`
          : className
      }
    />
  );
});
