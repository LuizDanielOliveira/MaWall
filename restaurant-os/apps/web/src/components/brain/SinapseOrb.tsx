import { forwardRef } from "react";

/*
 * A ESFERA E A SINAPSE: o jeito que ela se move diz o que ela esta fazendo.
 *
 *   idle       respira devagar (tela inicial)
 *   listening  a pessoa digita: o anel se aproxima e o brilho acelera
 *   thinking   o liquido agita no ritmo dos passos reais
 *   searching  entra o azul: a informacao vem de fora e tera fonte
 *   speaking   ondas saem do nucleo enquanto a resposta acende
 *   done       anel verde, so depois que o servidor confirmou
 *   still      parada: resposta antiga, ou ninguem olhando a tela
 *
 * O liquido sao manchas em degrade radial que so mudam `transform` e
 * `opacity` (compositor); nenhuma anima `filter`, `box-shadow` ou
 * `border-radius`. O movimento continuo obedece `--bchat-play` (parado com a
 * tela ociosa, a aba escondida ou o modo leve) e some com movimento reduzido.
 *
 * Decorativa: aria-hidden. O estado em palavras mora no texto ao lado.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

export type OrbState =
  | "idle"
  | "listening"
  | "thinking"
  | "searching"
  | "speaking"
  | "done"
  | "still";

export type OrbSize = "hero" | "row" | "mini";

export const SinapseOrb = forwardRef<
  HTMLSpanElement,
  { state: OrbState; size: OrbSize; className?: string }
>(function SinapseOrb({ state, size, className }, ref) {
  return (
    <span
      ref={ref}
      className={`bchat-orb is-${size}${className ? ` ${className}` : ""}`}
      data-state={state}
      aria-hidden="true"
    >
      {size === "hero" && (
        <>
          <span className="bchat-orb-track" />
          <span className="bchat-orb-halo" />
          <span className="bchat-orb-ring">
            <i />
          </span>
        </>
      )}
      <span className="bchat-orb-ball">
        <i className="bchat-orb-blob is-a" />
        <i className="bchat-orb-blob is-b" />
        <i className="bchat-orb-blob is-c" />
        <i className="bchat-orb-blob is-d" />
        <i className="bchat-orb-blob is-web" />
        <i className="bchat-orb-shine" />
      </span>
      {size !== "mini" && (
        <>
          <span className="bchat-orb-wave" />
          <span className="bchat-orb-wave is-late" />
          <span className="bchat-orb-done" />
        </>
      )}
    </span>
  );
});
