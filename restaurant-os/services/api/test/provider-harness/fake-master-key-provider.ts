import {
  SecretVaultError,
  type MasterKeyProvider,
} from '../../src/secrets/master-key.provider';

/**
 * KMS FALSO do cofre de segredos (SEC-VAULT-001).
 *
 * Implementa a porta MasterKeyProvider que o SecretResolverService consome e
 * REGISTRA cada pedido de chave — e assim que um spec prova que o cofre so
 * fala com a interface (nunca com ConfigService) e que pede a versao certa
 * (N para selar, a versao gravada na ref para abrir).
 *
 * Matriz de falha (mesmo vocabulario do ScriptedTransport): `timeout` e
 * `upstream` rejeitam com SecretVaultError SECRET_KEY_UNAVAILABLE retryable
 * (o que um KMS fora do ar produz); `wrong-material` devolve 32 bytes que NAO
 * sao a chave da versao (KMS respondeu, mas com material trocado) — o GCM tem
 * de recusar, nunca devolver plaintext errado. As falhas sao por CHAMADA,
 * enfileiradas: o teste decide em qual pedido o KMS cai.
 */
export type FakeKmsFault = 'timeout' | 'upstream' | 'wrong-material';

export interface FakeKmsCall {
  op: 'currentVersion' | 'previousVersion' | 'keyFor';
  version?: number;
  outcome: 'ok' | FakeKmsFault | 'unknown-version';
}

export class FakeMasterKeyProvider implements MasterKeyProvider {
  readonly calls: FakeKmsCall[] = [];
  private readonly faults: (FakeKmsFault | 'ok')[] = [];
  private readonly keys: Map<number, Buffer>;

  constructor(
    private readonly versions: { current: number; previous: number | null },
    material: Record<number, string>,
  ) {
    this.keys = new Map(
      Object.entries(material).map(([version, hex]) => [
        Number(version),
        Buffer.from(hex, 'hex'),
      ]),
    );
  }

  /**
   * Enfileira desfechos para os PROXIMOS pedidos de `keyFor`, na ordem.
   * 'ok' deixa a chamada passar — serve para posicionar a queda do KMS no
   * meio de uma sequencia (ex.: 4 pedidos bons e o 5o em timeout).
   */
  failNext(...faults: (FakeKmsFault | 'ok')[]): void {
    this.faults.push(...faults);
  }

  /** Promove uma versao nova (N+1) mantendo a anterior legivel. */
  rotateTo(version: number, hex: string): void {
    this.keys.set(version, Buffer.from(hex, 'hex'));
    this.versions.previous = this.versions.current;
    this.versions.current = version;
  }

  /** Revoga a chave anterior: N-1 deixa de existir no inventario. */
  revokePrevious(): void {
    if (this.versions.previous !== null)
      this.keys.delete(this.versions.previous);
    this.versions.previous = null;
  }

  keyForCalls(): FakeKmsCall[] {
    return this.calls.filter((call) => call.op === 'keyFor');
  }

  currentVersion(): number {
    this.calls.push({ op: 'currentVersion', outcome: 'ok' });
    return this.versions.current;
  }

  previousVersion(): number | null {
    this.calls.push({ op: 'previousVersion', outcome: 'ok' });
    return this.versions.previous;
  }

  keyFor(version: number): Buffer {
    const fault = this.faults.shift();
    if (fault === 'timeout' || fault === 'upstream') {
      this.calls.push({ op: 'keyFor', version, outcome: fault });
      throw new SecretVaultError('SECRET_KEY_UNAVAILABLE', {
        keyVersion: version,
        retryable: true,
      });
    }
    const known =
      version === this.versions.current || version === this.versions.previous;
    const key = known ? this.keys.get(version) : undefined;
    if (!key) {
      this.calls.push({ op: 'keyFor', version, outcome: 'unknown-version' });
      throw new SecretVaultError('SECRET_KEY_UNKNOWN_VERSION', {
        keyVersion: version,
      });
    }
    if (fault === 'wrong-material') {
      this.calls.push({ op: 'keyFor', version, outcome: fault });
      return Buffer.from('ff'.repeat(32), 'hex');
    }
    this.calls.push({ op: 'keyFor', version, outcome: 'ok' });
    return Buffer.from(key);
  }
}
