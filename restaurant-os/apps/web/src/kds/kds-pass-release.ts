import type {
  DeliveryOrderSummary,
  KitchenTicket,
  OrderChannel,
  OrderOrigin,
  OrderStatus,
} from "../lib/api";
import { isMarketplaceOrigin, isPartnerDelivery } from "../lib/channel-origin.js";

/**
 * ATE ONDE O PASSE LEVA UM PEDIDO — espelho, na tela, de
 * `services/api/src/kitchen/pass-release-policy.ts`.
 *
 * Homologacao do iFood, 11/09/2026: o card do pedido 6374 (iFood, entrega
 * propria) oferecia "Entregue ao salao" depois do PRONTO. A cozinha tocou, o
 * pedido virou DELIVERED e o "Saiu para entrega" sumiu do detalhe. A regra do
 * dono: pedido do iFood e pedido de entrega da loja publica param em PRONTO no
 * passe; quem conclui e o canal ou a Central de Rotas.
 *
 * Aqui a tabela ganha uma nuance que o servidor nao precisa: o QUE DIZER no
 * lugar do botao. "Aguardando despacho" nao e "o entregador do iFood coleta",
 * e os dois nao sao "o iFood conclui" de uma retirada.
 *
 * Le os campos CRUS do pedido (`origin`, `channel`, corrida, `deliveredBy`) e
 * nao o view-model: sem pedido na resposta o ticket e da casa ate prova em
 * contrario, e a acao do passe continua a de sempre.
 *
 * Sem dependencia de runtime (so tipos): o quadro legado de producao e o KDS
 * importam daqui sem ciclo com `kds-model.ts`.
 */
export type KdsPassRelease =
  /** Mesa, balcao, entrega interna: "Entregue ao salao". */
  | "floor"
  /** Loja publica, retirada: "Retirado pelo cliente". */
  | "customerPickup"
  /** Loja publica, entrega sem corrida viva: "Entregue ao cliente". */
  | "customerHandoff"
  /** iFood entrega propria, ou loja publica com corrida: aguardando despacho. */
  | "awaitDispatch"
  /** iFood com entrega do iFood: o entregador dele coleta. */
  | "awaitCourier"
  /** iFood retirada ou consumo no local: o iFood conclui. */
  | "awaitPartner";

export type KdsPassReleaseInput = {
  origin?: OrderOrigin | null;
  channel?: OrderChannel | null;
  deliveryStatus?: DeliveryOrderSummary["status"] | null;
  deliveredBy?: string | null;
};

export function passReleaseOf(input: KdsPassReleaseInput): KdsPassRelease {
  if (isMarketplaceOrigin(input.origin)) {
    if (input.channel !== "DELIVERY") return "awaitPartner";
    // Ausente conta como entrega propria, a mesma regra do servidor.
    return isPartnerDelivery(input.deliveredBy) ? "awaitCourier" : "awaitDispatch";
  }
  if (input.origin !== "PUBLIC_LINK") return "floor";
  if (input.channel === "TAKEAWAY") return "customerPickup";
  if (input.channel !== "DELIVERY") return "floor";
  // Corrida CANCELADA conta como sem corrida: ela nao vai concluir nada.
  return input.deliveryStatus && input.deliveryStatus !== "CANCELLED"
    ? "awaitDispatch"
    : "customerHandoff";
}

export function ticketPassRelease(
  ticket: KitchenTicket | null | undefined,
): KdsPassRelease {
  const order = ticket?.order;
  return passReleaseOf({
    origin: order?.origin,
    channel: order?.channel,
    deliveryStatus: order?.delivery?.status,
    deliveredBy: order?.channelLink?.deliveredBy,
  });
}

export type ChannelReadySignalInput = {
  origin?: OrderOrigin | null;
  channel?: OrderChannel | null;
  status?: OrderStatus | null;
  /** `deliveredBy` da logistica do parceiro ('IFOOD' | 'MERCHANT'). */
  deliveredBy?: string | null;
};

