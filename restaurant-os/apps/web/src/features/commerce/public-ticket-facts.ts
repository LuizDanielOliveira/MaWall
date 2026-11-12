import type { TFunction } from "i18next";
import type {
  OrderChannel,
  PublicOrderPaymentIntent,
  PublicOrderTicket,
} from "../../lib/api";
import {
  joinNoticeLines,
  storefrontTrackingUrl,
  whatsAppNoticeHref,
} from "../../components/delivery/customer-notice.js";
import { formatCurrency, formatNumber } from "../../ui/formatters";

/**
 * OS FATOS DE UM PEDIDO DO LINK QUE AINDA NAO E PEDIDO — uma leitura so.
 *
 * Moravam dentro da caixa "Pedidos do link" (`StorefrontInbox.tsx`). Saem
 * para ca, sem mudar uma regra, porque a fila de Pedidos passa a mostrar o
 * mesmo ticket na coluna da acao (Onda 2): duas telas lendo o mesmo ticket
 * com duas copias da regra do troco ou do endereco duvidoso seria o comeco de
 * duas verdades sobre o mesmo dinheiro.
 *
 * Puro: so tipos, formatadores e a montagem da mensagem do WhatsApp.
 */

/**
 * Origem do app publico — a MESMA regra do painel de configuracao do link.
 * Em desenvolvimento o cardapio roda numa porta propria; em producao vem da
 * variavel de build, porque o admin e a loja publica nao compartilham origem.
 */
export const STOREFRONT_ORIGIN =
  (import.meta.env.VITE_STOREFRONT_ORIGIN as string | undefined) ??
  (import.meta.env.DEV ? "http://localhost:5176" : window.location.origin);

const money = formatCurrency;

/**
 * O token de acompanhamento DESTE ticket, quando existir na resposta.
 *
 * O banco guarda apenas o SHA-256 (`schema.prisma`, `trackingTokenHash`) e o
 * token cru so aparece uma vez, na resposta ao cliente — entao a fila chega
 * com ou sem ele, conforme a versao da API do outro lado. O campo e OPCIONAL
 * no tipo por isso, e a mensagem sai sem link quando ele falta: aviso sem link
 * e melhor que link que abre "pedido nao encontrado".
 */
export function trackingTokenOf(ticket: PublicOrderTicket): string | null {
  return ticket.trackingToken ?? null;
}

/**
 * O SELO QUE O OPERADOR SO DESCOBRIA DEPOIS DE ACEITAR.
 *
 * Entrega e retirada caem na MESMA fila e mudam tudo depois do aceite: quem
 * leva, se ha taxa, se alguem precisa sair da loja. O servidor manda `channel`
 * desde o primeiro dia; era o cartao que o descartava. Canal ausente (API mais
 * velha que esta aba) nao inventa selo — sem rotulo e melhor que rotulo errado.
 */
export const CHANNEL_LABEL: Record<OrderChannel, string> = {
  DELIVERY: "publicOrderCard.channelDelivery",
  TAKEAWAY: "publicOrderCard.channelTakeaway",
  COUNTER: "publicOrderCard.channelCounter",
  DINE_IN: "publicOrderCard.channelDineIn",
};

/**
 * A promessa de pagamento em uma linha.
 *
 * Os dois `_ONLINE` dizem "esse dinheiro ja entrou"; os outros dizem o que
 * ainda precisa acontecer na porta — e maquininha de vale nao e maquininha de
 * cartao para quem monta a sacola do entregador.
 */
export const PAYMENT_LABEL: Record<PublicOrderPaymentIntent, string> = {
  CASH_ON_DELIVERY: "publicOrderCard.payCashOnDelivery",
  CARD_ON_DELIVERY: "publicOrderCard.payCardOnDelivery",
  PIX_ON_DELIVERY: "publicOrderCard.payPixOnDelivery",
  VOUCHER_ON_DELIVERY: "publicOrderCard.payVoucherOnDelivery",
  PIX_ONLINE: "publicOrderCard.payPixOnline",
  CARD_ONLINE: "publicOrderCard.payCardOnline",
};

/** O dinheiro ja entrou pelo link (Pix ou cartao online). */
export function ticketPaidOnline(ticket: PublicOrderTicket): boolean {
  return (
    ticket.paymentIntent === "PIX_ONLINE" ||
    ticket.paymentIntent === "CARD_ONLINE"
  );
}

