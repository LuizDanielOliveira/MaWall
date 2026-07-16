import type { ReactNode } from "react";
import {
  LazyMotion,
  MotionConfig,
  domAnimation,
  domMax,
} from "motion/react";
import { rosMotion } from "./motion-config";

export type RosMotionFeatureSet = "standard" | "layout";

export interface RosMotionProviderProps {
  children: ReactNode;
  /**
   * `standard` covers enter/exit and press/hover gestures. `layout` adds
   * shared-layout, pan and drag capabilities for the floor map and shell.
   */
  features?: RosMotionFeatureSet;
}

/**
 * Opt-in V2 provider. It is deliberately not mounted by this module; consumers
 * can introduce it around a V2 subtree without altering the existing app root.
 */
export function RosMotionProvider({ children, features = "standard" }: RosMotionProviderProps) {
  const featureBundle = features === "layout" ? domMax : domAnimation;

  return (
    <MotionConfig reducedMotion="user" transition={rosMotion.transition.base}>
      <LazyMotion features={featureBundle} strict>
        {children}
      </LazyMotion>
    </MotionConfig>
  );
}
