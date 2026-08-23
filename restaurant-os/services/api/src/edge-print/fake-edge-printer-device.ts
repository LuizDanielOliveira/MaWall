import { createHash } from 'crypto';
import {
  EDGE_PRINT_PROTOCOL_VERSION,
  EdgePrintAck,
  EdgePrintJobEnvelope,
  EdgePrintPairingGrant,
  EdgePrintRejectCode,
  parseEdgePrintJobEnvelope,
} from '@restaurant-os/contracts';
import {
  EdgePrintDeviceCall,
  EdgePrintDevicePort,
  EdgePrintPrinterFault,
  ProcessQueueOptions,
  ProcessedDelivery,
} from './edge-print-device.port';
import { EdgePrintSpoolService } from './edge-print-spool.service';

/**
 * Dispositivo FAKE que fala o protocolo edge-print v1 do lado do agente.
 *
 * Nao e um mock de teste qualquer: e a implementacao de referencia da
 * semantica que o agente fisico tera de reproduzir — validar checksum ANTES
 * de imprimir, deduplicar reentregas pelo livro-razao de jobId e reemitir o
 * MESMO ack, e nunca considerar nada impresso sem confirmar. Os specs
 * vizinhos usam este dispositivo para provar exactly-once, replay de
 * idempotency key e rejeicao de checksum invalido.
 *
 * Falhas de transporte (corrupcao de payload, ack perdido) sao injetadas por
 * `processQueue`, porque na vida real elas acontecem ENTRE spool e
 * dispositivo, nao dentro de nenhum dos dois.
 */

export interface FakePrintedReceipt {
  jobId: string;
  documentType: string;
  attempt: number;
  bytes: Buffer;
}

export class FakeEdgePrinterDevice implements EdgePrintDevicePort {
  /** Tudo que saiu no papel, na ordem. O teste de exactly-once conta aqui. */
  readonly printedReceipts: FakePrintedReceipt[] = [];

  /** Registro das chamadas do laco puxa-imprime-confirma, na ordem. */
  readonly calls: EdgePrintDeviceCall[] = [];

  /**
   * Estado FISICO da impressora. Diferente das falhas de transporte, ele
   * dura ate alguem religar o aparelho ou repor o papel: enquanto estiver
   * setado, todo envelope e rejeitado como PRINTER_ERROR (retryavel) sem
   * encostar no papel.
   */
  private printerFault: EdgePrintPrinterFault | null = null;

  /**
   * Livro-razao duravel do agente: jobId -> ack ja emitido. E ele que
   * transforma o at-least-once do transporte em exactly-once no papel.
   */
  private readonly ackLedger = new Map<string, EdgePrintAck>();

  private grant: EdgePrintPairingGrant | null = null;

  constructor(
    private readonly spool: EdgePrintSpoolService,
    private readonly deviceName = 'fake-thermal-80mm',
  ) {}

  pair(pairingToken: string, now = new Date()): EdgePrintPairingGrant {
    this.grant = this.spool.claimPairing(
      {
        protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
        pairingToken,
        deviceName: this.deviceName,
      },
      now,
    );
    this.calls.push({ name: 'pair' });
    return this.grant;
  }

  /** Impressora sem papel / desligada, ate `clearPrinterFault`. */
  setPrinterFault(fault: EdgePrintPrinterFault): void {
    this.printerFault = fault;
  }

  clearPrinterFault(): void {
    this.printerFault = null;
  }

  get deviceId(): string {
    return this.identity().deviceId;
  }

  /** Credencial que o agente usa no transporte (pull/ack). */
  get credentials(): { deviceId: string; deviceSecret: string } {
    const identity = this.identity();
    return {
      deviceId: identity.deviceId,
      deviceSecret: identity.deviceSecret,
    };
  }

  /**
   * Puxa jobs do spool, processa e confirma. Retorna o que aconteceu com cada
   * entrega para o teste inspecionar.
   */
  processQueue(options: ProcessQueueOptions = {}): ProcessedDelivery[] {
    const identity = this.identity();
    const now = options.now ?? new Date();
    if (options.offline) {
      // Sem rede o agente nem chega ao spool: nenhuma tentativa e consumida
      // e o job continua pendente do lado do servidor.
      this.calls.push({ name: 'pull-skipped-offline' });
      return [];
    }
    const envelopes = this.spool.pull(
      {
        deviceId: identity.deviceId,
        deviceSecret: identity.deviceSecret,
        max: options.max ?? 10,
        ...(options.leaseMs !== undefined ? { leaseMs: options.leaseMs } : {}),
      },
      now,
    );

    return envelopes.map((clean) => {
      this.calls.push({
        name: 'pull',
        jobId: clean.jobId,
        attempt: clean.attempt,
      });
      const envelope = options.corruptPayload ? corruptInTransit(clean) : clean;
      const ack = this.receive(envelope, now);
      let ackDelivered = false;
      if (!options.dropAck) {
        // Ack adulterado no transporte sai daqui como corpo invalido: quem
        // recusa e o contrato do lado do servidor, nao o dispositivo.
        this.spool.ack(
          options.malformAck ? malformAckInTransit(ack) : ack,
          { deviceSecret: identity.deviceSecret },
          now,
        );
        this.calls.push({
          name: 'ack',
          jobId: ack.jobId,
          attempt: ack.attempt,
          outcome: ack.outcome,
          ...(ack.rejectCode !== undefined
            ? { rejectCode: ack.rejectCode }
            : {}),
        });
        ackDelivered = true;
      }
      return { envelope, ack, ackDelivered };
    });
  }

