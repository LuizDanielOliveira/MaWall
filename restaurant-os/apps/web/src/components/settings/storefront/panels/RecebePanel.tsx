import { useTranslation } from "react-i18next";
import {
  Bike,
  ChevronRight,
  MapPinned,
  Package,
  Salad,
  TriangleAlert,
  Zap,
} from "lucide-react";
import { dashboardSectionPath } from "../../../../lib/dashboard-route";
import { formatCurrency } from "../../../../ui/formatters";
import { StorefrontSwitchField } from "../../storefront-v5-fields";
import { RecebeChoices } from "../cards/RecebeChoices";
import { useStorefrontEngine } from "../engine-context";
import { useStorefrontShell } from "../shell-context";
import { fulfillmentSignal } from "../signals";

/*
 * Pedidos e entrega › Como o cliente recebe (D1-D4): os tres cartoes grandes
 * (o mesmo componente do quadro), "o que o cliente ve em cada um" com o
 * atalho para onde o detalhe mora, e o aceite automatico — que chama o MESMO
 * caminho do aceite humano (preco divergente e item esgotado voltam para a
 * fila).
 */
export function RecebePanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const shell = useStorefrontShell();
  const { view, data } = engine;
  const delivery = fulfillmentSignal("delivery", data, engine.publishedState);
  const rows = [
    {
      key: "pickup",
      on: view.acceptsPickup,
      icon: <Package size={20} />,
      title: t("storefrontV5.home.modes.pickup"),
      text: t("storefrontV5.ops.recebe.pickupDetail", {
        min: view.prepMinutesMin,
        max: view.prepMinutesMax,
      }),
      go: t("storefrontV5.ops.recebe.goTimes"),
      open: () => shell.openPanel("tempos", "preparo"),
    },
    {
      key: "delivery",
      on: view.acceptsDelivery,
      icon: <Bike size={20} />,
      title: t("storefrontV5.home.modes.delivery"),
      text: t("storefrontV5.ops.recebe.deliveryDetail", {
        extra: view.deliveryExtraMinutes,
        free:
          data.freeDeliveryAboveCents == null
            ? t("storefrontV5.ops.recebe.noFree")
            : t("storefrontV5.ops.recebe.freeAbove", {
                amount: formatCurrency(data.freeDeliveryAboveCents),
              }),
      }),
      go: t("storefrontV5.ops.recebe.goValues"),
      open: () => shell.openPanel("tempos", "frete"),
    },
    {
      key: "table",
      on: view.acceptsTable,
      icon: <Salad size={20} />,
      title: t("storefrontV5.home.modes.table"),
      text: t("storefrontV5.ops.recebe.tableDetail", {
        count: data.activeTableQrCount,
      }),
      go: t("storefrontV5.panels.mesas.title"),
      open: () => shell.openPanel("mesas"),
    },
  ];
  return (
    <div className="sfx-pbody">
      <RecebeChoices />
      <section className="sfx-psec">
        <h4 className="sfx-psec__title sfx-dense-hide">
          {t("storefrontV5.ops.recebe.whatSees")}
        </h4>
        <ul className="sfx-list sfx-list--tight">
          {rows.map((row) => (
            <li
              key={row.key}
              className={`sfx-li sfx-li--static${row.on ? "" : " is-dim"}`}
            >
              <span className="sfx-li__em" aria-hidden="true">
                {row.icon}
              </span>
              <span className="sfx-li__t sfx-li__t--wrap">
                <b>
                  {row.on
                    ? row.title
                    : t("storefrontV5.ops.recebe.titleOff", {
                        title: row.title,
                      })}
                </b>
                <small>{row.text}</small>
              </span>
              <button
                type="button"
                className="sfx-btn sfx-btn--ghost"
                onClick={row.open}
              >
                {row.go}
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      </section>
      <StorefrontSwitchField
        {...engine.blockProps}
        field="autoAccept"
        icon={<Zap size={19} />}
        label={t("storefrontV5.ops.labels.autoAccept")}
        on={t("storefrontV5.ops.recebe.autoOn", {
          count: data.autoAcceptHourlyCap,
        })}
        off={t("storefrontV5.cards.recebe.autoOff")}
      />
      {/* Localizacao pronta e um lembrete de uma linha; faltando, vira
          alerta em caixa (a entrega ligada nao aparece para o cliente). */}
      {view.acceptsDelivery && delivery !== "unavailable" ? (
        <p className="sfx-phint sfx-phint--ic sfx-phint--link" role="note">
          <MapPinned size={14} aria-hidden="true" />
          <span>{t("storefrontV5.ops.recebe.locationReady")}</span>
          <a className="sfx-linkbtn" href={dashboardSectionPath("delivery")}>
            {t("storefrontV5.ops.recebe.openDelivery")}
            <ChevronRight size={14} aria-hidden="true" />
          </a>
        </p>
      ) : view.acceptsDelivery ? (
        <div
          className={`sfx-note${delivery === "unavailable" ? " sfx-note--warn" : ""}`}
          role="note"
        >
          {delivery === "unavailable" ? (
            <TriangleAlert size={16} aria-hidden="true" />
          ) : (
            <MapPinned size={16} aria-hidden="true" />
          )}
          <span className="sfx-note__text">
            <span>
              {t(
                delivery === "unavailable"
                  ? "storefrontV5.ops.recebe.locationMissing"
                  : "storefrontV5.ops.recebe.locationReady",
              )}
            </span>
            <a className="sfx-linkbtn" href={dashboardSectionPath("delivery")}>
              {t("storefrontV5.ops.recebe.openDelivery")}
              <ChevronRight size={14} aria-hidden="true" />
            </a>
          </span>
        </div>
      ) : null}
    </div>
  );
}
