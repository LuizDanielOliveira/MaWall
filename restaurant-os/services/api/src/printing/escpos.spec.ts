import type { DocumentEnvelope } from '../documents/documents.types';
import {
  EscPosBuilder,
  THERMAL_COLUMNS,
  encodeCp860,
  wrapText,
} from './escpos-encoder';
import { renderEnvelopeToEscPos } from './escpos-documents';

describe('M4 — encoder ESC/POS', () => {
  it('init reseta e seleciona CP860; acentos do pt-BR saem no codepage', () => {
    const bytes = new EscPosBuilder().init().text('Ação à Ç').build();
    // ESC @ + ESC t 3
    expect([...bytes.slice(0, 5)]).toEqual([0x1b, 0x40, 0x1b, 0x74, 0x03]);
    const text = [...bytes.slice(5)];
    expect(text).toEqual([
      0x41, // A
      0x87, // ç
      0x84, // ã
      0x6f, // o
      0x20,
      0x85, // à
      0x20,
      0x80, // Ç
    ]);
  });

  it('caractere fora do mapa vira ? (nunca lixo binário)', () => {
    expect(encodeCp860('中')).toEqual([0x3f]);
    // O separador do endereco do link e as aspas/travessoes de quem digita
    // no celular viram ASCII, um para um, em vez de "?" no papel.
    const bytes = encodeCp860('380 · Casa B18 – “Portão” ‘a’ … ok');
    expect(bytes).not.toContain(0x3f);
    expect(Buffer.from(bytes).toString('latin1')).toBe(
      `380 - Casa B18 - "Port${String.fromCharCode(0x84)}o" 'a' . ok`,
    );
  });

  it('row alinha a coluna direita nas 42 colunas e corta a esquerda longa', () => {
    const bytes = new EscPosBuilder()
      .row('Nome de item absurdamente comprido para caber', 'R$ 10,00')
      .build();
    const line = Buffer.from(bytes).toString('latin1');
    const printable = line.slice(0, line.indexOf('\n'));
    expect(printable.length).toBe(THERMAL_COLUMNS);
    expect(printable.endsWith('R$ 10,00')).toBe(true);
  });

  it('cut e drawer emitem os comandos padrão Epson', () => {
    const bytes = [...new EscPosBuilder().cut().drawerPulse().build()];
    expect(bytes.slice(0, 4)).toEqual([0x1d, 0x56, 0x42, 0x00]);
    expect(bytes.slice(4, 7)).toEqual([0x1b, 0x70, 0x00]);
  });

  it('wrapText respeita palavras e largura', () => {
    expect(wrapText('um dois tres quatro', 8)).toEqual([
      'um dois',
      'tres',
      'quatro',
    ]);
  });

  it('wrapText respeita quebra de linha explícita e preserva o recuo', () => {
    // A nota do item de canal e multilinha; achatar escondia o "sem cebola".
    expect(wrapText('X-Burger\n+ Ponto: mal\n- Sem cebola', 42)).toEqual([
      'X-Burger',
      '+ Ponto: mal',
      '- Sem cebola',
    ]);
    expect(wrapText('  Obs: um dois tres', 12)).toEqual([
      '  Obs: um',
      '  dois tres',
    ]);
  });
});

