import { randomUUID } from 'node:crypto';
import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FakeMasterKeyProvider } from '../../test/provider-harness';
import {
  EnvMasterKeyProvider,
  SecretVaultError,
  isSecretVaultError,
} from './master-key.provider';
import { SecretResolverService } from './secret-resolver.service';

/**
 * SEC-VAULT-001 — provas de EXTERNAL_ADAPTER do cofre de segredos, na porta
 * MasterKeyProvider (o "KMS"):
 *
 * - CONTRACT: wrap/unwrap, id de versao na ref, erro tipado por versao
 *   desconhecida, nenhum plaintext em erro ou saida.
 * - FAKE_ADAPTER: o cofre fala SOMENTE com a interface — o ConfigService do
 *   teste nao tem chave nenhuma e o fake registra cada pedido.
 * - FAULT_INJECTION: timeout/5xx do KMS, ciphertext corrompido, material
 *   trocado, escopo divergente — sempre erro tipado, nunca plaintext.
 * - REPLAY_IDEMPOTENCY: unwrap repetido e puro; selar duas vezes nunca colide.
 *
 * A rotacao interrompida no meio e o replay da rotacao precisam do banco e
 * vivem em secret-vault-rotation.integration.spec.ts.
 */
describe('SEC-VAULT-001 — cofre de segredos sobre a porta do KMS', () => {
  const KEY_V1 = '11'.repeat(32);
  const KEY_V2 = '22'.repeat(32);
  const scope = {
    tenantId: 'tenant-a',
    branchId: 'branch-a',
    provider: 'nuvem-fiscal',
  };

  /** ConfigService SEM material de chave: se o cofre ler dele, nada funciona. */
  function configWithoutKeys(extra: Record<string, unknown> = {}) {
    return new ConfigService({ NODE_ENV: 'test', ...extra });
  }

  function vaultWithFake(
    versions = { current: 2, previous: 1 as number | null },
  ) {
    const kms = new FakeMasterKeyProvider(versions, { 1: KEY_V1, 2: KEY_V2 });
    const vault = new SecretResolverService(configWithoutKeys(), kms);
    return { kms, vault };
  }

  function canary() {
    return `canary-${randomUUID()}`;
  }

  describe('CONTRACT', () => {
    it('CONTRACT: wrap/unwrap round-trip devolve o valor e a ref carrega o id de versao da chave (sealed e scoped)', async () => {
      const { vault } = vaultWithFake();
      const secret = canary();

      const sealed = vault.seal(secret);
      const scoped = vault.sealScoped(secret, scope);

      expect(sealed).toMatch(/^sealed:v2:[A-Za-z0-9_-]+$/);
      expect(scoped).toMatch(/^scoped:v2:[A-Za-z0-9_-]{22}:[A-Za-z0-9_-]+$/);
      expect(sealed).not.toContain(secret);
      expect(scoped).not.toContain(secret);
      expect(vault.inspect(sealed)).toEqual({ kind: 'sealed', version: 2 });
      expect(vault.inspect(scoped)).toMatchObject({
        kind: 'scoped',
        version: 2,
      });

      await expect(vault.resolve(sealed)).resolves.toBe(secret);
      await expect(vault.resolve(scoped, scope)).resolves.toBe(secret);
    });

    it('CONTRACT: ref selada por versao que o KMS nao conhece falha com SECRET_KEY_UNKNOWN_VERSION, sem decifrar', async () => {
      const { kms, vault } = vaultWithFake();
      const orphan = vault.seal(canary()).replace(/^sealed:v2:/, 'sealed:v7:');

      const failure = await vault.resolve(orphan).catch((error) => error);
      expect(isSecretVaultError(failure)).toBe(true);
      expect(failure).toMatchObject({
        code: 'SECRET_KEY_UNKNOWN_VERSION',
        keyVersion: 7,
        retryable: false,
      });
      expect(kms.keyForCalls().at(-1)).toEqual({
        op: 'keyFor',
        version: 7,
        outcome: 'unknown-version',
      });

      // Revogacao real: promover v3 e revogar v1 torna a ref v1 orfa.
      const v1 = vaultWithFake({ current: 1, previous: null });
      const oldRef = v1.vault.seal(canary());
      kms.rotateTo(3, '33'.repeat(32));
      kms.revokePrevious();
      await expect(vault.resolve(oldRef)).rejects.toMatchObject({
        code: 'SECRET_KEY_UNKNOWN_VERSION',
        keyVersion: 1,
      });
    });

    it('CONTRACT: erro tipado e 503 com code e versao, e nunca carrega plaintext, ciphertext ou material de chave', async () => {
      const { vault } = vaultWithFake();
      const secret = canary();
      const ref = vault.seal(secret);
      const ciphertext = ref.split(':')[2];

      const failures = await Promise.all([
        vault.resolve(`${ref}x`).catch((error) => error),
        vault.resolve(ref.replace(/^sealed:v2:/, 'sealed:v9:')).catch((e) => e),
        vault.resolve('lixo').catch((error) => error),
        vault.resolve(ref, scope).catch((error) => error),
        Promise.resolve()
          .then(() => vault.seal(''))
          .catch((error) => error),
      ]);

      for (const failure of failures) {
        expect(failure).toBeInstanceOf(SecretVaultError);
        expect(failure).toBeInstanceOf(ServiceUnavailableException);
        expect((failure as SecretVaultError).getStatus()).toBe(503);
        const serialized = JSON.stringify({
          message: (failure as Error).message,
          response: (failure as SecretVaultError).getResponse(),
          stack: (failure as Error).stack,
        });
        expect(serialized).not.toContain(secret);
        expect(serialized).not.toContain(ciphertext);
        expect(serialized).not.toContain(KEY_V1);
        expect(serialized).not.toContain(KEY_V2);
        expect((failure as Error).message).toContain('Referência de segredo');
      }
      expect(failures.map((f) => (f as SecretVaultError).code)).toEqual([
        'SECRET_CIPHERTEXT_CORRUPT',
        'SECRET_KEY_UNKNOWN_VERSION',
        'SECRET_REF_INVALID',
        'SECRET_REF_INVALID',
        'SECRET_EMPTY_VALUE',
      ]);
    });

    it('CONTRACT: nada com o plaintext e escrito em stdout/stderr durante seal, resolve e falhas', async () => {
      const { kms, vault } = vaultWithFake();
      const secret = canary();
      const { output } = await withCapturedOutput(async () => {
        const ref = vault.seal(secret);
        const scoped = vault.sealScoped(secret, scope);
        await vault.resolve(ref);
        await vault.resolve(scoped, scope);
        await vault.resolve(`${ref}x`).catch(() => undefined);
        kms.failNext('upstream');
        await vault.resolve(ref).catch(() => undefined);
        await vault.resolve(scoped, { ...scope, tenantId: 'x' }).catch(() => 0);
      });
      expect(output).not.toContain(secret);
      expect(output).not.toContain(KEY_V1);
      expect(output).not.toContain(KEY_V2);
    });

    it('CONTRACT: inspect classifica a ref sem pedir chave ao KMS e nunca lanca', () => {
      const { kms, vault } = vaultWithFake();
      const sealed = vault.seal(canary());
      const scoped = vault.sealScoped(canary(), scope);
      const before = kms.keyForCalls().length;

      expect(vault.inspect(sealed)).toEqual({ kind: 'sealed', version: 2 });
      expect(vault.inspect(scoped)).toMatchObject({
        kind: 'scoped',
        version: 2,
      });
      expect(vault.inspect('env:ROS_PROVIDER_SECRET')).toEqual({
        kind: 'env',
        name: 'ROS_PROVIDER_SECRET',
      });
      expect(vault.inspect('env:DATABASE_URL')).toEqual({ kind: 'invalid' });
      expect(vault.inspect('')).toEqual({ kind: 'invalid' });
      expect(vault.inspect('sealed:vX:abc')).toEqual({ kind: 'invalid' });
      expect(kms.keyForCalls()).toHaveLength(before);
    });

    it('CONTRACT: valor vazio e recusado antes de pedir chave ao KMS', () => {
      const { kms, vault } = vaultWithFake();
      expect(() => vault.seal('')).toThrow(SecretVaultError);
      expect(() => vault.sealScoped('', scope)).toThrow(SecretVaultError);
      expect(kms.keyForCalls()).toHaveLength(0);
    });
  });

  describe('FAKE_ADAPTER', () => {
    it('FAKE_ADAPTER: com o fake injetado o cofre nunca consulta ConfigService por material de chave', async () => {
      const config = configWithoutKeys();
      const get = jest.spyOn(config, 'get');
      const kms = new FakeMasterKeyProvider(
        { current: 2, previous: 1 },
        { 1: KEY_V1, 2: KEY_V2 },
      );
      const vault = new SecretResolverService(config, kms);
      const secret = canary();

      const ref = vault.seal(secret);
      const scoped = vault.sealScoped(secret, scope);
      await expect(vault.resolve(ref)).resolves.toBe(secret);
      await expect(vault.resolve(scoped, scope)).resolves.toBe(secret);
      expect(vault.currentKeyVersion()).toBe(2);
      expect(vault.previousKeyVersion()).toBe(1);

      const keysAsked = get.mock.calls
        .map(([key]) => String(key))
        .filter((key) => key.startsWith('SECRETS_'));
      expect(keysAsked).toEqual([]);
      expect(kms.keyForCalls().length).toBeGreaterThanOrEqual(4);
      expect(kms.keyForCalls().every((call) => call.outcome === 'ok')).toBe(
        true,
      );

      // Contraprova: o MESMO ConfigService sem chaves, com o provider local,
      // nao consegue selar — e o que prova que o fake e quem esta fornecendo.
      const local = new SecretResolverService(config);
      expect(() => local.seal(secret)).toThrow(SecretVaultError);
    });

    it('FAKE_ADAPTER: o fake registra cada pedido — seal pede N, resolve pede a versao gravada na ref (N-1 durante a rotacao)', async () => {
      const { kms: kmsV1, vault: vaultV1 } = vaultWithFake({
        current: 1,
        previous: null,
      });
      const secret = canary();
      const refV1 = vaultV1.sealScoped(secret, scope);
      expect(kmsV1.keyForCalls()).toEqual([
        { op: 'keyFor', version: 1, outcome: 'ok' },
      ]);

      const { kms, vault } = vaultWithFake({ current: 2, previous: 1 });
      const refV2 = vault.sealScoped(secret, scope);
      await expect(vault.resolve(refV1, scope)).resolves.toBe(secret);
      await expect(vault.resolve(refV2, scope)).resolves.toBe(secret);
      expect(kms.keyForCalls()).toEqual([
        { op: 'keyFor', version: 2, outcome: 'ok' },
        { op: 'keyFor', version: 1, outcome: 'ok' },
        { op: 'keyFor', version: 2, outcome: 'ok' },
      ]);
    });

    it('FAKE_ADAPTER: o provider local de ambiente cumpre o mesmo contrato de erros que o fake', () => {
      const env = new EnvMasterKeyProvider(
        new ConfigService({
          SECRETS_MASTER_KEY: KEY_V2,
          SECRETS_MASTER_KEY_VERSION: 2,
          SECRETS_MASTER_KEY_PREVIOUS: 'nao-e-hex',
          SECRETS_MASTER_KEY_PREVIOUS_VERSION: 1,
        }),
      );
      const { kms } = vaultWithFake();

      expect(env.currentVersion()).toBe(2);
      expect(env.previousVersion()).toBe(1);
      expect(env.keyFor(2)).toEqual(Buffer.from(KEY_V2, 'hex'));
      expect(env.keyFor(2)).toEqual(kms.keyFor(2));

      // Versao fora do inventario: UNKNOWN nos dois.
      expect(() => env.keyFor(7)).toThrow(
        expect.objectContaining({ code: 'SECRET_KEY_UNKNOWN_VERSION' }),
      );
      expect(() => kms.keyFor(7)).toThrow(
        expect.objectContaining({ code: 'SECRET_KEY_UNKNOWN_VERSION' }),
      );
      // Versao conhecida com material ilegivel: UNAVAILABLE retryable — o
      // equivalente local de um KMS que existe mas nao responde.
      expect(() => env.keyFor(1)).toThrow(
        expect.objectContaining({
          code: 'SECRET_KEY_UNAVAILABLE',
          retryable: true,
        }),
      );
    });
  });

  describe('FAULT_INJECTION', () => {
    it('FAULT_INJECTION: KMS em timeout no seal -> erro tipado retryable, nenhuma ref parcial devolvida', () => {
      const { kms, vault } = vaultWithFake();
      kms.failNext('timeout');
      let ref: string | undefined;
      expect(() => {
        ref = vault.seal(canary());
      }).toThrow(
        expect.objectContaining({
          code: 'SECRET_KEY_UNAVAILABLE',
          keyVersion: 2,
          retryable: true,
        }),
      );
      expect(ref).toBeUndefined();
      expect(kms.keyForCalls()).toEqual([
        { op: 'keyFor', version: 2, outcome: 'timeout' },
      ]);
      // KMS voltou: a mesma operacao funciona sem estado residual.
      expect(vault.seal(canary())).toMatch(/^sealed:v2:/);
    });

    it('FAULT_INJECTION: KMS 5xx no resolve -> erro tipado, nunca plaintext (nem string vazia)', async () => {
      const { kms, vault } = vaultWithFake();
      const secret = canary();
      const ref = vault.seal(secret);
      const scoped = vault.sealScoped(secret, scope);

      kms.failNext('upstream', 'upstream');
      await expect(vault.resolve(ref)).rejects.toMatchObject({
        code: 'SECRET_KEY_UNAVAILABLE',
        retryable: true,
      });
      await expect(vault.resolve(scoped, scope)).rejects.toMatchObject({
        code: 'SECRET_KEY_UNAVAILABLE',
        retryable: true,
      });
      // Depois da falha, o mesmo ciphertext abre — a ref nao foi danificada.
      await expect(vault.resolve(ref)).resolves.toBe(secret);
      await expect(vault.resolve(scoped, scope)).resolves.toBe(secret);
    });

    it('FAULT_INJECTION: ciphertext corrompido (tag, nonce, corpo, truncado, base64 invalido) -> SECRET_CIPHERTEXT_CORRUPT', async () => {
      const { vault } = vaultWithFake();
      const secret = canary();
      const ref = vault.seal(secret);
      const [prefix, version, payload] = ref.split(':');
      const raw = Buffer.from(payload, 'base64url');

      const flip = (offset: number) => {
        const copy = Buffer.from(raw);
        copy[offset] ^= 0x01;
        return `${prefix}:${version}:${copy.toString('base64url')}`;
      };
      const corruptions: Record<string, string> = {
        nonce: flip(0),
        tag: flip(12),
        body: flip(raw.length - 1),
        truncated: `${prefix}:${version}:${raw.subarray(0, 20).toString('base64url')}`,
        appended: `${ref}AAAA`,
        garbage: `${prefix}:${version}:!!!`,
      };
      for (const [label, corrupted] of Object.entries(corruptions)) {
        const failure = await vault.resolve(corrupted).catch((error) => error);
        expect([label, (failure as SecretVaultError).code]).toEqual([
          label,
          expect.stringMatching(/^SECRET_(CIPHERTEXT_CORRUPT|REF_INVALID)$/),
        ]);
        expect(String((failure as Error).message)).not.toContain(secret);
      }
      // A ref original continua abrindo: nenhuma corrupcao vazou para ela.
      await expect(vault.resolve(ref)).resolves.toBe(secret);
    });

    it('FAULT_INJECTION: KMS devolve material trocado para a versao certa -> SECRET_CIPHERTEXT_CORRUPT, nunca plaintext errado', async () => {
      const { kms, vault } = vaultWithFake();
      const secret = canary();
      const ref = vault.seal(secret);
      const scoped = vault.sealScoped(secret, scope);

      kms.failNext('wrong-material', 'wrong-material');
      const failures = await Promise.all([
        vault.resolve(ref).catch((error) => error),
        vault.resolve(scoped, scope).catch((error) => error),
      ]);
      for (const failure of failures) {
        expect(failure).toMatchObject({ code: 'SECRET_CIPHERTEXT_CORRUPT' });
        expect(typeof failure).not.toBe('string');
      }
      expect(
        kms
          .keyForCalls()
          .slice(-2)
          .map((c) => c.outcome),
      ).toEqual(['wrong-material', 'wrong-material']);
      await expect(vault.resolve(ref)).resolves.toBe(secret);
    });

    it('FAULT_INJECTION: escopo divergente -> SECRET_SCOPE_MISMATCH antes de consumir chave do KMS', async () => {
      const { kms, vault } = vaultWithFake();
      const scoped = vault.sealScoped(canary(), scope);
      const before = kms.keyForCalls().length;
      for (const wrong of [
        { ...scope, tenantId: 'tenant-b' },
        { ...scope, branchId: 'branch-b' },
        { ...scope, provider: 'outro' },
      ]) {
        await expect(vault.resolve(scoped, wrong)).rejects.toMatchObject({
          code: 'SECRET_SCOPE_MISMATCH',
        });
      }
      expect(kms.keyForCalls()).toHaveLength(before);
      // Uma ref `sealed:` (sem escopo) nunca abre com escopo, e vice-versa.
      const sealed = vault.seal(canary());
      await expect(vault.resolve(sealed, scope)).rejects.toMatchObject({
        code: 'SECRET_REF_INVALID',
      });
      await expect(vault.resolve(scoped)).rejects.toMatchObject({
        code: 'SECRET_REF_INVALID',
      });
    });
  });

  describe('REPLAY_IDEMPOTENCY', () => {
    it('REPLAY_IDEMPOTENCY: unwrap repetido 25x e puro — mesmo valor, ref intacta, fake sem estado alem do contador', async () => {
      const { kms, vault } = vaultWithFake();
      const secret = canary();
      const ref = vault.sealScoped(secret, scope);
      const before = kms.keyForCalls().length;

      const results = await Promise.all(
        Array.from({ length: 25 }, () => vault.resolve(ref, scope)),
      );
      expect(new Set(results)).toEqual(new Set([secret]));
      expect(kms.keyForCalls()).toHaveLength(before + 25);
      expect(
        kms
          .keyForCalls()
          .slice(before)
          .every((call) => call.version === 2 && call.outcome === 'ok'),
      ).toBe(true);
      // Leitura nao muda versao corrente nem anterior.
      expect(vault.currentKeyVersion()).toBe(2);
      expect(vault.previousKeyVersion()).toBe(1);
    });

    it('REPLAY_IDEMPOTENCY: selar o mesmo valor duas vezes gera refs distintas (nonce fresco) que abrem para o mesmo plaintext', async () => {
      const { vault } = vaultWithFake();
      const secret = canary();
      const first = vault.sealScoped(secret, scope);
      const second = vault.sealScoped(secret, scope);
      expect(first).not.toBe(second);
      expect(vault.isScopedFor(first, scope)).toBe(true);
      expect(vault.isScopedFor(second, scope)).toBe(true);
      await expect(vault.resolve(first, scope)).resolves.toBe(secret);
      await expect(vault.resolve(second, scope)).resolves.toBe(secret);
    });
  });
});

type CapturedWrite = (
  chunk: string | Uint8Array,
  ...rest: unknown[]
) => boolean;

async function withCapturedOutput<T>(
  operation: () => Promise<T>,
): Promise<{ result: T; output: string }> {
  const chunks: string[] = [];
  const stdoutWrite: CapturedWrite = process.stdout.write.bind(process.stdout);
  const stderrWrite: CapturedWrite = process.stderr.write.bind(process.stderr);
  const capture =
    (original: CapturedWrite): CapturedWrite =>
    (chunk, ...rest) => {
      chunks.push(
        typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'),
      );
      return original(chunk, ...rest);
    };
  process.stdout.write = capture(stdoutWrite);
  process.stderr.write = capture(stderrWrite);
  try {
    const result = await operation();
    return { result, output: chunks.join('') };
  } finally {
    process.stdout.write = stdoutWrite;
    process.stderr.write = stderrWrite;
  }
}
