import {
  Injectable,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export type EncryptedMfaSecret = {
  secretCiphertext: Uint8Array<ArrayBuffer>;
  secretIv: Uint8Array<ArrayBuffer>;
  secretAuthTag: Uint8Array<ArrayBuffer>;
  keyVersion: number;
};

@Injectable()
export class MfaCryptoService {
  constructor(private readonly configService: ConfigService) {}

  encrypt(userId: string, secret: string): EncryptedMfaSecret {
    const keyVersion = this.currentKeyVersion();
    const key = this.encryptionKey(keyVersion);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv, {
      authTagLength: 16,
    });
    cipher.setAAD(this.aad(userId, keyVersion));

    const secretCiphertext = Buffer.concat([
      cipher.update(secret, 'utf8'),
      cipher.final(),
    ]);

    return {
      secretCiphertext: Uint8Array.from(secretCiphertext),
      secretIv: Uint8Array.from(iv),
      secretAuthTag: Uint8Array.from(cipher.getAuthTag()),
      keyVersion,
    };
  }

  decrypt(
    userId: string,
    envelope: {
      secretCiphertext: Uint8Array;
      secretIv: Uint8Array;
      secretAuthTag: Uint8Array;
      keyVersion: number;
    },
  ) {
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.encryptionKey(envelope.keyVersion),
        Buffer.from(envelope.secretIv),
        { authTagLength: 16 },
      );
      decipher.setAAD(this.aad(userId, envelope.keyVersion));
      decipher.setAuthTag(Buffer.from(envelope.secretAuthTag));

      return Buffer.concat([
        decipher.update(Buffer.from(envelope.secretCiphertext)),
        decipher.final(),
      ]).toString('utf8');
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      // Não revelar se a falha veio da chave, tag ou ciphertext.
      throw new InternalServerErrorException(
        'Credencial MFA temporariamente indisponível.',
      );
    }
  }

  needsRotation(keyVersion: number) {
    return keyVersion !== this.currentKeyVersion();
  }

  currentKeyVersion() {
    return this.configService.get<number>('MFA_ENCRYPTION_KEY_VERSION', 1);
  }

  private encryptionKey(keyVersion: number) {
    const currentVersion = this.currentKeyVersion();
    const previousVersion = this.configService.get<number>(
      'MFA_ENCRYPTION_KEY_PREVIOUS_VERSION',
    );
    const encoded =
      keyVersion === currentVersion
        ? this.configService.get<string>('MFA_ENCRYPTION_KEY')
        : keyVersion === previousVersion
          ? this.configService.get<string>('MFA_ENCRYPTION_KEY_PREVIOUS')
          : undefined;
    if (!encoded) {
      throw new ServiceUnavailableException(
        'Versão da chave MFA não está disponível neste ambiente.',
      );
    }

    if (!/^[a-fA-F0-9]{64}$/.test(encoded)) {
      // Defesa adicional para testes/módulos que não passem pelo validateEnv.
      throw new ServiceUnavailableException(
        'A chave de criptografia MFA é inválida.',
      );
    }

    return Buffer.from(encoded, 'hex');
  }

  private aad(userId: string, keyVersion: number) {
    return Buffer.from(`restaurant-os:mfa:v${keyVersion}:user:${userId}`);
  }
}