  /**
   * Logica de protocolo do lado do dispositivo para UM envelope. Publica para
   * os testes poderem entregar envelopes adulterados diretamente.
   */
  receive(value: unknown, now = new Date()): EdgePrintAck {
    const identity = this.identity();

    // Um dispositivo v1 diante de um envelope de versao futura nao pode
    // travar nem imprimir: rejeita permanente, e o servidor para de insistir.
    const futureVersion = probeUnsupportedVersion(value);
    if (futureVersion) {
      return this.reject(futureVersion, 'UNSUPPORTED_PROTOCOL_VERSION', now);
    }

    const envelope = parseEdgePrintJobEnvelope(value);
    this.calls.push({
      name: 'receive',
      jobId: envelope.jobId,
      attempt: envelope.attempt,
    });

    // Dedupe antes de encostar na impressora: reentrega de job ja impresso
    // reemite o MESMO ack.
    const remembered = this.ackLedger.get(envelope.jobId);
    if (remembered) return remembered;

    if (this.printerFault) {
      // Falha fisica: nada sai no papel e nada entra no livro-razao, entao a
      // proxima entrega tenta de novo quando o balcao resolver.
      return this.reject(
        envelope,
        'PRINTER_ERROR',
        now,
        undefined,
        this.printerFault === 'PAPER_OUT'
          ? 'Impressora sem papel.'
          : 'Impressora offline.',
      );
    }

    const bytes = Buffer.from(envelope.payloadBase64, 'base64');
    const computed = createHash('sha256').update(bytes).digest('hex');
    if (computed !== envelope.checksumSha256) {
      // Nao imprime bytes que nao consegue provar integros.
      return this.reject(envelope, 'CHECKSUM_MISMATCH', now, computed);
    }

    this.printedReceipts.push({
      jobId: envelope.jobId,
      documentType: envelope.documentType,
      attempt: envelope.attempt,
      bytes,
    });

    const ack: EdgePrintAck = {
      protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
      jobId: envelope.jobId,
      deviceId: identity.deviceId,
      attempt: envelope.attempt,
      outcome: 'PRINTED',
      checksumSha256: computed,
      ackedAt: now.toISOString(),
    };
    this.ackLedger.set(envelope.jobId, ack);
    return ack;
  }

  private reject(
    envelope: EdgePrintJobEnvelope,
    rejectCode: EdgePrintRejectCode,
    now: Date,
    computedChecksum?: string,
    message?: string,
  ): EdgePrintAck {
    return {
      protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
      jobId: envelope.jobId,
      deviceId: this.identity().deviceId,
      attempt: envelope.attempt,
      outcome: 'REJECTED',
      checksumSha256: computedChecksum ?? envelope.checksumSha256,
      rejectCode,
      ...(message !== undefined ? { message } : {}),
      ackedAt: now.toISOString(),
    };
  }

  private identity(): EdgePrintPairingGrant {
    if (!this.grant) {
      throw new Error('Fake device sem pareamento: chame pair() antes.');
    }
    return this.grant;
  }
}

/**
 * Envelope de versao futura que, fora o `protocolVersion`, e bem-formado no
 * contrato v1. E o unico caso em que o dispositivo consegue responder algo
 * util sem confiar cegamente no conteudo.
 */
function probeUnsupportedVersion(value: unknown): EdgePrintJobEnvelope | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (raw.protocolVersion === EDGE_PRINT_PROTOCOL_VERSION) return null;
  if (!Number.isSafeInteger(raw.protocolVersion)) return null;
  try {
    return parseEdgePrintJobEnvelope({
      ...raw,
      protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
    });
  } catch {
    return null;
  }
}

/**
 * Resposta malformada no caminho de volta: o corpo do ack chega ilegivel ao
 * servidor. O checksum e o campo mais exposto a truncamento de transporte.
 */
function malformAckInTransit(ack: EdgePrintAck): Record<string, unknown> {
  return { ...ack, checksumSha256: 'resposta-truncada' };
}

/** Corrupcao de transporte: bytes mudam, o envelope continua bem-formado. */
function corruptInTransit(
  envelope: EdgePrintJobEnvelope,
): EdgePrintJobEnvelope {
  const bytes = Buffer.from(envelope.payloadBase64, 'base64');
  const flipped = Buffer.from(bytes);
  flipped[0] = flipped[0] ^ 0xff;
  return { ...envelope, payloadBase64: flipped.toString('base64') };
}
