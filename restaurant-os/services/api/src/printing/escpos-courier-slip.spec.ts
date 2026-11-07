import type {
  CourierSlip,
  DocumentEnvelope,
  TicketDocumentData,
} from '../documents/documents.types';
import { EscPosBuilder, encodeCp860 } from './escpos-encoder';
import { printableText, renderEnvelopeToEscPos } from './escpos-documents';
import { renderCourierSlip } from './escpos-courier-slip';
import { mawallMarkRaster } from './mawall-logo';

const branch = {
  name: 'Pizzaria do João',
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

const encoded = (text: string) =>
  Buffer.from(encodeCp860(text)).toString('latin1');

function slip(overrides: Partial<CourierSlip> = {}): CourierSlip {
  return {
    orderCode: '#A1B2C3',
    itemCount: 3,
    customerName: 'Maria Silva',
    customerPhone: '(11) 98888-7777',
    address: {
      line: 'Rua Frei Caneca, 296',
      complement: 'Ap 12',
      district: 'Consolação',
      city: 'São Paulo - SP',
      reference: 'Portão azul ao lado da farmácia',
    },
    latitude: -23.553,
    longitude: -46.6531,
    distanceMeters: 2400,
    customerNote: 'Não tocar a campainha',
    payment: {
      kind: 'CASH',
      totalCents: 8750,
      cashTenderedCents: 10000,
      cashChangeCents: 1250,
    },
    ...overrides,
  };
}

function kitchenTicket(courier?: CourierSlip): DocumentEnvelope {
  const data: TicketDocumentData = {
    ticketCode: 'K-7F3A2C',
    station: 'Cozinha',
    table: '#A1B2C3',
    orderCode: '#A1B2C3',
    attendant: 'Ana',
    origin: 'PUBLIC_LINK',
    channelType: 'DELIVERY',
    customerName: 'Maria Silva',
    orderNotes: 'Rua Frei Caneca, 296\nObs. do cliente: Não tocar a campainha',
    sentAt: '2026-10-31T22:42:00.000Z',
    itemCount: 3,
    items: [
      {
        quantity: 2,
        name: 'Pizza Calabresa G',
        notes: 'sem cebola',
        modifiers: [{ group: 'Borda', name: 'Catupiry' }],
      },
      { quantity: 1, name: 'Guaraná 2L', notes: null, modifiers: [] },
    ],
    ...(courier ? { courier } : {}),
  };
  return {
    type: 'KITCHEN_TICKET',
    title: 'Comanda Cozinha',
    issuedAt: '2026-10-31T22:42:00.000Z',
    layout: 'thermal-80mm',
    branch,
    footer: [],
    data,
  };
}

const render = (envelope: DocumentEnvelope) =>
  Buffer.from(renderEnvelopeToEscPos(envelope)).toString('latin1');
const CUT = '\x1dVB\x00';
const RASTER = '\x1dv0\x00';
const QR_STORE = '\x1d(k';

describe('via do entregador', () => {
  it('sai em papel proprio depois da comanda: dois cortes, sem QR nem imagem (perfil do Desktop)', () => {
    const text = render(kitchenTicket(slip()));
    expect(text.split(CUT)).toHaveLength(3);
    const [comanda, via] = text.split(CUT);
    expect(comanda).toContain(encoded('OBSERVAÇÕES DO PEDIDO'));
    expect(comanda).toContain('Obs. do cliente');
    expect(comanda).not.toContain('VIA DO ENTREGADOR');
    expect(via).toContain('VIA DO ENTREGADOR');
    expect(via).toContain('ENTREGA #A1B2C3');
    // QR (GS ( k) e logo (GS v 0) sao recusados pelo MaWall Desktop
    // instalado: com eles a comanda inteira nao chegava ao Windows.
    expect(text).not.toContain(QR_STORE);
    expect(text).not.toContain(RASTER);
  });

  it('um item so: "Conferi o 1 item", nunca "os 1 item"', () => {
    expect(render(kitchenTicket(slip({ itemCount: 1 })))).toContain(
      '[ ] Conferi o 1 item e fechei a sacola',
    );
    expect(render(kitchenTicket(slip({ itemCount: 3 })))).toContain(
      '[ ] Conferi os 3 itens e fechei a sacola',
    );
  });

  it('responde para onde ir: nome, telefone, rua, complemento e referencia', () => {
    const via = render(kitchenTicket(slip())).split(CUT)[1];
    expect(via).toContain('Maria Silva');
    expect(via).toContain('(11) 98888-7777');
    expect(via).toContain('Rua Frei Caneca, 296');
    expect(via).toContain('Compl.: Ap 12');
    expect(via).toContain(encoded('Consolação - São Paulo - SP'));
    expect(via).toContain(encoded('PONTO DE REFERÊNCIA'));
    expect(via).toContain(encoded('Portão azul ao lado da farmácia'));
    expect(via).toContain('2,4 km');
  });

  it('dinheiro: cobra o total e manda levar o troco COMBINADO', () => {
    const via = render(kitchenTicket(slip())).split(CUT)[1];
    expect(via).toContain('COBRAR NA ENTREGA');
    expect(via).toContain('R$ 87,50');
    expect(via).toContain('Cliente paga com');
    expect(via).toContain('R$ 100,00');
    expect(via).toContain('LEVAR TROCO DE');
    expect(via).toContain('R$ 12,50');
    expect(via).toContain('[ ] Peguei o troco: R$ 12,50');
    expect(via).toContain('[ ] Valor recebido e conferido');
    expect(via).not.toContain(encoded('JÁ ESTÁ PAGO'));
  });

  it('pago online: proibe cobrar e tira os passos de dinheiro', () => {
    const via = render(
      kitchenTicket(
        slip({
          payment: {
            kind: 'PREPAID',
            totalCents: 8750,
            cashTenderedCents: null,
            cashChangeCents: null,
          },
        }),
      ),
    ).split(CUT)[1];
    expect(via).toContain(encoded('JÁ ESTÁ PAGO'));
    expect(via).toContain(encoded('NÃO COBRAR NADA DO CLIENTE'));
    expect(via).not.toContain('COBRAR NA ENTREGA');
    expect(via).not.toContain('TROCO');
    expect(via).not.toContain('Valor recebido');
  });

  it('cartao: lembra a maquininha', () => {
    const via = render(
      kitchenTicket(
        slip({
          payment: {
            kind: 'CARD',
            totalCents: 8750,
            cashTenderedCents: null,
            cashChangeCents: null,
          },
        }),
      ),
    ).split(CUT)[1];
    expect(via).toContain('[ ] Peguei a maquininha com bateria');
    expect(via).toContain(encoded('Cartão na maquininha'));
  });

  it('o recado do cliente nao vira comando da impressora', () => {
    const via = render(
      kitchenTicket(slip({ customerNote: 'sem\x1dVB\x00 campainha' })),
    ).split(CUT);
    // A nota maliciosa nao cria um terceiro corte.
    expect(via).toHaveLength(3);
  });

  it('sem coordenada, o QR (perfil completo) leva o endereco digitado', () => {
    // A comanda sai no perfil seguro (sem QR); a montagem da rota continua
    // valendo para o perfil completo.
    const builder = new EscPosBuilder('full');
    renderCourierSlip(
      builder,
      slip({ latitude: null, longitude: null }),
      branch,
      printableText,
    );
    const via = Buffer.from(builder.build()).toString('latin1');
    expect(via).toContain(QR_STORE);
    expect(via).toContain(
      'destination=Rua%20Frei%20Caneca%2C%20296%2C%20Consola%C3%A7%C3%A3o%2C%20S%C3%A3o%20Paulo%20-%20SP',
    );
  });

  it('comanda sem via continua com um corte so', () => {
    expect(render(kitchenTicket()).split(CUT)).toHaveLength(2);
  });
});

describe('marca MaWall em pontos', () => {
  it('desenha um quadrado com tinta nas quatro cantoneiras e no nucleo', () => {
    const mark = mawallMarkRaster(3);
    expect(mark.widthDots % 8).toBe(0);
    expect(mark.heightDots).toBe(120);
    expect(mark.bits).toHaveLength((mark.widthDots / 8) * mark.heightDots);
    const ink = (x: number, y: number) =>
      (mark.bits[y * (mark.widthDots / 8) + (x >> 3)] & (0x80 >> (x & 7))) !==
      0;
    // Centro (nucleo cheio) e um ponto de cada cantoneira cheia.
    expect(ink(60, 60)).toBe(true);
    expect(ink(20, 20)).toBe(true);
    expect(ink(100, 100)).toBe(true);
    // Margem e o vao entre as cantoneiras ficam em branco.
    expect(ink(0, 60)).toBe(false);
    expect(ink(60, 2)).toBe(false);
  });
});

/*
 * CONTRATO COM O MAWALL DESKTOP INSTALADO. O aplicativo confere cada byte
 * contra uma lista fechada antes do spooler (`decodeEscPos`). Em 31/10/2026 a
 * comanda ganhou comandos fora da lista e TODA impressao pelo Windows passou a
 * ser recusada — nem chegava ao historico de Dispositivos. Este teste usa o
 * validador de verdade do aplicativo.
 */
describe('aceito pelo MaWall Desktop instalado', () => {
  const { decodeEscPos } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../../../../apps/desktop/src/security.cjs') as {
      decodeEscPos: (base64: string, role: string) => Buffer;
    };
  const accepted = (envelope: DocumentEnvelope) =>
    decodeEscPos(
      Buffer.from(renderEnvelopeToEscPos(envelope)).toString('base64'),
      'kitchen',
    );

  it.each([
    ['comanda sem via', kitchenTicket()],
    ['entrega em dinheiro com troco', kitchenTicket(slip())],
    [
      'entrega ja paga',
      kitchenTicket(
        slip({
          payment: {
            kind: 'PREPAID',
            totalCents: 5000,
            cashTenderedCents: null,
            cashChangeCents: null,
          },
        }),
      ),
    ],
    [
      'entrega no cartao, sem coordenada',
      kitchenTicket(
        slip({
          latitude: null,
          longitude: null,
          payment: {
            kind: 'CARD',
            totalCents: 5000,
            cashTenderedCents: null,
            cashChangeCents: null,
          },
        }),
      ),
    ],
    [
      'comanda do bar',
      {
        ...kitchenTicket(),
        type: 'BAR_TICKET',
        title: 'Comanda Bar',
      },
    ],
  ])('%s', (_label, envelope) => {
    expect(() => accepted(envelope)).not.toThrow();
  });
});

