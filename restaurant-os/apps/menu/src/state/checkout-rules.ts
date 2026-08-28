import type { Fulfillment } from '../api';
import { MAX_MONEY_INPUT_CENTS, money, parseMoney } from '../format.ts';
import type { StoreAvailability } from './store-availability.ts';
import { t } from '../strings.ts';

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
  if (input.maxChangeCents > 0 && change > input.maxChangeCents) {
    return t.payment.changeTooHigh(money(input.maxChangeCents, input));
  }
  return null;
}

/** O motivo do bloqueio, e para onde levar o foco quando e um campo. */
export type SubmitBlock = {
  title: string;
  focus?: 'phone' | 'name';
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
}): SubmitBlock {
  if (input.availability !== 'open') {
    return { title: t.errors.storeUnavailable };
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
  return null;
}
