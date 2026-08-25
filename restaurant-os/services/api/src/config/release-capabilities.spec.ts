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

/*
 * CANARIO DO PIX (25/08/2026) — UM valor, para a reversao ser barata.
 *
 * PUBLIC_PIX_ONLINE saiu de BETA_BLOCKED_CONDITIONAL_CAPABILITIES como canario
 * com criterio de reversao (o porque esta escrito em release-capabilities.ts).
 * Se a conciliacao D+1 nao vier ou nao bater, a entrada volta la — e AQUI so
 * este booleano e as duas linhas de arrayContaining mudam junto.
 *
 * "BARATA" É DENTRO DESTE ARQUIVO, E O NÚMERO INTEIRO É OUTRO. A reversao
 * completa toca OITO arquivos, e escrever so o pedaco local seria subestimar
 * um trabalho que alguem pode precisar fazer com pressa, de madrugada, com
 * relogio de 24h correndo:
 *   1. config/release-capabilities.ts        (a entrada volta)
 *   2. config/release-capabilities.spec.ts   (este arquivo)
 *   3. config/production-deploy-preflight.spec.ts
 *   4. public-store/public-store.controller.contract.spec.ts
 *   5. scripts/lib/release-candidate.mjs     (BETA_PROFILE e o mapa reversivel)
 *   6. scripts/tests/release-candidate.test.mjs
 *   7. docs/releases/rel-00-beta-candidate.json
 *   8. docs/releases/rel-01-rehearsal.template.json
 * O kill-switch RÁPIDO nao e nenhum desses: e `PUBLIC_PIX_ONLINE=false` na env
 * de producao, que por desenho NAO invalida a evidencia de release enquanto o
 * canario corre (ver BETA_PROFILE_CANARY_REVERSIBLE). Estes oito sao a
 * reversao DEFINITIVA, que vem depois e sem pressa.
 *
 * Nenhuma outra prova deste arquivo depende do estado do canario. Em especial,
 * o fail-closed com env vazia continua exigindo false: ausencia de configuracao
 * nunca liga dinheiro, com ou sem parede de catalogo.
 */
const PIX_CANARIO_LIGADO = true;

describe('release capabilities', () => {
  it('falha fechado para toda capacidade arriscada ausente', () => {
    expect(resolveReleaseCapabilities({})).toEqual({
      PUBLIC_STOREFRONT: false,
      PUBLIC_PICKUP: false,
      PUBLIC_DELIVERY: false,
      PUBLIC_PIX_ONLINE: false,
      PUBLIC_CARD_ONLINE: false,
      PUBLIC_VOUCHER_ON_DELIVERY: false,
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
      PUBLIC_CARD_ONLINE: 'true',
      PUBLIC_VOUCHER_ON_DELIVERY: 'true',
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
      // Canario: nao ha mais parede de catalogo sobre o Pix, entao o opt-in vale.
      PUBLIC_PIX_ONLINE: PIX_CANARIO_LIGADO,
      PUBLIC_CARD_ONLINE: false,
      PUBLIC_VOUCHER_ON_DELIVERY: false,
      AI_MODE: 'off',
      IMPERSONATION_ENABLED: false,
      SELF_SERVICE_ONBOARDING: false,
      // DL-01 certificado para o modulo admin: a env passa a valer.
      DELIVERY_ENABLED: true,
      IFOOD_ENABLED: false,
      INTEGRATION_WRITES_ENABLED: false,
      PUBLIC_ADDRESS_MAP: false,
    });
    expect(releaseCapabilityIssues(requested)).toEqual(
      expect.arrayContaining([
        { code: 'DL_01_NOT_CERTIFIED', name: 'PUBLIC_DELIVERY' },
        { code: 'BLK_CARD_001_NOT_APPROVED', name: 'PUBLIC_CARD_ONLINE' },
        {
          code: 'PUBLIC_LINK_NOT_REVALIDATED',
          name: 'PUBLIC_VOUCHER_ON_DELIVERY',
        },
        { code: 'INT_01_NOT_CERTIFIED', name: 'IFOOD_ENABLED' },
        {
          code: 'INT_01_NOT_CERTIFIED',
          name: 'INTEGRATION_WRITES_ENABLED',
        },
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
  });

  describe('stop-ships de dinheiro, enum N-1 e integracoes', () => {
    const ligado = {
      ...explicitOff,
      NODE_ENV: 'production',
      PUBLIC_STORE_ENABLED: 'true',
      PUBLIC_STOREFRONT: 'true',
      PUBLIC_PIX_ONLINE: 'true',
      PUBLIC_CARD_ONLINE: 'true',
      PUBLIC_VOUCHER_ON_DELIVERY: 'true',
      IFOOD_ENABLED: 'true',
      INTEGRATION_WRITES_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
    } as const;

    it('mantem os stop-ships desligados mesmo com opt-in e dependencias', () => {
      expect(resolveReleaseCapabilities(ligado)).toMatchObject({
        // Canario: o Pix passa a seguir o opt-in; o resto continua parede.
        PUBLIC_PIX_ONLINE: PIX_CANARIO_LIGADO,
        PUBLIC_CARD_ONLINE: false,
        PUBLIC_VOUCHER_ON_DELIVERY: false,
        IFOOD_ENABLED: false,
        INTEGRATION_WRITES_ENABLED: false,
      });
      expect(releaseCapabilityIssues(ligado)).toEqual(
        expect.arrayContaining([
          { code: 'BLK_CARD_001_NOT_APPROVED', name: 'PUBLIC_CARD_ONLINE' },
          {
            code: 'PUBLIC_LINK_NOT_REVALIDATED',
            name: 'PUBLIC_VOUCHER_ON_DELIVERY',
          },
          { code: 'INT_01_NOT_CERTIFIED', name: 'IFOOD_ENABLED' },
          {
            code: 'INT_01_NOT_CERTIFIED',
            name: 'INTEGRATION_WRITES_ENABLED',
          },
        ]),
      );
    });

    it('continua exercitavel fora de producao para testes de adapter', () => {
      expect(
        resolveReleaseCapabilities({ ...ligado, NODE_ENV: 'test' }),
      ).toMatchObject({
        PUBLIC_PIX_ONLINE: true,
        PUBLIC_CARD_ONLINE: true,
        PUBLIC_VOUCHER_ON_DELIVERY: true,
        IFOOD_ENABLED: true,
        INTEGRATION_WRITES_ENABLED: true,
      });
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
