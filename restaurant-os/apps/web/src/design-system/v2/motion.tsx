import type { ReactNode } from "react";
import { LazyMotion, MotionConfig } from "motion/react";
import { rosMotion } from "./motion-config";

export interface RosMotionProviderProps {
  children: ReactNode;
}

const loadMotionFeatures = () =>
  import("./motion-features").then((module) => module.default);

// Uma segunda tentativa após falha, espelhando retryableLazyComponent: uma
// queda transitória de rede não pode congelar as animações até o reload. Se a
// segunda também falhar, os elementos `m` seguem renderizando estáticos — o
// app continua utilizável, só sem movimento.
const motionFeatures = () =>
  loadMotionFeatures().catch(() => loadMotionFeatures());

/**
 * Opt-in V2 provider. It is deliberately not mounted by this module; consumers
 * can introduce it around a V2 subtree without altering the existing app root.
 *
 * As features vão por import() dinâmico (motion-features.ts) para tirar o
 * pacote de animações do entry; o LazyMotion aceita o carregador e ativa as
 * animações quando o chunk chega.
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
