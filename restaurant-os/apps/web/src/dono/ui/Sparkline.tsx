/**
 * CURVA PEQUENA, estatica: area suave, linha e ponto final marcado.
 *
 *   <Sparkline values={home.sales.hours.map((h) => h.cents)} label={frase} />
 *
 * - Sem interacao e sem animacao de traco (na v1 o toque marcava ponto e
 *   piscava ao rolar).
 * - Ocupa a largura de quem usa; a altura vem de `height` (rem).
 * - Serie vazia: so a linha de base, sem ponto. Um ponto: linha reta.
 * - `label` e a frase que o leitor de tela le (`role="img"`).
 */
import { cx } from "./layers";
import { sparkGeometry } from "./sparkline-path";

const W = 100;
const H = 40;

export type SparklineProps = {
  values: readonly number[];
  label: string;
  /** Altura em rem (padrao 3). */
  height?: number;
  tone?: "brand" | "muted";
  className?: string;
};

export function Sparkline({ values, label, height = 3, tone = "brand", className }: SparklineProps) {
  const geometry = sparkGeometry(values, W, H);
  const end = geometry.end;
  return (
    <svg
      className={cx("dn-spark", `dn-spark--${tone}`, className)}
      style={{ height: `${height}rem` }}
      role="img"
      aria-label={label}
      focusable="false"
    >
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" width="100%" height="100%" aria-hidden="true">
        {geometry.area ? <path className="dn-spark__area" d={geometry.area} /> : null}
        <path
          className={cx("dn-spark__line", !end && "dn-spark__line--empty")}
          d={geometry.line}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {end ? (
        <circle
          className="dn-spark__dot"
          cx={`${(end.x / W) * 100}%`}
          cy={`${(end.y / H) * 100}%`}
          r="4"
          aria-hidden="true"
        />
      ) : null}
    </svg>
  );
}
