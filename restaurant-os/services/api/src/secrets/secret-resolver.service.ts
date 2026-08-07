import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const SEALED_PATTERN = /^sealed:v(\d+):([A-Za-z0-9_-]+)$/;
const SCOPED_PATTERN = /^scoped:v(\d+):([A-Za-z0-9_-]{22}):([A-Za-z0-9_-]+)$/;
const ENV_PATTERN = /^env:(ROS_[A-Z0-9_]{3,120})$/;

export interface SecretScope {
  tenantId: string;
  branchId: string;
  provider: string;
}

/**
 * Descricao estrutural de uma referencia de segredo. Existe para o rewrap e o
 * inventario de rotacao (SecretRewrapService): eles precisam saber a VERSAO da
 * chave que selou cada ref sem nunca abrir o valor. Nunca contem plaintext.
 */
export type SecretRefDescription =
  | { kind: 'env'; name: string }
  | { kind: 'sealed'; version: number }
  | { kind: 'scoped'; version: number; scopeDigest: string }
  | { kind: 'invalid' };

/**
 * Small secret-vault boundary. Secret references can point to an allow-listed
 * environment variable or to AES-256-GCM ciphertext sealed with a versioned
 * master key. Plaintext is never persisted by callers.
 */
@Injectable()
export class SecretResolverService {
  constructor(private readonly config: ConfigService) {}

  seal(secret: string) {
    if (!secret) throw unavailable();
    const version = this.config.get<number>('SECRETS_MASTER_KEY_VERSION', 1);
    const key = this.keyFor(version);
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    const encrypted = Buffer.concat([
      cipher.update(secret, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    const payload = Buffer.concat([nonce, tag, encrypted]).toString(
      'base64url',
    );
    return `sealed:v${version}:${payload}`;
  }

  sealScoped(secret: string, scope: SecretScope) {
    if (!secret) throw unavailable();
    const version = this.config.get<number>('SECRETS_MASTER_KEY_VERSION', 1);
    const key = this.keyFor(version);
    const nonce = randomBytes(12);
    const aad = scopeIdentity(scope);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(Buffer.from(aad, 'utf8'));
    const encrypted = Buffer.concat([
      cipher.update(secret, 'utf8'),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    const payload = Buffer.concat([nonce, tag, encrypted]).toString(
      'base64url',
    );
    return `scoped:v${version}:${scopeDigest(aad)}:${payload}`;
  }

  isScopedFor(secretRef: string, scope: SecretScope) {
    const match = SCOPED_PATTERN.exec(secretRef);
    return Boolean(match && match[2] === scopeDigest(scopeIdentity(scope)));
  }

  /** Classifica uma ref sem abrir o valor. Nunca lanca, nunca decifra. */
  inspect(secretRef: string): SecretRefDescription {
    const env = ENV_PATTERN.exec(secretRef);
    if (env) return { kind: 'env', name: env[1] };
    const scoped = SCOPED_PATTERN.exec(secretRef);
    if (scoped) {
      return {
        kind: 'scoped',
        version: Number(scoped[1]),
        scopeDigest: scoped[2],
      };
    }
    const sealed = SEALED_PATTERN.exec(secretRef);
    if (sealed) return { kind: 'sealed', version: Number(sealed[1]) };
    return { kind: 'invalid' };
  }

  /** Versao da chave que sela HOJE (N). */
  currentKeyVersion(): number {
    return this.config.get<number>('SECRETS_MASTER_KEY_VERSION', 1);
  }

  /** Versao da chave anterior (N-1) ainda aceita em leitura, se configurada. */
  previousKeyVersion(): number | null {
    const version = this.config.get<number>(
      'SECRETS_MASTER_KEY_PREVIOUS_VERSION',
    );
    if (version === undefined || version === null) return null;
    const numeric = Number(version);
    return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
  }

  resolve(secretRef: string, scope?: SecretScope): Promise<string> {
    // Mantem a fronteira sempre assincrona: falhas de formato, escopo ou chave
    // chegam como rejeicoes e nunca escapam sincronicamente para os callers.
    return Promise.resolve().then(() => {
      if (scope) return this.resolveScoped(secretRef, scope);
      const envMatch = ENV_PATTERN.exec(secretRef);
      if (envMatch) {
        const value = this.config.get<string>(envMatch[1]);
        if (!value) throw unavailable();
        return value;
      }

      const sealed = SEALED_PATTERN.exec(secretRef);
      if (!sealed) throw unavailable();
      const version = Number(sealed[1]);
      const key = this.keyFor(version);
      let payload: Buffer;
      try {
        payload = Buffer.from(sealed[2], 'base64url');
      } catch {
        throw unavailable();
      }
      if (payload.length < 12 + 16 + 1) throw unavailable();

      try {
        const nonce = payload.subarray(0, 12);
        const tag = payload.subarray(12, 28);
        const encrypted = payload.subarray(28);
        const decipher = createDecipheriv('aes-256-gcm', key, nonce);
        decipher.setAuthTag(tag);
        return Buffer.concat([
          decipher.update(encrypted),
          decipher.final(),
        ]).toString('utf8');
      } catch {
        throw unavailable();
      }
    });
  }

  private resolveScoped(secretRef: string, scope: SecretScope) {
    const match = SCOPED_PATTERN.exec(secretRef);
    const aad = scopeIdentity(scope);
    if (!match || match[2] !== scopeDigest(aad)) throw unavailable();
    const version = Number(match[1]);
    const key = this.keyFor(version);
    const payload = Buffer.from(match[3], 'base64url');
    if (payload.length < 12 + 16 + 1) throw unavailable();
    try {
      const nonce = payload.subarray(0, 12);
      const tag = payload.subarray(12, 28);
      const encrypted = payload.subarray(28);
      const decipher = createDecipheriv('aes-256-gcm', key, nonce);
      decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(tag);
      return Buffer.concat([
        decipher.update(encrypted),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw unavailable();
    }
  }

  private keyFor(version: number) {
    const currentVersion = this.config.get<number>(
      'SECRETS_MASTER_KEY_VERSION',
      1,
    );
    const previousVersion = this.config.get<number>(
      'SECRETS_MASTER_KEY_PREVIOUS_VERSION',
    );
    const encoded =
      version === currentVersion
        ? this.config.get<string>('SECRETS_MASTER_KEY')
        : version === previousVersion
          ? this.config.get<string>('SECRETS_MASTER_KEY_PREVIOUS')
          : undefined;
    if (!encoded || !/^[a-fA-F0-9]{64}$/.test(encoded)) throw unavailable();
    return Buffer.from(encoded, 'hex');
  }
}

function scopeIdentity(scope: SecretScope) {
  return `${scope.tenantId}\u0000${scope.branchId}\u0000${scope.provider}`;
}

function scopeDigest(identity: string) {
  return createHash('sha256').update(identity).digest('base64url').slice(0, 22);
}

function unavailable() {
  return new ServiceUnavailableException(
    'Referência de segredo indisponível ou inválida',
  );
}
