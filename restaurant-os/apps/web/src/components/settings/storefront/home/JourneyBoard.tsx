import { useTranslation } from "react-i18next";
import {
  ArrowRight,
  BadgeCheck,
  Check,
  ChevronRight,
  Clock,
  Eye,
  Info,
  Sparkles,
} from "lucide-react";
import { useStorefrontEngine } from "../engine-context";
import { useStorefrontShell } from "../shell-context";
import { essentials, linkSignal, type Essential } from "../signals";
import { useSignalInputs } from "../use-signals";
import { AirNotes } from "./AirSwitch";
import { useAirSwitch } from "./use-air-switch";
import { JOURNEY_MINUTES, journeyStepLine, type StepLine } from "./home-model";
import { Ring } from "./Ring";

/*
 * A PRIMEIRA VEZ (SPEC §1.1, enxerto do P3): enquanto a loja NAO esta no ar,
 * o Inicio vira a jornada dos 8 essenciais, com o tempo de cada passo e o
 * "Continuar" que abre o proximo painel. Cada painel aberto daqui mostra
 * "Proximo: …" no rodape (PanelFooter), entao o dono anda a jornada inteira
 * sem voltar ao quadro. Com a loja no ar a jornada some: o Inicio volta a ser
 * o painel do dia.
 *
 * O celular ao lado mostra o RASCUNHO da loja (faixa "Rascunho"): ninguem ve
 * nada ate o ultimo passo.
 */
export function JourneyBoard() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const inputs = useSignalInputs();
  // Desligar a marca cai aqui: e aqui que o dono le se o iFood fechou.
  const air = useAirSwitch();
  const list = essentials(inputs);
  const done = list.filter((item) => item.done === true).length;
  const next =
    list.find((item) => item.done === false) ??
    list.find((item) => item.done !== true);
  const off = linkSignal(engine.data) === "off";
  const kind = off ? "off" : "first";
  return (
    <div className="sfx-journey">
      <section className="sfx-jhero" aria-labelledby="sfx-journey-title">
        <div className="sfx-jhero__t">
          <span className="sfx-pill sfx-pill--brand">
            {off ? (
              <Eye size={14} aria-hidden="true" />
            ) : (
              <Sparkles size={14} aria-hidden="true" />
            )}
            {t(`storefrontV5.journey.pill.${kind}`)}
          </span>
          <h3 id="sfx-journey-title">
            {t(`storefrontV5.journey.title.${kind}`)}
          </h3>
          <p>{t(`storefrontV5.journey.text.${kind}`)}</p>
          <div className="sfx-jhero__meta">
            <span>
              <Clock size={15} aria-hidden="true" />
              {t("storefrontV5.journey.time")}
            </span>
            <span>
              <BadgeCheck size={15} aria-hidden="true" />
              {t("storefrontV5.journey.progress", { done, total: list.length })}
            </span>
          </div>
          <div className="sfx-jhero__notes">
            <AirNotes air={air} />
          </div>
        </div>
        <div className="sfx-jhero__cta">
          <Ring done={done} total={list.length} tone="brand" size="lg" />
          {next ? (
            <>
              <button
                type="button"
                className="sfx-btn sfx-btn--primary"
                onClick={() => shell.openPanel(next.panel, next.tab)}
              >
                {done
                  ? t("storefrontV5.journey.continue")
                  : t("storefrontV5.journey.start")}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
              <small>
                {t("storefrontV5.journey.next", {
                  step: t(`storefrontV5.shell.essentials.${next.id}`),
                })}
              </small>
            </>
          ) : null}
        </div>
      </section>
      <ol className="sfx-jsteps">
        {list.map((item, index) => (
          <li key={item.id}>
            <JourneyRow
              item={item}
              index={index}
              next={next?.id === item.id}
              line={journeyStepLine(item, {
                data: engine.data,
                hours: inputs.hours,
                catalogCount: inputs.catalogCount,
                paymentStates: inputs.paymentStates,
              })}
              onOpen={() => shell.openPanel(item.panel, item.tab)}
            />
          </li>
        ))}
      </ol>
      <p className="sfx-jfoot">
        <Info size={16} aria-hidden="true" />
        <span>{t("storefrontV5.journey.foot")}</span>
        <button
          type="button"
          className="sfx-linkbtn"
          onClick={() => shell.openIndex()}
        >
          {t("storefrontV5.shell.nav.index")}
        </button>
        <kbd className="sfx-kbd" aria-hidden="true">
          /
        </kbd>
      </p>
    </div>
  );
}

function JourneyRow({
  item,
  index,
  next,
  line,
  onOpen,
}: {
  item: Essential;
  index: number;
  next: boolean;
  line: StepLine;
  onOpen: () => void;
}) {
  const { t, i18n } = useTranslation();
  const minutes = JOURNEY_MINUTES[item.id];
  const doneItem = item.done === true;
  return (
    <button
      type="button"
      className={`sfx-jrow${doneItem ? " is-done" : ""}${next ? " is-next" : ""}`}
      onClick={onOpen}
    >
      <span className="sfx-jrow__n" aria-hidden="true">
        {doneItem ? <Check size={16} /> : index + 1}
      </span>
      <span className="sfx-jrow__t">
        <b>{t(`storefrontV5.shell.essentials.${item.id}`)}</b>
        <small>{stepText(t, i18n.language, line)}</small>
      </span>
      <span className="sfx-jrow__time">
        {doneItem
          ? t("storefrontV5.journey.done")
          : minutes === null
            ? t("storefrontV5.journey.inMenu")
            : t("storefrontV5.journey.minutes", { count: minutes })}
      </span>
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
}

/** A frase do passo. Listas (jeitos de receber, pagamentos) viram nomes. */
function stepText(
  t: ReturnType<typeof useTranslation>["t"],
  locale: string,
  line: StepLine,
): string {
  const params = { ...line.params };
  if (typeof params.modes === "string")
    params.modes = params.modes
      .split(",")
      .map((mode) => t(`storefrontV5.home.modes.${mode}`))
      .join(" · ");
  if (typeof params.methods === "string")
    params.methods = new Intl.ListFormat(locale, {
      style: "short",
      type: "unit",
    }).format(
      params.methods
        .split(",")
        .map((method) => t(`storefrontV5.home.pay.chips.${method}`)),
    );
  return t(`storefrontV5.journey.steps.${line.key}`, params);
}
