import { StorefrontClubTeaserEditor } from "../../StorefrontClubTeaserEditor";
import { StorefrontLoyaltyBlock } from "../../StorefrontLoyaltyBlock";
import { useStorefrontEngine } from "../engine-context";
import { useRelayedChrome } from "../footer-relay";
import { PanelTab } from "../panel-kit";

/*
 * Clientes e promocoes › Clube de pontos (K3-K5, capturas 45-47 e 59).
 *
 * Quatro abas, quatro objetos compostos, cada um com o proprio "Salvar
 * ‹objeto›" no rodape: Programa (a frase com lacunas), Niveis (a escada),
 * Recompensas (cartoes com foto, o editor de cada uma) e o Banner no cardapio
 * (o editor de hoje, mantido, com "Usar visual padrao" a esquerda do rodape).
 * Cada editor relata o rodape dele e a gaveta mostra o da aba aberta
 * (`useRelayedChrome`).
 */
const TABS = ["programa", "niveis", "recompensas", "banner"] as const;

export function ClubePanel() {
  const engine = useStorefrontEngine();
  const report = useRelayedChrome(TABS);
  const loyalty = {
    token: engine.token,
    canManageNetwork: engine.canManageNetwork,
    canViewCatalog: engine.canViewCatalog,
    storageConfigured: engine.data.imageStorageActive,
  };
  return (
    <div className="sfx-pbody sfk-pbody">
      <PanelTab tab="programa">
        <StorefrontLoyaltyBlock
          {...loyalty}
          part="program"
          report={report.programa}
        />
      </PanelTab>
      <PanelTab tab="niveis">
        <StorefrontLoyaltyBlock
          {...loyalty}
          part="levels"
          report={report.niveis}
        />
      </PanelTab>
      <PanelTab tab="recompensas">
        <StorefrontLoyaltyBlock
          {...loyalty}
          part="rewards"
          report={report.recompensas}
        />
      </PanelTab>
      <PanelTab tab="banner">
        <StorefrontClubTeaserEditor
          {...engine.blockProps}
          saved={engine.data.loyaltyTeaser}
          pointsPerReal={engine.loyalty.data?.pointsPerReal}
          report={report.banner}
        />
      </PanelTab>
    </div>
  );
}
