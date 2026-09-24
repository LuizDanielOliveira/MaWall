/**
 * O ESPERADO DE UMA GAVETA, numa fórmula só — e por que ela precisava sair de
 * dentro dos laudos.
 *
 * =====================================================================
 * O DEFEITO QUE ISTO FECHA (29/08/2026)
 * =====================================================================
 *
 * Quem ESCREVE `CashRegister.expectedCashCents` é
 * `CashRegistersService.recomputeClosedRegister`
 * (`cash-registers/cash-registers.service.ts:340-367`), e ele soma:
 *
 *   abertura + dinheiro LÍQUIDO DE ESTORNO + IN − OUT − WITHDRAWAL + ADJUSTMENT
 *
 * Dois laudos CONFEREM esse número recalculando-o por conta própria — a
 * reconciliação do relatório (`reports.service.ts`, cheque `cash_expected`) e o
 * laudo de consistência (`operational-consistency.service.ts`, cheque
 * `cash_expected_drift`). E as duas cópias divergiam do escritor em DOIS pontos
 * ao mesmo tempo: somavam o dinheiro BRUTO (sem descontar `PaymentReversal`) e
 * ignoravam `ADJUSTMENT` inteiro.
 *
 * O resultado não é um número um pouco errado: é um alarme que acende sozinho e
 * não apaga nunca. Todo caixa que tivesse UM ajuste de turno — ou um único
 * estorno de pagamento em dinheiro — passava a aparecer nos dois laudos como
 * "esperado divergente do recalculado", com o dono sendo mandado conferir uma
 * gaveta que estava certa. É a mesma família do estorno que acendia
 * `sales_vs_payments`, e pela mesma raiz: DOIS LADOS DA COMPARAÇÃO FALANDO
 * LÍNGUAS DIFERENTES sobre o mesmo dinheiro.
 *
 * =====================================================================
 * POR QUE UMA FUNÇÃO, E NÃO A CORREÇÃO EM DOIS LUGARES
 * =====================================================================
 *
 * Porque foi exatamente assim que o defeito nasceu. A fórmula já tinha três
 * cópias; a de `cash-registers` recebeu `ADJUSTMENT` em uma correção anterior
 * (o comentário dela conta a história), e as outras duas não. Corrigir duas
 * cópias hoje deixa o mesmo convite armado para a próxima parcela — e quem
 * descobre a divergência seguinte é o dono, olhando um alarme que ele não
 * consegue desligar.
 *
 * Pura de propósito: um comparador de dinheiro precisa ser exercitável sem
 * Postgres, sem credencial e sem montar meio grafo de injeção.
 *
 * COSTURA PENDENTE, declarada e não esquecida: `recomputeClosedRegister` (e as
 * outras somas de `cash-registers.service.ts`) continuam com a fórmula escrita à
 * mão, porque aquele arquivo não é desta frente. Enquanto isso for verdade,
 * `caixa-esperado.spec.ts` é o que impede as duas de divergirem de novo — ele
 * lê o texto do escritor e exige que as parcelas sejam as mesmas.
 */

/** Um pagamento da gaveta, com o que voltou para o cliente. */
export type LinhaDeGaveta = {
  method: string;
  amountCents: number;
  reversals: Array<{ amountCents: number; createdAt?: Date }>;
};

/** Uma movimentação de gaveta (suprimento, retirada, sangria, ajuste). */
export type MovimentoDeGaveta = {
  type: string;
  amountCents: number;
};

/**
 * O dinheiro VIVO na gaveta: recebido em espécie menos o que voltou.
 *
 * Só `CASH` entra. As outras formas não passam pela gaveta — cartão e Pix caem
 * em conta, e somá-los aqui faria o operador procurar, no meio das notas, um
 * dinheiro que nunca esteve lá.
 *
 * O estorno é descontado porque devolver em espécie TIRA nota da gaveta, e essa
 * saída não vira `CashMovement` nenhum: `BillsService.reversePayment`
 * (`bills/bills.service.ts:2107-2120`) grava um `PaymentReversal` e mais nada.
 * Ou seja, é AQUI ou em lugar nenhum.
 */
export function dinheiroEmEspecie(
  linhas: readonly LinhaDeGaveta[],
  closedAt?: Date | null,
): number {
  return linhas
    .filter((linha) => linha.method === 'CASH')
    .reduce(
      (total, linha) =>
        total +
        linha.amountCents -
        linha.reversals.reduce((revertido, estorno) => {
          // A later compensation belongs to its own day. It cannot rewrite
          // the notes physically counted at an earlier register closure.
          if (closedAt) {
            if (!estorno.createdAt) {
              throw new Error('CASH_REFUND_TIMESTAMP_REQUIRED');
            }
            if (estorno.createdAt > closedAt) return revertido;
          }
          return revertido + estorno.amountCents;
        }, 0),
      0,
    );
}

/**
 * O ESPERADO — a mesma conta que o escritor grava na coluna.
 *
 * `ADJUSTMENT` entra com o PRÓPRIO SINAL, e não subtraído: no domínio um ajuste
 * positivo aumenta o esperado e um negativo o reduz. Ele já chega assinado, e
 * qualquer sinal aplicado aqui inverteria metade dos casos.
 */
export function caixaEsperadoCents(input: {
  openingAmountCents: number;
  closedAt?: Date | null;
  paymentRecords: readonly LinhaDeGaveta[];
  movements: readonly MovimentoDeGaveta[];
}): number {
  const soma = (tipo: string) =>
    input.movements
      .filter((movimento) => movimento.type === tipo)
      .reduce((total, movimento) => total + movimento.amountCents, 0);

  return (
    input.openingAmountCents +
    dinheiroEmEspecie(input.paymentRecords, input.closedAt) +
    soma('IN') -
    soma('OUT') -
    soma('WITHDRAWAL') +
    soma('ADJUSTMENT')
  );
}