/**
 * Acima disto a coordenada nao acha a casa — no maximo o quarteirao.
 *
 * E o MESMO 120 do servidor (`public-store/address-precision.ts`,
 * `IMPRECISE_ABOVE_METERS`), e o pino confirmado escapa pela mesma razao de
 * la: quando um humano olhou o mapa e apontou a porta, o raio do geocoder nao
 * manda mais. Divergir aqui faria a tela pedir telefonema num endereco que o
 * servidor considera bom — ou calar num que ele considera ruim.
 */
export const IMPRECISE_ABOVE_METERS = 120;

export function addressIsShaky(ticket: PublicOrderTicket) {
  if (ticket.precisionSource === "PIN_CONFIRMED") return false;
  const meters = ticket.precisionMeters;
  return typeof meters === "number" && meters > IMPRECISE_ABOVE_METERS;
}

/**
 * Quantas vezes este cliente ja apareceu na ultima hora.
 *
 * O MAIOR dos dois sinais que o servidor conta: quem troca de rede mantem o
 * telefone, quem troca de telefone mantem a rede. MARCA, nao barra — familia,
 * escritorio e wi-fi compartilhado caem no mesmo balde, e recusar por isto
 * puniria cliente honesto de forma invisivel.
 */
export function repeatCount(ticket: PublicOrderTicket) {
  return Math.max(ticket.repeatFromSender ?? 0, ticket.repeatFromPhone ?? 0);
}

/**
 * A linha do troco — e a diferenca entre `null` e `0` que ela carrega.
 *
 * `cashTenderedCents` nulo e "levo contado", promessa diferente de "nao
 * informou": o entregador pode sair sem trocado de proposito. E o troco vem
 * CONGELADO do servidor em vez de recalculado aqui porque o que o entregador
 * precisa levar e o que foi PROMETIDO ao cliente, nao um numero novo.
 */
export function cashLineOf(
  ticket: PublicOrderTicket,
  t: TFunction,
): string | null {
  if (ticket.paymentIntent !== "CASH_ON_DELIVERY") return null;
  const tendered = ticket.cashTenderedCents;
  if (typeof tendered !== "number") return t("publicOrderCard.noChange");
  const change = ticket.cashChangeCents;
  return typeof change === "number"
    ? t("publicOrderCard.change", {
        tendered: money(tendered),
        change: money(change),
      })
    : t("publicOrderCard.changeNoAmount", { tendered: money(tendered) });
}

/**
 * Taxa e distancia, so quando dizem alguma coisa.
 *
 * "Estimada" nao e enfeite: significa que a taxa saiu de linha reta e nao da
 * rota real, entao o entregador pode rodar mais do que o cliente pagou.
 */
export function deliveryMetaOf(ticket: PublicOrderTicket): string | null {
  const parts: string[] = [];
  const fee = ticket.deliveryFeeCents;
  if (typeof fee === "number" && fee > 0) {
    parts.push(
      ticket.deliveryFeeEstimated
        ? `Taxa ${money(fee)} (estimada)`
        : `Taxa ${money(fee)}`,
    );
  }
  const meters = ticket.distanceMeters;
  if (typeof meters === "number" && meters > 0) {
    parts.push(
      meters < 1000
        ? `${meters} m`
        : `${formatNumber(meters / 1000, { maximumFractionDigits: 1 })} km`,
    );
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * B4 camada 1 — "avisar cliente" em um clique, sem credencial nenhuma.
 *
 * Quem pede pelo link fecha a aba e fica no escuro: nao ha um unico envio de
 * WhatsApp/SMS/e-mail no servidor. Aqui o sistema so MONTA a mensagem e abre
 * o `wa.me`; quem envia e o operador, do aparelho dele, com o gesto dele.
 * Sem telefone utilizavel nao ha endereco — nao ha versao "quase certa" de
 * mandar mensagem para um numero.
 */
export function noticeHrefOf(
  ticket: PublicOrderTicket,
  input: { storeSlug?: string | null; t: TFunction },
): string | null {
  const { t } = input;
  const trackingUrl = storefrontTrackingUrl({
    origin: STOREFRONT_ORIGIN,
    slug: ticket.brandSlug ?? input.storeSlug,
    token: trackingTokenOf(ticket),
  });
  return whatsAppNoticeHref({
    phone: ticket.customerPhone,
    message: joinNoticeLines([
      t("orders.storefrontInbox.noticeHello", {
        name: ticket.customerName,
      }),
      t("orders.storefrontInbox.noticeReceived", {
        total: money(ticket.totalCents),
      }),
      trackingUrl
        ? t("orders.storefrontInbox.noticeTrack", { url: trackingUrl })
        : t("orders.storefrontInbox.noticeSoon"),
    ]),
  });
}
