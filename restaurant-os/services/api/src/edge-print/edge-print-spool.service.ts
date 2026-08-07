import { Injectable } from '@nestjs/common';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import {
  EDGE_PRINT_PROTOCOL_VERSION,
  EdgePrintJobEnvelope,
  EdgePrintJobState,
  EdgePrintPairingGrant,
  canTransitionEdgePrintJob,
  isRetryableEdgePrintRejectCode,
  parseEdgePrintAck,
  parseEdgePrintJobEnvelope,
  parseEdgePrintPairingClaim,
  parseEdgePrintPairingGrant,
} from '@restaurant-os/contracts';

/**
 * EDGE-PRINT-FOUNDATION-001 — spool server-side do protocolo edge-print v1.
 *
 * Fonte de verdade dos print jobs: estados, leases, tentativas, pareamento e
 * revogacao de dispositivos. O protocolo (envelope, ack, checksum,
 * idempotencia) vive em `@restaurant-os/contracts` e esta documentado em
 * `packages/contracts/PROTOCOL.md`.
 *
 * PERSISTENCIA: em memoria, de proposito. Esta frente e proibida de criar
 * migracao; os models duraveis (EdgeDevice/EdgeDeviceCredential/PrintJob/
 * PrintAttempt) estao registrados como followup de schema. A semantica aqui
 * (exactly-once por ack + dedupe, replay de idempotency key, lease/retry)
 * NAO muda quando a persistencia chegar — os specs vizinhos sao o contrato.
 */

export type EdgePrintSpoolErrorCode =
  | 'PAIRING_TOKEN_INVALID'
  | 'DEVICE_AUTH_FAILED'
  | 'DEVICE_REVOKED'
  | 'DEVICE_NOT_FOUND'
  | 'DEVICE_TENANT_MISMATCH'
  | 'JOB_NOT_FOUND'
  | 'JOB_DEVICE_MISMATCH'
  | 'ACK_CHECKSUM_MISMATCH'
  | 'EMPTY_PAYLOAD'
  | 'IDEMPOTENCY_KEY_INVALID'
  | 'DOCUMENT_TYPE_INVALID';

export class EdgePrintSpoolError extends Error {
  constructor(
    readonly code: EdgePrintSpoolErrorCode,
    message?: string,
  ) {
    super(message ?? `Spool edge-print recusou a operacao: ${code}.`);
    this.name = 'EdgePrintSpoolError';
  }
}

export interface EdgePrintJobSnapshot {
  jobId: string;
  tenantId: string;
  branchId: string;
  deviceId: string;
  idempotencyKey: string;
  documentType: string;
  state: EdgePrintJobState;
  attempts: number;
  maxAttempts: number;
  checksumSha256: string;
  createdAt: string;
  updatedAt: string;
  leaseExpiresAt: string | null;
  printedAt: string | null;
  failureCode: string | null;
}

export interface EdgePrintDeviceSnapshot {
  deviceId: string;
  tenantId: string;
  branchId: string;
  deviceName: string;
  status: 'ACTIVE' | 'REVOKED';
  pairedAt: string;
  revokedAt: string | null;
}

export interface EnqueuePrintJobInput {
  tenantId: string;
  branchId: string;
  deviceId: string;
  documentType: string;
  idempotencyKey: string;
  payload: Uint8Array;
  maxAttempts?: number;
}

export interface EdgePrintAckResult {
  jobId: string;
  state: EdgePrintJobState;
  /**
   * true quando o ack nao mudou nada: replay de um ack ja aplicado OU um
   * REJECTED obsoleto barrado pelo fence de tentativa (`stale`).
   */
  replay: boolean;
  /**
   * true quando um REJECTED de tentativa ANTERIOR a corrente chegou fora de
   * ordem e foi ignorado. So o ack da tentativa corrente decide o job.
   */
  stale?: boolean;
}

interface JobRecord {
  jobId: string;
  tenantId: string;
  branchId: string;
  deviceId: string;
  idempotencyKey: string;
  documentType: string;
  payloadBase64: string;
  checksumSha256: string;
  state: EdgePrintJobState;
  attempts: number;
  maxAttempts: number;
  seq: number;
  createdAt: Date;
  updatedAt: Date;
  leaseExpiresAt: Date | null;
  printedAt: Date | null;
  failureCode: string | null;
}

interface DeviceRecord {
  deviceId: string;
  tenantId: string;
  branchId: string;
  deviceName: string;
  secretHash: Buffer;
  status: 'ACTIVE' | 'REVOKED';
  pairedAt: Date;
  revokedAt: Date | null;
}

