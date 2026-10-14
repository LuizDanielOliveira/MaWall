import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { useTranslation } from "react-i18next";
import type { ChatChart } from "../../lib/api";
import {
  formatCurrency,
  formatDate,
  formatNumber,
  getActiveFormatting,
} from "../../ui/formatters";
import "./sinapse-chart-data.css";

/*
 * O GRAFICO DA RESPOSTA (11/10/2026).
 *
 * Os pontos chegam prontos do servidor: a Sinapse pede os dados a uma
 * ferramenta e o servidor monta o grafico com o que ela LEU, nunca com
 * numeros escritos pelo modelo. Aqui so se desenha.
 *
 * Linha: o volume sobe do chao e a curva se desenha com uma caneta na ponta.
 * O ponto percorre o MESMO caminho no MESMO tempo da linha porque o SVG e
 * medido em pixels (nada esticado), entao comprimento do traco e percurso da
 * caneta sao a mesma conta. Barras: crescem do chao, uma a uma, e o pico
 * ganha a cor forte. Passar o cursor mostra o valor de cada ponto. Leitor de
 * tela: uma tabela com todos os pontos. Movimento reduzido: tudo ja desenhado.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

type Size = { width: number; height: number };

function usePlotSize() {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      setSize((current) =>
        current &&
        Math.abs(current.width - rect.width) < 1 &&
        Math.abs(current.height - rect.height) < 1
          ? current
          : { width: rect.width, height: rect.height },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

/**
 * Teto redondo da escala, sem desperdicar altura: com degraus so de 1, 2 e 5
 * um pico de R$ 4.700 ia para um teto de R$ 10 mil e as barras usavam metade
 * do quadro.
 */
