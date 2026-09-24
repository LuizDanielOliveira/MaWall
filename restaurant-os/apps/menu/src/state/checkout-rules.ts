import type { Fulfillment, Store } from '../api';
import { MAX_MONEY_INPUT_CENTS, money, parseMoney } from '../format.ts';
import type { StoreAvailability } from './store-availability.ts';
import { t } from '../strings.ts';

export function changeLimitFor(store: Pick<Store, 'maxChangeCents' | 'pickupMaxChangeCents'>, fulfillment: Fulfillment): number {
  return fulfillment === 'PICKUP'
    ? (store.pickupMaxChangeCents ?? store.maxChangeCents)
    : store.maxChangeCents;
}

/** A known closure may accept a future order; an unknown state cannot. */
export function allowsOrderAtAvailability(
  availability: StoreAvailability,
  scheduledForValidWindow = false,
): boolean {
  return availability === 'open' ||
    (availability === 'closed' && scheduledForValidWindow);
}

/**
 * AS REGRAS QUE DECIDEM SE O ENVIO PODE ACONTECER — puras e fora da tela.
 *
 * O botao de enviar ja repete cada uma delas no `disabled` e no slot do CTA,
 * mas o submit tambem chega por Enter e por chamada programatica, e um
 * atributo `disabled` contornado nao pode ser a unica trava. O handler do
 * checkout repassa TUDO por aqui antes de qualquer byte cruzar a rede — e por
 * morarem num modulo puro, as travas podem ser provadas por comando, que e a
 * unica prova que esta loja tem (o gate de navegador nao a alcanca).
 */

/**
 * Valida o troco com as MESMAS regras do servidor.
 *
 * Devolve a mensagem ou null. `needsChange === null` — o cliente escolheu
 * dinheiro e NAO respondeu se precisa de troco — bloqueia: mandar sem a
 * resposta faria o entregador sair sem saber quanto levar.
 */
export function validateChange(input: {
  needsChange: boolean | null;
  tendered: string;
  totalCents: number;
  maxChangeCents: number;
  currency: string;
  locale: string;
}): string | null {
  if (input.needsChange === null) return t.payment.changeRequired;
  if (input.needsChange !== true) return null;
  const parsed = parseMoney(
    input.tendered,
    { currency: input.currency, locale: input.locale },
    {
      minCents: 0,
      maxCents: MAX_MONEY_INPUT_CENTS,
      allowNegative: false,
    },
  );
  const cents = parsed.ok ? parsed.cents : null;
  if (cents === null) return t.payment.changeInvalid;
  if (cents < input.totalCents) {
    return t.payment.changeTooLow(
      money(input.totalCents, input),
    );
  }
  const change = cents - input.totalCents;
  if (change > input.maxChangeCents) {
    return t.payment.changeTooHigh(money(input.maxChangeCents, input));
  }
  return null;
}

/** O motivo do bloqueio, e para onde levar o foco quando e um campo. */
export type SubmitBlock = {
  title: string;
  focus?: 'phone' | 'name' | 'privacy';
} | null;

/**
 * A guarda do handler de submit, na MESMA ordem das travas do botao.
 *
 * Devolve o primeiro bloqueio ou `null` quando o envio pode seguir. A ordem
 * importa e e a da tela: nao adianta acusar o telefone de um pedido que a loja
 * fechada nao vai receber.
 */
