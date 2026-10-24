import { Test } from '@nestjs/testing';
import { PrismaService } from '../database/prisma.service';
import {
  FiscalDocumentsService,
  csvCell,
  localDay,
  zonedDayRange,
} from './fiscal-documents.service';
import { normalizeCancelReason } from './emission/fiscal-cancellation.service';
import { FiscalCancellationService } from './emission/fiscal-cancellation.service';
import {
  FiscalEmissionService,
  type FiscalIssueResult,
} from './emission/fiscal-emission.service';

describe('a nota na tela (F5): o dia da filial e o CSV do contador', () => {
  it('revisao requerida responde 409 com motivo e nunca simula reenvio bem-sucedido', async () => {
    const result: FiscalIssueResult = {
      outcome: 'REVIEW_REQUIRED',
      documentId: 'document',
      code: 'FISCAL_SNAPSHOT_LEGACY_REVIEW',
    };
    const module = await Test.createTestingModule({
      providers: [
        FiscalDocumentsService,
        { provide: PrismaService, useValue: {} },
        {
          provide: FiscalEmissionService,
          useValue: { reissueBill: jest.fn().mockResolvedValue(result) },
        },
        { provide: FiscalCancellationService, useValue: {} },
      ],
    }).compile();
    try {
      const service = module.get(FiscalDocumentsService);
      await expect(
        service.reissue(
          {
            sub: 'actor',
            tenantId: 'tenant',
            branchId: 'branch',
            email: 'actor@mawall.invalid',
            authVersion: 1,
          },
          'bill',
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: {
          outcome: 'REVIEW_REQUIRED',
          documentId: 'document',
          code: 'FISCAL_SNAPSHOT_LEGACY_REVIEW',
          message: expect.any(String) as unknown,
        },
      });
    } finally {
      await module.close();
    }
  });
  it('o dia local de Sao Paulo vai da meia-noite local (03:00 UTC) a meia-noite seguinte', () => {
    expect(zonedDayRange('2026-10-17', 'America/Sao_Paulo')).toEqual({
      start: new Date('2026-10-17T03:00:00.000Z'),
      end: new Date('2026-10-18T03:00:00.000Z'),
    });
  });

  it('respeita fuso com outro deslocamento (Manaus, -04:00) e o UTC', () => {
    expect(zonedDayRange('2026-10-17', 'America/Manaus').start).toEqual(
      new Date('2026-10-17T04:00:00.000Z'),
    );
    expect(zonedDayRange('2026-10-17', 'UTC').start).toEqual(
      new Date('2026-10-17T00:00:00.000Z'),
    );
  });

  it('o dia de hoje e o do fuso da filial, nao o do servidor', () => {
    // 01:30 UTC de 18/10 ainda e 17/10 em Sao Paulo.
    const instant = new Date('2026-10-18T01:30:00.000Z');
    expect(localDay(instant, 'America/Sao_Paulo')).toBe('2026-10-17');
    expect(localDay(instant, 'UTC')).toBe('2026-10-18');
  });

  it('a celula do CSV nunca vira formula e escapa o separador', () => {
    expect(csvCell('=SOMA(A1)')).toBe("'=SOMA(A1)");
    expect(csvCell('-10')).toBe("'-10");
    expect(csvCell('a;b')).toBe('"a;b"');
    expect(csvCell('diz "oi"')).toBe('"diz ""oi"""');
    expect(csvCell(35)).toBe('35');
  });

  it('o motivo do cancelamento: 15 a 255 letras, sem espaco sobrando', () => {
    expect(normalizeCancelReason('  Cliente   desistiu da compra  ')).toBe(
      'Cliente desistiu da compra',
    );
    expect(normalizeCancelReason('curto')).toBeNull();
    expect(normalizeCancelReason('x'.repeat(256))).toBeNull();
    expect(normalizeCancelReason(42)).toBeNull();
  });
});
