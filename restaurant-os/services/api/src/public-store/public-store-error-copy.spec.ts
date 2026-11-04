import { HttpException } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PublicCheckoutAttemptsExceededException } from './checkout-attempt-guard.service';
import { PublicOrderCapacityExceededException } from './public-order.service';
import {
  PUBLIC_ADDRESS_MAP_UNAVAILABLE,
  PUBLIC_CHECKOUT_CAPTCHA_REQUIRED,
  PUBLIC_COUPON_UNAVAILABLE,
  PUBLIC_FULFILLMENT_UNAVAILABLE,
  PUBLIC_ORDER_ABOVE_MAXIMUM,
  PUBLIC_ORDER_BELOW_MINIMUM,
  PUBLIC_ORDER_IDEMPOTENCY_KEY_MISMATCH,
  PUBLIC_ORDER_ITEM_UNAVAILABLE,
  PUBLIC_ORDER_SCHEDULE_REFUSED,
  PUBLIC_PAYMENT_METHOD_UNAVAILABLE,
  PUBLIC_STORE_CLOSED,
  PUBLIC_TABLE_CLOSED,
  PUBLIC_TABLE_NOT_FOUND,
  addressMapUnavailable,
  captchaRequired,
  couponNotForTable,
  couponUnavailable,
  fulfillmentUnavailable,
  idempotencyKeyMismatch,
  orderAboveMaximum,
  orderBelowMinimum,
  orderItemUnavailable,
  paymentMethodUnavailable,
  scheduleRefused,
  storeClosed,
  tableClosed,
  tableNotFound,
} from './public-store-error-copy';
import { DeliveryQuoteQuotaExceededException } from './quote-quota.service';

/**
 * CONTRATO DAS RECUSAS PUBLICAS (E3, 02/09/2026).
 *
 * 1. Toda recusa que o storefront precisa distinguir carrega `code` no corpo —
 *    a tela ramifica por ele, nunca por status (todo 409 virava "loja fechada")
 *    nem pela frase (traduzivel).
 * 2. A frase e para o cliente final: com acento, dizendo o que fazer e se algo
 *    foi cobrado. Nome de cabecalho HTTP nunca chega a tela.
 * 3. Contrato de fonte: as strings sem acento que a auditoria listou nao podem
 *    voltar por um `new ConflictException('...')` solto.
 */

function body(exception: HttpException): Record<string, unknown> {
  return exception.getResponse() as Record<string, unknown>;
}

/** Palavras que denunciam texto sem acento indo para a tela do cliente. */
const SEM_ACENTO =
  /\b(nao|indisponivel|indisponiveis|balcao|peca|voce|invalido|invalida|endereco|cotacao|cartao|minimo|maximo|horario|antecedencia|refeicao|verificacao|seguranca|robo|conteudo|possivel|area|ate)\b/i;

