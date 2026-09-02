import { Injectable, Logger } from '@nestjs/common';

/**
 * QUEM AVISAR QUANDO O DINHEIRO DE UM PEDIDO DO LINK ENTRA.
 *
 * O PROBLEMA QUE ESTA PORTA RESOLVE. A partir da retencao por pagamento
 * (`BranchSettings.publicOrderPaymentFirst`), o ticket pre-pago nasce FORA da
 * caixa de entrada e so entra nela quando a cobranca liquida. Quem descobre a
 * liquidacao e `PaymentChargesService` — ele consulta o provedor e marca a
 * linha como paga. Quem sabe o que fazer com um ticket e o storefront: fila,
 * aviso em tempo real, aceite automatico, prazo. Sao dois modulos, e o
 * conhecimento nao pode atravessar nos dois sentidos.
 *
 * POR QUE NAO INJETAR O INBOX DIRETO. `PublicStoreModule` importa
 * `PaymentsModule` — e assim que o storefront estorna e emite QR. Injetar o
 * inbox dentro de `PaymentChargesService` fecharia o ciclo, e a saida do Nest
 * para ciclo (`forwardRef`) e uma armadilha conhecida: ela resolve o grafo e
 * transforma qualquer erro de ordem de inicializacao num `undefined` que so
 * aparece em producao, na primeira chamada.
 *
 * POR QUE NAO UM EVENTO DE DOMINIO. `DomainEventsService` grava no outbox e
 * entrega depois, por worker. Aqui a latencia E o produto: o cliente acabou de
 * pagar e esta olhando a tela; o pedido precisa chegar na cozinha no mesmo
 * segundo, nao no proximo ciclo de um worker que pode estar em DLQ.
 *
 * ENTAO: LIGACAO TARDIA, num sentido so. Este hub vive no modulo de pagamentos
 * e nasce SEM NINGUEM do outro lado. O storefront se registra nele quando sobe.
 * Pagamentos nunca importa o storefront; o storefront ja importava pagamentos.
 *
 * SEM REGISTRO, SILENCIO — e isso e correto e nao um risco escondido. Um
 * processo que nao carrega o storefront (o worker de analytics, um script de
 * conciliacao, uma spec que constroi `PaymentChargesService` a mao) nao tem
 * fila para acender. O dinheiro ja esta reconhecido como pago na cobranca; a
 * liberacao do ticket que faltou converge na proxima varredura, que roda no
 * processo que TEM o storefront. Um `throw` aqui derrubaria a liquidacao de
 * uma cobranca que ja foi paga de verdade — trocar dinheiro reconhecido por
 * uma excecao seria o pior desfecho possivel.
 */
/**
 * POR QUANTO TEMPO UM EFEITO PENDENTE DA LIBERACAO E CONSIDERADO "EM VOO".
 *
 * A liberacao commita um marcador (`PublicOrderTicket.releaseEffectsPendingAt`)
 * junto com `releasedToStoreAt` e so o limpa depois de o aviso sair e o
 * aceite automatico ser tentado. Quem encontra o marcador — o webhook
 * reentregue que perdeu o CAS, ou a varredura `releaseStrandedPaid` — precisa
 * decidir se o vencedor ainda esta entregando (e reentregar agora dobraria o
 * aviso) ou se ele morreu no meio (e ninguem mais vai entregar). Nao ha como
 * saber; ha como esperar. Um minuto e a mesma carencia de
 * `reconcileStuckPublicOrderCharges`, pelo mesmo motivo: a entrega sincrona
 * leva milissegundos, a varredura roda a cada cinco minutos, e um aviso
 * atrasado em um minuto e infinitamente melhor que um aviso que nunca sai.
 *
 * Exportada daqui, e nao redeclarada nos dois lados: o inbox (quem entrega) e
 * a varredura (quem descobre) precisam concordar sobre o numero, e duas
 * constantes iguais em dois arquivos e a primeira correcao feita so numa
 * delas.
 */
