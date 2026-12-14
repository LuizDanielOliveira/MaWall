import { useTranslation } from "react-i18next";
import type { ChannelConclusion } from "./channel-conclusion";

/**
 * Selo do desfecho do pedido no parceiro: "Concluido pelo iFood" ou "Saiu para
 * entrega". A tabela que decide mora em `channel-conclusion.ts` — este arquivo
 * exporta SO o componente, que e o que a regra de fast refresh cobra.
 */
export function ChannelConclusionChip({
  conclusion,
}: {
  conclusion: ChannelConclusion | null | undefined;
}) {
  const { t } = useTranslation();
  if (!conclusion) return null;
  return (
    <i className={`channel-conclusion-chip is-${conclusion}`}>
      {t(`orders.channelConclusion.chip.${conclusion}`)}
    </i>
  );
}
