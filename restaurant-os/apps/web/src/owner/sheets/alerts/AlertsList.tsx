/**
 * A LISTA da folha de avisos: "Avisar no celular", o seletor Abertos /
 * Criticos / Resolvidos com a contagem de cada um, e os cartoes.
 *
 * Cartoes da mesma lista com a MESMA altura (`data-ow-equal`, linhas de grade
 * iguais): o titulo inteiro (ate 3 linhas a 360 px), a primeira frase do
 * aviso, "ha N min" + a marca (ou "Toda a casa") e o "Ver". Critico com borda
 * e halo, que respira no maximo 3 vezes. Resolvidos: so os de hoje, sem botao,
 * com a hora em que fechou.
 */
import { useEffect, type CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import type { OperationalAlert } from "../../../lib/api";
import {
  alertCardText,
  alertCare,
  alertClock,
  alertProduct,
  alertScopeName,
  isPartnerStoreAlert,
  partnerStoreFacts,
  type OwnerAlertFilter,
} from "../../../lib/owner-alerts-model";
import { alertIcon, alertTone, pluralSuffix } from "../../../lib/owner-today-model";
import { OwnerIcon } from "../../ui/Icon";
import { BrandMark, ProductThumb } from "../../ui/Marks";
import { Segmented } from "../../ui/Segmented";
import { Empty, ErrorRetry, Loading } from "../../ui/States";
import { useOwner } from "../../use-owner";
import { PushRow } from "./PushRow";
import { useAgeLabel } from "./use-age-label";
import type { AlertsData } from "./use-alerts-data";

/** A altura de um cartao com titulo de 3 linhas: carregando e vazio ocupam o mesmo. */
const CARD_HEIGHT = "9.5rem";

export function AlertsList({
  data,
  filter,
  onFilter,
  onOpen,
  onPushPolicy,
  focusId,
}: {
  data: AlertsData;
  filter: OwnerAlertFilter;
  onFilter: (next: OwnerAlertFilter) => void;
  onOpen: (id: string) => void;
  /** Abre "Quando o celular toca" (pagina filha). */
  onPushPolicy: () => void;
  /** O aviso de onde a pessoa voltou: o foco volta ao "Ver" dele. */
  focusId: string | null;
}) {
  const { t } = useTranslation();
  const { access, lens, region, user } = useOwner();
  const ageLabel = useAgeLabel();
  const { buckets, now } = data;

  useEffect(() => {
    if (!focusId) return;
    const target = document.querySelector<HTMLElement>(`[data-ow-alert="${CSS.escape(focusId)}"] .ow-alert__go`);
    target?.focus({ preventScroll: false });
  }, [focusId]);

  const options = (["open", "critical", "resolved"] as const).map((value) => ({
    value,
    count: buckets.counts[value],
    label: t(`owner.alerts.filters.${value}${pluralSuffix(buckets.counts[value])}`),
  }));

  const source = filter === "resolved" ? data.resolved : data.active;
  const list = buckets[filter];
  const house = t("owner.alerts.house");

  let body;
  if (source.isError && !source.data) {
    body = (
      <ErrorRetry
        className="ow-card"
        height={CARD_HEIGHT}
        busy={source.isFetching}
        onRetry={() => void source.refetch()}
      />
    );
  } else if (!source.data) {
    body = <Loading height={CARD_HEIGHT} lines={2} />;
  } else if (list.length === 0) {
    body = (
      <Empty className="ow-card" height={CARD_HEIGHT} icon="check">
        {t(`owner.alerts.empty.${filter}`)}
      </Empty>
    );
  } else {
    body = (
      <div className="ow-alerts" data-ow-equal={`alerts-${filter}`}>
        {list.map((alert: OperationalAlert, index) => {
          const scope = alertScopeName(alert, lens.brands) ?? house;
          const style = { "--ow-i": index } as CSSProperties;
          if (filter === "resolved") {
            const closed = alertClock(alert.resolvedAt, region);
            return (
              <article key={alert.id} className="ow-card ow-alert ow-alert--done ow-in" style={style} data-ow-alert={alert.id}>
                <span className="ow-alert__sq ow-alert__sq--ok">
                  <OwnerIcon name="check" />
                </span>
                <div className="ow-alert__text">
                  <h3>{alert.title}</h3>
                  {alertCardText(alert.message) ? <p>{alertCardText(alert.message)}</p> : null}
                </div>
                <div className="ow-alert__foot">
                  <span className="ow-alert__meta">
                    {closed ? `${t("owner.alerts.closedAt", { time: closed })} · ${scope}` : scope}
                  </span>
                </div>
              </article>
            );
          }
          const critical = alert.severity === "CRITICAL";
          const care = alertCare(alert, user.id, data.people.data);
          const product = alertProduct(alert, data.products.data);
          // Loja do parceiro fechada (F6): o logo da marca com o selo da loja.
          const partnerBrand = partnerStoreFacts(alert, lens.brands)?.brand ?? null;
          const when = care
            ? care.mine
              ? t("owner.alerts.care.mine")
              : care.name
                ? t("owner.alerts.care.name", { name: care.name })
                : t("owner.alerts.care.someone")
            : ageLabel(alert.createdAt, now);
          return (
            <article
              key={alert.id}
              className={critical ? "ow-card ow-alert ow-alert--crit ow-in" : "ow-card ow-alert ow-in"}
              style={style}
              data-ow-alert={alert.id}
            >
              {product ? (
                <ProductThumb src={product.imageUrl ?? null} size={40} label={t("owner.today.hot.noPhoto")} />
              ) : partnerBrand ? (
                <span className="ow-alert__brand" data-ow-alert-brand={partnerBrand.id}>
                  <BrandMark name={partnerBrand.name} logoUrl={partnerBrand.logoUrl} size={40} square />
                  <span className={`ow-alert__badge ow-alert__badge--${alertTone(alert.severity)}`} aria-hidden="true">
                    <OwnerIcon name="lojas" />
                  </span>
                </span>
              ) : (
                <span className={`ow-alert__sq ow-alert__sq--${alertTone(alert.severity)}`}>
                  <OwnerIcon name={isPartnerStoreAlert(alert) ? "lojas" : alertIcon(alert.module)} />
                </span>
              )}
              <div className="ow-alert__text">
                <h3>{alert.title}</h3>
                {alertCardText(alert.message) ? <p>{alertCardText(alert.message)}</p> : null}
              </div>
              <div className="ow-alert__foot">
                <span className={care ? "ow-alert__meta ow-alert__meta--care" : "ow-alert__meta"}>
                  {when ? `${when} · ${scope}` : scope}
                </span>
                <button
                  type="button"
                  className={critical ? "ow-btn-soft ow-alert__go ow-alert__go--pri" : "ow-btn-soft ow-alert__go"}
                  aria-label={t("owner.alerts.viewLabel", { title: alert.title })}
                  onClick={() => onOpen(alert.id)}
                >
                  {t("owner.alerts.view")}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    );
  }

  return (
    <div className="ow-alerts-page">
      {access.can.alerts ? <PushRow onAdjust={onPushPolicy} /> : null}
      <Segmented
        label={t("owner.alerts.filters.label")}
        value={filter}
        options={options}
        onChange={onFilter}
        className="ow-alerts-seg"
      />
      {body}
    </div>
  );
}
