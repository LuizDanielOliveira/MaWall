import { BadRequestException } from '@nestjs/common';
import { PublicOrderPaymentIntent } from '@prisma/client';
import { publicCashChangeLimit, resolvePaymentIntent } from './payment-intent';

const LIMITS = {
  maxChangeCents: 10_000,
  onlinePixEnabled: false,
  regionalization: { locale: 'pt-BR', currency: 'BRL' },
};

/**
 * Troco é a única parte do pedido que o cliente não pode calcular sozinho — não
 * por incapacidade, mas porque o valor que ele enxerga pode estar velho. Estes
 * testes fixam quem faz a conta e o que acontece quando o número não fecha.
 */
describe('intenção de pagamento do link público', () => {
  it.each([false, true, undefined])(
    'retirada respeita allowOverpayment=%s sem mudar a entrega',
    (allowOverpayment) => {
      const settings = { publicOrderMaxChangeCents: 500, allowOverpayment };
      expect(publicCashChangeLimit(settings, 'DELIVERY')).toBe(500);
      expect(publicCashChangeLimit(settings, 'PICKUP')).toBe(
        allowOverpayment === true ? 500 : 0,
      );
    },
  );

  it.each([0, 500, 10_000])(
    'aplica o teto %s inclusive zero e aceita exatamente o limite',
    (maxChangeCents) => {
      const input = {
        paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
        cashTenderedCents: 4500 + maxChangeCents,
      };
      expect(
        resolvePaymentIntent(input, 4500, { ...LIMITS, maxChangeCents })
          .cashChangeCents,
      ).toBe(maxChangeCents);
      expect(() =>
        resolvePaymentIntent(
          { ...input, cashTenderedCents: input.cashTenderedCents + 1 },
          4500,
          { ...LIMITS, maxChangeCents },
        ),
      ).toThrow(BadRequestException);
    },
  );
  it('calcula o troco no servidor a partir do valor entregue', () => {
    expect(
      resolvePaymentIntent(
        {
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          cashTenderedCents: 5_000,
        },
        3_250,
        LIMITS,
      ),
    ).toEqual({
      paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      cashTenderedCents: 5_000,
      cashChangeCents: 1_750,
    });
  });

  it('ignora qualquer troco que venha do cliente', () => {
    // O DTO nem expõe o campo, mas o serviço é chamado com o objeto inteiro:
    // se um dia alguém adicionar `cashChangeCents` ao corpo, esta função
    // continua sendo a única fonte do número.
    const forjado = {
      paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      cashTenderedCents: 5_000,
      // O cliente pede R$ 49,00 de troco num pedido de R$ 32,50 pago com R$ 50.
      cashChangeCents: 4_900,
    } as never;

    // O servidor devolve 17,50 — a conta certa —, não os 49,00 pedidos.
    expect(resolvePaymentIntent(forjado, 3_250, LIMITS).cashChangeCents).toBe(
      1_750,
    );
  });

  it('trata "levo contado" como resposta legítima, não como zero', () => {
    // `null` e `0` são coisas diferentes: um diz "não preciso de troco", o
    // outro seria um valor informado errado.
    for (const tendered of [null, undefined]) {
      expect(
        resolvePaymentIntent(
          {
            paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
            cashTenderedCents: tendered,
          },
          3_250,
          LIMITS,
        ),
      ).toEqual({
        paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
        cashTenderedCents: null,
        cashChangeCents: null,
      });
    }
  });

  it('recusa valor menor que o total, sem culpar o cliente', () => {
    expect(() =>
      resolvePaymentIntent(
        {
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          cashTenderedCents: 1_000,
        },
        3_250,
        LIMITS,
      ),
    ).toThrow('menor que o total');
  });

  it('recusa troco acima do teto da loja', () => {
    // Um pedido de R$ 5 pago com R$ 200 não é um cliente: é um pedido de saque.
    expect(() =>
      resolvePaymentIntent(
        {
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          cashTenderedCents: 20_000,
        },
        500,
        LIMITS,
      ),
    ).toThrow(BadRequestException);
  });

  it('formata o teto com locale e moeda explícitos da filial', () => {
    expect(() =>
      resolvePaymentIntent(
        {
          paymentIntent: PublicOrderPaymentIntent.CASH_ON_DELIVERY,
          cashTenderedCents: 20_000,
        },
        500,
        {
          ...LIMITS,
          regionalization: { locale: 'en-US', currency: 'USD' },
        },
      ),
    ).toThrow('$100.00');
  });

  it('não grava troco quando o pagamento não é em dinheiro', () => {
    // Aceitar o campo em cartão gravaria um número que ninguém vai honrar.
    for (const intent of [
      PublicOrderPaymentIntent.CARD_ON_DELIVERY,
      PublicOrderPaymentIntent.PIX_ON_DELIVERY,
      PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY,
    ]) {
      expect(
        resolvePaymentIntent(
          { paymentIntent: intent, cashTenderedCents: 50_000 },
          3_250,
          // O vale precisa estar LIGADO para chegar até a regra do troco: com a
          // loja desligada este caso viraria a recusa do teste seguinte, e a
          // asserção sobre o troco nunca rodaria.
          { ...LIMITS, voucherEnabled: true },
        ),
      ).toEqual({
        paymentIntent: intent,
        cashTenderedCents: null,
        cashChangeCents: null,
      });
    }
  });

  /**
   * VALE-REFEIÇÃO: a loja precisa ter se credenciado.
   *
   * Estes dois testes existem porque a falha é do tipo que só aparece NA PORTA.
   * A tela esconde a opção quando a filial não a ligou, mas a tela não é a
   * autoridade: ela pode estar velha, e não é ela quem grava. Sem a recusa
   * aqui, um corpo montado à mão faz a loja aceitar um pedido que a maquininha
   * dela vai negar com a comida já na mão do cliente.
   */
  it('recusa vale-refeição na loja que não se credenciou', () => {
    expect(() =>
      resolvePaymentIntent(
        { paymentIntent: PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY },
        3_250,
        LIMITS,
      ),
    ).toThrow('não recebe vale-refeição');

    // Ausente é DESLIGADO, e não o contrário: um chamador que não conhece o
    // campo tem de continuar recusando, nunca passar a aceitar em silêncio.
    expect(() =>
      resolvePaymentIntent(
        { paymentIntent: PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY },
        3_250,
        { ...LIMITS, voucherEnabled: undefined },
      ),
    ).toThrow('não recebe vale-refeição');
  });

  it('aceita vale-refeição na loja que ligou a política', () => {
    // Contraprova do teste acima: o bloqueio é de CONFIGURAÇÃO, não de enum
    // ausente. Sem isto, aquele teste passaria mesmo com o valor removido.
    expect(
      resolvePaymentIntent(
        { paymentIntent: PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY },
        3_250,
        { ...LIMITS, voucherEnabled: true },
      ),
    ).toEqual({
      paymentIntent: PublicOrderPaymentIntent.VOUCHER_ON_DELIVERY,
      cashTenderedCents: null,
      cashChangeCents: null,
    });
  });

  /**
   * CARTÃO NO LINK NASCE INALCANÇÁVEL — e é este teste que prova.
   *
   * `CARD_ONLINE` entrou no enum `PublicOrderPaymentIntent` junto com o modelo
   * de dados, ANTES de existir adapter, 3DS ou antifraude. Isso o torna
   * imediatamente aceitável pelo `@IsEnum` do DTO: sem a recusa abaixo, o dia
   * em que o valor nasceu seria o dia em que um corpo montado à mão passou a
   * criar tickets de cartão, com BLK-CARD-001 (provider, KYC, escopo PCI)
   * ainda pendente de decisão humana.
   *
   * Não substitui a capability `PUBLIC_CARD_ONLINE` — as duas travas falham por
   * motivos diferentes: a capability protege o AMBIENTE (hard-off em produção),
   * esta linha protege o CAMINHO (qualquer chamador, qualquer filial).
   */
  it('recusa cartão no link enquanto BLK-CARD-001 não for aprovado', () => {
    expect(() =>
      resolvePaymentIntent(
        { paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE },
        3_250,
        LIMITS,
      ),
    ).toThrow('cartão pelo link ainda não está disponível');

    // Ausente é DESLIGADO. Nenhum chamador passa este limite hoje, e é esse o
    // desenho: quem não conhece o campo continua recusando.
    expect(() =>
      resolvePaymentIntent(
        { paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE },
        3_250,
        { ...LIMITS, onlineCardEnabled: undefined },
      ),
    ).toThrow(BadRequestException);
  });

  it('cartão no link, quando liberado, não devolve troco nenhum', () => {
    // Contraprova do teste acima: o bloqueio é de CONFIGURAÇÃO, não de enum
    // ausente — sem isto, aquele teste passaria mesmo com o valor removido do
    // enum. E fixa a segunda regra: o dinheiro já está no gateway, então não
    // há troco a calcular nem valor a receber na porta.
    expect(
      resolvePaymentIntent(
        {
          paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE,
          cashTenderedCents: 50_000,
        },
        3_250,
        { ...LIMITS, onlineCardEnabled: true },
      ),
    ).toEqual({
      paymentIntent: PublicOrderPaymentIntent.CARD_ONLINE,
      cashTenderedCents: null,
      cashChangeCents: null,
    });
  });

  it('recusa Pix online enquanto o estorno não existir', () => {
    // `PagSeguroClient` não tem `refund`: um pedido pago que o restaurante
    // recusa viraria estorno manual no painel, com o cliente no telefone.
    expect(() =>
      resolvePaymentIntent(
        { paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE },
        3_250,
        LIMITS,
      ),
    ).toThrow('ainda não está disponível');
  });

  /*
   * AS TRES RECUSAS DA PORTA SAO TEXTO DE TELA (02/09/2026).
   *
   * `efb6af5b` acentuou o resto deste arquivo e deixou as tres para tras — o
   * cliente que escolhia dinheiro numa loja so-online lia "Esta loja nao
   * recebe em dinheiro na entrega". A segunda oracao ("Pague pelo link") e o
   * que salva a venda, e o caso a fixa junto: sem ela a frase vira porta
   * fechada.
   */
  it.each([
    [
      PublicOrderPaymentIntent.CASH_ON_DELIVERY,
      { cashOnDeliveryEnabled: false },
      'Esta loja não recebe em dinheiro na entrega. Pague pelo link para concluir o pedido',
    ],
    [
      PublicOrderPaymentIntent.CARD_ON_DELIVERY,
      { cardOnDeliveryEnabled: false },
      'Esta loja não passa cartão na entrega. Pague pelo link para concluir o pedido',
    ],
    [
      PublicOrderPaymentIntent.PIX_ON_DELIVERY,
      { pixOnDeliveryEnabled: false },
      'Esta loja não recebe Pix na entrega. Pague pelo link para concluir o pedido',
    ],
  ])(
    'a loja so-online recusa %s com frase acentuada e com a saida pelo link',
    (paymentIntent, desligado, frase) => {
      expect(() =>
        resolvePaymentIntent({ paymentIntent }, 3_250, {
          ...LIMITS,
          ...desligado,
        }),
      ).toThrow(frase);
    },
  );

  it('aceita Pix online quando a loja for habilitada — o valor já existe', () => {
    // Contraprova: o bloqueio é de CONFIGURAÇÃO, não de enum ausente. Sem isto,
    // o teste acima passaria mesmo se o valor tivesse sido removido.
    expect(
      resolvePaymentIntent(
        { paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE },
        3_250,
        { ...LIMITS, onlinePixEnabled: true },
      ).paymentIntent,
    ).toBe(PublicOrderPaymentIntent.PIX_ONLINE);
  });
});