describe('Financial report thermal parity', () => {
  const branch = {
    name: 'Loja',
    timezone: 'America/Sao_Paulo',
    currency: 'BRL',
    locale: 'pt-BR',
  };
  const encoded = (text: string) =>
    Buffer.from(encodeCp860(text)).toString('latin1');
  const print = (
    type: DocumentEnvelope['type'],
    data: unknown,
    customBranch = branch,
  ) =>
    Buffer.from(
      renderEnvelopeToEscPos({
        type,
        title: 'Resumo financeiro',
        data,
        branch: customBranch,
        issuedAt: '2026-09-23T15:00:00.000Z',
        layout: 'thermal-80mm',
        footer: [],
      }),
    ).toString('latin1');
  function expectRow(text: string, label: string, right: string) {
    expect(
      text
        .split('\n')
        .some(
          (line) =>
            line.includes(encoded(label)) && line.endsWith(encoded(right)),
        ),
    ).toBe(true);
  }
  const refunds = () => ({
    count: 1,
    totalCents: 1507,
    cashCents: 0,
    electronicCents: 1507,
    cashFromOtherRegistersCents: 0,
    truncated: false,
    items: [
      {
        method: 'PIX_ONLINE',
        kind: 'REFUND',
        amountCents: 1507,
        createdAt: '2026-09-23T15:00:00.000Z',
        reason: 'Devolução confirmada',
      },
    ],
  });
  const cash = () => ({
    name: 'Caixa A',
    registerCode: 'C-1',
    partial: true,
    openedAt: '2026-09-23T12:00:00.000Z',
    closedAt: null,
    openedBy: 'Maria',
    closedBy: null,
    note: null,
    drawer: {
      opening: 1200,
      cashReceived: 0,
      entradas: 0,
      saidas: 0,
      sangrias: 0,
      ajustes: 0,
      expected: 1200,
      counted: null,
      difference: null,
    },
    totals: {
      receivedPaymentsCents: 1507,
      reversedPaymentsCents: 1507,
      netPaymentsCents: 0,
    },
    payments: [
      {
        method: 'PIX_ONLINE',
        grossCents: 1507,
        reversedCents: 1507,
        amountCents: 0,
      },
    ],
    refunds: refunds(),
  });
  const daily = () => ({
    overview: {
      period: {
        from: '2026-09-23T03:00:00.000Z',
        to: '2026-09-24T02:59:59.999Z',
      },
      sales: {
        grossSalesCents: 0,
        serviceFeeCents: 0,
        discountCents: 0,
        netSalesCents: 0,
        billsClosed: 0,
        itemsSold: 0,
        averageTicketCents: 0,
      },
      operations: {
        sessionsCount: 0,
        averageSessionMinutes: 0,
        ticketsDelivered: 0,
        reservationsCount: 0,
      },
      inventory: { cmvCents: 0, cmvPercent: 0, wasteCostCents: 0 },
    },
    payments: {
      grossCents: 0,
      reversedCents: 1507,
      totalCents: -1507,
      methods: [],
      refunds: refunds(),
    },
    topProducts: [],
  });

  it('cash formats canonical receipts/refunds/net and keeps drawer independent from electronic refunds', () => {
    const data = cash();
    const before = structuredClone(data);
    const text = print('CASH_REGISTER_SUMMARY', data);
    expectRow(text, 'Recebido bruto', 'R$ 15,07');
    expectRow(text, 'Estornos confirmados', 'R$ 15,07');
    expectRow(text, 'Recebido após estornos', 'R$ 0,00');
    expectRow(text, 'Esperado na gaveta', 'R$ 12,00');
    expectRow(text, 'Contado na gaveta', '--');
    expect(text).toContain('Pix online');
    expect(text).toContain(encoded('Pela data do estorno'));
    expect(text).not.toMatch(/Cents|1507|1200|PIX_ONLINE/);
    expect(data).toEqual(before);
  });

  it('refund-only daily reports print a negative net even with no receipt methods', () => {
    const text = print('DAILY_REPORT', daily());
    expectRow(text, 'Recebido bruto', 'R$ 0,00');
    expectRow(text, 'Estornos confirmados', 'R$ 15,07');
    expectRow(text, 'Recebido após estornos', '-R$ 15,07');
    expect(text).toContain(encoded('O líquido pode ser'));
    expect(text).toContain(encoded('Devolução confirmada'));
    expect(text).not.toMatch(/totalCents|reversedCents|-1507/);
  });

  it('pending records never become printed receipts', () => {
    const data = cash();
    data.payments = [
      {
        method: 'PENDING',
        grossCents: 99887,
        reversedCents: 0,
        amountCents: 99887,
      },
    ];
    const text = print('CASH_REGISTER_SUMMARY', data);
    expect(text).not.toContain('R$ 998,87');
    expect(text).not.toContain('Pendente');
    expect(text).not.toContain('POR FORMA DE PAGAMENTO');
  });

  it('older supported cash envelopes disclose missing gross/refund breakdown instead of inventing zero', () => {
    const data = {
      ...cash(),
      totals: undefined,
      refunds: undefined,
      payments: [{ method: 'CASH', amountCents: 1200 }],
    };
    const text = print('CASH_REGISTER_SUMMARY', data);
    expectRow(text, 'Recebido bruto', '--');
    expectRow(text, 'Estornos confirmados', '--');
    expect(text).toContain(encoded('Detalhamento de estornos'));
    expectRow(text, 'Recebido após estornos', 'R$ 12,00');
  });

  it('bounded refund details disclose omitted rows while keeping full canonical totals and other-drawer warning', () => {
    const data = cash();
    data.refunds = {
      count: 110,
      totalCents: 110000,
      cashCents: 110000,
      electronicCents: 0,
      cashFromOtherRegistersCents: 110000,
      truncated: true,
      items: Array.from({ length: 100 }, (_, index) => ({
        method: 'CASH',
        kind: index === 0 ? 'VOID' : 'REFUND',
        amountCents: 1000,
        createdAt: '2026-09-23T15:00:00.000Z',
        reason: `registro-${String(index).padStart(3, '0')}`,
      })),
    };
    const text = print('CASH_REGISTER_SUMMARY', data);
    expectRow(text, '110 estorno(s) confirmado(s)', 'R$ 1.100,00');
    expect(text).toContain('registro-009');
    expect(text).not.toContain('registro-010');
    expect(text).toContain('Exibindo 10 de 110 estornos.');
    expect(text).toMatch(/origem\s+do dinheiro/);
    expect(text).toContain(encoded('Anulação'));
  });

  it('daily totals preserve branch currency and timezone', () => {
    const text = print('DAILY_REPORT', daily(), {
      ...branch,
      currency: 'USD',
      locale: 'en-US',
      timezone: 'UTC',
    });
    expectRow(text, 'Recebido após estornos', '-$15.07');
    expect(text).not.toContain('R$');
    expect(text).toContain('03:00');
  });

  it('refund reasons cannot inject printer commands and long text wraps to paper width', () => {
    const data = cash();
    data.refunds.items[0].reason =
      'Descrição muito longa para a impressora térmica preservar todas as palavras.\u001bp\u0000';
    const text = print('CASH_REGISTER_SUMMARY', data);
    expect(text).not.toContain('\u001bp\u0000');
    expect(text).toContain(encoded('todas as palavras.'));
    const matching = text
      .split('\n')
      .filter(
        (line) =>
          line.includes('palavras.') || line.includes(encoded('Descrição')),
      );
    expect(matching.length).toBeGreaterThan(0);
    expect(matching.every((line) => line.length <= THERMAL_COLUMNS)).toBe(true);
  });
});

