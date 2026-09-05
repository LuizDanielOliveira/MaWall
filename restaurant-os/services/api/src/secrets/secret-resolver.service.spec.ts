import { ConfigService } from '@nestjs/config';
import { SecretResolverService } from './secret-resolver.service';

describe('SecretResolverService', () => {
  const current = '11'.repeat(32);
  const previous = '22'.repeat(32);
  const legacyPlaintext = 'vault-legacy-compatibility-payment-credential';
  const legacyScope = {
    tenantId: 'tenant-legacy',
    branchId: 'branch-legacy',
    provider: 'mercado-pago',
  };
  // Cifras sinteticas geradas antes do hardening, usando somente as chaves
  // fixas de teste acima e createCipheriv sem a opcao authTagLength.
  // Fixtures fixas detectam mudancas involuntarias de formato, AAD ou tag.
  const legacyReferences = [
    {
      label: 'sealed v1 (chave anterior)',
      ref: 'sealed:v1:AQEBAQEBAQEBAQEBAXXx_222oKM-0xf5jj2zD65dru87mo39sMjO-DCqIVHvArXqvxh6jp1tmNAjVh0xPDMOZZGf0CQZqUaTkQ',
      scope: undefined,
    },
    {
      label: 'scoped v1 (chave anterior)',
      ref: 'scoped:v1:f8xb1y0Ls5D00qzPfP7U3r:AwMDAwMDAwMDAwMDRxyc2U4BPa-62tftklmrTy2Awb7XNMPKOS__Y3nI2PVIV9aMhNtUraAS-bdM7r2k46MG5Nt5DHfRghmcKg',
      scope: legacyScope,
    },
    {
      label: 'sealed v2 (chave atual)',
      ref: 'sealed:v2:AgICAgICAgICAgICUjSlCNrouiwLJak87fURsjRRe0KSbFs_yKosZubrKJRockp6iHzwy8gUnHpeRGqYxllGBh4GHxsK3254Sw',
      scope: undefined,
    },
    {
      label: 'scoped v2 (chave atual)',
      ref: 'scoped:v2:f8xb1y0Ls5D00qzPfP7U3r:BAQEBAQEBAQEBAQEn9k_4b07co45IVSD69i4MRUQG2nADB5aaR2r750049GkGAddGWRBPAb2nHmBUeQvjacZ39ltpyBuQWpK4A',
      scope: legacyScope,
    },
  ];

  function service(values: Record<string, unknown>) {
    return new SecretResolverService(
      new ConfigService({
        SECRETS_MASTER_KEY: current,
        SECRETS_MASTER_KEY_VERSION: 2,
        SECRETS_MASTER_KEY_PREVIOUS: previous,
        SECRETS_MASTER_KEY_PREVIOUS_VERSION: 1,
        ...values,
      }),
    );
  }

  it('sela e abre um segredo sem persistir texto puro', async () => {
    const vault = service({});
    const ref = vault.seal('webhook-secret');
    expect(ref).toMatch(/^sealed:v2:/);
    expect(ref).not.toContain('webhook-secret');
    await expect(vault.resolve(ref)).resolves.toBe('webhook-secret');
  });

  it.each(legacyReferences)(
    'abre envelope legado $label com tag de 128 bits',
    async ({ ref, scope }) => {
      await expect(service({}).resolve(ref, scope)).resolves.toBe(
        legacyPlaintext,
      );
    },
  );

  it.each(legacyReferences)(
    'recusa tag curta em $label mesmo com ciphertext longo',
    async ({ ref, scope }) => {
      const separator = ref.lastIndexOf(':');
      const prefix = ref.slice(0, separator + 1);
      const payload = Buffer.from(ref.slice(separator + 1), 'base64url');
      const nonce = payload.subarray(0, 12);
      const tag = payload.subarray(12, 28);
      const ciphertext = payload.subarray(28);
      // Tamanhos GCM menores que 128 bits, preservando TODO o ciphertext.
      // O envelope passa pela guarda de tamanho: a autenticacao deve falhar.
      for (const tagBytes of [4, 8, 12, 13, 14, 15]) {
        const corrupted = Buffer.concat([
          nonce,
          tag.subarray(0, tagBytes),
          ciphertext,
        ]);
        expect(corrupted.length).toBeGreaterThan(28);
        await expect(
          service({}).resolve(
            `${prefix}${corrupted.toString('base64url')}`,
            scope,
          ),
        ).rejects.toMatchObject({ code: 'SECRET_CIPHERTEXT_CORRUPT' });
      }
    },
  );

  it('resolve somente variáveis ROS_ explicitamente referenciadas', async () => {
    const vault = service({ ROS_PROVIDER_SECRET: 'provider-secret' });
    await expect(vault.resolve('env:ROS_PROVIDER_SECRET')).resolves.toBe(
      'provider-secret',
    );
    await expect(vault.resolve('env:DATABASE_URL')).rejects.toThrow(
      'Referência de segredo',
    );
  });

  it('abre referências da chave anterior e falha fechado em adulteração', async () => {
    const oldVault = service({
      SECRETS_MASTER_KEY: previous,
      SECRETS_MASTER_KEY_VERSION: 1,
      SECRETS_MASTER_KEY_PREVIOUS: undefined,
      SECRETS_MASTER_KEY_PREVIOUS_VERSION: undefined,
    });
    const oldRef = oldVault.seal('rotatable');
    await expect(service({}).resolve(oldRef)).resolves.toBe('rotatable');
    await expect(service({}).resolve(`${oldRef}x`)).rejects.toThrow(
      'Referência de segredo',
    );
  });

  it('binds integration ciphertext to tenant, branch and provider with AAD', async () => {
    const vault = service({});
    const owner = {
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      provider: 'nuvem-fiscal',
    };
    const ref = vault.sealScoped('client-secret', owner);
    expect(ref).toMatch(/^scoped:v2:/);
    await expect(vault.resolve(ref, owner)).resolves.toBe('client-secret');
    await expect(
      vault.resolve(ref, { ...owner, tenantId: 'tenant-b' }),
    ).rejects.toThrow('Referência de segredo');
    await expect(
      vault.resolve(ref, { ...owner, provider: 'another-provider' }),
    ).rejects.toThrow('Referência de segredo');
  });
});
