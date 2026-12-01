import { useBranchSettingsContext } from "../../../../app/use-branch-settings-context";
import { storefrontReadableInk } from "../../../../lib/storefront-gradient-presets";

/*
 * A COR DA LOJA NO CELULAR, na mesma ordem da previa da Loja publica
 * (`StorefrontPanel.tsx`, `accentColor` do motor): a da marca, quando a lente
 * esta numa marca com cor; senao a da filial (as configuracoes da filial, a
 * mesma leitura do painel inteiro). Sem nenhuma, o celular fica com a cor
 * padrao da loja. A tinta sobre a cor e a mesma conta da previa
 * (`storefrontReadableInk`).
 * Comentario sem acento (catraca de i18n).
 */
const HEX = /^#[0-9a-f]{6}$/i;

export function useCorDaLoja(corDaMarca: string | null | undefined): { cor: string; tinta: string } | null {
  const { settings } = useBranchSettingsContext();
  const daFilial = settings?.accentColor ?? null;
  const cor = corDaMarca && HEX.test(corDaMarca) ? corDaMarca : daFilial && HEX.test(daFilial) ? daFilial : null;
  return cor ? { cor, tinta: storefrontReadableInk(cor) } : null;
}