describe('M4 — renderização de documentos térmicos', () => {
  const branch = {
    name: 'Célula Zero',
    timezone: 'America/Sao_Paulo',
    currency: 'BRL',
    locale: 'pt-BR',
  };

  it('comanda de cozinha: mesa em destaque, itens com modificadores e obs', () => {
    const envelope: DocumentEnvelope = {
      type: 'KITCHEN_TICKET',
      title: 'Comanda Cozinha',
      issuedAt: '2026-07-18T15:00:00.000Z',
      layout: 'thermal-80mm',
      branch,
      footer: [],
      data: {
        ticketCode: 'K-ABC123',
        station: 'Chapa',
        table: '12',
        orderCode: '#A1B2C3',
        attendant: 'João',
        sentAt: '2026-07-18T14:58:00.000Z',
        itemCount: 3,
        items: [
          {
            quantity: 2,
            name: 'X-Burger da Casa',
            notes: 'sem picles',
            modifiers: [{ group: 'Ponto', name: 'Ao ponto' }],
          },
          { quantity: 1, name: 'Batata média', notes: null, modifiers: [] },
        ],
      },
    };

    const text = Buffer.from(renderEnvelopeToEscPos(envelope)).toString(
      'latin1',
    );
    expect(text).toContain('MESA 12');
    expect(text).toContain('2x X-Burger da Casa');
    expect(text).toContain('+ Ponto: Ao ponto');
    expect(text).toContain('Obs: sem picles');
    expect(text).toContain('Total de itens');
    // Comanda da casa NAO ganha bloco ENTREGA.
    expect(text).not.toContain('ENTREGA');
    // Corte no final.
    expect(text).toContain('\x1dVB\x00');
  });

  it('comanda de canal (iFood): rotulo IFOOD #displayId, nota multilinha e bloco ENTREGA completo', () => {
    const envelope: DocumentEnvelope = {
      type: 'KITCHEN_TICKET',
      title: 'Comanda Cozinha',
      issuedAt: '2026-08-21T15:00:00.000Z',
      layout: 'thermal-80mm',
      branch,
      footer: [],
      data: {
        ticketCode: 'K-ABC123',
        station: 'Chapa',
        table: '3683',
        orderCode: '#A1B2C3',
        attendant: null,
        sentAt: '2026-08-21T14:58:00.000Z',
        itemCount: 1,
        items: [
          {
            quantity: 1,
            name: 'X-Burger',
            notes: 'X-Burger iFood\n+ Ponto: mal passado\nObs.: sem cebola',
            modifiers: [],
          },
        ],
        channel: {
          provider: 'IFOOD',
          displayId: '3683',
          customerName: 'Maria Silva',
          customerPhone: '0800 007 0110',
          localizer: '12345678',
          pickupCode: '9876',
          deliveredBy: 'IFOOD',
          address: {
            line: 'Rua TESTE, 999',
            complement: 'Ap 12',
            neighborhood: 'Centro',
            reference: 'Portão azul',
          },
          payment: [
            {
              method: 'CASH',
              brand: null,
              prepaid: false,
              changeForCents: 10000,
            },
            {
              method: 'CREDIT',
              brand: 'VISA',
              prepaid: true,
              changeForCents: null,
            },
          ],
          benefits: [
            { valueCents: 500, sponsor: 'IFOOD', description: 'Cupom 5' },
          ],
          customerDocument: '12345678901',
          schedule: {
            orderTiming: 'SCHEDULED',
            scheduledTo: '2026-08-21T22:00:00.000Z',
            scheduledToEnd: '2026-08-21T22:30:00.000Z',
            preparationStartAt: '2026-08-21T21:20:00.000Z',
          },
          deliveryObservations: 'Deixar na portaria\nNão tocar a campainha',
          orderObservations: 'Sem talher\nCortar em 8',
        },
      },
    };

    const text = Buffer.from(renderEnvelopeToEscPos(envelope)).toString(
      'latin1',
    );
    // Rotulo grande e o numero do app, nunca "MESA 3683".
    expect(text).toContain('IFOOD #3683');
    expect(text).not.toContain('MESA 3683');
    // Nota multilinha: tres linhas no papel, com o recuo mantido.
    expect(text).toContain('  Obs: X-Burger iFood\n');
    expect(text).toContain('  + Ponto: mal passado\n');
    expect(text).toContain('  Obs.: sem cebola\n');
    // Bloco ENTREGA com todos os campos da homologacao.
    expect(text).toContain('ENTREGA');
    expect(text).toContain('Cliente: Maria Silva');
    expect(text).toContain('Localizador');
    expect(text).toContain('12345678');
    expect(text).toContain('0800');
    expect(text).toContain('Cod. coleta');
    expect(text).toContain('9876');
    expect(text).toContain('Entregador iFood');
    expect(text).toContain('End.: Rua TESTE, 999');
    expect(text).toContain('Compl.: Ap 12');
    expect(text).toContain('Bairro: Centro');
    // Referencia em CP860: "Port\x84o azul".
    expect(text).toContain('Ref.: Port\x84o azul');
    expect(text).toContain('AGENDADO');
    expect(text).toContain('19:00-19:30');
    expect(text).toContain('Iniciar preparo');
    expect(text).toContain('Cobrar na entrega');
    expect(text).toContain('TROCO PARA');
    expect(text).toContain('R$ 100,00');
    expect(text).toContain('VISA');
    expect(text).toContain('Pago no app');
    expect(text).toContain('Cupom iFood (Cupom 5)');
    expect(text).toContain('-R$ 5,00');
    expect(text).toContain('CPF/CNPJ na nota');
    expect(text).toContain('12345678901');
    // Observacoes da entrega em secao propria, multilinha.
    expect(text).toContain('OBS. DA ENTREGA:');
    expect(text).toContain('Deixar na portaria\n');
    expect(text).toContain('N\x84o tocar a campainha\n');
    // Observacao do PEDIDO (extraInfo) em secao propria, separada da entrega.
    expect(text).toContain('OBS. DO PEDIDO:');
    expect(text).toContain('Sem talher\n');
    expect(text).toContain('Cortar em 8\n');
  });

  it('conta final: totais, pagamentos e rodapé não-fiscal', () => {
    const envelope: DocumentEnvelope = {
      type: 'CUSTOMER_FINAL_BILL',
      title: 'Conta final',
      issuedAt: '2026-07-18T15:00:00.000Z',
      layout: 'thermal-80mm',
      branch,
      footer: ['Não é documento fiscal.'],
      data: {
        billCode: 'B-XYZ',
        table: '7',
        openedAt: '2026-07-18T13:00:00.000Z',
        closedAt: '2026-07-18T15:00:00.000Z',
        items: [
          { quantity: 2, name: 'Suco', unitPriceCents: 900, totalCents: 1800 },
        ],
        subtotalCents: 1800,
        serviceFeeCents: 180,
        discountCents: 0,
        totalCents: 1980,
        paidCents: 1980,
        payments: [{ method: 'PIX', amountCents: 1980 }],
      },
    };

    const text = Buffer.from(renderEnvelopeToEscPos(envelope)).toString(
      'latin1',
    );
    expect(text).toContain('TOTAL');
    expect(text).toContain('R$ 19,80');
    expect(text).toContain('PIX');
    expect(text).toContain('fiscal');
  });

  function receiptEnvelope(
    overrides: Record<string, unknown> = {},
    regionalization = branch,
  ): DocumentEnvelope {
    return {
      type: 'PAYMENT_RECEIPT',
      title: 'Recibo interno de pagamento',
      issuedAt: '2026-09-15T01:00:00.000Z',
      layout: 'thermal-80mm',
      branch: regionalization,
      footer: ['Não substitui comprovante fiscal ou bancário.'],
      data: {
        table: '01',
        billCode: 'B-RECIBO',
        method: 'CASH',
        amountCents: 1980,
        tenderedCents: 2000,
        changeCents: 20,
        createdAt: '2026-09-15T01:00:00.000Z',
        registeredBy: 'Operador de teste',
        cashRegister: 'Caixa teste',
        note: 'Observação longa preservada até o final do recibo\nSegunda linha preservada',
        ...overrides,
      },
    };
  }

  it('recibo térmico: valor recebido, entregue e troco usam moeda, não centavos crus', () => {
    const text = Buffer.from(
      renderEnvelopeToEscPos(receiptEnvelope()),
    ).toString('latin1');
    expect(text).toMatch(/Valor recebido +R\$ 19,80/);
    expect(text).toMatch(/Valor entregue +R\$ 20,00/);
    expect(text).toMatch(/Troco +R\$ 0,20/);
    expect(text).toMatch(/Forma +Dinheiro/);
    expect(text).toMatch(/Registrado em +14\/09, 22:00/);
    expect(text).toMatch(/final do\s+recibo/);
    expect(text).toContain('Segunda linha preservada');
    expect(text).toContain('fiscal ou');
    expect(text).not.toMatch(
      /amountCents|tenderedCents|changeCents|registeredBy|createdAt|CASH/,
    );
  });

  it('recibo térmico sem troco não inventa valor entregue nem exige campos opcionais', () => {
    const text = Buffer.from(
      renderEnvelopeToEscPos(
        receiptEnvelope({
          method: 'PIX_ONLINE',
          tenderedCents: 1980,
          changeCents: 0,
          registeredBy: null,
          cashRegister: null,
          note: null,
        }),
      ),
    ).toString('latin1');
    expect(text).toMatch(/Valor recebido +R\$ 19,80/);
    expect(text).toMatch(/Forma +Pix online/);
    expect(text).not.toMatch(
      /Troco|Valor entregue|Registrado por|Caixa|PIX_ONLINE|null/,
    );
  });

  it('recibo térmico respeita moeda e fuso da filial e não assume BRL', () => {
    const text = Buffer.from(
      renderEnvelopeToEscPos(
        receiptEnvelope(
          { method: 'CARD_ONLINE', changeCents: 0 },
          { ...branch, currency: 'USD', locale: 'en-US', timezone: 'UTC' },
        ),
      ),
    ).toString('latin1');
    expect(text).toMatch(/Valor recebido +\$19\.80/);
    expect(text).not.toContain('R$');
    expect(text).not.toContain('22:00');
    expect(text).not.toContain('CARD_ONLINE');
  });

  it.each([
    ['CREDIT_MACHINE', 'na maquininha'],
    ['DEBIT_MACHINE', 'na maquininha'],
    ['PIX_EXTERNAL', 'Pix externo'],
    ['CARD_TERMINAL_CREDIT', 'na maquininha do sistema'],
    ['CARD_TERMINAL_DEBIT', 'na maquininha do sistema'],
    ['CHANNEL_PREPAID', 'pago no marketplace'],
    ['VOUCHER', 'Voucher'],
    ['COURTESY', 'Cortesia'],
    ['PENDING', 'Pendente'],
  ])('recibo térmico traduz o método persistido %s', (method, label) => {
    const text = Buffer.from(
      renderEnvelopeToEscPos(receiptEnvelope({ method, changeCents: 0 })),
    ).toString('latin1');
    expect(text).toContain(label);
    expect(text).not.toContain(method);
    expect(text).toMatch(/Valor recebido +R\$ 19,80/);
  });

  it('tipo sem layout dedicado cai no renderizador genérico sem falhar', () => {
    const envelope: DocumentEnvelope = {
      type: 'CASH_REGISTER_SUMMARY',
      title: 'Fechamento de caixa',
      issuedAt: '2026-07-18T23:00:00.000Z',
      layout: 'thermal-80mm',
      branch,
      footer: [],
      data: {
        operador: 'Maria',
        totalCents: 123456,
        movimentos: [{ tipo: 'sangria', valor: 100 }],
      },
    };
    const text = Buffer.from(renderEnvelopeToEscPos(envelope)).toString(
      'latin1',
    );
    expect(text).toContain('operador');
    expect(text).toContain('Maria');
  });
});