/*
 * VIAS DA IMPRESSAO AUTOMATICA (07/11/2026). A filial escolhe quantas comandas
 * e quantas vias do entregador saem quando a comanda imprime sozinha. Cada via
 * e um papel inteiro, cortado; a comanda repetida diz "VIA 2 DE 2" para a
 * cozinha nao preparar o pedido duas vezes.
 */
describe('vias da impressao automatica', () => {
  const { decodeEscPos } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('../../../../apps/desktop/src/security.cjs') as {
      decodeEscPos: (base64: string, role: string) => Buffer;
    };
  const papers = (
    envelope: DocumentEnvelope,
    copies: { ticket: number; courier: number },
  ) =>
    Buffer.from(renderEnvelopeToEscPos(envelope, copies))
      .toString('latin1')
      .split(CUT)
      .slice(0, -1);

  it('sem vias escolhidas sai como sempre: uma comanda e uma via, sem rotulo', () => {
    const [comanda, via, ...resto] = render(kitchenTicket(slip())).split(CUT);
    expect(resto).toEqual(['']);
    expect(comanda).not.toContain(' DE 1');
    expect(via).toContain('VIA DO ENTREGADOR');
  });

  it('2 comandas e 1 via: tres papeis, as comandas numeradas', () => {
    const out = papers(kitchenTicket(slip()), { ticket: 2, courier: 1 });
    expect(out).toHaveLength(3);
    expect(out[0]).toContain('VIA 1 DE 2');
    expect(out[1]).toContain('VIA 2 DE 2');
    // A segunda comanda e a comanda inteira, nao um resumo.
    expect(out[1]).toContain('Pizza Calabresa G');
    expect(out[1]).toContain('K-7F3A2C');
    expect(out[0]).not.toContain('VIA DO ENTREGADOR');
    expect(out[1]).not.toContain('VIA DO ENTREGADOR');
    expect(out[2]).toContain('VIA DO ENTREGADOR');
  });

  it('via do entregador aceita 0 (sem via) e 2 (uma para a sacola)', () => {
    const semVia = papers(kitchenTicket(slip()), { ticket: 1, courier: 0 });
    expect(semVia).toHaveLength(1);
    expect(semVia[0]).not.toContain('VIA DO ENTREGADOR');

    const duas = papers(kitchenTicket(slip()), { ticket: 1, courier: 2 });
    expect(duas).toHaveLength(3);
    expect(duas[1]).toContain('VIA DO ENTREGADOR');
    expect(duas[2]).toContain('VIA DO ENTREGADOR');
  });

  it('pedido sem entrega ignora as vias do entregador', () => {
    expect(papers(kitchenTicket(), { ticket: 2, courier: 3 })).toHaveLength(2);
  });

  it('fora da faixa: a comanda sai ao menos uma vez e no maximo cinco', () => {
    expect(papers(kitchenTicket(), { ticket: 0, courier: 1 })).toHaveLength(1);
    expect(papers(kitchenTicket(), { ticket: 9, courier: 1 })).toHaveLength(5);
    expect(papers(kitchenTicket(), { ticket: 1.5, courier: 1 })).toHaveLength(
      1,
    );
    expect(
      papers(kitchenTicket(slip()), { ticket: 1, courier: -2 }),
    ).toHaveLength(1);
  });

  it('as vias so valem para comanda: outro documento sai uma vez', () => {
    const pedidoDeCompra: DocumentEnvelope = {
      ...kitchenTicket(),
      type: 'PURCHASE_ORDER',
      title: 'Pedido de compra',
      data: { fornecedor: 'Atacado' },
    };
    expect(papers(pedidoDeCompra, { ticket: 3, courier: 3 })).toHaveLength(1);
  });

  it('o MaWall Desktop instalado aceita as vias repetidas', () => {
    const bytes = renderEnvelopeToEscPos(kitchenTicket(slip()), {
      ticket: 3,
      courier: 2,
    });
    expect(() =>
      decodeEscPos(Buffer.from(bytes).toString('base64'), 'kitchen'),
    ).not.toThrow();
  });
});
