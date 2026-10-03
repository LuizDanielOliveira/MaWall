import { BadRequestException } from '@nestjs/common';

/** Parser capability only; the store guard and opaque ticket token remain authority. */
export function readPublicTrackingView(value: unknown): 'v5' | undefined {
  if (value === undefined) return undefined;
  if (value === 'v5') return value;
  throw new BadRequestException('Formato de acompanhamento inválido');
}

/**
 * O VOCABULARIO DO `paymentStatus` QUE ESTE PARSER ACEITA (onda R4,
 * 03/10/2026). `v2` = o enum com `CARD_REFUSED`; qualquer outra coisa = o
 * vocabulario historico de cinco palavras.
 *
 * POR QUE UM PARAMETRO PROPRIO, E NAO `view=v6`. `readPublicTrackingView`
 * responde 400 a valor desconhecido. Uma loja nova mandando `view=v6` para uma
 * API que ainda nao subiu (os dois servicos tem `watchPatterns` proprios na
 * Railway, e a ordem do deploy nao e garantida) perderia o acompanhamento
 * inteiro na janela entre os dois builds. Um parametro que a API velha nem le
 * nao quebra ninguem: ela so continua dizendo `EXPIRED`.
 *
 * POR QUE VALOR DESCONHECIDO NAO E 400 AQUI, ao contrario de `view`. O erro
 * para o lado do "nao" so mantem a palavra antiga, que todo parser aceita; um
 * 400 mataria o acompanhamento de uma loja FUTURA (`v3`) contra esta API. E
 * repetido na query (array) tambem nao e opt-in, pela mesma regra de `view`.
 *
 * So capacidade do parser: nao concede leitura nenhuma — quem autoriza
 * continua sendo o token opaco e a loja resolvida pelo guard.
 */
export function readPublicTrackingPaymentView(value: unknown): boolean {
  return value === 'v2';
}
