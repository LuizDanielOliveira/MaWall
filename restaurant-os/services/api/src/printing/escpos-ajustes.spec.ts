import type {
  DocumentEnvelope,
  TicketChargeFull,
} from '../documents/documents.types';
import { billAdjustmentTexts } from '../documents/documents.service';
import { renderEnvelopeToEscPos } from './escpos-documents';

/**
 * OS AJUSTES NO PAPEL (10/11/2026): DESCONTO (MOTIVO), TAXA DE ENTREGA
 * (MOTIVO) quando trocada, o acrescimo com o nome e APROVADO <NOME> quando o
 * gerente aprovou. Tudo em ASCII.
 */
const branch = {
  id: 'b',
  name: 'Loja',
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
} as never;

const paper = (envelope: Omit<DocumentEnvelope, 'branch'>) =>
  Buffer.from(
    renderEnvelopeToEscPos({ ...envelope, branch } as DocumentEnvelope),
  ).toString('latin1');

describe('papel dos ajustes', () => {
  it('comanda com valores: motivo do desconto, taxa trocada, acrescimo e gerente', () => {
    const charge: TicketChargeFull = {
      kind: 'FULL',
      orderItemCount: 3,
      otherTicketItems: 0,
      subtotalCents: 6_200,
      extras: [
        { label: 'TAXA DE ENTREGA (CORTESIA)', cents: 1 },
        { label: 'Embalagem', cents: 300 },
      ],
      discountCents: 5_500,
      discountLabel: null,
      discountReasonText: 'ERRO DA CASA',
      approvedBy: ['MARCOS'],
      totalCents: 1_001,
      paidCents: 0,
      dueCents: 1_001,
      status: 'TO_CHARGE',
      paidLabel: null,
      paidMethods: [],
      method: 'UNKNOWN',
      cashTenderedCents: null,
      cashChangeCents: null,
    };
    const text = paper({
      type: 'KITCHEN_TICKET',
      title: 'Comanda',
      issuedAt: '2026-11-10T15:00:00.000Z',
      layout: 'thermal-80mm',
      footer: [],
      data: {
        ticketCode: 'K-1',
        orderCode: '#B-1',
        station: 'Cozinha',
        table: 'Balcao',
        attendant: null,
        channelType: 'COUNTER',
        sentAt: '2026-11-10T15:00:00.000Z',
        itemCount: 0,
        items: [],
        charge,
      },
    } as never);
    expect(text).toContain('DESCONTO (ERRO DA CASA)');
    expect(text).toContain('TAXA DE ENTREGA (CORTESIA)');
    expect(text).toContain('Embalagem');
    expect(text).toContain('APROVADO MARCOS');
  });

  it('conta da mesa: sem servico com motivo, desconto com motivo e quem aprovou', () => {
    const texts = billAdjustmentTexts({
      discountReason: 'OUTRO',
      discountNote: 'Aniversário',
      discountApprovedByName: 'Marcos',
      serviceFeeOverridePercent: 0,
      serviceReason: 'CORTESIA',
      serviceApprovedByName: null,
    });
    expect(texts).toEqual({
      discountReasonText: 'ANIVERSARIO',
      serviceText: 'SEM SERVICO (CORTESIA)',
      approvedBy: ['MARCOS'],
    });
    const text = paper({
      type: 'CUSTOMER_PRE_BILL',
      title: 'Pre-conta',
      issuedAt: '2026-11-10T15:00:00.000Z',
      layout: 'thermal-80mm',
      footer: [],
      data: {
        table: '7',
        openedAt: '2026-11-10T13:00:00.000Z',
        items: [
          {
            quantity: 1,
            name: 'Rodada',
            unitPriceCents: 30_000,
            totalCents: 30_000,
          },
        ],
        subtotalCents: 30_000,
        serviceFeeCents: 0,
        discountCents: 6_000,
        totalCents: 24_000,
        ...texts,
      },
    } as never);
    expect(text).toContain('SEM SERVICO (CORTESIA)');
    expect(text).toContain('DESCONTO (ANIVERSARIO)');
    expect(text).toContain('APROVADO MARCOS');
    // So ASCII nas linhas novas: nada de acento no motivo escrito.
    expect(text).not.toContain('Aniversário');
  });

  it('servico trocado para outro percentual sai com o percentual e o motivo', () => {
    expect(
      billAdjustmentTexts({
        serviceFeeOverridePercent: 15,
        serviceReason: 'CLIENTE_FREQUENTE',
        serviceApprovedByName: 'Marcos',
      }),
    ).toEqual({
      discountReasonText: null,
      serviceText: 'SERVICO 15% (CLIENTE FREQUENTE)',
      approvedBy: ['MARCOS'],
    });
    // Sem ajuste nenhum, nada novo no papel.
    expect(billAdjustmentTexts({})).toEqual({
      discountReasonText: null,
      serviceText: null,
      approvedBy: [],
    });
  });
});
