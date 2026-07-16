import type { ReactNode } from "react";
import {
  LazyMotion,
  MotionConfig,
  domAnimation,
} from "motion/react";
import { rosMotion } from "./motion-config";

export interface RosMotionProviderProps {
  children: ReactNode;
}

/**
 * Opt-in V2 provider. It is deliberately not mounted by this module; consumers
 * can introduce it around a V2 subtree without altering the existing app root.
 */
export function RosMotionProvider({ children }: RosMotionProviderProps) {
  return (
    <MotionConfig reducedMotion="user" transition={rosMotion.transition.base}>
      <LazyMotion features={domAnimation} strict>
        {children}
      </LazyMotion>
    </MotionConfig>
  );
}
