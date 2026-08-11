/**
 * A PROMESSA CONGELADA — o unico numero contra o qual a pontualidade pode ser
 * medida sem trapaca.
 *
 * O QUE ESTAVA ERRADO. `promisedDeadlineAt` tem coluna, tem indice dedicado e e
 * a fonte preferida de `impact-metrics.ts` e de `impact-aggregation.service.ts`
 * — e nao tinha UM escritor em `src`. Sem ela, o atraso e calculado como
 * `deliveredAt > dispatchedAt + etaMinutes`: o prazo nasce no DESPACHO, ou seja,
 * todo o tempo perdido na cozinha e na bancada desaparece da conta. Uma entrega
 * que ficou 40 minutos parada e saiu voando aparece como pontual, e o insight de
 * "concentracao de atrasos" aponta o dedo para o entregador que cumpriu a parte
 * dele.
 *
 * POR QUE `baseInstant` E NAO `now` (K2 do plano). O pedido agendado conta a
 * promessa a partir da JANELA, nao do envio. Uma formula amarrada ao relogio da
 * maquina obriga a reescrever esta funcao — e todos os seus chamadores — na
 * primeira entrega marcada para amanha as 20h. O parametro custa uma linha
 * agora; a refatoracao depois custa a frente inteira de novo.
 *
 * POR QUE MODULO PURO. Isto vira prazo cobrado de gente: precisa ser testavel em
 * tabela, sem Nest, sem banco e sem relogio. Os tres criadores (balcao, link
 * publico e canal do parceiro) importam a MESMA funcao — deixar um de fora cria
 * a terceira origem divergente, que e exatamente o defeito que esta frente
 * fecha.
 *
 * O QUE ELE NAO FAZ: nao le configuracao, nao decide o que gravar e nao conhece
 * Prisma. Quem chama traz os termos ja resolvidos e decide as colunas — ver a
 * nota sobre `promisedAt` em `DeliveryPromise`.
 */

/** De onde saiu o prazo — viaja junto porque muda o que a tela pode afirmar. */
export type DeliveryPromiseBasis =
  /** Preparo + rota medida: a promessa completa. */
  | 'PREP_AND_ROUTE'
  /**
   * So preparo. Acontece quando a filial nao tem coordenada (nao ha de onde
   * medir), quando o roteirizador caiu, e na retirada (nao ha rota nenhuma).
   * A promessa continua existindo — e melhor um prazo honesto e curto do que
   * prazo nenhum —, mas sai MARCADA para nao ser lida como medicao.
   */
  | 'PREP_ONLY';

export interface DeliveryPromiseInput {
  /**
   * O instante a partir do qual a promessa conta.
   *
   * Pedido imediato: o instante em que a loja assumiu o pedido (criacao no
   * balcao, aceite no link). Pedido agendado: o inicio da janela combinada.
   */
  baseInstant: Date;
  /** Preparo maximo declarado pela filial, em minutos. */
  prepMinutesMax: number;
  /**
   * Tempo de rota ja medido, em minutos. `null` quando nao houve medicao —
   * e nao zero. Zero significaria "a rota leva zero minuto", que e uma
   * promessa que a cozinha vai ser cobrada por cumprir.
   */
  routeEtaMinutes: number | null;
  /**
   * Folga da zona, em minutos. ZERO POR PADRAO, E DECLARADO.
   *
   * O modelo de zona de hoje (`delivery-zones.ts`) tem raio e taxa, e nao tem
   * folga: nao existe de onde tirar o numero. O termo fica na assinatura, com
   * valor zero explicito, porque um termo AUSENTE e um termo que ninguem
   * consegue auditar depois — quem for adicionar folga por bairro precisa
   * encontrar o lugar onde ela entra, e nao inventar um segundo calculo.
   */
  zoneSlackMinutes?: number;
}

export interface DeliveryPromise {
  /**
   * O instante-base ecoado.
   *
   * CUIDADO AO GRAVAR EM `DeliveryOrder.promisedAt`: aquela coluna ja tem dono
   * semantico — o canal do parceiro grava nela a hora AGENDADA, e `null` ali
   * significa "pedido imediato" (ver `promisedDeliveryAt` em
   * `channel-order-review.service.ts`). Gravar o instante da criacao num pedido
   * imediato duplica `placedAt` sem informacao nova e destroi a unica forma de
   * distinguir "para agora" de "para amanha as 20h". A regra que vale nos tres
   * criadores: grave `promisedAt` quando o instante-base NAO for agora
   * (agendado); no imediato, grave apenas a deadline.
   */
  promisedAt: Date;
  /** O prazo. Este e o numero que a pontualidade mede. */
  promisedDeadlineAt: Date;
  /** Minutos somados, para auditoria e log — nao para arredondar de novo. */
  totalMinutes: number;
  basis: DeliveryPromiseBasis;
  /** Os termos como entraram na conta, para a promessa ser explicavel. */
  terms: {
    prepMinutes: number;
    routeMinutes: number;
    zoneSlackMinutes: number;
  };
}

const MINUTE_MS = 60_000;

/**
 * Teto de sanidade dos termos, em minutos (uma semana).
 *
 * Nao e paranoia com numero grande: e o que impede uma configuracao corrompida
 * de virar `Invalid Date` numa coluna e um prazo em 2094 numa tela. Recusar
 * alto e barulhento aqui e melhor do que gravar silenciosamente uma promessa
 * que ninguem consegue cumprir nem explicar.
 */
const MAX_TERM_MINUTES = 7 * 24 * 60;

function requireMinutes(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0 || value > MAX_TERM_MINUTES) {
    throw new RangeError(
      `Termo invalido na promessa de entrega: ${field}=${String(value)}`,
    );
  }
  return Math.round(value);
}

/**
 * A FORMULA UNICA: base + preparo maximo + rota estimada + folga da zona.
 *
 * Arredonda uma vez so, no fim: somar minutos ja arredondados um a um empurra
 * o prazo para tras em ate tres minutos, e tres minutos e a diferenca entre
 * "pontual" e "atrasado" na conta que esta funcao alimenta.
 */
export function computeDeliveryPromise(
  input: DeliveryPromiseInput,
): DeliveryPromise {
  const base = input.baseInstant.getTime();
  if (!Number.isFinite(base)) {
    throw new RangeError('Instante-base invalido na promessa de entrega');
  }

  const prepMinutes = requireMinutes(input.prepMinutesMax, 'prepMinutesMax');
  const zoneSlackMinutes = requireMinutes(
    input.zoneSlackMinutes ?? 0,
    'zoneSlackMinutes',
  );
  const measured = input.routeEtaMinutes != null;
  const routeMinutes = measured
    ? requireMinutes(input.routeEtaMinutes as number, 'routeEtaMinutes')
    : 0;

  const totalMinutes = prepMinutes + routeMinutes + zoneSlackMinutes;

  return {
    promisedAt: new Date(base),
    promisedDeadlineAt: new Date(base + totalMinutes * MINUTE_MS),
    totalMinutes,
    basis: measured ? 'PREP_AND_ROUTE' : 'PREP_ONLY',
    terms: { prepMinutes, routeMinutes, zoneSlackMinutes },
  };
}