describe('recusas publicas: codigo no corpo e frase para gente', () => {
  const casos: Array<[string, HttpException, string, number]> = [
    [
      'retirada',
      fulfillmentUnavailable('PICKUP'),
      PUBLIC_FULFILLMENT_UNAVAILABLE,
      409,
    ],
    [
      'entrega',
      fulfillmentUnavailable('DELIVERY'),
      PUBLIC_FULFILLMENT_UNAVAILABLE,
      409,
    ],
    [
      'mesa desligada',
      fulfillmentUnavailable('TABLE'),
      PUBLIC_FULFILLMENT_UNAVAILABLE,
      409,
    ],
    ['mesa fechada', tableClosed(), PUBLIC_TABLE_CLOSED, 409],
    ['mesa desconhecida', tableNotFound(), PUBLIC_TABLE_NOT_FOUND, 404],
    [
      'pix',
      paymentMethodUnavailable('PIX_ONLINE'),
      PUBLIC_PAYMENT_METHOD_UNAVAILABLE,
      409,
    ],
    [
      'cartao',
      paymentMethodUnavailable('CARD_ONLINE'),
      PUBLIC_PAYMENT_METHOD_UNAVAILABLE,
      409,
    ],
    [
      'vale',
      paymentMethodUnavailable('VOUCHER_ON_DELIVERY'),
      PUBLIC_PAYMENT_METHOD_UNAVAILABLE,
      409,
    ],
    ['loja fechada', storeClosed(), PUBLIC_STORE_CLOSED, 409],
    [
      'loja fechada com horario',
      storeClosed('Fechado: abre hoje às 18:00.'),
      PUBLIC_STORE_CLOSED,
      409,
    ],
    ['item', orderItemUnavailable(), PUBLIC_ORDER_ITEM_UNAVAILABLE, 400],
    ['minimo', orderBelowMinimum(), PUBLIC_ORDER_BELOW_MINIMUM, 400],
    ['maximo', orderAboveMaximum(), PUBLIC_ORDER_ABOVE_MAXIMUM, 400],
    [
      'agenda 400',
      scheduleRefused('Agende com pelo menos 30 min de antecedência'),
      PUBLIC_ORDER_SCHEDULE_REFUSED,
      400,
    ],
    [
      'agenda 409',
      scheduleRefused('A loja não está aberta no horário escolhido.', true),
      PUBLIC_ORDER_SCHEDULE_REFUSED,
      409,
    ],
    ['cupom', couponUnavailable(), PUBLIC_COUPON_UNAVAILABLE, 409],
    [
      'idempotencia',
      idempotencyKeyMismatch(),
      PUBLIC_ORDER_IDEMPOTENCY_KEY_MISMATCH,
      409,
    ],
    ['captcha', captchaRequired(), PUBLIC_CHECKOUT_CAPTCHA_REQUIRED, 400],
    [
      'tentativas',
      new PublicCheckoutAttemptsExceededException(300),
      'PUBLIC_CHECKOUT_ATTEMPTS_EXCEEDED',
      429,
    ],
    [
      'capacidade',
      new PublicOrderCapacityExceededException(240),
      'PUBLIC_ORDER_CAPACITY_EXCEEDED',
      503,
    ],
    [
      'cota de cotacao',
      new DeliveryQuoteQuotaExceededException(720),
      'DELIVERY_QUOTE_QUOTA_EXCEEDED',
      503,
    ],
  ];

  it.each(casos)(
    '%s: code, status e frase acentuada',
    (_nome, exception, code, status) => {
      const corpo = body(exception);
      expect(exception.getStatus()).toBe(status);
      expect(corpo.code).toBe(code);
      expect(typeof corpo.message).toBe('string');
      const message = corpo.message as string;
      expect(message.length).toBeGreaterThan(20);
      expect(message).not.toMatch(SEM_ACENTO);
      // Nunca transporte nem cabecalho na frase.
      expect(message).not.toMatch(
        /Idempotency-Key|clientRequestId|HTTP|unavailable|malformed/i,
      );
    },
  );

  /*
   * O TITULO E A DICA, JUNTOS (onda R4, 03/10/2026; regra do dono: "mensagem
   * com no maximo 2 linhas"). A loja mostra a frase do servidor como titulo em
   * negrito e emenda a dica DELA na mesma linha (`state/checkout-failure.ts`,
   * `serverTitle`). A garantia de dinheiro ("Nada foi cobrado") e a saida
   * moram na dica; o titulo diz o que aconteceu. Este teste le as dicas da
   * propria loja para provar as duas metades do contrato: o conjunto cabe em
   * ~80 caracteres (duas linhas a 360 px) e quem diz "nada foi cobrado" e uma
   * vez so.
   */
  describe('titulo do servidor + dica da loja', () => {
    const strings = readFileSync(
      join(__dirname, '../../../../apps/menu/src/strings.ts'),
      'utf8',
    );
    const dica = (chave: string): string => {
      const achado = new RegExp(`\\b${chave}:\\s*"([^"]+)"`).exec(strings);
      if (!achado) {
        throw new Error(
          `a dica ${chave} sumiu de apps/menu/src/strings.ts: o par titulo+dica precisa ser medido de novo`,
        );
      }
      return achado[1];
    };

    // [nome, recusa, dica que a loja emenda, o texto junto diz "nada foi
    // cobrado/enviado"?]. Os pares de modalidade, pagamento, cupom, mesa,
    // loja fechada e item sempre disseram, e continuam dizendo — uma vez so.
    // Os tetos de valor/itens nunca disseram: a loja ja barra antes de enviar.
    const pares: Array<[string, HttpException, string, boolean]> = [
      [
        'retirada',
        fulfillmentUnavailable('PICKUP'),
        'fulfillmentUnavailableHint',
        true,
      ],
      [
        'entrega',
        fulfillmentUnavailable('DELIVERY'),
        'fulfillmentUnavailableHint',
        true,
      ],
      [
        'mesa desligada',
        fulfillmentUnavailable('TABLE'),
        'fulfillmentUnavailableHint',
        true,
      ],
      [
        'pix',
        paymentMethodUnavailable('PIX_ONLINE'),
        'paymentUnavailableHint',
        true,
      ],
      [
        'cartao',
        paymentMethodUnavailable('CARD_ONLINE'),
        'paymentUnavailableHint',
        true,
      ],
      [
        'vale',
        paymentMethodUnavailable('VOUCHER_ON_DELIVERY'),
        'paymentUnavailableHint',
        true,
      ],
      ['cupom', couponUnavailable(), 'couponUnavailableHint', true],
      ['cupom na mesa', couponNotForTable(), 'couponUnavailableHint', true],
      ['loja fechada', storeClosed(), 'storeClosedHint', true],
      [
        'loja fechada com horario',
        storeClosed('Fechado: abre segunda às 18:00.'),
        'storeClosedHint',
        true,
      ],
      [
        'loja pausada com horario',
        storeClosed('Pausado até amanhã às 19:10.'),
        'storeClosedHint',
        true,
      ],
      ['item', orderItemUnavailable(), 'itemGoneHint', true],
      [
        'item com nome',
        orderItemUnavailable(['Hamburguer']),
        'itemGoneHint',
        true,
      ],
      [
        'item com nome longo',
        orderItemUnavailable(['Pizza Grande de Calabresa com Borda Recheada']),
        'itemGoneHint',
        true,
      ],
      [
        'varios itens com nome longo',
        orderItemUnavailable(['Pizza Grande de Calabresa', 'Coca Lata']),
        'itemGoneHint',
        true,
      ],
      [
        'dezenas de itens com nome longo',
        orderItemUnavailable([
          'Pizza Grande de Calabresa',
          ...Array.from({ length: 50 }, (_, index) => `Item ${index}`),
        ]),
        'itemGoneHint',
        true,
      ],
      ['maximo', orderAboveMaximum(), 'itemGoneHint', false],
      [
        'maximo de itens',
        orderAboveMaximum('Este link aceita até 100 itens por pedido.'),
        'itemGoneHint',
        false,
      ],
      // Sem `code` que a loja conheca: cai na dica generica de recusa.
      ['mesa fechada', tableClosed(), 'serverRefusedHint', true],
      ['mesa desconhecida', tableNotFound(), 'serverRefusedHint', true],
      ['mapa', addressMapUnavailable(), 'serverRefusedHint', true],
    ];

    it.each(pares)(
      '%s: titulo ate 50, titulo + dica ate 80, "nada foi cobrado" no maximo uma vez',
      (_nome, exception, chaveDaDica, garante) => {
        const titulo = body(exception).message as string;
        const texto = `${titulo} ${dica(chaveDaDica)}`;
        expect(titulo.length).toBeLessThanOrEqual(50);
        expect(texto.length).toBeLessThanOrEqual(80);
        expect(titulo).toMatch(/^[A-ZÁÉÍÓÚÂÊÔÃÕÇ]/);
        expect(titulo).toMatch(/\.$/);
        // A garantia de dinheiro aparece UMA vez no aviso: repetir no titulo
        // o que a dica ja diz era o que empurrava o aviso para quatro linhas.
        const garantias = texto.match(/nada foi (cobrado|enviado)/gi) ?? [];
        expect(garantias).toHaveLength(garante ? 1 : 0);
        // E o aviso continua dizendo o que FAZER (a regra de 02/09/2026), na
        // metade que for: titulo ou dica.
        // (`\s` e nao `\b`: em JS `\b` nao enxerga o "ç" de "Peça".)
        expect(texto).toMatch(
          /(^|\s)(Escolha|Remova|Ajuste|Revise|Volte|Peça|leia|use)\s/u,
        );
      },
    );

    it.each([
      [['Hamburguer'], 'Hamburguer acabou. Nada foi cobrado.'],
      // 22 cabem inteiros; 23 ja encurtam.
      [['A'.repeat(22)], `${'A'.repeat(22)} acabou. Nada foi cobrado.`],
      [['A'.repeat(23)], `${'A'.repeat(21)}… acabou. Nada foi cobrado.`],
      [
        ['Coca Lata', 'Pizza'],
        'Coca Lata e mais 1 acabaram. Nada foi cobrado.',
      ],
      [
        ['Pizza Grande de Calabresa', 'Pizza'],
        'Pizza Gran… e mais 1 acabaram. Nada foi cobrado.',
      ],
    ])('o nome encolhe, e a garantia nao: %j', (nomes, frase) => {
      expect(body(orderItemUnavailable(nomes)).message).toBe(frase);
    });

    it('os codigos continuam no corpo, com o campo que a loja usa para trocar a frase', () => {
      expect(body(fulfillmentUnavailable('PICKUP')).fulfillment).toBe('PICKUP');
      expect(body(paymentMethodUnavailable('PIX_ONLINE')).paymentIntent).toBe(
        'PIX_ONLINE',
      );
      expect(body(couponNotForTable())).toMatchObject({
        code: PUBLIC_COUPON_UNAVAILABLE,
        fulfillment: 'TABLE',
      });
      expect(body(addressMapUnavailable()).code).toBe(
        PUBLIC_ADDRESS_MAP_UNAVAILABLE,
      );
    });
  });

  it('limite de tentativas responde a pergunta do cliente: esta tentativa nao foi cobrada', () => {
    const corpo = body(new PublicCheckoutAttemptsExceededException(300));
    const message = corpo.message as string;
    // A garantia de dinheiro vem ANTES da instrucao de esperar.
    expect(message.indexOf('não foi cobrada')).toBeGreaterThan(0);
    expect(message.indexOf('não foi cobrada')).toBeLessThan(
      message.indexOf('Aguarde'),
    );
    expect(message).toMatch(/nenhum pedido foi criado/);
    expect(message).toMatch(/não pague de novo/);
    expect(message).toMatch(/pagar na entrega/);
    expect(corpo.retryAfterSeconds).toBe(300);
  });

  it('cota de cotacao aponta o botao que existe na tela; teto da loja nao promete retirada', () => {
    expect(body(new DeliveryQuoteQuotaExceededException(720)).message).toMatch(
      /toque em Mudar para retirada/,
    );
    const capacidade = body(new PublicOrderCapacityExceededException(240))
      .message as string;
    expect(capacidade).toMatch(/4 min/);
    expect(capacidade).toMatch(/nada foi cobrado/);
    // O teto conta retirada E entrega: sugerir retirada seria porta fechada.
    expect(capacidade).not.toMatch(/retira/);
  });

  it('idempotencia e captcha: nome tecnico so no code', () => {
    expect(body(idempotencyKeyMismatch()).message).toMatch(
      /Nada foi cobrado e nenhum pedido foi criado/,
    );
    expect(body(captchaRequired()).message).toMatch(
      /Precisamos confirmar que é você/,
    );
  });
});

