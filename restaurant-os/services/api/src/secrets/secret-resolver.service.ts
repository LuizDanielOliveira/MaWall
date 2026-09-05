import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';
import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EnvMasterKeyProvider,
  MASTER_KEY_PROVIDER,
  SecretVaultError,
  type MasterKeyProvider,
} from './master-key.provider';

const SEALED_PATTERN = /^sealed:v(\d+):([A-Za-z0-9_-]+)$/;
const SCOPED_PATTERN = /^scoped:v(\d+):([A-Za-z0-9_-]{22}):([A-Za-z0-9_-]+)$/;
const ENV_PATTERN = /^env:(ROS_[A-Z0-9_]{3,120})$/;

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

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
 *
 * O material de chave vem EXCLUSIVAMENTE da porta MasterKeyProvider (o "KMS").
 * Sem provider injetado, o cofre usa o provider local de ambiente — o mesmo
 * comportamento de sempre. Com um provider injetado (fake nos testes, KMS de
 * nuvem no futuro), o ConfigService deixa de ser consultado para chave alguma.
 */
@Injectable()
export class SecretResolverService {
  private readonly keys: MasterKeyProvider;

  constructor(
    private readonly config: ConfigService,
    @Optional()
    @Inject(MASTER_KEY_PROVIDER)
    keyProvider?: MasterKeyProvider,
  ) {
    this.keys = keyProvider ?? new EnvMasterKeyProvider(config);
  }

  seal(secret: string) {
    if (!secret) throw new SecretVaultError('SECRET_EMPTY_VALUE');
    const version = this.keys.currentVersion();
    const key = this.keys.keyFor(version);
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, nonce, {
      authTagLength: TAG_BYTES,
    });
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
    if (!secret) throw new SecretVaultError('SECRET_EMPTY_VALUE');
    const version = this.keys.currentVersion();
    const key = this.keys.keyFor(version);
    const nonce = randomBytes(NONCE_BYTES);
    const aad = scopeIdentity(scope);
    const cipher = createCipheriv('aes-256-gcm', key, nonce, {
      authTagLength: TAG_BYTES,
    });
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
    return this.keys.currentVersion();
  }

  /** Versao da chave anterior (N-1) ainda aceita em leitura, se configurada. */
  previousKeyVersion(): number | null {
    return this.keys.previousVersion();
  }

  resolve(secretRef: string, scope?: SecretScope): Promise<string> {
    // Mantem a fronteira sempre assincrona: falhas de formato, escopo ou chave
    // chegam como rejeicoes e nunca escapam sincronicamente para os callers.
    return Promise.resolve().then(() => {
      if (scope) return this.resolveScoped(secretRef, scope);
      const envMatch = ENV_PATTERN.exec(secretRef);
      if (envMatch) {
        const value = this.config.get<string>(envMatch[1]);
        if (!value) throw new SecretVaultError('SECRET_EMPTY_VALUE');
        return value;
      }

      const sealed = SEALED_PATTERN.exec(secretRef);
      if (!sealed) throw new SecretVaultError('SECRET_REF_INVALID');
      const version = Number(sealed[1]);
      const key = this.keys.keyFor(version);
      const payload = decodePayload(sealed[2]);
      return open(key, payload, null);
    });
  }

  private resolveScoped(secretRef: string, scope: SecretScope) {
    const match = SCOPED_PATTERN.exec(secretRef);
    if (!match) throw new SecretVaultError('SECRET_REF_INVALID');
    const aad = scopeIdentity(scope);
    if (match[2] !== scopeDigest(aad)) {
      // Escopo divergente e detectado ANTES de pedir chave ou decifrar: um
      // tenant nunca consome material de chave para tentar abrir a ref de outro.
      throw new SecretVaultError('SECRET_SCOPE_MISMATCH');
    }
    const version = Number(match[1]);
    const key = this.keys.keyFor(version);
    const payload = decodePayload(match[3]);
    return open(key, payload, Buffer.from(aad, 'utf8'));
  }
}

function decodePayload(encoded: string): Buffer {
  let payload: Buffer;
  try {
    payload = Buffer.from(encoded, 'base64url');
  } catch {
    throw new SecretVaultError('SECRET_CIPHERTEXT_CORRUPT');
  }
  if (payload.length < NONCE_BYTES + TAG_BYTES + 1) {
    throw new SecretVaultError('SECRET_CIPHERTEXT_CORRUPT');
  }
  return payload;
}

/**
 * Abre um envelope. Falha de autenticacao GCM (tag, nonce, corpo ou chave
 * errada) vira SECRET_CIPHERTEXT_CORRUPT — o cofre nao distingue os casos de
 * proposito: o que importa e que NADA parcial e devolvido.
 */
function open(key: Buffer, payload: Buffer, aad: Buffer | null): string {
  try {
    const nonce = payload.subarray(0, NONCE_BYTES);
    const tag = payload.subarray(NONCE_BYTES, NONCE_BYTES + TAG_BYTES);
    const encrypted = payload.subarray(NONCE_BYTES + TAG_BYTES);
    // O envelope legado ja usa 128 bits. A API criptografica tambem exige
    // esse tamanho, sem depender somente do recorte do payload acima.
    const decipher = createDecipheriv('aes-256-gcm', key, nonce, {
      authTagLength: TAG_BYTES,
    });
    if (aad) decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(encrypted),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    throw new SecretVaultError('SECRET_CIPHERTEXT_CORRUPT');
  }
}

// Separador NUL preservado byte a byte: ele faz parte do AAD de TODA ref
// `scoped:` ja persistida. Trocar o separador tornaria o banco ilegivel.
function scopeIdentity(scope: SecretScope) {
  return `${scope.tenantId}\u0000${scope.branchId}\u0000${scope.provider}`;
}

function scopeDigest(identity: string) {
  return createHash('sha256').update(identity).digest('base64url').slice(0, 22);
}
