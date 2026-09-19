import { stopPayment } from './courier-link.service';

/**
 * COMO A PARADA PAGA, na linguagem de quem esta na porta (decisao do dono,
 * 18/09/2026). O que estes casos protegem: nada e recalculado — a forma vem
 * da intencao gravada no ticket ou da forma gravada na entrega; o troco e o
 * PROMETIDO ao cliente; e "quanto receber" e o que falta da conta, o mesmo
 * numero que a baixa cobra sob trava. Pago e cortesia nunca mostram valor.
 */
type Linha = NonNullable<Parameters<typeof stopPayment>[0]>;

const entrega = (overrides: Partial<Linha> = {}): Linha => ({
  totalCents: 5_080,
  paymentStatus: 'PENDING',
  paymentMethod: null,
  ...overrides,
});

describe('a forma de pagamento da parada', () => {
  it('dinheiro na porta leva A NOTA que o cliente vai dar, e o total a receber', () => {
    /*
     * "TROCO PARA R$ 70,00" — o numero e a NOTA, nao o troco.
     *
     * Este caso afirmava `changeForCents: 1_920`, o troco calculado. Era a
     * verdade do campo errado: o Portal do Motoboy sempre leu `changeForCents`
     * como o valor que o cliente VAI ENTREGAR, e so imprime a linha quando ele
     * e MAIOR que o total. R$ 19,20 e menor que R$ 50,80, entao a linha era
     * engolida em silencio e o motoboy chegava na porta sem saber que
     * precisava de troco.
     *
     * A asserção nao afrouxou: ela ganhou a comparacao que faltava, e e ela
     * que prova o conserto — o numero que desce tem de ser maior que o total,
     * senao a tela continua muda.
     */
    const parada = stopPayment(
      entrega({ paymentMethod: 'CASH' }),
      {
        paymentIntent: 'CASH_ON_DELIVERY',
        cashTenderedCents: 7_000,
        cashChangeCents: 1_920,
      },
      undefined,
    );
    expect(parada).toEqual({
      method: 'CASH_ON_DELIVERY',
      changeForCents: 7_000,
      totalCents: 5_080,
    });
    expect(parada.changeForCents!).toBeGreaterThan(parada.totalCents!);
  });

  it('sem a nota gravada, a tela fica sem a linha — nunca com um numero inventado', () => {
    // Ticket antigo (ou chamador que ainda nao traz o campo): o portal nao
    // imprime "troco para", que e exatamente o comportamento de antes. O que
    // nao pode acontecer e cair de volta no troco e mentir.
    expect(
      stopPayment(
        entrega({ paymentMethod: 'CASH' }),
        { paymentIntent: 'CASH_ON_DELIVERY', cashChangeCents: 1_920 },
        undefined,
      ),
    ).toEqual({
      method: 'CASH_ON_DELIVERY',
      changeForCents: null,
      totalCents: 5_080,
    });
  });

  it('o que falta da CONTA vence o total do pedido quando ha conta', () => {
    // R$ 120,00 com R$ 50,00 ja pagos: o motoboy recebe R$ 70,00, nao R$ 120.
    expect(
      stopPayment(
        entrega({ totalCents: 12_000, paymentMethod: 'CASH' }),
        { paymentIntent: 'CASH_ON_DELIVERY', cashChangeCents: null },
        { totalCents: 12_000, paidCents: 5_000 },
      ),
    ).toEqual({
      method: 'CASH_ON_DELIVERY',
      changeForCents: null,
      totalCents: 7_000,
    });
  });

  it('cartao na porta nao tem troco; a maquininha decide credito ou debito', () => {
    expect(
      stopPayment(
        entrega(),
        { paymentIntent: 'CARD_ON_DELIVERY', cashChangeCents: null },
        undefined,
      ),
    ).toEqual({
      method: 'CARD_ON_DELIVERY',
      changeForCents: null,
      totalCents: 5_080,
    });
    // Sem ticket (pedido de balcao), a forma gravada na entrega manda.
    expect(
      stopPayment(
        entrega({ paymentMethod: 'DEBIT_MACHINE' }),
        undefined,
        undefined,
      ),
    ).toMatchObject({ method: 'CARD_ON_DELIVERY' });
    expect(
      stopPayment(
        entrega({ paymentMethod: 'PIX_EXTERNAL' }),
        undefined,
        undefined,
      ),
    ).toMatchObject({ method: 'PIX_ON_DELIVERY' });
    expect(
      stopPayment(entrega({ paymentMethod: 'VOUCHER' }), undefined, undefined),
    ).toMatchObject({ method: 'VOUCHER_ON_DELIVERY' });
  });

  it('ja pago nao mostra valor nenhum: online, pre-pago ou conta sem saldo', () => {
    const pago = { method: 'PREPAID', changeForCents: null, totalCents: null };
    expect(
      stopPayment(
        entrega(),
        { paymentIntent: 'PIX_ONLINE', cashChangeCents: null },
        undefined,
      ),
    ).toEqual(pago);
    expect(
      stopPayment(
        entrega(),
        { paymentIntent: 'CARD_ONLINE', cashChangeCents: null },
        undefined,
      ),
    ).toEqual(pago);
    expect(
      stopPayment(entrega({ paymentStatus: 'PREPAID' }), undefined, undefined),
    ).toEqual(pago);
    expect(
      stopPayment(entrega(), undefined, {
        totalCents: 5_080,
        paidCents: 5_080,
      }),
    ).toEqual(pago);
  });

  it('cortesia nao recebe; sem forma nenhuma o motoboy recebe sem saber como', () => {
    expect(
      stopPayment(entrega({ paymentMethod: 'COURTESY' }), undefined, undefined),
    ).toEqual({
      method: 'COURTESY',
      changeForCents: null,
      totalCents: null,
    });
    expect(stopPayment(entrega(), undefined, undefined)).toEqual({
      method: 'UNKNOWN',
      changeForCents: null,
      totalCents: 5_080,
    });
    // Sem linha (parada que sumiu entre duas consultas): nada inventado.
    expect(stopPayment(undefined, undefined, undefined)).toEqual({
      method: 'UNKNOWN',
      changeForCents: null,
      totalCents: null,
    });
  });
});