interface PairingTokenRecord {
  tenantId: string;
  branchId: string;
  expiresAt: Date;
  usedAt: Date | null;
}

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_LEASE_MS = 30_000;
const DEFAULT_PAIRING_TTL_MS = 10 * 60_000;

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function sha256Buffer(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

@Injectable()
export class EdgePrintSpoolService {
  private readonly jobs = new Map<string, JobRecord>();
  private readonly jobIdByDedupeKey = new Map<string, string>();
  private readonly devices = new Map<string, DeviceRecord>();
  private readonly pairingTokens = new Map<string, PairingTokenRecord>();
  private seq = 0;

  // ── Pareamento e revogacao ────────────────────────────────────────────────

  createPairingToken(
    input: { tenantId: string; branchId: string; ttlMs?: number },
    now = new Date(),
  ): { pairingToken: string; expiresAt: string } {
    const pairingToken = randomBytes(24).toString('hex');
    const expiresAt = new Date(
      now.getTime() + (input.ttlMs ?? DEFAULT_PAIRING_TTL_MS),
    );
    this.pairingTokens.set(sha256Hex(sha256Buffer(pairingToken)), {
      tenantId: input.tenantId,
      branchId: input.branchId,
      expiresAt,
      usedAt: null,
    });
    return { pairingToken, expiresAt: expiresAt.toISOString() };
  }

  claimPairing(value: unknown, now = new Date()): EdgePrintPairingGrant {
    const claim = parseEdgePrintPairingClaim(value);
    const tokenKey = sha256Hex(sha256Buffer(claim.pairingToken));
    const token = this.pairingTokens.get(tokenKey);
    // Fail-closed: desconhecido, usado e expirado respondem o MESMO codigo
    // para nao vazar qual token existe.
    if (!token || token.usedAt !== null || token.expiresAt <= now) {
      throw new EdgePrintSpoolError('PAIRING_TOKEN_INVALID');
    }
    token.usedAt = now;

    const deviceId = randomUUID();
    const deviceSecret = randomBytes(32).toString('hex');
    this.devices.set(deviceId, {
      deviceId,
      tenantId: token.tenantId,
      branchId: token.branchId,
      deviceName: claim.deviceName,
      secretHash: sha256Buffer(deviceSecret),
      status: 'ACTIVE',
      pairedAt: now,
      revokedAt: null,
    });

    return parseEdgePrintPairingGrant({
      protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
      deviceId,
      deviceSecret,
      tenantId: token.tenantId,
      branchId: token.branchId,
      pairedAt: now.toISOString(),
    });
  }

  revokeDevice(tenantId: string, deviceId: string, now = new Date()): void {
    const device = this.devices.get(deviceId);
    if (!device || device.tenantId !== tenantId) {
      throw new EdgePrintSpoolError('DEVICE_NOT_FOUND');
    }
    if (device.status === 'REVOKED') return; // idempotente
    device.status = 'REVOKED';
    device.revokedAt = now;
  }

  getDevice(
    tenantId: string,
    deviceId: string,
  ): EdgePrintDeviceSnapshot | null {
    const device = this.devices.get(deviceId);
    if (!device || device.tenantId !== tenantId) return null;
    return {
      deviceId: device.deviceId,
      tenantId: device.tenantId,
      branchId: device.branchId,
      deviceName: device.deviceName,
      status: device.status,
      pairedAt: device.pairedAt.toISOString(),
      revokedAt: device.revokedAt ? device.revokedAt.toISOString() : null,
    };
  }

  // ── Fila ──────────────────────────────────────────────────────────────────

  enqueue(
    input: EnqueuePrintJobInput,
    now = new Date(),
  ): { job: EdgePrintJobSnapshot; created: boolean } {
    if (!isShortText(input.idempotencyKey, 191)) {
      throw new EdgePrintSpoolError('IDEMPOTENCY_KEY_INVALID');
    }
    if (!isShortText(input.documentType, 64)) {
      throw new EdgePrintSpoolError('DOCUMENT_TYPE_INVALID');
    }
    if (input.payload.length === 0) {
      throw new EdgePrintSpoolError('EMPTY_PAYLOAD');
    }
    const device = this.devices.get(input.deviceId);
    if (!device) throw new EdgePrintSpoolError('DEVICE_NOT_FOUND');
    if (
      device.tenantId !== input.tenantId ||
      device.branchId !== input.branchId
    ) {
      throw new EdgePrintSpoolError('DEVICE_TENANT_MISMATCH');
    }
    if (device.status === 'REVOKED') {
      throw new EdgePrintSpoolError('DEVICE_REVOKED');
    }

    // Idempotencia de enfileiramento: mesma chave => MESMO job, em qualquer
    // estado. Um job ja ACKED reapresentado aqui NUNCA vira reimpressao.
    const dedupeKey = `${input.tenantId}\u0000${input.idempotencyKey}`;
    const existingId = this.jobIdByDedupeKey.get(dedupeKey);
    if (existingId) {
      const existing = this.jobs.get(existingId);
      if (existing) return { job: this.snapshot(existing), created: false };
    }

    const job: JobRecord = {
      jobId: randomUUID(),
      tenantId: input.tenantId,
      branchId: input.branchId,
      deviceId: input.deviceId,
      idempotencyKey: input.idempotencyKey,
      documentType: input.documentType,
      payloadBase64: Buffer.from(input.payload).toString('base64'),
      checksumSha256: sha256Hex(input.payload),
      state: 'QUEUED',
      attempts: 0,
      maxAttempts: input.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
      seq: ++this.seq,
      createdAt: now,
      updatedAt: now,
      leaseExpiresAt: null,
      printedAt: null,
      failureCode: null,
    };
    this.jobs.set(job.jobId, job);
    this.jobIdByDedupeKey.set(dedupeKey, job.jobId);
    return { job: this.snapshot(job), created: true };
  }

  /**
   * Entrega jobs QUEUED do dispositivo sob lease. Reentrega (retry) acontece
   * quando o lease anterior expira sem ack — cada entrega consome uma
   * tentativa.
   */
  pull(
    input: {
      deviceId: string;
      deviceSecret: string;
      max?: number;
      leaseMs?: number;
    },
    now = new Date(),
  ): EdgePrintJobEnvelope[] {
    const device = this.authenticate(input.deviceId, input.deviceSecret);
    this.expireLeases(now);

    const max = Math.max(1, input.max ?? 1);
    const leaseMs = input.leaseMs ?? DEFAULT_LEASE_MS;
    const queued = [...this.jobs.values()]
      .filter(
        (job) => job.deviceId === device.deviceId && job.state === 'QUEUED',
      )
      .sort((a, b) => a.seq - b.seq)
      .slice(0, max);

    return queued.map((job) => {
      this.transition(job, 'DISPATCHED', now);
      job.attempts += 1;
      job.leaseExpiresAt = new Date(now.getTime() + leaseMs);
      // Cinto e suspensorio: o servidor nunca emite envelope fora do contrato.
      return parseEdgePrintJobEnvelope({
        protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
        jobId: job.jobId,
        tenantId: job.tenantId,
        branchId: job.branchId,
        deviceId: job.deviceId,
        idempotencyKey: job.idempotencyKey,
        documentType: job.documentType,
        encoding: 'escpos-base64',
        payloadBase64: job.payloadBase64,
        checksumSha256: job.checksumSha256,
        attempt: job.attempts,
        createdAt: job.createdAt.toISOString(),
        leaseExpiresAt: job.leaseExpiresAt.toISOString(),
      });
    });
  }

  /**
   * Aplica um ack do dispositivo. Idempotente por jobId: replay de um ack ja
   * aplicado devolve o estado atual com `replay: true` e nao muda nada.
   * REJECTED e cercado pelo fence de tentativa: so o ack da tentativa
   * corrente pode reenfileirar ou falhar o job (ver `EdgePrintAckResult`).
   */
  ack(
    value: unknown,
    auth: { deviceSecret: string },
    now = new Date(),
  ): EdgePrintAckResult {
    const ack = parseEdgePrintAck(value);
    this.authenticate(ack.deviceId, auth.deviceSecret);

    const job = this.jobs.get(ack.jobId);
    if (!job) throw new EdgePrintSpoolError('JOB_NOT_FOUND');
    if (job.deviceId !== ack.deviceId) {
      throw new EdgePrintSpoolError('JOB_DEVICE_MISMATCH');
    }

    if (job.state === 'ACKED' || job.state === 'FAILED') {
      return { jobId: job.jobId, state: job.state, replay: true };
    }

    if (ack.outcome === 'PRINTED') {
      // O eco do checksum e a prova de que o dispositivo imprimiu OS BYTES
      // DESTE job. Eco divergente nao confirma nada: o job segue como esta.
      if (ack.checksumSha256 !== job.checksumSha256) {
        throw new EdgePrintSpoolError('ACK_CHECKSUM_MISMATCH');
      }
      // Ack tardio (lease expirou e o job voltou para QUEUED) tambem conta:
      // aceitar aqui e o que evita reimpressao por lentidao de rede.
      this.transition(job, 'ACKED', now, { allowLateAck: true });
      job.printedAt = now;
      job.leaseExpiresAt = null;
      job.failureCode = null;
      return { jobId: job.jobId, state: job.state, replay: false };
    }

    // Fencing por tentativa: um REJECTED de tentativa ANTERIOR a corrente
    // chegou fora de ordem (a rede reordena) e nao decide o destino da
    // entrega mais nova — aplicado, ele falharia o job no teto de tentativas
    // (engolindo o PRINTED genuino em transito) ou derrubaria o lease vivo
    // da tentativa em voo (entrega extra). PRINTED tardio continua aceito em
    // qualquer tentativa, acima: imprimir e sucesso.
    if (ack.attempt < job.attempts) {
      return { jobId: job.jobId, state: job.state, replay: true, stale: true };
    }

    const rejectCode = ack.rejectCode ?? 'PRINTER_ERROR';
    if (!isRetryableEdgePrintRejectCode(rejectCode)) {
      this.fail(job, rejectCode, now);
      return { jobId: job.jobId, state: job.state, replay: false };
    }
    if (job.attempts >= job.maxAttempts) {
      this.fail(job, rejectCode, now);
      return { jobId: job.jobId, state: job.state, replay: false };
    }
    if (job.state === 'DISPATCHED') this.transition(job, 'QUEUED', now);
    job.leaseExpiresAt = null;
    job.failureCode = rejectCode;
    return { jobId: job.jobId, state: job.state, replay: false };
  }

  /**
   * Devolve para a fila (ou falha, se esgotou) todo job DISPATCHED cujo lease
   * venceu. Tambem roda de forma preguicosa dentro de `pull`.
   */
  expireLeases(now = new Date()): number {
    let expired = 0;
    for (const job of this.jobs.values()) {
      if (job.state !== 'DISPATCHED') continue;
      if (!job.leaseExpiresAt || job.leaseExpiresAt > now) continue;
      expired += 1;
      if (job.attempts >= job.maxAttempts) {
        this.fail(job, 'LEASE_EXPIRED_EXHAUSTED', now);
      } else {
        this.transition(job, 'QUEUED', now);
        job.leaseExpiresAt = null;
      }
    }
    return expired;
  }

  // ── Leitura (tenant-scoped) ──────────────────────────────────────────────

  getJob(tenantId: string, jobId: string): EdgePrintJobSnapshot | null {
    const job = this.jobs.get(jobId);
    if (!job || job.tenantId !== tenantId) return null;
    return this.snapshot(job);
  }

  listJobs(
    tenantId: string,
    filter?: { branchId?: string; state?: EdgePrintJobState },
  ): EdgePrintJobSnapshot[] {
    return [...this.jobs.values()]
      .filter(
        (job) =>
          job.tenantId === tenantId &&
          (!filter?.branchId || job.branchId === filter.branchId) &&
          (!filter?.state || job.state === filter.state),
      )
      .sort((a, b) => a.seq - b.seq)
      .map((job) => this.snapshot(job));
  }

  // ── Internos ─────────────────────────────────────────────────────────────

  private authenticate(deviceId: string, deviceSecret: string): DeviceRecord {
    const device = this.devices.get(deviceId);
    if (!device) throw new EdgePrintSpoolError('DEVICE_AUTH_FAILED');
    const candidate = sha256Buffer(deviceSecret);
    if (!timingSafeEqual(candidate, device.secretHash)) {
      throw new EdgePrintSpoolError('DEVICE_AUTH_FAILED');
    }
    if (device.status === 'REVOKED') {
      throw new EdgePrintSpoolError('DEVICE_REVOKED');
    }
    return device;
  }

  private transition(
    job: JobRecord,
    to: EdgePrintJobState,
    now: Date,
    options?: { allowLateAck: boolean },
  ): void {
    const lateAck =
      options?.allowLateAck === true &&
      job.state === 'QUEUED' &&
      to === 'ACKED';
    if (!lateAck && !canTransitionEdgePrintJob(job.state, to)) {
      // Transicao invalida e bug do spool, nao condicao de corrida aceitavel.
      throw new Error(
        `Transicao invalida de print job: ${job.state} -> ${to} (${job.jobId}).`,
      );
    }
    job.state = to;
    job.updatedAt = now;
  }

  private fail(job: JobRecord, failureCode: string, now: Date): void {
    this.transition(job, 'FAILED', now);
    job.failureCode = failureCode;
    job.leaseExpiresAt = null;
  }

  private snapshot(job: JobRecord): EdgePrintJobSnapshot {
    return {
      jobId: job.jobId,
      tenantId: job.tenantId,
      branchId: job.branchId,
      deviceId: job.deviceId,
      idempotencyKey: job.idempotencyKey,
      documentType: job.documentType,
      state: job.state,
      attempts: job.attempts,
      maxAttempts: job.maxAttempts,
      checksumSha256: job.checksumSha256,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
      leaseExpiresAt: job.leaseExpiresAt
        ? job.leaseExpiresAt.toISOString()
        : null,
      printedAt: job.printedAt ? job.printedAt.toISOString() : null,
      failureCode: job.failureCode,
    };
  }
}

function isShortText(value: unknown, max: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim() === value &&
    value.length >= 1 &&
    value.length <= max
  );
}
