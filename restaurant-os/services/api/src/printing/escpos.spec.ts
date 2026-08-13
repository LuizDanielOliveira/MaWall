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
    // Corte no final.
    expect(text).toContain('\x1dVB\x00');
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
