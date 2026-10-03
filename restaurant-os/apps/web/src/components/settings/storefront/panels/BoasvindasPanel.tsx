import { useTranslation } from "react-i18next";
import { useStorefrontEngine } from "../engine-context";
import { PanelNote, PanelTab } from "../panel-kit";
import { WelcomeGift } from "../welcome/WelcomeGift";
import { WelcomeRule } from "../welcome/WelcomeRule";
import { WelcomeTest } from "../welcome/WelcomeTest";
import { WelcomeWhy } from "../welcome/WelcomeWhy";

/*
 * Clientes e promocoes › Presente de boas-vindas (K2, SPEC §4).
 *
 * "o problema do cupom estava em aparelhos que nao tinham conta... isso
 * precisa ser mt bem feito" (dono, 02/10). Quatro abas: O presente (qual
 * cupom e e se o visitante novo o ve), Quem ganha (a regra exata do
 * servidor), Por que nao ganhou (os sete motivos e as recusas reais, c4) e
 * Testar como cliente novo (o caminho em passos, com o celular ao lado).
 *
 * A trava do SPEC §4.6 caiu: a regra da R0 (IP so conta quando ja LEVOU um
 * cupom de 1o pedido, cupom que sobrevive a troca de entrega e ao cadastro)
 * esta em producao desde 1e567491. O que ainda depende da instalacao — a API
 * ver o IP de verdade do cliente — e lido do servidor (`clientIpTrusted`) e
 * apaga as frases da "mesma internet" enquanto for falso.
 *
 * Os campos simples do presente moram no proprio cupom (editor de Cupons);
 * esta gaveta nao grava configuracao e usa o rodape padrao.
 */
export function BoasvindasPanel() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  return (
    <div className="sfx-pbody sfk-pbody">
      {engine.canManage ? null : (
        <PanelNote tone="info">
          {t("storefrontV5.panels.boasvindas.permission")}
        </PanelNote>
      )}
      <PanelTab tab="presente">
        <WelcomeGift />
      </PanelTab>
      <PanelTab tab="regra">
        <WelcomeRule />
      </PanelTab>
      <PanelTab tab="porque">
        <WelcomeWhy />
      </PanelTab>
      <PanelTab tab="testar">
        <WelcomeTest />
      </PanelTab>
    </div>
  );
}
