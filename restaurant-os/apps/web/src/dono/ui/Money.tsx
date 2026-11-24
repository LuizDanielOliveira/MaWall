/**
 * DINHEIRO NA TELA, na moeda e no formato da loja (`moneyParts` do i18n).
 *
 *   <Money cents={486250} size="hero" />   // "R$" pequeno, "4.862" grande, ",50" menor
 *   <Money cents={5654} size="sm" />
 *
 * - Numeros com `tabular-nums` (nao dancam quando mudam).
 * - Ao MONTAR: nada anima (sem odometro do zero; a v1 so assentava 1,4 s
 *   depois do toque).
 * - Quando o valor MUDA: esmaecer cruzado de 120 ms (o valor antigo, copia
 *   fora do React, some por cima enquanto o novo aparece). So opacidade.
 * - O leitor de tela le o valor inteiro numa frase so (`money`).
 */
import { useLayoutEffect, useRef } from "react";
import { currentRegion, money, moneyParts } from "../i18n";
import { cx } from "./layers";
import { EASE_OUT, play } from "./motion";

const separators = new Map<string, string>();

/** Separador decimal do idioma da loja (um `Intl` por idioma, em cache). */
function decimalSeparator(): string {
  const { locale } = currentRegion();
  let separator = separators.get(locale);
  if (separator === undefined) {
    separator =
      new Intl.NumberFormat(locale).formatToParts(1.5).find((part) => part.type === "decimal")?.value ?? ",";
    separators.set(locale, separator);
  }
  return separator;
}

export type MoneyProps = {
  cents: number;
  size?: "hero" | "lg" | "md" | "sm";
  tone?: "default" | "muted";
  className?: string;
};

export function Money({ cents, size = "lg", tone = "default", className }: MoneyProps) {
  const parts = moneyParts(cents);
  const valueRef = useRef<HTMLSpanElement>(null);
  const stageRef = useRef<HTMLSpanElement>(null);
  const last = useRef<{ cents: number; html: string } | null>(null);

  useLayoutEffect(() => {
    const value = valueRef.current;
    const stage = stageRef.current;
    if (!value || !stage) return;
    const previous = last.current;
    last.current = { cents, html: value.innerHTML };
    if (!previous || previous.cents === cents) return;
    // O valor antigo vira uma copia fora do React (o palco nao tem filhos
    // do React) e some por cima do novo.
    stage.replaceChildren();
    const ghost = document.createElement("span");
    ghost.className = "dn-money__ghost";
    ghost.innerHTML = previous.html;
    stage.append(ghost);
    const out = play(ghost, [{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: EASE_OUT }, "opacity");
    play(value, [{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: EASE_OUT }, "opacity");
    if (!out.animated) ghost.remove();
    else void out.finished.then(() => ghost.remove());
  }, [cents]);

  return (
    <span className={cx("dn-money", `dn-money--${size}`, tone === "muted" && "dn-money--muted", className)}>
      <span ref={valueRef} className="dn-money__value" aria-hidden="true">
        {parts.symbol ? <span className="dn-money__symbol">{parts.symbol}</span> : null}
        <span className="dn-money__whole">{parts.whole}</span>
        {parts.cents ? (
          <span className="dn-money__cents">
            {decimalSeparator()}
            {parts.cents}
          </span>
        ) : null}
      </span>
      <span ref={stageRef} className="dn-money__stage" aria-hidden="true" />
      <span className="dn-sr">{money(cents)}</span>
    </span>
  );
}
