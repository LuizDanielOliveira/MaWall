import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  CreditCard,
  FileSpreadsheet,
  ReceiptText,
  Store,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { api } from "../../lib/api";

/**
 * Como cada provider que o SERVIDOR anuncia aparece no catalogo. A 99Food so
 * chega aqui quando o ambiente a liga (`NINETYNINE_FOOD_ENABLED`); desligada,
 * o servidor nao a lista e o cartao nao existe.
 */
const CATALOG_PRESENTATION = {
  "nuvem-fiscal": {
    icon: ReceiptText,
    category: "fiscal",
    body: "fiscalBody",
  },
  "csv-br-pos": { icon: FileSpreadsheet, category: "data", body: "csvBody" },
  "ninetynine-food": {
    icon: Store,
    category: "orders",
    body: "ninetyNineFoodBody",
  },
} as const;

/** Discovery only: opening this page does not mount a provider's operational hooks. */
export function IntegrationCatalog({
  token,
  canManage,
  ifoodManagementOnly = false,
  onSelect,
}: {
  token: string;
  canManage: boolean;
  ifoodManagementOnly?: boolean;
  onSelect: (provider: string) => void;
}) {
  const { t } = useTranslation();
  const k = "integrations.center.catalog.";
  const providers = useQuery({
    queryKey: ["integrations", "providers"],
    queryFn: () => api.integrationProviders(token),
    staleTime: 300_000,
  });
  const integrations = [
    {
      id: "ifood",
      label: "iFood",
      icon: Store,
      category: "orders",
      body: "ifood",
      action: "configure",
    },
    // No modo so-iFood da producao, a 99Food ainda aparece quando o servidor
    // a anuncia: ela tem chave de producao propria e conecta pelo app do
    // MaWall, sem a escrita generica de integracoes.
    ...(canManage
      ? (providers.data ?? [])
          .filter((provider) =>
            (ifoodManagementOnly
              ? ["ninetynine-food"]
              : ["csv-br-pos", "nuvem-fiscal", "ninetynine-food"]
            ).includes(provider.provider),
          )
          .map((provider) => ({
            id: provider.provider,
            label: provider.displayName || provider.provider,
            ...CATALOG_PRESENTATION[
              provider.provider as keyof typeof CATALOG_PRESENTATION
            ],
            action: "open",
          }))
      : []),
  ];
  return (
    <section
      className="integration-catalog"
      aria-labelledby="integration-catalog-title"
    >
      <header>
        <h2 id="integration-catalog-title">{t(k + "title")}</h2>
        <p>{t(k + "subtitle")}</p>
      </header>
      <div className="integration-catalog-grid">
        {integrations.map(
          ({ id, label, icon: Icon, category, body, action }) => (
            <article
              key={id}
              className={`integration-service-card${id === "ifood" ? " is-ifood-featured" : ""}`}
            >
              <div className="integration-service-heading">
                <span className="integration-service-icon">
                  <Icon size={26} aria-hidden="true" />
                </span>
                <div>
                  <span className="ifood-eyebrow">{t(k + category)}</span>
                  <h3>{label}</h3>
                </div>
              </div>
              <p>{t(k + body)}</p>
              {id === "ifood" && (
                <ul
                  className="integration-service-capabilities"
                  aria-label={t("integrations.center.workspace.areasAria")}
                >
                  {["store", "catalog", "reviews"].map((area) => (
                    <li key={area}>
                      {t(`integrations.center.hub.tabs.${area}`)}
                    </li>
                  ))}
                </ul>
              )}
              <button className="cust-ghost" onClick={() => onSelect(id)}>
                {t(k + action)}
                <ArrowRight size={17} aria-hidden="true" />
              </button>
            </article>
          ),
        )}
        <article className="integration-service-card">
          <div className="integration-service-heading">
            <span className="integration-service-icon">
              <CreditCard size={26} aria-hidden="true" />
            </span>
            <div>
              <span className="ifood-eyebrow">{t(k + "payments")}</span>
              <h3>{t(k + "mercadoPagoName")}</h3>
            </div>
          </div>
          <p>{t(k + "mercadoPago")}</p>
          <a className="cust-ghost" href="/app/settings/payment-account">
            {t(k + "paymentAction")}
            <ArrowRight size={17} aria-hidden="true" />
          </a>
        </article>
      </div>
      {providers.isError && (
        <p role="status" className="integration-catalog-hint">
          {t(k + "partialError")}{" "}
          <button
            className="cust-ghost"
            onClick={() => void providers.refetch()}
          >
            {t("integrations.center.retry")}
          </button>
        </p>
      )}
    </section>
  );
}
