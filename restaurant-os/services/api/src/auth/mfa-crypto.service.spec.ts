import {
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { MfaCryptoService } from './mfa-crypto.service';

describe('MfaCryptoService', () => {
  const key1 = '11'.repeat(32);
  const key2 = '22'.repeat(32);

  function service(config: Record<string, string | number | undefined>) {
    return new MfaCryptoService({
      get: jest.fn((name: string, fallback?: unknown) =>
        Object.prototype.hasOwnProperty.call(config, name)
          ? config[name]
          : fallback,
      ),
    } as never);
  }

  it('encrypts and authenticates the secret with user-bound AAD', () => {
    const crypto = service({
      MFA_ENCRYPTION_KEY: key1,
      MFA_ENCRYPTION_KEY_VERSION: 1,
    });
    const envelope = crypto.encrypt('user-1', 'BASE32SECRET');

    expect(
      Buffer.from(envelope.secretCiphertext).toString('utf8'),
    ).not.toContain('BASE32SECRET');
    expect(envelope.secretIv).toHaveLength(12);
    expect(envelope.secretAuthTag).toHaveLength(16);
    expect(crypto.decrypt('user-1', envelope)).toBe('BASE32SECRET');
    expect(() => crypto.decrypt('user-2', envelope)).toThrow(
      InternalServerErrorException,
    );
  });

  it('decrypts the previous version during rotation and encrypts with current', () => {
    const oldCrypto = service({
      MFA_ENCRYPTION_KEY: key1,
      MFA_ENCRYPTION_KEY_VERSION: 1,
    });
    const oldEnvelope = oldCrypto.encrypt('user-1', 'BASE32SECRET');
    const rotatingCrypto = service({
      MFA_ENCRYPTION_KEY: key2,
      MFA_ENCRYPTION_KEY_VERSION: 2,
      MFA_ENCRYPTION_KEY_PREVIOUS: key1,
      MFA_ENCRYPTION_KEY_PREVIOUS_VERSION: 1,
    });

    expect(rotatingCrypto.decrypt('user-1', oldEnvelope)).toBe('BASE32SECRET');
    expect(rotatingCrypto.needsRotation(oldEnvelope.keyVersion)).toBe(true);
    expect(rotatingCrypto.encrypt('user-1', 'BASE32SECRET').keyVersion).toBe(2);
  });

  it('fails closed without a configured key', () => {
    const crypto = service({ MFA_ENCRYPTION_KEY_VERSION: 1 });
    expect(() => crypto.encrypt('user-1', 'secret')).toThrow(
      ServiceUnavailableException,
    );
  });
});
