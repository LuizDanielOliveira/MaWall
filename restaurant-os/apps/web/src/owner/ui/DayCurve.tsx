/**
 * A CURVA DO DIA: duas linhas ACUMULADAS (hoje, forte e com area; o dia
 * comparado, tracejado e discreto), SVG a mao, sem biblioteca.
 *
 *   <DayCurve curve={paceCurve(pace)} label={t("owner.today.pace.aria")} ... />
 *
 * Toda a conta (recorte de horas, escala, pontos, parada mais perto do dedo)
 * mora em `lib/owner-pace-model.js`; aqui so se desenha e se escuta o gesto.
 *
 * ARRASTO: o dedo (pointer events) ou o teclado (setas, Home/End; Esc volta)
 * move um marcador pelas horas cheias ate "agora". A leitura e FIXA, na linha
 * da legenda (os dois valores no lugar dos dois nomes), nunca um balao que
 * corta na borda. Soltou, volta para agora. `touch-action: pan-y` deixa a
 * rolagem vertical da pagina com o navegador e o arrasto lateral com a curva.
 *
 * ENTRADA: o traco de hoje se desenha UMA vez (ao montar); quando o dado muda
 * a linha se refaz por transicao do `d`. `prefers-reduced-motion` desliga.
 */
import "../curve.css";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  curveGeometry,
  stopIndexAt,
  type OwnerPaceCurve,
} from "../../lib/owner-pace-model";

/** Altura do desenho em px (a caixa do cabecalho e fixa: nada pula). */
const PLOT_HEIGHT = 58;

export type DayCurveProps = {
  curve: OwnerPaceCurve;
  /** Nome do controle para o leitor de tela. */
  label: string;
  /** "Hoje". */
  todayLabel: string;
  /** "Sexta passada ate 20:14" (em repouso). */
  previousLabel: string;
  /** Hora de uma parada: "19h" ou, em agora, "20:14". */
  stopLabel: (index: number) => string;
  /** "ate 19h" (a hora escolhida, na leitura). */
  untilLabel: (time: string) => string;
  /** Rotulo do eixo para uma hora cheia, em minutos locais. */
  tickLabel: (minute: number) => string;
  money: (cents: number) => string;
  /** A leitura inteira para o leitor de tela. */
  valueText: (index: number) => string;
  /** Avisado quando a hora escolhida muda (`null` = solto, de volta a agora). */
  onPick?: (index: number | null) => void;
};

export function DayCurve({
  curve,
  label,
  todayLabel,
  previousLabel,
  stopLabel,
  untilLabel,
  tickLabel,
  money,
  valueText,
  onPick,
}: DayCurveProps) {
  const box = useRef<HTMLDivElement>(null);
  const plot = useRef<SVGSVGElement>(null);
  const dragging = useRef(false);
  const notify = useRef(onPick);
  notify.current = onPick;
  const [width, setWidth] = useState<number | null>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const gradient = `ow-curve-fill-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;

  // Mede antes de pintar: o primeiro desenho ja sai na largura certa (sem a
  // transicao do `d` "crescer" de uma largura chutada para a real).
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return undefined;
    const measure = () => {
      const next = Math.round(element.getBoundingClientRect().width);
      if (next > 0) setWidth((current) => (current === next ? current : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const last = curve.stops.length - 1;
  const index = picked === null ? null : Math.min(picked, last);
  useEffect(() => {
    notify.current?.(index);
  }, [index]);

  const shown = index ?? last;
  const stop = curve.stops[shown];
  const geometry = width ? curveGeometry(curve, width, PLOT_HEIGHT) : null;
  const point = geometry?.stops[shown] ?? null;

  const fromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = plot.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return last;
    return stopIndexAt(curve, event.clientX - rect.left, rect.width);
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    dragging.current = true;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Sem captura (navegador antigo): o arrasto segue enquanto o dedo estiver em cima.
    }
    setPicked(fromPointer(event));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragging.current) setPicked(fromPointer(event));
  };
  const release = () => {
    if (!dragging.current) return;
    dragging.current = false;
    setPicked(null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = index ?? last;
    let next: number | null | undefined;
    if (event.key === "ArrowLeft" || event.key === "ArrowDown") next = Math.max(0, current - 1);
    else if (event.key === "ArrowRight" || event.key === "ArrowUp") next = Math.min(last, current + 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else if (event.key === "Escape" && index !== null) next = null;
    if (next === undefined) return;
    event.preventDefault();
    setPicked(next);
  };

  const active = index !== null;
  return (
    <div
      ref={box}
      className={active ? "ow-curve ow-curve--on" : "ow-curve"}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={shown}
      aria-valuetext={valueText(shown)}
      data-ow-curve=""
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onKeyDown={onKeyDown}
      onBlur={() => setPicked(null)}
    >
      <p className="ow-curve__legend" aria-hidden="true">
        <span className="ow-curve__key ow-curve__key--today">
          <i />
          <span>{active ? money(stop.todayCents) : todayLabel}</span>
        </span>
        <span className="ow-curve__key ow-curve__key--previous">
          <i />
          <span>{active ? money(stop.previousCents) : previousLabel}</span>
        </span>
        {active ? <b className="ow-curve__until">{untilLabel(stopLabel(shown))}</b> : null}
      </p>
      <svg
        ref={plot}
        className="ow-curve__plot"
        width="100%"
        height={PLOT_HEIGHT}
        viewBox={`0 0 ${width ?? 1} ${PLOT_HEIGHT}`}
        aria-hidden="true"
        focusable="false"
      >
        {geometry && point ? (
          <>
            <defs>
              <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" className="ow-curve__fill-top" />
                <stop offset="1" className="ow-curve__fill-bottom" />
              </linearGradient>
            </defs>
            <line className="ow-curve__base" x1="0" x2={geometry.width} y1={PLOT_HEIGHT - 0.5} y2={PLOT_HEIGHT - 0.5} />
            <path className="ow-curve__previous" d={geometry.previous} />
            <path className="ow-curve__area" d={geometry.area} fill={`url(#${gradient})`} />
            <path className="ow-curve__today" d={geometry.today} pathLength={1} />
            <line className="ow-curve__cursor" x1={point.x} x2={point.x} y1={0} y2={PLOT_HEIGHT} />
            <circle className="ow-curve__pdot" cx={point.x} cy={point.previous} r={3.5} />
            {active ? null : <circle className="ow-curve__ring" cx={point.x} cy={point.today} r={5} />}
            <circle className="ow-curve__dot" cx={point.x} cy={point.today} r={4.5} />
          </>
        ) : null}
      </svg>
      <div className="ow-curve__axis" aria-hidden="true">
        {(geometry?.ticks ?? []).map((tick) => (
          <span
            key={tick.minute}
            style={{ left: `${tick.percent}%` }}
            data-edge={tick.percent < 6 ? "start" : tick.percent > 94 ? "end" : undefined}
          >
            {tickLabel(tick.minute)}
          </span>
        ))}
      </div>
    </div>
  );
}