/*
 * A COMANDA RESPONDE PARA QUEM, QUANDO E O QUE (06/11/2026). A primeira pizza
 * meio a meio da Caserita saiu como dois "+ Sabores doces" e a cozinha leu
 * duas pizzas; o agendado do cardapio digital nao aparecia no papel. E tudo
 * isso precisa continuar passando no validador do MaWall Desktop JA
 * INSTALADO nas lojas: a comanda nova nao pode depender de reinstalar nada.
 */
describe('comanda: pizza meio a meio, agendado e prazo', () => {
  const { decodeEscPos } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../../../../apps/desktop/src/security.cjs') as {
      decodeEscPos: (base64: string, role: string) => Buffer;
    };
  const branch = {
    name: 'Caserita Pizzaria',
    timezone: 'America/Sao_Paulo',
    currency: 'BRL',
    locale: 'pt-BR',
  };
  const latin = (value: string) =>
    Buffer.from(encodeCp860(value)).toString('latin1');
  const envelope = (
    data: Partial<DocumentEnvelope['data']> = {},
  ): DocumentEnvelope => ({
    type: 'KITCHEN_TICKET',
    title: 'Comanda Cozinha',
    issuedAt: '2026-11-06T20:15:00.000Z',
    layout: 'thermal-80mm',
    branch,
    footer: [],
    data: {
      ticketCode: 'K-D9E4A6',
      station: 'Cozinha',
      table: '#R-4F8EE0',
      orderCode: '#R-4F8EE0',
      attendant: null,
      origin: 'PUBLIC_LINK',
      channelType: 'TAKEAWAY',
      customerName: 'Luiz',
      sentAt: '2026-11-06T20:14:00.000Z',
      promisedBy: '2026-11-06T20:54:00.000Z',
      itemCount: 1,
      items: [
        {
          quantity: 1,
          name: 'Pizza Doce Grande (8 pedaços)',
          notes: null,
          modifiers: [],
          flavors: [
            { portion: '1/2', name: 'Abacaxi' },
            { portion: '1/2', name: 'Banoffee' },
          ],
        },
      ],
      ...data,
    },
  });
  const render = (env: DocumentEnvelope) =>
    Buffer.from(renderEnvelopeToEscPos(env)).toString('latin1');

  it('a meio a meio sai como UMA pizza com as metades por extenso', () => {
    const text = render(envelope());
    expect(text).toContain('1x Pizza Doce Grande');
    expect(text).toContain('MEIO A MEIO (1 pizza, 2 sabores)');
    expect(text).toContain('1/2 Abacaxi');
    expect(text).toContain('1/2 Banoffee');
    // Nada de "+ Grupo: sabor", que parecia um item a mais.
    expect(text).not.toContain('+ Sabores');
    expect(text).toContain('1 ITEM');
  });

  it('QUANDO: hora do pedido, prazo do cliente e a hora da impressao no rodape', () => {
    const text = render(envelope());
    expect(text).toMatch(/Pedido feito\s+06\/11, 17:14/);
    expect(text).toMatch(/Prazo do cliente\s+06\/11, 17:54/);
    expect(text).toMatch(/Impresso em\s+06\/11, 17:15/);
    expect(text).toContain('RETIRADA');
    // Faixa CLIENTE e o nome em maiusculas: no papel antigo o "luiz" em
    // minusculas parecia parte do codigo do pedido.
    expect(text).toContain('CLIENTE');
    expect(text).toContain('LUIZ');
  });

  it('cliente em faixa propria, MAIUSCULAS em letra dupla e o telefone', () => {
    const bytes = renderEnvelopeToEscPos(
      envelope({ customerName: 'eloá', customerPhone: '(15) 99812-3344' }),
    );
    const text = Buffer.from(bytes).toString('latin1');
    expect(text).toContain('CLIENTE');
    // Letra dupla (GS ! 0x11) logo antes do nome, em maiusculas.
    expect(text).toContain(`\x1d!\x11\x1bE\x01${latin('ELOÁ')}`);
    expect(text).toMatch(/Telefone\s+\(15\) 99812-3344/);
  });

  it('o agendado do cardapio digital ganha faixa e a hora combinada grande', () => {
    const text = render(
      envelope({ scheduledFor: '2026-11-06T22:30:00.000Z', promisedBy: null }),
    );
    expect(text).toContain('AGENDADO');
    expect(text).toContain('06/11, 19:30');
    expect(text).toContain(latin('Pronto na hora combinada, não antes.'));
    expect(text).not.toContain('Prazo do cliente');
  });

  it('passa no validador do MaWall Desktop instalado (cozinha e bar)', () => {
    const kitchen = renderEnvelopeToEscPos(
      envelope({ scheduledFor: '2026-11-06T22:30:00.000Z' }),
    );
    expect(() =>
      decodeEscPos(Buffer.from(kitchen).toString('base64'), 'kitchen'),
    ).not.toThrow();
    const bar = renderEnvelopeToEscPos({
      ...envelope(),
      type: 'BAR_TICKET',
      title: 'Comanda Bar',
    });
    expect(() =>
      decodeEscPos(Buffer.from(bar).toString('base64'), 'bar'),
    ).not.toThrow();
  });
});