describe('contrato de fonte: nenhuma recusa publica sem acento e sem codigo', () => {
  const fonte = (nome: string) =>
    readFileSync(join(__dirname, nome), 'utf8').replace(/\r\n/g, '\n');

  it('public-order.service.ts e public-store.controller.ts nao lancam as frases antigas', () => {
    const arquivos = [
      fonte('public-order.service.ts'),
      fonte('public-store.controller.ts'),
    ];
    for (const antiga of [
      'indisponivel neste momento',
      'indisponiveis neste momento',
      'nao esta recebendo pedidos',
      'nao esta entregando agora',
      'nao esta aceitando retirada',
      'nao esta disponivel',
      'abaixo do minimo da loja',
      'Data de agendamento invalida',
      'Idempotency-Key deve ser igual',
      'Nao foi possivel confirmar que voce',
      'peca para retirar no balcao',
    ]) {
      for (const arquivo of arquivos) expect(arquivo).not.toContain(antiga);
    }
  });

  it('as paredes de release usam as fabricas com codigo, nunca ConflictException solta', () => {
    const service = fonte('public-order.service.ts');
    const controller = fonte('public-store.controller.ts');
    expect(service).toMatch(/throw fulfillmentUnavailable\('PICKUP'\)/);
    expect(service).toMatch(/throw paymentMethodUnavailable\('CARD_ONLINE'\)/);
    expect(service).toMatch(/throw storeClosed\(/);
    expect(service).toMatch(/throw orderItemUnavailable\(\)/);
    expect(controller).toMatch(/throw idempotencyKeyMismatch\(\)/);
    expect(controller).toMatch(/throw captchaRequired\(\)/);
    expect(controller).not.toMatch(/new ConflictException\(/);
  });
});
