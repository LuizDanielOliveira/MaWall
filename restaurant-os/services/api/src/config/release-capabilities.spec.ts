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
        AI_MODE: 'read-only',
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
        AI_MODE: 'read-only',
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
});
