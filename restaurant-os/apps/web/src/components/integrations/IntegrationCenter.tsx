import { ArrowLeft } from "lucide-react";
import { Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { retryableLazyComponent } from "../../lib/retryable-lazy";
import { IfoodConnectionWizard } from "./IfoodConnectionWizard";
import type { AuthoritySlotProps } from "./IfoodOrdersPreparation";
import { IntegrationCatalog } from "./IntegrationCatalog";
import { IntegrationReadinessPanel } from "./IntegrationReadinessPanel";
import { IntegrationSetupCenter } from "./IntegrationSetupCenter";
import type { IntegrationTab } from "./integration-hub-manifest";
import "../commercial/commercial.css";
import "./integrations.css";
import "./ifood-onboarding.css";
import "../../customers.css";

export type IntegrationCenterProps = {
  token: string | null;
  canViewReadiness: boolean;
  canConfigure?: boolean;
  canManage: boolean;
  canManageBrands?: boolean;
  canViewChannelOrders?: boolean;
  /** Piloto de pedidos do iFood: autoridade e vinculo de itens no cadastro. */
  canPrepareOrders?: boolean;
  /** `IFOOD_ORDERS_ENABLED` neste ambiente, para o passo a passo da conexao. */
  ordersPilot?: boolean;
  /** Restringe a central aos modulos de gestao iFood quando o pacote amplo esta fechado. */
  ifoodManagementOnly?: boolean;
  /** Default is the proven legacy surface; Hub V2 is an explicit canary. */
  experience?: "legacy" | "hub-v2";
  /**
   * Autoridade de CARDAPIO (menu.manage + product.view), distinta da de
   * configuracao: publicar muda preco e disponibilidade na loja do cliente, e
   * o servidor exige as duas no publish. Sem separar, quem so configura
   * integracoes percorreria o ritual inteiro para receber 403 no fim.
   */
  canPublishMenu: boolean;
  initialIntegrationPublicId?: string | null;
  initialIntegrationTab?: IntegrationTab | null;
  onRouteChange?: (publicId: string, tab: IntegrationTab) => void;
};

/**
 * A central operacional (`IntegrationManagementCenter`) e tudo o que so ela
 * monta — assistente de conexao, loja no iFood, taxas, cardapio, financeiro,
 * journal, webhooks — chega ao navegador por import() quando alguem abre uma
 * conexao para operar, nunca no primeiro render desta tela.
 *
 * O caminho principal da rota `/app/integrations` (catalogo de provedores,
 * passo a passo do iFood, diagnostico somente-leitura) continua no chunk da
 * rota, e e so ele que `scripts/check-web-bundle-budget.mjs` cobra dela: em
 * 26/09/2026 a rota estava a 80 bytes do teto de 400 KiB com a central
 * inteira dentro.
 *
 * DOIS carregadores porque sao DOIS chunks: a matriz de autoridade mora em
 * `IntegrationAuthorityPanel.tsx` e o passo a passo do piloto a monta pelo
 * slot `authorityPanel`. Com um so carregador (ate 26/09/2026) o slot baixava
 * a central inteira — 40.175 B brotli q9 em 6dfcae92 — para mostrar um painel
 * de 2.500 B. A central importa o painel estaticamente, entao quem abre uma
 * conexao paga uma resposta a mais com os mesmos bytes. A linha
 * `integrations` do orcamento NAO se move com isso: ela soma o fecho ESTATICO
 * do chunk da rota e descarta import(); a prova e o tamanho dos dois chunks no
 * dist e o que o passo a passo baixa.
 */
const loadManagementCenter = () => import("./IntegrationManagementCenter");
const IntegrationManagementCenter = retryableLazyComponent(() =>
  loadManagementCenter().then(({ IntegrationManagementCenter }) => ({
    default: IntegrationManagementCenter,
  })),
);
const loadAuthorityPanel = () => import("./IntegrationAuthorityPanel");
const LazyIntegrationAuthorityPanel = retryableLazyComponent(() =>
  loadAuthorityPanel().then(({ IntegrationAuthorityPanel }) => ({
    default: IntegrationAuthorityPanel,
  })),
);

/**
 * O slot de autoridade do passo a passo com a sua propria fronteira de
 * Suspense: enquanto o chunk do painel chega, o slot mostra o mesmo estado de
 * leitura que o painel mostra enquanto le a politica.
 */
function IntegrationAuthorityPanel(props: AuthoritySlotProps) {
  const { t } = useTranslation();
  return (
    <Suspense
      fallback={
        <section
          className="integration-subpanel integration-authority"
          aria-busy="true"
        >
          <p role="status">{t("integrations.center.authority.loading")}</p>
        </section>
      }
    >
      <LazyIntegrationAuthorityPanel {...props} />
    </Suspense>
  );
}

export function IntegrationCenter(props: IntegrationCenterProps) {
  const { t } = useTranslation();
  const [selectedProvider, setSelectedProvider] = useState<string | null>(null);
  const [operationId, setOperationId] = useState<string | null>(null);
  if (!props.token || !props.canViewReadiness) {
    return (
      <div className="commerce-state">
        <strong>{t("common.accessRestricted")}</strong>
      </div>
    );
  }
  const directlySelected = Boolean(props.initialIntegrationPublicId);
  if (
    !selectedProvider &&
    !directlySelected &&
    (props.canConfigure || props.canManage)
  ) {
    return (
      <IntegrationCatalog
        token={props.token}
        canManage={props.canManage}
        ifoodManagementOnly={props.ifoodManagementOnly}
        onSelect={setSelectedProvider}
      />
    );
  }
  const back = !directlySelected ? (
    <button
      className="cust-ghost integration-back-catalog"
      onClick={() => {
        setSelectedProvider(null);
        setOperationId(null);
      }}
    >
      <ArrowLeft size={17} aria-hidden="true" />
      {t("integrations.center.catalog.back")}
    </button>
  ) : null;
  // Opening iFood keeps the same short setup flow before and after release.
  // Operational hooks mount only after an explicit connection action/deep link.
  if (
    (props.canConfigure || props.canManage) &&
    (!props.canManage ||
      (!directlySelected && !operationId && selectedProvider === "ifood"))
  ) {
    return (
      <div className="integration-provider-page">
        {back}
        <IntegrationSetupCenter
          token={props.token}
          canManageBrands={props.canManageBrands === true}
          canViewChannelOrders={props.canViewChannelOrders === true}
          canPrepareOrders={props.canPrepareOrders === true}
          ordersPilot={props.ordersPilot === true}
          authorityPanel={IntegrationAuthorityPanel}
          onOpenOperation={
            props.canManage
              ? (publicId) => {
                  setOperationId(publicId);
                  if (props.experience === "hub-v2") {
                    props.onRouteChange?.(publicId, "overview");
                  }
                }
              : undefined
          }
          renderWizard={(wizardProps) => (
            <IfoodConnectionWizard {...wizardProps} />
          )}
        />
      </div>
    );
  }
  // The diagnostic remains available after configuration authority is revoked.
  if (!props.canManage) {
    return (
      <section
        className="integration-page"
        aria-labelledby="integrations-title"
      >
        <h2 id="integrations-title">{t("integrations.center.title")}</h2>
        <IntegrationReadinessPanel token={props.token} readOnly />
      </section>
    );
  }
  return (
    <div className="integration-provider-page">
      {back}
      {/* O mesmo estado que a central mostra enquanto le as conexoes. */}
      <Suspense
        fallback={
          <div className="commerce-state" role="status">
            {t("integrations.center.loading")}
          </div>
        }
      >
        <IntegrationManagementCenter
          {...props}
          initialIntegrationPublicId={
            // A cleared Hub route must not restore the last setup selection.
            props.experience === "hub-v2" && props.onRouteChange
              ? props.initialIntegrationPublicId
              : (props.initialIntegrationPublicId ?? operationId)
          }
          providerFilter={
            directlySelected ? undefined : (selectedProvider ?? undefined)
          }
        />
      </Suspense>
    </div>
  );
}
