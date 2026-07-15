import { ConfigService } from '@nestjs/config';
import { SecretResolverService } from './secret-resolver.service';

describe('SecretResolverService', () => {
  const current = '11'.repeat(32);
  const previous = '22'.repeat(32);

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
