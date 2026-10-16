import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { readFiscalCodes, FISCAL_CODE_FIELDS } from '../fiscal-codes';
import { readProfilePatch } from '../fiscal-profile-rules';
import { FiscalProductCodesDto } from './fiscal-codes.dto';
import { UpdateFiscalProfileDto } from './fiscal-profile.dto';

/** O pipe global da API (`api.bootstrap.ts`), com a mesma configuracao. */
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

function body<T>(metatype: new () => T, value: Record<string, unknown>) {
  return pipe.transform(value, { type: 'body', metatype }) as Promise<
    Record<string, unknown>
  >;
}

/**
 * O VALIDADOR DO DTO NAO RECUSA ANTES DO SERVICO: o tipo, o tamanho e o
 * formato errados chegam ao leitor do cadastro fiscal, que responde com o
 * motivo que a tela traduz. Antes, `@MaxLength`, `@IsInt` e `@IsIn` devolviam
 * o array cru do class-validator, sem codigo FISCAL_*.
 */
describe('os DTOs do cadastro fiscal', () => {
  it('o codigo grande demais ou do tipo errado chega ao leitor e volta com motivo', async () => {
    const dto = await body(FiscalProductCodesDto, {
      ncm: '2202.10.00.0000.00000',
      cfop: 5102,
      origin: 'nove',
      gtin: '7'.repeat(30),
    });
    const read = readFiscalCodes(dto, [...FISCAL_CODE_FIELDS, 'gtin']);
    expect(read.errors).toEqual([
      { field: 'ncm', reason: 'NCM_FORMAT' },
      { field: 'cfop', reason: 'NOT_TEXT' },
      { field: 'origin', reason: 'ORIGIN_RANGE' },
      { field: 'gtin', reason: 'GTIN_FORMAT' },
    ]);
  });

  it('o perfil com tipo ou valor fora da lista chega ao leitor e volta com motivo', async () => {
    const dto = await body(UpdateFiscalProfileDto, {
      taxRegime: 1.5,
      nfceSeries: '1',
      sefazEnvironment: 'TESTE',
      serviceFeeMode: 'QUALQUER',
      nonProductLineCodes: [],
    });
    expect(readProfilePatch(dto).errors).toEqual([
      { field: 'taxRegime', reason: 'TAX_REGIME_RANGE' },
      { field: 'nfceSeries', reason: 'NFCE_SERIES_RANGE' },
      { field: 'sefazEnvironment', reason: 'SEFAZ_ENVIRONMENT_UNKNOWN' },
      { field: 'serviceFeeMode', reason: 'LINE_MODE_UNKNOWN' },
      { field: 'nonProductLineCodes', reason: 'LINE_CODES_INVALID' },
    ]);
  });

  it('o campo desconhecido continua recusado pelo pipe', async () => {
    await expect(
      body(FiscalProductCodesDto, { ncm: '22021000', preco: 10 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      body(UpdateFiscalProfileDto, { cnpj: '11222333000181', ligado: true }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
