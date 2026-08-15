import type { ReactNode } from "react";
import { LazyMotion, MotionConfig } from "motion/react";
import { rosMotion } from "./motion-config";

export interface RosMotionProviderProps {
  children: ReactNode;
}

const loadMotionFeatures = () =>
  import("./motion-features").then((module) => module.default);

// Uma segunda tentativa apos falha, espelhando retryableLazyComponent: uma
// queda transitoria de rede nao pode congelar as animacoes ate o reload. Se a
// segunda tambem falhar, os elementos `m` seguem renderizando estaticos — o
// app continua utilizavel, so sem movimento.
const motionFeatures = () =>
  loadMotionFeatures().catch(() => loadMotionFeatures());

/**
 * Opt-in V2 provider. It is deliberately not mounted by this module; consumers
 * can introduce it around a V2 subtree without altering the existing app root.
 *
 * As features vao por import() dinamico (motion-features.ts) para tirar o
 * pacote de animacoes do entry; o LazyMotion aceita o carregador e ativa as
 * animacoes quando o chunk chega.
 */
export function RosMotionProvider({ children }: RosMotionProviderProps) {
  return (
    <MotionConfig reducedMotion="user" transition={rosMotion.transition.base}>
      <LazyMotion features={motionFeatures} strict>
        {children}
      </LazyMotion>
    </MotionConfig>
  );
}
