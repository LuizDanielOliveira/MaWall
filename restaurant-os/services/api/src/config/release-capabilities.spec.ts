import {
  RELEASE_CAPABILITY_KEYS,
  releaseCapabilityIssues,
  resolveReleaseCapabilities,
} from './release-capabilities';

const explicitOff = Object.fromEntries(
  RELEASE_CAPABILITY_KEYS.map((key) => [
    key,
    key === 'AI_MODE' ? 'off' : 'false',
  ]),
);

describe('release capabilities', () => {
  it('falha fechado para toda capacidade arriscada ausente', () => {
    expect(resolveReleaseCapabilities({})).toEqual({
      PUBLIC_STOREFRONT: false,
      PUBLIC_PICKUP: false,
      PUBLIC_DELIVERY: false,
      PUBLIC_PIX_ONLINE: false,
      PUBLIC_CARD_ONLINE: false,
      AI_MODE: 'off',
      IFOOD_ENABLED: false,
      INTEGRATION_WRITES_ENABLED: false,
      IMPERSONATION_ENABLED: false,
      SELF_SERVICE_ONBOARDING: false,
      DELIVERY_ENABLED: false,
      PUBLIC_COUPON: false,
      PUBLIC_ADDRESS_MAP: false,
    });
  });

  it('preserva o nome N-1 do storefront sem aceitar candidato implicito', () => {
    expect(
      resolveReleaseCapabilities({ PUBLIC_STORE_ENABLED: 'true' }),
    ).toMatchObject({ PUBLIC_STOREFRONT: true, PUBLIC_PICKUP: true });
    expect(
      releaseCapabilityIssues({ PUBLIC_STORE_ENABLED: 'true' }),
    ).toHaveLength(RELEASE_CAPABILITY_KEYS.length);
  });

  it('nao transforma valor canonico invalido em fallback legado ligado', () => {
    const values = {
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_STOREFRONT: 'INVALID',
      PUBLIC_PICKUP: 'INVALID',
    };

    expect(resolveReleaseCapabilities(values)).toMatchObject({
      PUBLIC_STOREFRONT: false,
      PUBLIC_PICKUP: false,
    });
    expect(releaseCapabilityIssues(values)).toEqual(
      expect.arrayContaining([
        { code: 'RELEASE_CAPABILITY_INVALID', name: 'PUBLIC_STOREFRONT' },
        { code: 'RELEASE_CAPABILITY_INVALID', name: 'PUBLIC_PICKUP' },
      ]),
    );
  });

  it('aceita o perfil explicitamente fechado', () => {
    expect(releaseCapabilityIssues(explicitOff)).toEqual([]);
  });

  it('reprova combinacoes que a UI nao pode tornar seguras', () => {
    expect(
      releaseCapabilityIssues({
        ...explicitOff,
        PUBLIC_DELIVERY: 'true',
        PUBLIC_ADDRESS_MAP: 'true',
        IFOOD_ENABLED: 'true',
        AI_MODE: 'shadow',
      }),
    ).toEqual(
      expect.arrayContaining([
        {
          code: 'PUBLIC_DELIVERY_DEPENDENCY_REQUIRED',
          name: 'PUBLIC_DELIVERY',
        },
        { code: 'INTEGRATION_WRITES_REQUIRED', name: 'IFOOD_ENABLED' },
        { code: 'AI_PROVIDER_REQUIRED', name: 'AI_MODE' },
      ]),
    );
  });

  it('resolve dependencias contraditorias como off mesmo fora do preflight', () => {
    expect(
      resolveReleaseCapabilities({
        ...explicitOff,
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_PICKUP: 'true',
        PUBLIC_DELIVERY: 'true',
        PUBLIC_PIX_ONLINE: 'true',
        PUBLIC_COUPON: 'true',
        PUBLIC_ADDRESS_MAP: 'true',
        IFOOD_ENABLED: 'true',
        INTEGRATION_WRITES_ENABLED: 'true',
        SELF_SERVICE_ONBOARDING: 'true',
        AI_MODE: 'shadow',
      }),
    ).toMatchObject({
      PUBLIC_STOREFRONT: false,
      PUBLIC_PICKUP: false,
      PUBLIC_DELIVERY: false,
      PUBLIC_PIX_ONLINE: false,
      PUBLIC_COUPON: false,
      PUBLIC_ADDRESS_MAP: false,
      IFOOD_ENABLED: false,
      INTEGRATION_WRITES_ENABLED: false,
      SELF_SERVICE_ONBOARDING: false,
      AI_MODE: 'off',
    });
  });

  it('congela os pacotes condicionais ainda nao certificados no beta de producao', () => {
    const requested = {
      ...explicitOff,
      NODE_ENV: 'production',
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_STOREFRONT: 'true',
      PUBLIC_PICKUP: 'true',
      PUBLIC_DELIVERY: 'true',
      PUBLIC_PIX_ONLINE: 'true',
      AI_MODE: 'autonomous',
      AI_PROVIDER: 'openai',
      IFOOD_ENABLED: 'true',
      INTEGRATION_WRITES_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
      IMPERSONATION_ENABLED: 'true',
      SELF_SERVICE_ONBOARDING: 'true',
      SELF_SIGNUP_ENABLED: 'true',
      DELIVERY_ENABLED: 'true',
    } as const;

    expect(resolveReleaseCapabilities(requested)).toMatchObject({
      PUBLIC_STOREFRONT: true,
      PUBLIC_PICKUP: true,
      PUBLIC_DELIVERY: false,
      // Liberado em 18/08/2026 por decisao do dono, com risco aceito por
      // escrito (docs/releases/px-online-decisao-do-dono-2026-08-18.md).
      PUBLIC_PIX_ONLINE: true,
      AI_MODE: 'off',
      IMPERSONATION_ENABLED: false,
      SELF_SERVICE_ONBOARDING: false,
      // DL-01 certificado para o modulo admin: a env passa a valer.
      DELIVERY_ENABLED: true,
      // INT-01 liberado por DECISAO DO DONO em 16/08/2026, sem certificacao
      // (docs/releases/int01-owner-release-2026-08-16.md): a env passa a valer.
      IFOOD_ENABLED: true,
      INTEGRATION_WRITES_ENABLED: true,
      PUBLIC_ADDRESS_MAP: false,
    });
    expect(releaseCapabilityIssues(requested)).toEqual(
      expect.arrayContaining([
        { code: 'DL_01_NOT_CERTIFIED', name: 'PUBLIC_DELIVERY' },
        // PUBLIC_PIX_ONLINE saiu desta lista em 18/08/2026 por decisao do dono,
        // com risco aceito por escrito. Ver
        // docs/releases/px-online-decisao-do-dono-2026-08-18.md.
        { code: 'AI_01_AI_02_NOT_CERTIFIED', name: 'AI_MODE' },
        { code: 'SUP_01_NOT_CERTIFIED', name: 'IMPERSONATION_ENABLED' },
        {
          code: 'SELF_SERVICE_ONBOARDING_NOT_CERTIFIED',
          name: 'SELF_SERVICE_ONBOARDING',
        },
      ]),
    );
    expect(releaseCapabilityIssues(requested)).not.toEqual(
      expect.arrayContaining([
        { code: 'DL_01_NOT_CERTIFIED', name: 'DELIVERY_ENABLED' },
      ]),
    );
    for (const name of ['IFOOD_ENABLED', 'INTEGRATION_WRITES_ENABLED']) {
      expect(releaseCapabilityIssues(requested)).not.toEqual(
        expect.arrayContaining([{ code: 'INT_01_NOT_CERTIFIED', name }]),
      );
    }
  });

  /**
   * INT-01 LIBERADO POR DECISAO DO DONO EM 16/08/2026, SEM CERTIFICACAO.
   *
   * O que muda: a parede de compilacao que zerava as duas capacidades em
   * producao saiu. O que NAO muda: elas continuam falhando fechadas por
   * ausencia, por valor invalido e pela dependencia real
   * (`INTEGRATION_SYNC_ENABLED`) — quem nao pedir explicitamente continua
   * com o iFood desligado.
   */
  describe('INT-01 liberado por decisao do dono, sem certificacao', () => {
    const ligado = {
      ...explicitOff,
      NODE_ENV: 'production',
      IFOOD_ENABLED: 'true',
      INTEGRATION_WRITES_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
    } as const;

    it('com a env ligada, producao resolve as duas LIGADAS e sem contradicao', () => {
      expect(resolveReleaseCapabilities(ligado)).toMatchObject({
        IFOOD_ENABLED: true,
        INTEGRATION_WRITES_ENABLED: true,
      });
      expect(releaseCapabilityIssues(ligado)).toEqual([]);
    });

    it.each([
      ['desligada', 'false'],
      ['invalida', 'INVALID'],
      ['vazia', ''],
    ])(
      'com a env %s, producao resolve as duas DESLIGADAS (fail-closed preservado)',
      (_rotulo, valor) => {
        expect(
          resolveReleaseCapabilities({
            ...ligado,
            IFOOD_ENABLED: valor,
            INTEGRATION_WRITES_ENABLED: valor,
          }),
        ).toMatchObject({
          IFOOD_ENABLED: false,
          INTEGRATION_WRITES_ENABLED: false,
        });
      },
    );

    it('com a env ausente, producao resolve as duas DESLIGADAS', () => {
      const ausente: Record<string, unknown> = { ...ligado };
      delete ausente.IFOOD_ENABLED;
      delete ausente.INTEGRATION_WRITES_ENABLED;

      expect(resolveReleaseCapabilities(ausente)).toMatchObject({
        IFOOD_ENABLED: false,
        INTEGRATION_WRITES_ENABLED: false,
      });
    });

    it('a dependencia real continua de pe: sem INTEGRATION_SYNC_ENABLED nada liga', () => {
      const semSync: Record<string, unknown> = { ...ligado };
      delete semSync.INTEGRATION_SYNC_ENABLED;

      expect(resolveReleaseCapabilities(semSync)).toMatchObject({
        IFOOD_ENABLED: false,
        INTEGRATION_WRITES_ENABLED: false,
      });
      expect(releaseCapabilityIssues(semSync)).toEqual(
        expect.arrayContaining([
          {
            code: 'INTEGRATION_SYNC_GATE_REQUIRED',
            name: 'INTEGRATION_WRITES_ENABLED',
          },
        ]),
      );
    });

    it('as outras QUATRO paredes continuam bloqueadas em producao', () => {
      const pedido = {
        ...explicitOff,
        NODE_ENV: 'production',
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_DELIVERY: 'true',
        PUBLIC_PIX_ONLINE: 'true',
        PUBLIC_CARD_ONLINE: 'true',
        DELIVERY_ENABLED: 'true',
        IMPERSONATION_ENABLED: 'true',
        SELF_SERVICE_ONBOARDING: 'true',
        SELF_SIGNUP_ENABLED: 'true',
      } as const;

      expect(resolveReleaseCapabilities(pedido)).toMatchObject({
        PUBLIC_DELIVERY: false,
        PUBLIC_PIX_ONLINE: true,
        // A parede do cartao nao e falta de certificacao e sim falta de
        // contrato: BLK-CARD-001 (provider, KYC, 3DS, antifraude, escopo PCI)
        // e decisao humana pendente. Ligar a env nao muda nada em producao.
        PUBLIC_CARD_ONLINE: false,
        IMPERSONATION_ENABLED: false,
        SELF_SERVICE_ONBOARDING: false,
      });
      expect(releaseCapabilityIssues(pedido)).toEqual(
        expect.arrayContaining([
          { code: 'DL_01_NOT_CERTIFIED', name: 'PUBLIC_DELIVERY' },
          { code: 'BLK_CARD_001_NOT_APPROVED', name: 'PUBLIC_CARD_ONLINE' },
          { code: 'SUP_01_NOT_CERTIFIED', name: 'IMPERSONATION_ENABLED' },
          {
            code: 'SELF_SERVICE_ONBOARDING_NOT_CERTIFIED',
            name: 'SELF_SERVICE_ONBOARDING',
          },
        ]),
      );
    });
  });

  it('producao aceita entregas admin e IA read-only sobre o adapter deterministico', () => {
    const values = {
      ...explicitOff,
      NODE_ENV: 'production',
      DELIVERY_ENABLED: 'true',
      AI_MODE: 'read-only',
      AI_PROVIDER: 'deterministic',
    } as const;

    expect(resolveReleaseCapabilities(values)).toMatchObject({
      DELIVERY_ENABLED: true,
      AI_MODE: 'read-only',
      // O link publico de entrega NAO abre junto com o modulo admin.
      PUBLIC_DELIVERY: false,
    });
    expect(releaseCapabilityIssues(values)).toEqual([]);
  });

  it('read-only funciona sem AI_PROVIDER declarado (default deterministico)', () => {
    expect(
      resolveReleaseCapabilities({ ...explicitOff, AI_MODE: 'read-only' }),
    ).toMatchObject({ AI_MODE: 'read-only' });
    expect(
      releaseCapabilityIssues({ ...explicitOff, AI_MODE: 'read-only' }),
    ).toEqual([]);
  });

  it('read-only com provider de rede resolve off em producao (parede da credencial)', () => {
    expect(
      resolveReleaseCapabilities({
        ...explicitOff,
        NODE_ENV: 'production',
        AI_MODE: 'read-only',
        AI_PROVIDER: 'openai',
      }),
    ).toMatchObject({ AI_MODE: 'off' });
  });

  it('shadow e autonomous continuam congelados em producao mesmo com provider real', () => {
    for (const mode of ['shadow', 'autonomous'] as const) {
      const values = {
        ...explicitOff,
        NODE_ENV: 'production',
        AI_MODE: mode,
        AI_PROVIDER: 'openai',
      };
      expect(resolveReleaseCapabilities(values)).toMatchObject({
        AI_MODE: 'off',
      });
      expect(releaseCapabilityIssues(values)).toEqual(
        expect.arrayContaining([
          { code: 'AI_01_AI_02_NOT_CERTIFIED', name: 'AI_MODE' },
        ]),
      );
    }
  });
});
