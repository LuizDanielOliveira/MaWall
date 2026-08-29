import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * A PORTA DO KMS — o unico lugar de onde o cofre recebe material de chave.
 *
 * O SecretResolverService faz envelope encryption (AES-256-GCM) com uma chave
 * mestra VERSIONADA. Quem guarda essa chave e um detalhe de ambiente: hoje e
 * a variavel SECRETS_MASTER_KEY (e a _PREVIOUS durante a rotacao); amanha pode
 * ser um KMS de nuvem. O resolver nao pode saber a diferenca — e e isso que
 * esta interface impoe. Ele nunca le ConfigService para material de chave;
 * ele pede `keyFor(version)` e recebe 32 bytes ou um erro tipado.
 *
 * Contrato de erros (SecretVaultError.code):
 * - SECRET_KEY_UNKNOWN_VERSION: a versao pedida nao e N nem N-1 (ref orfa ou
 *   chave ja revogada). Nao-retryable: repetir nao faz a chave existir.
 * - SECRET_KEY_UNAVAILABLE: a chave da versao existe no inventario mas o
 *   material nao veio (env ausente/malformada, KMS fora do ar, timeout).
 *   Retryable do ponto de vista do chamador; NUNCA degrada para plaintext.
 *
 * Seja qual for o erro, a mensagem nunca carrega material de chave, plaintext
 * nem ciphertext — so a versao pedida.
 */
export const MASTER_KEY_PROVIDER = Symbol('MASTER_KEY_PROVIDER');

export interface MasterKeyProvider {
  /** Versao que SELA hoje (N). */
  currentVersion(): number;
  /** Versao anterior (N-1) ainda aceita em leitura, ou null. */
  previousVersion(): number | null;
  /**
   * Material de chave (32 bytes) da versao pedida. Lanca SecretVaultError —
   * nunca devolve Buffer vazio nem undefined.
   */
  keyFor(version: number): Buffer;
}

export type SecretVaultErrorCode =
  | 'SECRET_KEY_UNKNOWN_VERSION'
  | 'SECRET_KEY_UNAVAILABLE'
  | 'SECRET_REF_INVALID'
  | 'SECRET_CIPHERTEXT_CORRUPT'
  | 'SECRET_SCOPE_MISMATCH'
  | 'SECRET_EMPTY_VALUE';

/**
 * Erro tipado do cofre. Continua sendo ServiceUnavailableException (503) para
 * manter o contrato HTTP que os callers ja tratam, e a mensagem preserva o
 * prefixo historico "Referência de segredo" porque ha specs e mensagens de
 * operacao ancoradas nele. O `code` e o que um tratador programatico deve ler.
 */
export class SecretVaultError extends ServiceUnavailableException {
  readonly code: SecretVaultErrorCode;
  readonly keyVersion: number | null;
  readonly retryable: boolean;

  constructor(
    code: SecretVaultErrorCode,
    options: { keyVersion?: number | null; retryable?: boolean } = {},
  ) {
    super(`Referência de segredo indisponível ou inválida (${code})`);
    this.name = 'SecretVaultError';
    this.code = code;
    this.keyVersion = options.keyVersion ?? null;
    this.retryable = options.retryable ?? false;
  }
}

export function isSecretVaultError(error: unknown): error is SecretVaultError {
  return error instanceof SecretVaultError;
}

const HEX_256_BIT = /^[a-fA-F0-9]{64}$/;

/**
 * Provider local: material de chave vem do ambiente do processo.
 * SECRETS_MASTER_KEY(_VERSION) e a chave N; SECRETS_MASTER_KEY_PREVIOUS(_VERSION)
 * a N-1, aceita so em leitura ate o rewrap drenar.
 */
@Injectable()
export class EnvMasterKeyProvider implements MasterKeyProvider {
  constructor(private readonly config: ConfigService) {}

  currentVersion(): number {
    const version = Number(
      this.config.get<number>('SECRETS_MASTER_KEY_VERSION', 1),
    );
    return Number.isInteger(version) && version > 0 ? version : 1;
  }

  previousVersion(): number | null {
    const version = this.config.get<number>(
      'SECRETS_MASTER_KEY_PREVIOUS_VERSION',
    );
    if (version === undefined || version === null) return null;
    const numeric = Number(version);
    return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
  }

  keyFor(version: number): Buffer {
    const encoded =
      version === this.currentVersion()
        ? this.config.get<string>('SECRETS_MASTER_KEY')
        : version === this.previousVersion()
          ? this.config.get<string>('SECRETS_MASTER_KEY_PREVIOUS')
          : undefined;
    if (encoded === undefined) {
      throw new SecretVaultError('SECRET_KEY_UNKNOWN_VERSION', {
        keyVersion: version,
      });
    }
    if (!encoded || !HEX_256_BIT.test(encoded)) {
      throw new SecretVaultError('SECRET_KEY_UNAVAILABLE', {
        keyVersion: version,
        retryable: true,
      });
    }
    return Buffer.from(encoded, 'hex');
  }
}
