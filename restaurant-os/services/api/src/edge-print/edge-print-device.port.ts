import {
  EdgePrintAck,
  EdgePrintJobEnvelope,
  EdgePrintPairingGrant,
} from '@restaurant-os/contracts';

/**
 * EDGE-PRINT-FOUNDATION-001 — porta do lado do DISPOSITIVO no protocolo
 * edge-print v1.
 *
 * O spool NAO depende desta porta: ele so troca mensagens do contrato
 * (envelope na saida, ack na entrada) e autentica por credencial. A porta
 * existe para o outro lado — o agente de borda, hoje o fake dos specs e
 * amanha o binario real — ter um alvo tipado unico. Qualquer implementacao
 * que respeite estas assinaturas pluga no mesmo spool sem tocar no servidor.
 */

/** Falha FISICA da impressora, persistente ate alguem resolver no balcao. */
export type EdgePrintPrinterFault = 'OFFLINE' | 'PAPER_OUT';

export interface ProcessQueueOptions {
  now?: Date;
  max?: number;
  leaseMs?: number;
  /** Corrompe os bytes em transito (o checksum do envelope nao bate mais). */
  corruptPayload?: boolean;
  /** Imprime mas perde o ack no caminho de volta (simula queda de rede). */
  dropAck?: boolean;
  /**
   * Agente sem rede: nem chega a puxar da fila. Nenhuma tentativa e
   * consumida e o job continua pendente no servidor.
   */
  offline?: boolean;
  /**
   * Resposta malformada: o ack sai adulterado do transporte e o servidor
   * precisa recusa-lo pelo contrato, sem marcar nada como impresso.
   */
  malformAck?: boolean;
}

export interface ProcessedDelivery {
  envelope: EdgePrintJobEnvelope;
  ack: EdgePrintAck;
  ackDelivered: boolean;
}

/** Nomes das chamadas que o dispositivo registra para inspecao dos testes. */
export type EdgePrintDeviceCallName =
  'pair' | 'pull' | 'pull-skipped-offline' | 'receive' | 'ack';

export interface EdgePrintDeviceCall {
  name: EdgePrintDeviceCallName;
  jobId?: string;
  attempt?: number;
  outcome?: EdgePrintAck['outcome'];
  rejectCode?: EdgePrintAck['rejectCode'];
}

export interface EdgePrintDevicePort {
  /** Identidade concedida no pareamento. */
  readonly deviceId: string;
  /** Credencial usada no transporte (pull/ack). */
  readonly credentials: { deviceId: string; deviceSecret: string };
  pair(pairingToken: string, now?: Date): EdgePrintPairingGrant;
  /** Logica de protocolo para UM envelope; nunca imprime sem checksum ok. */
  receive(envelope: unknown, now?: Date): EdgePrintAck;
  /** Laco puxa-imprime-confirma do agente. */
  processQueue(options?: ProcessQueueOptions): ProcessedDelivery[];
}