export const PUBLIC_ORDER_RELEASE_REDELIVERY_GRACE_MS = 60_000;

export interface PublicOrderRelease {
  /**
   * A cobranca deste ticket foi paga. Entregue o pedido a loja.
   *
   * Idempotente por contrato: a mesma liquidacao chega por webhook e por
   * varredura, e as duas passam por aqui. Quem implementa decide com CAS — e,
   * desde 02/09/2026, tambem REENTREGA o efeito (aviso e aceite automatico) de
   * uma liberacao que commitou e nao chegou a avisar, quando o marcador de
   * pendencia ja passou de `PUBLIC_ORDER_RELEASE_REDELIVERY_GRACE_MS`.
   */
  releaseAfterPayment(input: {
    tenantId: string;
    branchId: string;
    ticketId: string;
  }): Promise<void>;
}

/**
 * O token de injecao da porta.
 *
 * Existe porque `PublicOrderRelease` e uma INTERFACE, e interface some na
 * compilacao — o Nest nao tem o que procurar no grafo. O alvo e sempre o mesmo
 * objeto que o hub ja usa (`PublicOrderInboxService`); o token so permite que
 * um segundo consumidor peca a porta sem importar a classe concreta e arrastar
 * as dependencias dela junto. Ver `PublicOrderExpiryService.releaseStrandedPaid`.
 */
export const PUBLIC_ORDER_RELEASE = Symbol('PUBLIC_ORDER_RELEASE');

/**
 * O ponto de encontro. Provider do modulo de pagamentos, preenchido pelo
 * storefront no boot.
 */
@Injectable()
export class PublicOrderReleaseHub implements PublicOrderRelease {
  private readonly logger = new Logger(PublicOrderReleaseHub.name);
  private destino: PublicOrderRelease | null = null;

  /**
   * O storefront assume o outro lado.
   *
   * Um segundo registro SUBSTITUI o primeiro em vez de acumular: dois
   * assinantes entregariam o mesmo ticket duas vezes, e "dois avisos de pedido
   * novo" e como o operador aprende a ignorar o aviso. Na pratica isso so
   * acontece em teste, onde o modulo e reconstruido entre casos.
   */
  bind(destino: PublicOrderRelease): void {
    this.destino = destino;
  }

  async releaseAfterPayment(input: {
    tenantId: string;
    branchId: string;
    ticketId: string;
  }): Promise<void> {
    if (!this.destino) return;
    try {
      await this.destino.releaseAfterPayment(input);
    } catch (error) {
      /*
       * A LIBERACAO FALHOU E A LIQUIDACAO SEGUE — nesta ordem, e nao ao
       * contrario.
       *
       * O dinheiro entrou: isso e um fato do provedor e ja esta gravado na
       * cobranca. Propagar o erro daqui faria a liquidacao inteira ser
       * desfeita e retentada, e a proxima tentativa toparia com a mesma linha
       * ja paga. O ticket que ficou para tras volta na varredura de
       * `PublicOrderExpiryService.releaseStrandedPaid`, que procura exatamente
       * por isto: ticket retido cuja cobranca esta `PAID`.
       *
       * ATE 27/08/2026 ESTA FRASE ERA UMA PROMESSA SEM DONO. Ela dizia que o
       * ticket "volta na varredura de conciliacao" — e nenhuma varredura
       * olhava para `releasedToStoreAt`. O reconciliador re-consulta cobranca
       * PENDENTE; cobranca ja paga ele nao revisita. O pedido ficava preso para
       * sempre, com o dinheiro no lugar certo. A varredura citada acima e o que
       * tornou esta frase verdadeira, e ela subiu junto com o default que
       * transformou a retencao no caminho normal.
       */
      this.logger.error(
        JSON.stringify({
          event: 'public_order_release_failed',
          ticketRef: input.ticketId,
          motivo: error instanceof Error ? error.message : 'desconhecido',
          consequencia:
            'a cobranca segue paga; a conciliacao reporta o ticket retido',
        }),
      );
    }
  }
}
