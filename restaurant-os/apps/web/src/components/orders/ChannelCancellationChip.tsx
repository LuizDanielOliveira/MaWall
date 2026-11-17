import { useTranslation } from "react-i18next";
import type { ChannelCancellationState } from "../../lib/api";
import { partnerNoticeTranslator } from "./orders-queue-locale";

/**
 * Chip do estado do cancelamento de canal.
 *
 * `cancelAccepted` cancela o pedido aqui na hora e pede ao iFood; o veredito
 * chega depois. Entre um e outro a tela NAO pode dizer "cancelado" como fato
 * consumado — o pedido esta vivo la, com o cliente esperando. A MESMA tabela
 * serve o cartao da lista e o painel: duas copias divergiriam na primeira
 * correcao e o operador veria dois estados para o mesmo pedido.
 *
 * `null` = sem chip: pedido vivo, ou cancelado sem passar pelo parceiro.
 */
const CHIP_BY_STATE: Record<
  ChannelCancellationState,
  { key: string; tone: "pending" | "done" | "alert" }
> = {
  REQUESTED: { key: "orders.channelCancel.chip.requested", tone: "pending" },
  CANCELLED_BY_PARTNER: {
    key: "orders.channelCancel.chip.cancelledByPartner",
    tone: "done",
  },
  REFUSED_BY_PARTNER: {
    key: "orders.channelCancel.chip.refused",
    tone: "alert",
  },
  UNCONFIRMED_BY_PARTNER: {
    key: "orders.channelCancel.chip.unconfirmed",
    tone: "alert",
  },
  NOT_DELIVERED_TO_PARTNER: {
    key: "orders.channelCancel.chip.notDelivered",
    tone: "alert",
  },
};

export function ChannelCancellationChip({
  state,
  origin,
}: {
  state: ChannelCancellationState | null | undefined;
  /**
   * A origem do pedido: na 99Food o selo diz o nome e o artigo dela
   * ("Cancelado pela 99Food"), pela chave propria da parte da rota. Sem ela,
   * ou no iFood, a frase de sempre.
   */
  origin?: string | null;
}) {
  const { t: plainT } = useTranslation();
  const t = partnerNoticeTranslator(plainT, origin);
  if (!state) return null;
  const chip = CHIP_BY_STATE[state];
  if (!chip) return null;
  return (
    <i
      className={`channel-cancellation-chip is-${chip.tone}`}
      // O estado cru, para a coluna da acao pintar o tom do prototipo (o
      // pedido e o silencio em alerta, a recusa e o parceiro em perigo) sem
      // mudar o tom da tabela, que a fila tambem le.
      data-state={state}
      // Recusa e nao-confirmacao sao ALERTAS: o pedido esta vivo no iFood.
      role={chip.tone === "alert" ? "status" : undefined}
    >
      {t(chip.key)}
    </i>
  );
}
