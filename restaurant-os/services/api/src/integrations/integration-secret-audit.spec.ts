import { ConfigService } from '@nestjs/config';
import { scanForSecretLeaks } from '../secrets/secret-leak-scan';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { IntegrationConnectionsService } from './integration-connections.service';

/**
 * Auditoria de acesso privilegiado a segredo (SEC-VAULT-001): selar ou
 * importar credencial deixa trilha com escopo, versao de chave e ator — e a
 * trilha NUNCA contem o valor nem a ref selada.
 */
describe('integration secret privileged-access audit', () => {
  const secretValue = 'super-secret-credential-3f7a1b2c';

  function subject() {
    const vault = new SecretResolverService(
      new ConfigService({
        SECRETS_MASTER_KEY: '11'.repeat(32),
        SECRETS_MASTER_KEY_VERSION: 2,
        ROS_INTEGRATION_TEST_SECRET: secretValue,
      }),
    );
    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const prisma = {
      branch: {
        findUnique: jest.fn().mockResolvedValue({ id: 'branch-1' }),
      },
    };
    const registry = { get: jest.fn().mockReturnValue({}) };
    const service = new IntegrationConnectionsService(
      prisma as never,
      registry as never,
      {} as never,
      vault,
      audit as never,
    );
    return { service, audit, vault };
  }

  it('audita a selagem sem jamais registrar o valor ou a ref', async () => {
    const { service, audit } = subject();
    const { secretRef } = await service.registerSecret({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'nuvem-fiscal',
      secret: secretValue,
      actorId: 'user-1',
    });

    expect(audit.create).toHaveBeenCalledTimes(1);
    const entry = audit.create.mock.calls[0][0] as Record<string, unknown>;
    expect(entry).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      userId: 'user-1',
      action: 'secret.sealed',
      entity: 'IntegrationSecret',
      metadata: { provider: 'nuvem-fiscal', keyVersion: 2, via: 'api' },
    });

    // Adversarial: o payload inteiro da auditoria passa pelo leak scan.
    const findings = scanForSecretLeaks(
      [{ source: 'audit:secret.sealed', content: JSON.stringify(entry) }],
      [{ label: 'integration-secret', value: secretValue }],
    );
    expect(findings).toEqual([]);
    expect(JSON.stringify(entry)).not.toContain(secretRef);
  });

  it('audita a importacao de ambiente com o NOME da variavel, nunca o valor', async () => {
    const { service, audit } = subject();
    await service.importEnvironmentSecret({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      provider: 'nuvem-fiscal',
      environmentRef: 'env:ROS_INTEGRATION_TEST_SECRET',
      actorId: 'super-admin-1',
    });

    const actions = audit.create.mock.calls.map(
      (call) => (call[0] as { action: string }).action,
    );
    expect(actions).toEqual(['secret.env_imported', 'secret.sealed']);
    const sealed = audit.create.mock.calls[1][0] as {
      metadata: { via: string };
    };
    expect(sealed.metadata.via).toBe('environment-import');

    const payload = JSON.stringify(audit.create.mock.calls);
    expect(payload).toContain('env:ROS_INTEGRATION_TEST_SECRET');
    const findings = scanForSecretLeaks(
      [{ source: 'audit:all-calls', content: payload }],
      [{ label: 'env-secret', value: secretValue }],
    );
    expect(findings).toEqual([]);
  });

  it('falha fechado: se a trilha nao grava, o acesso privilegiado falha', async () => {
    const { service, audit } = subject();
    audit.create.mockRejectedValueOnce(new Error('audit indisponivel'));
    await expect(
      service.registerSecret({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        provider: 'nuvem-fiscal',
        secret: secretValue,
        actorId: 'user-1',
      }),
    ).rejects.toThrow('audit indisponivel');
  });
});
