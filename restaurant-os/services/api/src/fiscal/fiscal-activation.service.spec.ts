import type { JwtPayload } from '../auth/auth.types';
import { EnvFiscalIssuerCredentials } from './emission/fiscal-issuer-credentials';
import {
  FocusCompanyTokens,
  FocusNfeError,
  type FiscalIssuerPort,
  type FocusCompanySnapshot,
} from './emission/focus-nfe.port';
import { FiscalActivationService } from './fiscal-activation.service';

const USER = {
  sub: 'dono-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as JwtPayload;

const CERTIFICADO = Buffer.from('pfx-de-teste').toString('base64');

const PERFIL = {
  id: 'perfil-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  cnpj: '11222333000181',
  stateRegistration: '110042490114',
  taxRegime: 1,
  legalName: 'Restaurante Teste LTDA',
  tradeName: 'Restaurante Teste',
  addressStreet: 'Avenida Paulista',
  addressNumber: '1000',
  addressComplement: null,
  addressDistrict: 'Bela Vista',
  addressPostalCode: '01310100',
  cityIbgeCode: '3550308',
  cityName: 'Sao Paulo',
  state: 'SP',
  nfceSeries: 1,
  sefazEnvironment: 'HOMOLOGACAO',
  issuerProvider: 'FOCUS_NFE',
  issuerCompanyRef: null as string | null,
  certificateValidUntil: null as Date | null,
  certificateFingerprint: null as string | null,
  issuanceEnabledAt: null as Date | null,
  updatedAt: new Date('2026-10-17T10:00:00Z'),
};

function empresa(
  overrides: Partial<FocusCompanySnapshot> = {},
): FocusCompanySnapshot {
  return {
    id: '424242',
    dryRun: false,
    cnpj: PERFIL.cnpj,
    certificateValidFrom: '2026-01-01T00:00:00.000Z',
    certificateValidUntil: '2027-01-01T00:00:00.000Z',
    certificateCnpj: PERFIL.cnpj,
    tokens: new FocusCompanyTokens('token-producao-x', 'token-homolog-x'),
    ...overrides,
  };
}

function montar(
  options: {
    perfil?: typeof PERFIL | null;
    env?: Record<string, string>;
    issuer?: Partial<FiscalIssuerPort>;
    updated?: number;
  } = {},
) {
  const env = options.env ?? { FOCUS_NFE_MAIN_TOKEN: 'tokenprincipal0001' };
  const updateMany = jest
    .fn()
    .mockResolvedValue({ count: options.updated ?? 1 });
  const tx = { branchFiscalProfile: { updateMany } };
  const prisma = {
    branchFiscalProfile: {
      findUnique: jest
        .fn()
        .mockResolvedValue(
          options.perfil === undefined ? { ...PERFIL } : options.perfil,
        ),
    },
    $transaction: jest.fn((callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const audit = { createWithin: jest.fn().mockResolvedValue(undefined) };
  const issuer: { createCompany: jest.Mock; updateCompany: jest.Mock } = {
    createCompany: jest.fn().mockResolvedValue(empresa()),
    updateCompany: jest.fn().mockResolvedValue(empresa()),
    ...(options.issuer as Partial<{
      createCompany: jest.Mock;
      updateCompany: jest.Mock;
    }>),
  };
  const readiness = { readiness: jest.fn() };
  const service = new FiscalActivationService(
    prisma as never,
    audit as never,
    readiness as never,
    issuer as unknown as FiscalIssuerPort,
    new EnvFiscalIssuerCredentials((key) => env[key]),
    { get: (key: string) => env[key] } as never,
  );
  return { service, prisma, updateMany, audit, issuer, readiness };
}

const entrada = {
  certificateBase64: CERTIFICADO,
  certificatePassword: 'senha-do-a1',
  cscHomologation: { id: '000001', code: 'ABCDEF1234567890ABCD' },
};

describe('ligar a nota fiscal (F6)', () => {
  it('cadastra a filial na Focus com o token principal e grava so o id, a validade e a impressao digital', async () => {
    const { service, issuer, updateMany, audit } = montar();

    const result = await service.registerCompany(USER, entrada);

    expect(issuer.createCompany).toHaveBeenCalledTimes(1);
    const [master, body, opts] = issuer.createCompany.mock.calls[0] as [
      unknown,
      unknown,
      unknown,
    ];
    expect(master).toEqual({ token: 'tokenprincipal0001' });
    expect(opts).toEqual({ dryRun: false });
    expect(body).toMatchObject({
      cnpj: PERFIL.cnpj,
      habilita_nfce: true,
      arquivo_certificado_base64: CERTIFICADO,
      senha_certificado: 'senha-do-a1',
      csc_nfce_homologacao: 'ABCDEF1234567890ABCD',
      id_token_nfce_homologacao: 1,
    });
    // CAS sobre o id anterior (nulo), sem certificado, senha nem token.
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        issuerCompanyRef: null,
      },
      data: {
        issuerCompanyRef: '424242',
        certificateFingerprint: expect.stringMatching(
          /^[0-9a-f]{64}$/,
        ) as unknown,
        certificateValidUntil: new Date('2027-01-01T00:00:00.000Z'),
      },
    });
    expect(JSON.stringify(updateMany.mock.calls)).not.toContain('senha');
    expect(audit.createWithin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ action: 'settings.fiscal.company.registered' }),
    );
    // A resposta da o NOME das variaveis, nunca o token da empresa.
    expect(result).toEqual({
      dryRun: false,
      companyRef: '424242',
      certificateValidUntil: '2027-01-01T00:00:00.000Z',
      certificateCnpjMismatch: false,
      tokenVariables: [
        {
          environment: 'HOMOLOGACAO',
          name: 'FOCUS_NFE_TOKEN_HOMOLOGACAO_424242',
          configured: false,
        },
        {
          environment: 'PRODUCAO',
          name: 'FOCUS_NFE_TOKEN_PRODUCAO_424242',
          configured: false,
        },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('token-homolog-x');
  });

  it('a simulacao valida na Focus e nao grava nada', async () => {
    const { service, issuer, updateMany } = montar({
      issuer: {
        createCompany: jest
          .fn()
          .mockResolvedValue(empresa({ id: null, dryRun: true })),
      },
    });

    const result = await service.registerCompany(USER, {
      ...entrada,
      dryRun: true,
    });

    const [, , opts] = issuer.createCompany.mock.calls[0] as unknown[];
    expect(opts).toEqual({ dryRun: true });
    expect(updateMany).not.toHaveBeenCalled();
    expect(result).toMatchObject({ dryRun: true, companyRef: null });
  });

  it('com id gravado, repetir atualiza a MESMA empresa (PUT), nunca cria outra', async () => {
    const { service, issuer, updateMany } = montar({
      perfil: { ...PERFIL, issuerCompanyRef: '424242' },
    });

    await service.registerCompany(USER, entrada);

    expect(issuer.createCompany).not.toHaveBeenCalled();
    expect(issuer.updateCompany).toHaveBeenCalledWith(
      { token: 'tokenprincipal0001' },
      '424242',
      expect.any(Object),
      { dryRun: false },
    );
    const [cas] = updateMany.mock.calls[0] as [
      { where: { issuerCompanyRef: string | null } },
    ];
    expect(cas.where.issuerCompanyRef).toBe('424242');
  });

  it('acusa certificado de outra raiz CNPJ e revoga validade/liberacao anterior', async () => {
    const { service, updateMany } = montar({
      issuer: {
        createCompany: jest
          .fn()
          .mockResolvedValue(empresa({ certificateCnpj: '99888777000166' })),
      },
    });
    await expect(service.registerCompany(USER, entrada)).resolves.toMatchObject(
      { certificateCnpjMismatch: true },
    );
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          certificateValidUntil: null,
          issuanceEnabledAt: null,
        }) as unknown,
      }),
    );
  });

  it('aceita certificado da matriz para filial da mesma raiz CNPJ', async () => {
    const { service, updateMany } = montar({
      issuer: {
        createCompany: jest
          .fn()
          .mockResolvedValue(empresa({ certificateCnpj: '11222333000262' })),
      },
    });
    await expect(service.registerCompany(USER, entrada)).resolves.toMatchObject(
      {
        certificateCnpjMismatch: false,
      },
    );
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          certificateValidUntil: new Date('2027-01-01T00:00:00.000Z'),
        }) as unknown,
      }),
    );
  });

  it('diz que a variavel ja esta configurada quando o token da empresa existe', async () => {
    const { service } = montar({
      env: {
        FOCUS_NFE_MAIN_TOKEN: 'tokenprincipal0001',
        FOCUS_NFE_TOKEN_HOMOLOGACAO_424242: 'tokendeteste0000emissao',
      },
    });
    const result = await service.registerCompany(USER, entrada);
    expect(result.tokenVariables[0]).toEqual({
      environment: 'HOMOLOGACAO',
      name: 'FOCUS_NFE_TOKEN_HOMOLOGACAO_424242',
      configured: true,
    });
  });

  it('recusa sem a conta do MaWall na Focus, sem perfil, ou com certificado vazio, antes de chamar a Focus', async () => {
    const semConta = montar({ env: {} });
    await expect(
      semConta.service.registerCompany(USER, entrada),
    ).rejects.toMatchObject({
      response: { code: 'FISCAL_PROVIDER_ACCOUNT_MISSING' },
    });

    const semPerfil = montar({ perfil: null });
    await expect(
      semPerfil.service.registerCompany(USER, entrada),
    ).rejects.toMatchObject({ response: { fields: ['profile'] } });

    const vazio = montar();
    await expect(
      vazio.service.registerCompany(USER, {
        ...entrada,
        certificateBase64: '',
      }),
    ).rejects.toMatchObject({ response: { fields: ['certificate'] } });
    for (const kit of [semConta, semPerfil, vazio]) {
      expect(kit.issuer.createCompany).not.toHaveBeenCalled();
    }
  });

  it('o CSC fora da forma volta com o campo exato', async () => {
    const { service, issuer } = montar();
    await expect(
      service.registerCompany(USER, {
        ...entrada,
        cscHomologation: { id: 'abc', code: 'curto' },
      }),
    ).rejects.toMatchObject({
      response: {
        code: 'FISCAL_COMPANY_INVALID',
        fields: ['csc.homologation'],
      },
    });
    expect(issuer.createCompany).not.toHaveBeenCalled();
  });

  it.each([
    ['CERTIFICATE_REJECTED', 'FISCAL_CERTIFICATE_REJECTED'],
    ['VALIDATION', 'FISCAL_COMPANY_INVALID'],
    ['UNAUTHORIZED', 'FISCAL_PROVIDER_ACCOUNT_REJECTED'],
    ['FORBIDDEN', 'FISCAL_PROVIDER_ACCOUNT_REJECTED'],
    ['TRANSIENT', 'FISCAL_PROVIDER_UNAVAILABLE'],
  ] as const)(
    'a recusa %s da Focus vira %s, sem gravar nada',
    async (kind, code) => {
      const { service, updateMany } = montar({
        issuer: {
          createCompany: jest
            .fn()
            .mockRejectedValue(
              new FocusNfeError(kind, { fields: ['senha_certificado'] }),
            ),
        },
      });
      await expect(
        service.registerCompany(USER, entrada),
      ).rejects.toMatchObject({ response: { code } });
      expect(updateMany).not.toHaveBeenCalled();
    },
  );

  it('outra mudanca no id entre o envio e a gravacao reprova com conflito', async () => {
    const { service } = montar({ updated: 0 });
    await expect(service.registerCompany(USER, entrada)).rejects.toMatchObject({
      response: { code: 'FISCAL_COMPANY_CHANGED' },
    });
  });

  it('ligar so com a prontidao sem pendencia; com pendencia, devolve a lista', async () => {
    const pronto = montar();
    pronto.readiness.readiness
      .mockResolvedValueOnce({ state: 'READY_TO_ENABLE', blockers: [] })
      .mockResolvedValueOnce({ state: 'ENABLED', blockers: [] });
    const now = new Date('2026-10-17T12:00:00Z');
    await expect(pronto.service.enable(USER, now)).resolves.toMatchObject({
      state: 'ENABLED',
    });
    expect(pronto.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        issuanceEnabledAt: null,
        updatedAt: PERFIL.updatedAt,
        cnpj: PERFIL.cnpj,
        sefazEnvironment: PERFIL.sefazEnvironment,
        taxRegime: PERFIL.taxRegime,
        issuerCompanyRef: PERFIL.issuerCompanyRef,
        certificateFingerprint: PERFIL.certificateFingerprint,
        certificateValidUntil: PERFIL.certificateValidUntil,
      },
      data: { issuanceEnabledAt: now },
    });

    const pendente = montar();
    const blockers = [{ code: 'PROVIDER_TOKEN_MISSING', owner: 'MAWALL' }];
    pendente.readiness.readiness.mockResolvedValue({
      state: 'NOT_ENABLED',
      blockers,
    });
    await expect(pendente.service.enable(USER)).rejects.toMatchObject({
      response: { code: 'FISCAL_NOT_READY', blockers },
    });
    expect(pendente.updateMany).not.toHaveBeenCalled();
  });

  it('recusa ativacao quando o perfil muda durante a prontidao, sem auditar sucesso', async () => {
    const current = { ...PERFIL };
    const subject = montar({ perfil: current });
    subject.readiness.readiness.mockImplementation(() => {
      // Another request switches to production while readiness is in flight.
      subject.updateMany.mockImplementation(
        ({ where }: { where: Record<string, unknown> }) =>
          Promise.resolve({
            count: where.sefazEnvironment === 'PRODUCAO' ? 1 : 0,
          }),
      );
      return Promise.resolve({ state: 'READY_TO_ENABLE', blockers: [] });
    });
    await expect(subject.service.enable(USER)).rejects.toMatchObject({
      response: { code: 'FISCAL_NOT_READY' },
    });
    expect(subject.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          updatedAt: PERFIL.updatedAt,
          sefazEnvironment: 'HOMOLOGACAO',
          cnpj: PERFIL.cnpj,
        }) as unknown,
      }),
    );
    expect(subject.audit.createWithin).not.toHaveBeenCalled();
  });
});