export function submitBlock(input: {
  availability: StoreAvailability;
  hasStore: boolean;
  itemCount: number;
  minimumReached: boolean;
  maximumBlocked: boolean;
  fulfillment: Fulfillment;
  storeFulfillment: { pickup: boolean; delivery: boolean } | null;
  addressReady: boolean;
  phoneValid: boolean;
  nameValid: boolean;
  changeError: string | null;
  /**
   * O agendamento fora das travas que a tela consegue provar (piso de
   * antecedencia e teto de dias). OPCIONAL: quem pede "para agora" — e toda
   * chamada anterior a esta frente — nao manda nada, e ausente significa "sem
   * horario escolhido", que nunca bloqueia.
   */
  scheduleError?: string | null;
  /**
   * O CLIENTE ESCOLHEU UMA HORA, E ELA PASSOU NAS TRAVAS DESTA TELA.
   *
   * A unica coisa que abre a porta da loja FECHADA (29/08/2026). Ausente e
   * `false` significam "pedido para agora", que continua batendo na parede.
   *
   * OPCIONAL para nao quebrar chamador nenhum: toda chamada anterior a esta
   * frente pede para agora, e ausente tem de continuar significando exatamente
   * o que significava.
   */
  scheduledForValidWindow?: boolean;
  /**
   * O AVISO DE PRIVACIDADE FOI ACEITO NESTA TELA (02/09/2026).
   *
   * OPCIONAL, e ausente NAO bloqueia — pelo mesmo motivo de sempre neste
   * modulo: toda chamada anterior a esta frente nao conhece o campo, e um
   * `undefined` lido como "nao aceitou" transformaria um chamador antigo numa
   * loja que nao vende. Quem exige o aceite e a tela que o mostra.
   */
  privacyAccepted?: boolean;
}): SubmitBlock {
  /*
   * A LOJA FECHADA PAROU DE BLOQUEAR O PEDIDO AGENDADO (29/08/2026).
   *
   * O servidor inverteu a ordem (`public-order.service.ts`, comentario datado):
   * o agendado para uma janela futura ABERTA atravessa a loja fechada. Esta era
   * a TERCEIRA parede do lado do cliente — depois do campo escondido e do botao
   * desabilitado —, e enquanto ela existisse a inversao continuaria sendo
   * codigo que ninguem alcanca.
   *
   * O IMEDIATO CONTINUA RECUSADO AQUI, e essa e a metade que nao pode ceder: o
   * servidor tambem o recusa, e deixa-lo passar trocaria uma parede honesta por
   * um 409 depois do formulario inteiro preenchido.
   *
   * E O MOTIVO E O VERDADEIRO. Com o cliente no modo agendado, quem bloqueia e
   * o HORARIO (vazio, cedo demais, longe demais) e nao a loja: responder "a
   * loja esta fechada" ali mandaria ele conferir a coisa errada — ele sabe que
   * esta fechada, foi por isso que agendou.
   */
  if (!allowsOrderAtAvailability(input.availability, input.scheduledForValidWindow)) {
    return { title: input.scheduleError ?? t.errors.storeUnavailable };
  }
  if (!input.hasStore || input.itemCount === 0) {
    return { title: t.errors.emptyOrder };
  }
  if (!input.minimumReached) {
    return { title: t.errors.minimumOrder };
  }
  if (input.maximumBlocked) {
    return { title: t.errors.maximumOrder };
  }
  if (
    (input.fulfillment === 'PICKUP' &&
      input.storeFulfillment?.pickup !== true) ||
    (input.fulfillment === 'DELIVERY' &&
      input.storeFulfillment?.delivery !== true)
  ) {
    return { title: t.errors.fulfillmentUnavailable };
  }
  // O QUANDO vem logo depois do COMO, na ordem em que a tela pergunta: um
  // horario impossivel recusado depois do telefone faria o cliente conferir o
  // campo errado.
  if (input.scheduleError) {
    return { title: input.scheduleError };
  }
  if (!input.addressReady) {
    return { title: t.checkout.needAddress };
  }
  if (!input.phoneValid) {
    return { title: t.errors.phone, focus: 'phone' };
  }
  if (!input.nameValid) {
    return { title: t.errors.name, focus: 'name' };
  }
  if (input.changeError) {
    return { title: input.changeError };
  }
  /*
   * O ACEITE VEM POR ULTIMO, e a posicao e uma escolha de UX e nao de lei.
   *
   * Mandar "aceite o aviso" alguem cujo telefone esta errado faz a pessoa
   * marcar a caixa, tocar em enviar de novo e so ai descobrir o telefone. A
   * ordem desta funcao e a ordem da tela, e a tela pergunta o aviso depois dos
   * campos.
   */
  if (input.privacyAccepted === false) {
    return { title: t.errors.privacyConsent, focus: 'privacy' };
  }
  return null;
}
