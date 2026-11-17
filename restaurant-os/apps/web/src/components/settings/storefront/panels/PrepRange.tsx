import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

/*
 * A FAIXA DUPLA DO TEMPO DE PREPARO (D6, D7; captura 38): dois polegares numa
 * trilha, minimo e maximo. Arrastar mostra o par ao vivo (rascunho); SOLTAR
 * grava os dois no MESMO PUT — a guarda do servidor contra minimo maior que
 * maximo so dispara com os dois no corpo, e um polegar nunca passa o outro.
 *
 * A escala vai de 1 a 120 min (o dia a dia) e cresce ate 240 (o teto do DTO)
 * quando o valor gravado ja passa disso — nunca esconde um valor real.
 *
 * GRAVAR (17/11/2026, "altera, mas nao e salvo"): o painel devolve o rascunho
 * como props (`view` = gravado + rascunho). Por isso SOLTAR compara o par com o
 * que estava na tela quando o arrasto COMECOU, e nao com as props do momento,
 * que ja sao o proprio rascunho.
 *
 * DEGRAUS: a trilha comeca em 0 para os passos de 5 cairem em 5, 10 ... 30,
 * 40, 60 (comecando em 1 eles caiam em 6, 11 ... 36, 41). O 0 vale 1 minuto.
 */
const FLOOR = 1;
const SCALE_START = 0;
const DTO_MAX = 240;

export function PrepRange({
  min,
  max,
  disabled,
  labelledBy,
  onDraft,
  onCommit,
}: {
  min: number;
  max: number;
  disabled: boolean;
  labelledBy: string;
  onDraft: (min: number, max: number) => void;
  onCommit: (min: number, max: number) => void;
}) {
  const { t } = useTranslation();
  const [pair, setPair] = useState({ min, max });
  const dragging = useRef(false);
  /** O par na tela quando o arrasto comecou: e com ele que o soltar compara. */
  const origin = useRef<{ min: number; max: number } | null>(null);
  useEffect(() => {
    if (!dragging.current) setPair({ min, max });
  }, [min, max]);
  const top = pair.max > 120 || max > 120 ? DTO_MAX : 120;
  const percent = (value: number) =>
    ((value - SCALE_START) / (top - SCALE_START)) * 100;
  const update = (next: { min: number; max: number }) => {
    if (!dragging.current) {
      dragging.current = true;
      origin.current = { min, max };
    }
    setPair(next);
    onDraft(next.min, next.max);
  };
  const settle = () => {
    if (!dragging.current) return;
    dragging.current = false;
    const from = origin.current ?? { min, max };
    origin.current = null;
    if (pair.min !== from.min || pair.max !== from.max) {
      onCommit(pair.min, pair.max);
    }
  };
  const thumb = (which: "min" | "max") => (
    <input
      type="range"
      min={SCALE_START}
      max={top}
      step={5}
      value={pair[which]}
      disabled={disabled}
      aria-label={t(`storefrontV5.ops.tempos.${which}Thumb`)}
      aria-valuetext={t("storefrontV5.ops.tempos.minutesValue", {
        count: pair[which],
      })}
      onChange={(event) => {
        const value = Math.max(FLOOR, Number(event.target.value));
        update(
          which === "min"
            ? { min: Math.min(value, pair.max), max: pair.max }
            : { min: pair.min, max: Math.max(value, pair.min) },
        );
      }}
      onPointerUp={settle}
      onKeyUp={settle}
      onBlur={settle}
    />
  );
  return (
    <div className="sfx-dual" role="group" aria-labelledby={labelledBy}>
      <span className="sfx-dual__track" aria-hidden="true" />
      <span
        className="sfx-dual__fill"
        aria-hidden="true"
        style={{
          left: `${percent(pair.min)}%`,
          right: `${100 - percent(pair.max)}%`,
        }}
      />
      {thumb("min")}
      {thumb("max")}
    </div>
  );
}