/**
 * "AVISAR O iFOOD" (`readyToPickup`) E O COMANDO CERTO NESTE PEDIDO?
 *
 * A REGRA DO DONO, escrita UMA vez: retirada, consumo no local, ou entrega que
 * o PROPRIO iFood coleta (`deliveredBy === 'IFOOD'`). Em entrega de frota
 * propria o comando certo e o despacho ("Saiu para entrega") — foi o clique
 * errado do pedido 9547 na homologacao de 11/09/2026.
 *
 * TRES TELAS LEEM DAQUI: o cartao do KDS (`needsChannelReadySignal`), a barra
 * de acao do detalhe (`canNotifyReady`) e a linha da Central
 * (`orders-next-action.ts`). Antes cada uma escrevia a sua propria condicao, e
 * elas ja divergiam em main: o KDS acendia o sinal em CONSUMO NO LOCAL e o
 * detalhe nao oferecia o botao, enquanto a linha da Central chamava de espera
 * passiva justamente a ENTREGA DO iFOOD — onde o aviso e o comando.
 *
 * SEPARADA de `passReleaseOf` de proposito: aquela tabela responde "ate onde o
 * passe leva o pedido" (quem CONCLUI); esta responde "qual comando falta".
 * `awaitPartner` e `awaitCourier` nao concluem NENHUM dos dois, e mesmo assim
 * pedem o aviso.
 */
export function channelReadySignalApplies(
  input: ChannelReadySignalInput,
): boolean {
  if (!isMarketplaceOrigin(input.origin)) return false;
  // Em rascunho ninguem aceitou: avisar "pronto" seria mentira ao cliente.
  if (input.status === "DRAFT" || input.status === "CANCELLED") return false;
  if (input.channel === "DELIVERY") return isPartnerDelivery(input.deliveredBy);
  return input.channel === "TAKEAWAY" || input.channel === "DINE_IN";
}

/** O passe pode concluir (gravar DELIVERED) este pedido? */
export function passReleaseConcludes(release: KdsPassRelease): boolean {
  return (
    release === "floor" ||
    release === "customerPickup" ||
    release === "customerHandoff"
  );
}

const LABEL_KEY: Record<KdsPassRelease, string> = {
  floor: "kds.card.deliver",
  customerPickup: "kds.card.pickedUp",
  customerHandoff: "kds.card.handedOff",
  awaitDispatch: "kds.card.awaitDispatch",
  awaitCourier: "kds.card.awaitCourier",
  awaitPartner: "kds.card.awaitPartner",
};

/**
 * Chave do rotulo: do botao, quando o passe conclui; da faixa que o substitui,
 * quando nao conclui. Na vista Passe o pedido de salao continua "Liberar para o
 * salao". `source` e a fonte do quadro (`KdsSource`, sem importar o tipo: o
 * `kds-model.ts` importa daqui).
 *
 * A FAIXA DA 99FOOD COM O ARTIGO DELA (16/11/2026, sub-onda E-2): "Pronto · a
 * 99Food conclui" e "Pronto · o entregador da 99Food coleta". O tradutor de
 * parceiro so trocava o nome e saia "o 99Food conclui" / "do 99Food coleta" no
 * passe, no foco e no cartao. So as duas faixas que citam o parceiro ganham
 * `kds.card.ninetyNineFood.awaitCourier|awaitPartner`; o iFood e as demais
 * fontes leem exatamente as chaves de sempre.
 */
export function passReleaseLabelKey(
  release: KdsPassRelease,
  surface: "card" | "pass" = "card",
  source?: string | null,
): string {
  if (release === "floor" && surface === "pass") return "kds.pass.release";
  if (
    source === "ninetyNineFood" &&
    (release === "awaitCourier" || release === "awaitPartner")
  ) {
    return `kds.card.ninetyNineFood.${release}`;
  }
  return LABEL_KEY[release];
}