/*
 * COMANDA DE ALTERACAO DO PEDIDO (editar pedido em Pedidos, 06/11/2026). A
 * cozinha precisa saber, antes de tudo, se o papel e um acrescimo, se substitui
 * o anterior ou se manda NAO fazer — e o papel tem de passar no validador do
 * MaWall Desktop ja instalado, sem reinstalar nada.
 */
describe('comanda de alteracao do pedido', () => {
  const { decodeEscPos } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../../../../apps/desktop/src/security.cjs') as {
      decodeEscPos: (base64: string, role: string) => Buffer;
    };
  const latin = (value: string) =>
    Buffer.from(encodeCp860(value)).toString('latin1');
  const ticket = (
    change: NonNullable<DocumentEnvelope['data']['change']>,
  ): DocumentEnvelope => ({
    type: 'KITCHEN_TICKET',
    title: 'Comanda Cozinha',
    issuedAt: '2026-11-06T22:15:00.000Z',
    layout: 'thermal-80mm',
    branch: {
      name: 'Caserita Pizzaria',
      timezone: 'America/Sao_Paulo',
      currency: 'BRL',
      locale: 'pt-BR',
    },
    footer: [],
    data: {
      ticketCode: 'K-NOVA01',
      station: 'Cozinha',
      table: '#R-4F8EE0',
      orderCode: '#R-4F8EE0',
      attendant: null,
      origin: 'INTERNAL',
      channelType: 'TAKEAWAY',
      customerName: 'Mariana',
      sentAt: '2026-11-06T22:00:00.000Z',
      change,
      itemCount: 1,
      items: [{ quantity: 1, name: 'Calabresa', notes: null, modifiers: [] }],
    },
  });
  const render = (env: DocumentEnvelope) =>
    Buffer.from(renderEnvelopeToEscPos(env)).toString('latin1');

  it.each([
    ['ADDITION', latin('ACRÉSCIMO'), latin('Faça só estes itens')],
    ['REPLACEMENT', 'PEDIDO ALTERADO', 'Substitui a comanda K-VELHA1'],
    ['REMOVAL', 'RETIRAR', latin('NÃO faça os itens abaixo')],
    ['CANCELLATION', 'CANCELADO', latin('Comanda cancelada')],
  ] as const)(
    '%s: titulo grande e a frase do que fazer',
    (kind, title, hint) => {
      const text = render(ticket({ kind, replaces: 'K-VELHA1' }));
      expect(text).toContain(title);
      expect(text).toContain(hint);
    },
  );

  it('o aviso lista o que saiu como NAO FAZER', () => {
    const text = render(ticket({ kind: 'REMOVAL' }));
    expect(text).toContain(latin('1 ITEM SAIU: NÃO FAZER'));
    expect(text).toContain('Itens retirados');
    expect(text).not.toContain('Total de itens');
  });

  it('a comanda normal nao ganha faixa de alteracao', () => {
    const env = ticket({ kind: 'ADDITION' });
    delete (env.data as { change?: unknown }).change;
    const text = render(env);
    expect(text).not.toContain('PEDIDO ALTERADO');
    expect(text).not.toContain(latin('ACRÉSCIMO'));
    expect(text).toContain('1 ITEM');
  });

  it.each(['ADDITION', 'REPLACEMENT', 'REMOVAL', 'CANCELLATION'] as const)(
    '%s passa no validador do MaWall Desktop instalado',
    (kind) => {
      const bytes = renderEnvelopeToEscPos(ticket({ kind, replaces: 'K-X' }));
      expect(() =>
        decodeEscPos(Buffer.from(bytes).toString('base64'), 'kitchen'),
      ).not.toThrow();
    },
  );
});

