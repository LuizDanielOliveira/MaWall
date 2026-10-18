import "./substrate.css";
import {
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import {
  Clock3,
  Navigation,
  Route as RouteIcon,
  TriangleAlert,
  Truck,
  X,
} from "lucide-react";
import type {
  DeliveryDispatchComposition,
  DeliveryDto,
  DeliveryRouteOption,
} from "../../lib/api";
import { afterPaint } from "../../ui/press-ember";
import { km } from "./geo-sim";

export function RoutePlannerPanel({
  returnFocusRef,
  delivery,
  options,
  loading,
  error,
  selectedIndex,
  busy,
  composition,
  refreshing,
  notice,
  onSelect,
  onConfirm,
  onClose,
  refusal,
}: {
  returnFocusRef: RefObject<HTMLElement | null>;
  delivery: DeliveryDto | null;
  options: DeliveryRouteOption[];
  loading: boolean;
  error: boolean;
  selectedIndex: number;
  busy: boolean;
  /** Quem sai junto e quem fica (5.6, V2-U05), pela conta do despacho. */
  composition: DeliveryDispatchComposition | null;
  /** A composicao esta sendo relida: o "Despachar" espera a lista nova. */
  refreshing: boolean;
  /** A frase do servidor quando a composicao mudou ate o clique. */
  notice: string | null;
  onSelect: (index: number) => void;
  /** Dispara o despacho; `settled` roda quando a mutacao termina ou falha. */
  onConfirm: (settled: () => void) => void;
  onClose: () => void;
  /** A recusa do despacho (5.6) toma o lugar do rodape: o mesmo controle. */
  refusal: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const plannerRef = useRef<HTMLElement>(null);
  /*
   * O "DESPACHANDO" E DO PROPRIO PAINEL, NO RENDER DO TOQUE (V3-PER01).
   * `busy` e o `isPending` da mutacao, e ele so chega com um re-render da
   * Central inteira — era esse render que segurava o quadro do toque (p95
   * 135 ms no pico). O toque marca `sending` aqui (so o painel renderiza) e
   * o `mutate` sai depois do quadro (`afterPaint`), com o corpo que a tela
   * mostrava. `sending` volta a falso quando a mutacao termina ou falha; o
   * sucesso fecha o painel e a recusa segue o caminho de sempre.
   */
  const [sending, setSending] = useState(false);
  const working = busy || sending;
  useLayoutEffect(() => {
    const trigger = returnFocusRef.current;
    plannerRef.current?.focus({ preventScroll: true });
    return () => {
      window.requestAnimationFrame(() => {
        if (
          document.querySelector(".rd-route-planner") ||
          returnFocusRef.current !== trigger
        )
          return;
        returnFocusRef.current = null;
        if (trigger instanceof HTMLElement && trigger.isConnected)
          trigger.focus({ preventScroll: true });
      });
    };
  }, [returnFocusRef]);
  const close = () => {
    if (!working) onClose();
  };
  const selected =
    options.find((option) => option.index === selectedIndex) ?? options[0];
  const congestionKey: Record<DeliveryRouteOption["congestion"], string> = {
    LOW: "delivery.planner.congestionLow",
    MODERATE: "delivery.planner.congestionModerate",
    HEAVY: "delivery.planner.congestionHeavy",
    UNKNOWN: "delivery.planner.congestionUnknown",
  };

  return (
    <aside
      ref={plannerRef}
      className="rd-route-planner"
      aria-label={t("delivery.planner.aria")}
      tabIndex={-1}
      aria-busy={working}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        close();
      }}
    >
      <header>
        <div>
          <span>
            <RouteIcon size={13} /> {t("delivery.planner.kicker")}
          </span>
          <strong>
            {delivery?.code ?? t("delivery.planner.deliveryFallback")} ·{" "}
            {delivery?.customerName ?? t("delivery.planner.customerFallback")}
          </strong>
          <small>{delivery?.neighborhood ?? delivery?.addressLine}</small>
        </div>
        <button
          aria-label={t("delivery.planner.closeAria")}
          onClick={close}
          disabled={working}
        >
          <X size={16} />
        </button>
      </header>

      <div className="rd-route-planner-body">
        {loading && (
          <div className="rd-route-loading">
            <i />
            <span>{t("delivery.planner.calculating")}</span>
          </div>
        )}
        {error && (
          <div className="rd-route-error">
            <TriangleAlert size={16} /> {t("delivery.planner.error")}
          </div>
        )}

        {options.length > 0 && (
          <div
            className="rd-route-options"
            role="radiogroup"
            aria-label={t("delivery.planner.optionsAria")}
          >
            {options.map((option) => (
              <button
                key={option.index}
                role="radio"
                aria-checked={option.index === selectedIndex}
                className={option.index === selectedIndex ? "is-selected" : ""}
                disabled={working}
                onClick={() => onSelect(option.index)}
              >
                <span className="rd-route-swatch" />
                <div>
                  <strong>{option.label}</strong>
                  <small>{t(congestionKey[option.congestion])}</small>
                </div>
                <b>{Math.max(1, Math.round(option.durationSec / 60))} min</b>
                <em>
                  {km(option.distanceMeters, i18n.language)} km
                  {option.deltaMinutes ? ` · +${option.deltaMinutes} min` : ""}
                </em>
              </button>
            ))}
          </div>
        )}

        {notice && (
          <p className="rd-route-error" role="alert">
            <TriangleAlert size={16} /> {notice}
          </p>
        )}
        {composition && (
          <div className="rd-route-composition">
            <strong>
              {t("delivery.planner.leaves", {
                count: composition.stops.length,
              })}
            </strong>
            <ol>
              {composition.stops.map((stop) => (
                <li key={stop.id}>
                  <b>{stop.code}</b> {stop.customerName}
                </li>
              ))}
            </ol>
            {composition.skipped.length > 0 && (
              <>
                <strong>{t("delivery.planner.stays")}</strong>
                <ul>
                  {composition.skipped.map((stop) => (
                    <li key={stop.id}>
                      <b>{stop.code}</b>{" "}
                      {t(`delivery.planner.stayReason.${stop.reason}`)}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        {selected && (
          <div className="rd-route-decision">
            <div>
              <Clock3 size={14} />
              <span>{t("delivery.planner.eta")}</span>
              <strong>
                {Math.max(1, Math.round(selected.durationSec / 60))} min
              </strong>
            </div>
            <div>
              <Navigation size={14} />
              <span>{t("delivery.planner.distance")}</span>
              <strong>{km(selected.distanceMeters, i18n.language)} km</strong>
            </div>
            <small>
              {selected.liveTraffic
                ? t("delivery.planner.liveTrafficNote")
                : selected.source === "osrm"
                  ? t("delivery.planner.osrmNote")
                  : t("delivery.planner.fallbackNote")}
            </small>
          </div>
        )}
      </div>
      {refusal || (
        <footer>
          <button onClick={close} disabled={working}>
            {t("delivery.planner.cancel")}
          </button>
          <button
            className="is-primary"
            disabled={!selected || working || refreshing}
            /* O toque de mouse nao leva o foco para o botao: ele fica
               desabilitado no proprio render do toque, e desabilitar o botao
               COM foco faz o Chromium tirar o foco e recalcular o estilo da
               pagina dentro do toque (trace: 14 a 166 ms sob carga). O foco
               fica onde estava (o painel); o teclado segue igual. */
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setSending(true);
              afterPaint(() => {
                try {
                  onConfirm(() => setSending(false));
                } catch (error) {
                  // O ocupado nao pode prender o painel: o fechar le `working`.
                  setSending(false);
                  throw error;
                }
              });
            }}
          >
            <Truck size={15} />{" "}
            {working
              ? t("delivery.planner.dispatching")
              : t("delivery.planner.confirm")}
          </button>
        </footer>
      )}
    </aside>
  );
}
