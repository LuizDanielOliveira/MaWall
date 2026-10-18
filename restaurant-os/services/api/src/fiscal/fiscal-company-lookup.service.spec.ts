import type { ConfigService } from '@nestjs/config';
import {
  FocusNfeError,
  type FiscalIssuerPort,
} from './emission/focus-nfe.port';
import { FiscalCompanyLookupService } from './fiscal-company-lookup.service';

function setup(token: unknown = 'test-master-token') {
  const lookupCnpj = jest
    .fn()
    .mockResolvedValue({ cnpj: '11222333000181', legalName: 'Empresa teste' });
  const service = new FiscalCompanyLookupService(
    { lookupCnpj } as unknown as FiscalIssuerPort,
    { get: () => token } as unknown as ConfigService,
  );
  return { service, lookupCnpj };
}

describe('consulta cadastral para ativacao fiscal', () => {
  it('aceita CNPJ formatado sem enviar dados da filial ao provedor', async () => {
    const { service, lookupCnpj } = setup();
    await expect(service.lookup('11.222.333/0001-81')).resolves.toMatchObject({
      cnpj: '11222333000181',
    });
    expect(lookupCnpj).toHaveBeenCalledWith(
      { token: 'test-master-token' },
      '11222333000181',
    );
  });
  it('recusa digitos invalidos antes da consulta', async () => {
    const { service, lookupCnpj } = setup();
    await expect(service.lookup('11111111111111')).rejects.toMatchObject({
      response: { code: 'FISCAL_COMPANY_LOOKUP_INVALID' },
    });
    expect(lookupCnpj).not.toHaveBeenCalled();
  });
  it('oferece cadastro manual quando integracao nao estiver configurada', async () => {
    const { service, lookupCnpj } = setup(null);
    await expect(service.lookup('11222333000181')).rejects.toMatchObject({
      response: { code: 'FISCAL_COMPANY_LOOKUP_UNAVAILABLE' },
    });
    expect(lookupCnpj).not.toHaveBeenCalled();
  });
  it.each([
    { error: new FocusNfeError('NOT_FOUND'), code: 'FISCAL_COMPANY_NOT_FOUND' },
    {
      error: new Error('body privado test-master-token'),
      code: 'FISCAL_COMPANY_LOOKUP_UNAVAILABLE',
    },
  ])(
    'traduz falha em $code sem vazar detalhes do provedor',
    async ({ error, code }) => {
      const { service, lookupCnpj } = setup();
      lookupCnpj.mockRejectedValue(error);
      const result = await service
        .lookup('11222333000181')
        .catch((caught: unknown) => caught);
      expect(result).toMatchObject({ response: { code } });
      expect(JSON.stringify(result)).not.toContain('test-master-token');
      expect(JSON.stringify(result)).not.toContain('body privado');
    },
  );
});