describe('comanda de canal da 99Food', () => {
  const branch = {
    name: 'Loja',
    timezone: 'America/Sao_Paulo',
    currency: 'BRL',
    locale: 'pt-BR',
  };
  const envelope = (channel: Record<string, unknown>): DocumentEnvelope =>
    ({
      type: 'KITCHEN_TICKET',
      title: 'Comanda Cozinha',
      issuedAt: '2026-11-13T15:00:00.000Z',
      layout: 'thermal-80mm',
      branch,
      footer: [],
      data: {
        ticketCode: 'K-99',
        station: 'Chapa',
        table: '2',
        orderCode: '2',
        attendant: null,
        sentAt: '2026-11-13T14:58:00.000Z',
        itemCount: 1,
        items: [{ quantity: 1, name: 'X-Burger', notes: null, modifiers: [] }],
        channel: {
          displayId: '2',
          customerName: 'Maria',
          customerPhone: null,
          localizer: null,
          pickupCode: null,
          deliveredBy: 'MERCHANT',
          address: {
            line: 'Rua TESTE, 999',
            complement: null,
            neighborhood: null,
            reference: null,
          },
          payment: [],
          benefits: [],
          customerDocument: null,
          schedule: null,
          deliveryObservations: null,
          orderObservations: null,
          ...channel,
        },
      },
    }) as unknown as DocumentEnvelope;
  const print = (channel: Record<string, unknown>) =>
    Buffer.from(renderEnvelopeToEscPos(envelope(channel))).toString('latin1');

  it('imprime o numero curto E o numero longo do pedido, com o nome 99FOOD', () => {
    // Requisito "Before Going Live" da 99Food: order_id e order_index no
    // recibo. O curto se repete todo dia; o longo e o que o suporte usa.
    const text = print({
      provider: 'NINETYNINE_FOOD',
      partnerOrderId: '5764700298434121080',
    });
    expect(text).toContain('99FOOD #2');
    expect(text).not.toContain('NINETYNINE_FOOD');
    expect(text).toContain('Pedido no.');
    expect(text).toContain('5764700298434121080');
    expect(text).toContain('Entrega propria');
  });

  it('diz que o entregador e da 99Food quando a entrega e dela', () => {
    const text = print({
      provider: 'NINETYNINE_FOOD',
      partnerOrderId: '5764700298434121080',
      deliveredBy: '99FOOD',
    });
    expect(text).toContain('Entregador 99Food');
  });

  it('a comanda do iFood nao ganha a linha do numero longo', () => {
    const text = print({ provider: 'IFOOD', deliveredBy: 'IFOOD' });
    expect(text).toContain('IFOOD #2');
    expect(text).toContain('Entregador iFood');
    expect(text).not.toContain('Pedido no.');
  });
});