function niceCeil(value: number): number {
  if (!(value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (value <= step * power) return step * power;
  }
  return 10 * power;
}

export function SinapseCharts({
  charts,
  live,
}: {
  charts: readonly ChatChart[];
  live: boolean;
}) {
  if (charts.length === 0) return null;
  return (
    <div className="bchat-charts">
      {charts.map((chart, index) => (
        <SinapseChart key={chart.id} chart={chart} index={index} live={live} />
      ))}
    </div>
  );
}

function SinapseChart({
  chart,
  index,
  live,
}: {
  chart: ChatChart;
  index: number;
  live: boolean;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const dataId = useId();
  const [showData, setShowData] = useState(false);
  const [plotRef, size] = usePlotSize();
  const [active, setActive] = useState<number | null>(null);
  const points = chart.points;
  if (points.length === 0) return null;

  const format = (value: number, compact = false) => {
    if (chart.unit === "currency_minor") {
      if (!compact) return formatCurrency(value, chart.currency ?? undefined);
      const { locale, currency } = getActiveFormatting();
      return new Intl.NumberFormat(locale, {
        style: "currency",
        currency: chart.currency ?? currency,
        notation: "compact",
        maximumFractionDigits: 1,
      }).format(value / 100);
    }
    if (chart.unit === "percent") {
      return `${formatNumber(value, { maximumFractionDigits: 1 })}%`;
    }
    return formatNumber(
      value,
      compact ? { notation: "compact", maximumFractionDigits: 1 } : {},
    );
  };

  const max = Math.max(0, ...points.map((point) => point.value));
  const top = niceCeil(max * 1.08);
  const peak = points.reduce(
    (best, point, at) => (point.value > points[best].value ? at : best),
    0,
  );
  const line = chart.kind === "line";
  const count = points.length;
  // Linha: de ponta a ponta. Barras: no meio de cada coluna.
  const xPercent = (at: number) =>
    line
      ? count > 1
        ? (at / (count - 1)) * 100
        : 50
      : ((at + 0.5) / count) * 100;
  const every = Math.max(1, Math.ceil(count / 8));
  const showLabel = (at: number) => at % every === 0 || at === count - 1;
  const shown = active ?? null;

  return (
    <figure
      className={`bchat-chart is-${chart.kind}`}
      aria-labelledby={titleId}
      data-live={live ? "" : undefined}
      style={{ "--bchat-chart-i": index } as CSSProperties}
    >
      <figcaption id={titleId} className="bchat-chart-head">
        <strong>{chart.title}</strong>
        <span className="bchat-chart-peak-note">
          {t("brain.sinapse.chart.peak", {
            label: points[peak].label,
            value: format(points[peak].value),
          })}
        </span>
      </figcaption>

      <div className="bchat-chart-body">
        <div className="bchat-chart-y" aria-hidden="true">
          <span>{format(top, true)}</span>
          <span>{format(top / 2, true)}</span>
          <span>{format(0, true)}</span>
        </div>
        <div
          className="bchat-chart-plot"
          ref={plotRef}
          onPointerLeave={() => setActive(null)}
        >
          <div className="bchat-chart-grid" aria-hidden="true">
            <i />
            <i />
            <i />
          </div>
          {size && line && (
            <LinePlot
              values={points.map((point) => point.value)}
              size={size}
              top={top}
            />
          )}
          {!line && (
            <div className="bchat-chart-bars" aria-hidden="true">
              {points.map((point, at) => (
                <span
                  key={`${point.label}-${at}`}
                  className={`bchat-chart-bar${at === peak ? " is-peak" : ""}${shown === at ? " is-active" : ""}`}
                  style={
                    {
                      "--bchat-h": `${Math.max(0, (point.value / top) * 100)}%`,
                      "--bchat-i": at,
                    } as CSSProperties
                  }
                />
              ))}
            </div>
          )}
          {/* Faixas invisiveis, uma por ponto, so para o cursor. */}
          <div className="bchat-chart-hits" aria-hidden="true">
            {points.map((point, at) => (
              <i
                key={`${point.label}-${at}`}
                onPointerEnter={() => setActive(at)}
              />
            ))}
          </div>
          {shown != null && (
            <span
              className="bchat-chart-tip"
              style={
                {
                  "--bchat-x": `${xPercent(shown)}%`,
                  "--bchat-y": `${100 - Math.max(0, (points[shown].value / top) * 100)}%`,
                } as CSSProperties
              }
              aria-hidden="true"
            >
              <small>{points[shown].label}</small>
              <strong>{format(points[shown].value)}</strong>
            </span>
          )}
        </div>
      </div>

      <div className="bchat-chart-x" aria-hidden="true">
        {points.map((point, at) =>
          showLabel(at) ? (
            <span
              key={`${point.label}-${at}`}
              style={{ "--bchat-x": `${xPercent(at)}%` } as CSSProperties}
            >
              {point.label}
            </span>
          ) : null,
        )}
      </div>

      {chart.note && <p className="bchat-chart-note">{chart.note}</p>}

      <button
        type="button"
        className="bchat-chart-data-toggle"
        aria-expanded={showData}
        aria-controls={dataId}
        onClick={() => setShowData((shown) => !shown)}
      >
        {t(showData ? "brain.sinapse.chart.hideData" : "brain.sinapse.chart.showData")}
      </button>
      <div id={dataId} className={showData ? "bchat-chart-data" : "sr-only"}>
      {chart.period && <p className="bchat-chart-provenance">
        {t("brain.sinapse.chart.period", {
          // The read model sends calendar dates, not instants in the viewer's zone.
          from: formatDate(chart.period.from, "UTC"),
          to: formatDate(chart.period.to, "UTC"),
        })}
      </p>}
      <p className="bchat-chart-provenance">{t("brain.sinapse.chart.source", { reference: chart.ref })}</p>
      <table>
        <caption>{chart.title}</caption>
        <thead>
          <tr>
            <th scope="col">{t("brain.sinapse.chart.when")}</th>
            <th scope="col">{t("brain.sinapse.chart.value")}</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point, at) => (
            <tr key={`${point.label}-${at}`}>
              <td>{point.label}</td>
              <td>{format(point.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </figure>
  );
}

/** A curva em pixels, com a caneta que percorre o mesmo caminho. */
function LinePlot({
  values,
  size,
  top,
}: {
  values: readonly number[];
  size: Size;
  top: number;
}) {
  const { width, height } = size;
  const pad = 6;
  const x = (at: number) =>
    values.length > 1
      ? pad + (at / (values.length - 1)) * (width - pad * 2)
      : width / 2;
  const y = (value: number) =>
    pad + (1 - Math.max(0, value) / top) * (height - pad * 2);
  const path = values
    .map(
      (value, at) =>
        `${at === 0 ? "M" : "L"}${x(at).toFixed(1)},${y(value).toFixed(1)}`,
    )
    .join(" ");
  const last = values.length - 1;
  const area = `${path} L${x(last).toFixed(1)},${height} L${x(0).toFixed(1)},${height} Z`;
  return (
    <>
      <svg
        className="bchat-chart-svg"
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        aria-hidden="true"
      >
        <path className="bchat-chart-area" d={area} />
        <path className="bchat-chart-line" d={path} pathLength={1} />
      </svg>
      <span
        className="bchat-chart-pen"
        style={{ offsetPath: `path("${path}")` } as CSSProperties}
        aria-hidden="true"
      />
    </>
  );
}
