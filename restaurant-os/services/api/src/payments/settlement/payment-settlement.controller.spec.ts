import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { REQUIRED_PERMISSIONS_KEY } from '../../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { StepUpGuard } from '../../auth/guards/step-up.guard';
import { REQUIRE_IDEMPOTENCY } from '../../domain-events/require-idempotency.decorator';
import { handlerOf } from '../../testing/controller-metadata';
import {
  ImportMercadoPagoSettlementDto,
  SettlementDaysQueryDto,
} from '../dto/import-mercadopago-settlement.dto';
import { PaymentSettlementController } from './payment-settlement.controller';

/**
 * A AUTORIDADE DE CADA ROTA, lida do metadado — a mesma pergunta que o
 * inventario global faz, feita de perto: quem escreve passa por segundo fator
 * e recibo; quem le nao passa por nenhum dos dois.
 */
describe('PaymentSettlementController: autoridade por rota', () => {
  const proto = PaymentSettlementController.prototype;
  const permissionsOf = (handler: keyof typeof proto) =>
    Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handlerOf(proto, handler)) as
      string[] | undefined;
  const guardsOf = (handler: keyof typeof proto) =>
    (Reflect.getMetadata(GUARDS_METADATA, handlerOf(proto, handler)) ??
      []) as unknown[];
  const pathOf = (handler: keyof typeof proto) =>
    Reflect.getMetadata(PATH_METADATA, handlerOf(proto, handler)) as string;

  it('a classe exige sessao e permissao', () => {
    expect(
      Reflect.getMetadata(PATH_METADATA, PaymentSettlementController),
    ).toBe('payments/settlements');
    expect(
      Reflect.getMetadata(GUARDS_METADATA, PaymentSettlementController),
    ).toEqual([JwtAuthGuard, PermissionGuard]);
  });

  it('o import exige settings.manage, StepUpGuard, recibo http e tem teto de 5 por minuto', () => {
    expect(pathOf('importReport')).toBe('mercadopago/imports');
    expect(permissionsOf('importReport')).toEqual(['settings.manage']);
    expect(guardsOf('importReport')).toEqual([StepUpGuard]);
    expect(
      Reflect.getMetadata(
        REQUIRE_IDEMPOTENCY,
        handlerOf(proto, 'importReport'),
      ),
    ).toMatchObject({
      scope: 'payment.settlement.import',
      execution: 'http',
      receiptVersion: 1,
    });
    // Chaves do `@nestjs/throttler` (`THROTTLER:LIMIT` + nome do balde), como
    // em `rum.controller.spec.ts`: a lib nao as reexporta na raiz.
    expect(
      Reflect.getMetadata(
        'THROTTLER:LIMITdefault',
        handlerOf(proto, 'importReport'),
      ),
    ).toBe(5);
    expect(
      Reflect.getMetadata(
        'THROTTLER:TTLdefault',
        handlerOf(proto, 'importReport'),
      ),
    ).toBe(60_000);
  });

  it('as leituras exigem settings.view e NAO passam por StepUpGuard nem por recibo', () => {
    for (const handler of ['listImports', 'getImport', 'listDays'] as const) {
      expect(permissionsOf(handler)).toEqual(['settings.view']);
      expect(guardsOf(handler)).toEqual([]);
      expect(
        Reflect.getMetadata(REQUIRE_IDEMPOTENCY, handlerOf(proto, handler)),
      ).toBeUndefined();
    }
    expect(pathOf('listImports')).toBe('mercadopago/imports');
    expect(pathOf('getImport')).toBe('mercadopago/imports/:id');
    expect(pathOf('listDays')).toBe('mercadopago/days');
  });
});

describe('ImportMercadoPagoSettlementDto', () => {
  const validate = (input: Record<string, unknown>) =>
    validateSync(plainToInstance(ImportMercadoPagoSettlementDto, input)).map(
      (error) => error.property,
    );
  const csvText = 'DATE;SOURCE_ID;DESCRIPTION;GROSS_AMOUNT\n;;;0.32\n';

  it('aceita o corpo completo', () => {
    expect(
      validate({
        csvText,
        reason: 'fechamento de setembro',
        fileName: 'released-money (setembro).csv',
        expectedSha256: 'a'.repeat(64),
      }),
    ).toEqual([]);
  });

  it('recusa motivo curto, csv vazio, nome que nao e .csv e hash fora do formato', () => {
    expect(validate({ csvText, reason: 'curto' })).toEqual(['reason']);
    expect(validate({ csvText: '', reason: 'fechamento de setembro' })).toEqual(
      ['csvText'],
    );
    expect(
      validate({
        csvText,
        reason: 'fechamento de setembro',
        fileName: 'x.xlsx',
      }),
    ).toEqual(['fileName']);
    expect(
      validate({
        csvText,
        reason: 'fechamento de setembro',
        expectedSha256: 'ZZ',
      }),
    ).toEqual(['expectedSha256']);
  });

  it('a janela por dia exige YYYY-MM-DD nos dois lados', () => {
    const errors = (input: Record<string, unknown>) =>
      validateSync(plainToInstance(SettlementDaysQueryDto, input)).map(
        (error) => error.property,
      );
    expect(errors({ from: '2026-09-01', to: '2026-09-30' })).toEqual([]);
    expect(errors({ from: '01/09/2026', to: '2026-09-30' })).toEqual(['from']);
    expect(errors({ from: '2026-09-01' })).toEqual(['to']);
  });
});
