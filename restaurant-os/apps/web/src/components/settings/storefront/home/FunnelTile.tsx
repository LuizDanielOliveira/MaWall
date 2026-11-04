import { useBrandLens } from "../../../../lib/brand-lens";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { ChartLine, ReceiptText } from "lucide-react";
import { formatCurrency } from "../../../../ui/formatters";
import { useStorefrontEngine } from "../engine-context";
import { FunnelMeasurement } from "./FunnelMeasurement";

/*
 * VENDAS DO LINK (P5, S15) e o TICKET MEDIO (contrato c3).
 *
 * O funil vem do servidor: visita CONTADA la, pedido derivado dos tickets. A
 * conversao sem visita e um traco — "0%" afirmaria que ninguem que entrou
 * comprou. O ticket medio e dos ultimos 30 dias de pedidos aceitos; `null`
 * (nenhum pedido) diz isso em palavras, e ausente (API anterior) some: a tela
 * nao inventa um numero que o servidor nao mandou.
 *
 * As barras sao so desenho (`aria-hidden`): os tres numeros acima ja dizem
 * tudo ao leitor de tela, e numa altura curta elas somem primeiro.
 */
export function FunnelTile() {
  const { t, i18n } = useTranslation();
  const engine = useStorefrontEngine();
  const titleId = useId();
  const { activeBrand } = useBrandLens();
  const funnel = engine.data.funnel;
  if (!funnel) return null;
  const percent =
    funnel.conversionPercent === null ? null : funnel.conversionPercent;
  const conversion =
    percent === null
      ? t("storefrontV5.home.funnel.noVisits")
      : new Intl.NumberFormat(i18n.language, {
          style: "percent",
          maximumFractionDigits: 1,
        }).format(percent / 100);
  const ticket = engine.data.avgTicketCents30d;
  const number = new Intl.NumberFormat(i18n.language);
  return (
    <section
      className="sfx-tile sfx-tile--funnel"
      aria-labelledby={titleId}
      data-tile="funnel"
    >
      <div className="sfx-tile__h">
        <span className="sfx-tile__ic" aria-hidden="true">
          <ChartLine size={18} />
        </span>
        <h3 id={titleId} className="sfx-tile__title">
          {t("storefrontV5.home.funnel.title")}
        </h3>
        {activeBrand ? (
          <span className="sfx-pill">{t("shell.brand.funnelAll")}</span>
        ) : null}
        <FunnelMeasurement>
          {t("storefrontV5.home.funnel.window", { hours: funnel.windowHours })}
        </FunnelMeasurement>
      </div>
      <dl className="sfx-kpis">
        <div>
          <dt>{t("storefrontV5.home.funnel.visits")}</dt>
          <dd>{number.format(funnel.visits)}</dd>
        </div>
        <div>
          <dt>{t("storefrontV5.home.funnel.orders")}</dt>
          <dd>{number.format(funnel.orders)}</dd>
        </div>
        <div>
          <dt>{t("storefrontV5.home.funnel.conversion")}</dt>
          <dd>{conversion}</dd>
        </div>
      </dl>
      <small className="sfx-funnel-coverage">{t("storefrontV5.home.funnel.coverageUnknown")}</small>
      <div className="sfx-funnel" aria-hidden="true">
        <div className="sfx-fbar">
          <span>{t("storefrontV5.home.funnel.barVisits")}</span>
          <span className="sfx-fbar__track">
            <span className="sfx-fbar__fill" style={{ width: "100%" }} />
          </span>
        </div>
        <div className="sfx-fbar">
          <span>{t("storefrontV5.home.funnel.barOrders")}</span>
          <span className="sfx-fbar__track">
            <span
              className="sfx-fbar__fill"
              style={{ width: `${Math.min(100, Math.max(3, percent ?? 0))}%` }}
            />
          </span>
        </div>
      </div>
      {ticket === undefined ? null : (
        <p className="sfx-ticketline">
          <ReceiptText size={15} aria-hidden="true" />
          <span>{t("storefrontV5.home.funnel.ticket")}</span>
          <strong>
            {ticket === null
              ? t("storefrontV5.home.funnel.ticketNone")
              : formatCurrency(ticket)}
          </strong>
        </p>
      )}
    </section>
  );
}
