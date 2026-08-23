import { ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { SecretResolverService } from '../secrets/secret-resolver.service';
import { FakeMailerAdapter } from './fake.mailer';
import {
  MailProviderCredentialsService,
  selectMailer,
} from './mail-provider.factory';
import { NoopMailer } from './noop.mailer';
import { ResendMailerAdapter } from './resend.mailer';

/**
 * MAIL-001 — selecao de adapter e fronteira de credencial.
 *
 * A credencial de provedor so entra pelo cofre (SecretResolverService, refs
 * sealed:/scoped:). Segredo cru e ref env: sao rejeitados ANTES de qualquer
 * resolucao — mesmo quando a config nao passou pelo zod (teste/override).
 */

const MASTER_KEY = 'a'.repeat(64);

function configStub(values: Record<string, string | number>): ConfigService {
  const stub = {
    get(key: string, fallback?: unknown) {
      return values[key] ?? fallback;
    },
  };
  return stub as unknown as ConfigService;
}

function vault(): SecretResolverService {
  return new SecretResolverService(
    configStub({
      SECRETS_MASTER_KEY: MASTER_KEY,
      SECRETS_MASTER_KEY_VERSION: 1,
    }),
  );
}

describe('selectMailer (MAIL-001)', () => {
  const fake = new FakeMailerAdapter();
  const noop = new NoopMailer();
  const resend = new ResendMailerAdapter(
    configStub({}),
    new MailProviderCredentialsService(configStub({}), vault()),
  );

  it('usa noop por default e fake/resend somente por opt-in', () => {
    expect(selectMailer(undefined, fake, noop, resend)).toBe(noop);
    expect(selectMailer('noop', fake, noop, resend)).toBe(noop);
    expect(selectMailer('fake', fake, noop, resend)).toBe(fake);
    expect(selectMailer('resend', fake, noop, resend)).toBe(resend);
    // Valor desconhecido cai no noop, que falha alto: nunca num transporte
    // escolhido por acidente.
    expect(selectMailer('sendgrid', fake, noop, resend)).toBe(noop);
  });

  it('noop falha alto em vez de fingir entrega', async () => {
    await expect(
      noop.send({
        to: 'x@exemplo.dev',
        from: 'y@exemplo.dev',
        subject: 's',
        text: 't',
        html: '<p>t</p>',
        idempotencyKey: 'k'.repeat(64),
      }),
    ).rejects.toThrow(ServiceUnavailableException);
  });
});

describe('MailProviderCredentialsService (MAIL-001)', () => {
  it('resolve credencial selada pelo cofre, nunca em plaintext na config', async () => {
    const secrets = vault();
    const ref = secrets.seal('api-key-do-provedor');
    expect(ref.startsWith('sealed:v1:')).toBe(true);

    const service = new MailProviderCredentialsService(
      configStub({ MAIL_PROVIDER_SECRET_REF: ref }),
      secrets,
    );
    expect(service.hasConfiguredSecret()).toBe(true);
    await expect(service.resolveProviderSecret()).resolves.toBe(
      'api-key-do-provedor',
    );
  });

  it('resolve credencial scoped somente com o escopo certo', async () => {
    const secrets = vault();
    const scope = {
      tenantId: 'tenant-a',
      branchId: 'branch-1',
      provider: 'mail',
    };
    const ref = secrets.sealScoped('chave-scoped', scope);

    const service = new MailProviderCredentialsService(
      configStub({ MAIL_PROVIDER_SECRET_REF: ref }),
      secrets,
    );
    await expect(service.resolveProviderSecret(scope)).resolves.toBe(
      'chave-scoped',
    );
    await expect(
      service.resolveProviderSecret({ ...scope, tenantId: 'tenant-b' }),
    ).rejects.toThrow(ServiceUnavailableException);
  });

  it('rejeita segredo cru e ref env: sem sequer consultar o cofre', async () => {
    const secrets = vault();
    for (const hostile of ['sk-live-raw', 'env:ROS_MAIL_PROVIDER_KEY']) {
      const service = new MailProviderCredentialsService(
        configStub({ MAIL_PROVIDER_SECRET_REF: hostile }),
        secrets,
      );
      await expect(service.resolveProviderSecret()).rejects.toThrow('sealed');
    }
  });

  it('falha fechado sem referencia configurada', async () => {
    const service = new MailProviderCredentialsService(configStub({}), vault());
    expect(service.hasConfiguredSecret()).toBe(false);
    await expect(service.resolveProviderSecret()).rejects.toThrow(
      ServiceUnavailableException,
    );
  });
});
