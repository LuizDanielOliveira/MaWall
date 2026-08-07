/**
 * Protocolo edge-print v1 — contrato entre o spool server-side e o agente de
 * impressao de borda (hoje, o fake device de teste; amanha, o agente real).
 *
 * Invariantes que este contrato carrega:
 * - Todo job nasce com `idempotencyKey` (dedupe de enfileiramento) e `jobId`
 *   (identidade de entrega). Reenfileirar a mesma chave NUNCA cria job novo.
 * - `checksumSha256` cobre os bytes decodificados de `payloadBase64`; o
 *   dispositivo recalcula antes de imprimir e rejeita divergencia.
 * - Nada e considerado impresso sem um ack `PRINTED` cujo checksum ecoa o do
 *   job. Ack e idempotente: replay nao muda estado nem reimprime.
 * - Pareamento: token de uso unico emitido pelo servidor vira credencial de
 *   dispositivo (id + segredo). Revogacao corta pull/ack imediatamente.
 *
 * O documento humano do protocolo vive em `packages/contracts/PROTOCOL.md`,
 * ao lado deste arquivo. Os dois andam juntos: mudou um, muda o outro.
 */

export const EDGE_PRINT_PROTOCOL_VERSION = 1 as const;

export const EDGE_PRINT_JOB_STATES = [
  "QUEUED",
  "DISPATCHED",
  "ACKED",
  "FAILED",
] as const;

export type EdgePrintJobState = (typeof EDGE_PRINT_JOB_STATES)[number];

/**
 * Maquina de estados do job. `DISPATCHED -> QUEUED` e o caminho de retry
 * (lease expirado ou rejeicao retryavel); `QUEUED -> FAILED` cobre a rejeicao
 * permanente que chega TARDE, depois de o lease expirar e o job ja ter voltado
 * para a fila; `ACKED` e `FAILED` sao terminais.
 */
export const EDGE_PRINT_JOB_TRANSITIONS: Record<
  EdgePrintJobState,
  readonly EdgePrintJobState[]
> = {
  QUEUED: ["DISPATCHED", "FAILED"],
  DISPATCHED: ["ACKED", "QUEUED", "FAILED"],
  ACKED: [],
  FAILED: [],
};

export function canTransitionEdgePrintJob(
  from: EdgePrintJobState,
  to: EdgePrintJobState,
): boolean {
  return (EDGE_PRINT_JOB_TRANSITIONS[from] ?? []).includes(to);
}

export const EDGE_PRINT_ENCODINGS = ["escpos-base64"] as const;
export type EdgePrintEncoding = (typeof EDGE_PRINT_ENCODINGS)[number];

export const EDGE_PRINT_ACK_OUTCOMES = ["PRINTED", "REJECTED"] as const;
export type EdgePrintAckOutcome = (typeof EDGE_PRINT_ACK_OUTCOMES)[number];

export const EDGE_PRINT_REJECT_CODES = [
  "CHECKSUM_MISMATCH",
  "PRINTER_ERROR",
  "UNSUPPORTED_ENCODING",
  "UNSUPPORTED_PROTOCOL_VERSION",
] as const;

export type EdgePrintRejectCode = (typeof EDGE_PRINT_REJECT_CODES)[number];

/**
 * Rejeicoes permanentes derrubam o job direto para FAILED: reentregar os
 * mesmos bytes para o mesmo firmware nunca vai dar resultado diferente.
 * As demais (corrupcao em transito, erro fisico transitorio) voltam para a
 * fila ate esgotar as tentativas.
 */
export const EDGE_PRINT_PERMANENT_REJECT_CODES: readonly EdgePrintRejectCode[] =
  ["UNSUPPORTED_ENCODING", "UNSUPPORTED_PROTOCOL_VERSION"];

export function isRetryableEdgePrintRejectCode(
  code: EdgePrintRejectCode,
): boolean {
  return !EDGE_PRINT_PERMANENT_REJECT_CODES.includes(code);
}

export const EDGE_PRINT_DEVICE_CREDENTIAL_STATUSES = [
  "ACTIVE",
  "REVOKED",
] as const;

export type EdgePrintDeviceCredentialStatus =
  (typeof EDGE_PRINT_DEVICE_CREDENTIAL_STATUSES)[number];

/** Envelope de entrega servidor -> dispositivo. */
export interface EdgePrintJobEnvelope {
  protocolVersion: typeof EDGE_PRINT_PROTOCOL_VERSION;
  jobId: string;
  tenantId: string;
  branchId: string;
  deviceId: string;
  idempotencyKey: string;
  documentType: string;
  encoding: EdgePrintEncoding;
  payloadBase64: string;
  /** SHA-256 (hex minusculo) dos bytes DECODIFICADOS de payloadBase64. */
  checksumSha256: string;
  /** Numero da entrega, comecando em 1. Reentrega incrementa. */
  attempt: number;
  createdAt: string;
  /** Prazo do lease: sem ack ate aqui, o servidor pode reentregar. */
  leaseExpiresAt: string;
}

/** Confirmacao dispositivo -> servidor. Idempotente por jobId. */
export interface EdgePrintAck {
  protocolVersion: typeof EDGE_PRINT_PROTOCOL_VERSION;
  jobId: string;
  deviceId: string;
  /**
   * Eco do `attempt` do envelope que gerou este ack. O servidor usa como
   * fence: `REJECTED` de tentativa ANTERIOR a corrente do job chegou fora de
   * ordem e e ignorado como obsoleto — so o ack da tentativa corrente pode
   * reenfileirar ou falhar o job. `PRINTED` vale em qualquer tentativa:
   * imprimir e sucesso.
   */
  attempt: number;
  outcome: EdgePrintAckOutcome;
  /**
   * Checksum que o DISPOSITIVO computou sobre os bytes recebidos. Em
   * `PRINTED` precisa bater com o do job; em `REJECTED` por corrupcao ele
   * naturalmente diverge e serve de evidencia.
   */
  checksumSha256: string;
  /** Obrigatorio quando outcome = REJECTED; proibido quando PRINTED. */
  rejectCode?: EdgePrintRejectCode;
  message?: string;
  ackedAt: string;
}

/** Pedido de pareamento dispositivo -> servidor (token de uso unico). */
export interface EdgePrintPairingClaim {
  protocolVersion: typeof EDGE_PRINT_PROTOCOL_VERSION;
  pairingToken: string;
  deviceName: string;
}

/**
 * Resposta do pareamento. `deviceSecret` aparece UMA unica vez, aqui; o
 * servidor guarda apenas o hash.
 */
export interface EdgePrintPairingGrant {
  protocolVersion: typeof EDGE_PRINT_PROTOCOL_VERSION;
  deviceId: string;
  deviceSecret: string;
  tenantId: string;
  branchId: string;
  pairedAt: string;
}

export class EdgePrintContractError extends Error {
  readonly code = "EDGE_PRINT_CONTRACT_INVALID";

  constructor(readonly field: string) {
    super(`Campo edge-print invalido: ${field}.`);
    this.name = "EdgePrintContractError";
  }
}

const CHECKSUM_PATTERN = /^[0-9a-f]{64}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export function isEdgePrintChecksum(value: unknown): value is string {
  return typeof value === "string" && CHECKSUM_PATTERN.test(value);
}

export function parseEdgePrintJobEnvelope(
  value: unknown,
): EdgePrintJobEnvelope {
  const raw = object(value, "envelope");
  requireProtocolVersion(raw.protocolVersion);
  const encoding = text(raw.encoding, "encoding") as EdgePrintEncoding;
  if (!EDGE_PRINT_ENCODINGS.includes(encoding)) invalid("encoding");
  return {
    protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
    jobId: text(raw.jobId, "jobId", 191),
    tenantId: text(raw.tenantId, "tenantId", 191),
    branchId: text(raw.branchId, "branchId", 191),
    deviceId: text(raw.deviceId, "deviceId", 191),
    idempotencyKey: text(raw.idempotencyKey, "idempotencyKey", 191),
    documentType: text(raw.documentType, "documentType", 64),
    encoding,
    payloadBase64: base64(raw.payloadBase64, "payloadBase64"),
    checksumSha256: checksum(raw.checksumSha256, "checksumSha256"),
    attempt: positiveInteger(raw.attempt, "attempt"),
    createdAt: iso(raw.createdAt, "createdAt"),
    leaseExpiresAt: iso(raw.leaseExpiresAt, "leaseExpiresAt"),
  };
}

export function parseEdgePrintAck(value: unknown): EdgePrintAck {
  const raw = object(value, "ack");
  requireProtocolVersion(raw.protocolVersion);
  const outcome = text(raw.outcome, "outcome") as EdgePrintAckOutcome;
  if (!EDGE_PRINT_ACK_OUTCOMES.includes(outcome)) invalid("outcome");
  let rejectCode: EdgePrintRejectCode | undefined;
  if (outcome === "REJECTED") {
    const parsed = text(raw.rejectCode, "rejectCode") as EdgePrintRejectCode;
    if (!EDGE_PRINT_REJECT_CODES.includes(parsed)) invalid("rejectCode");
    rejectCode = parsed;
  } else if (raw.rejectCode !== undefined) {
    invalid("rejectCode");
  }
  const message =
    raw.message === undefined ? undefined : text(raw.message, "message", 240);
  return {
    protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
    jobId: text(raw.jobId, "jobId", 191),
    deviceId: text(raw.deviceId, "deviceId", 191),
    attempt: positiveInteger(raw.attempt, "attempt"),
    outcome,
    checksumSha256: checksum(raw.checksumSha256, "checksumSha256"),
    ...(rejectCode !== undefined ? { rejectCode } : {}),
    ...(message !== undefined ? { message } : {}),
    ackedAt: iso(raw.ackedAt, "ackedAt"),
  };
}

export function parseEdgePrintPairingClaim(
  value: unknown,
): EdgePrintPairingClaim {
  const raw = object(value, "pairingClaim");
  requireProtocolVersion(raw.protocolVersion);
  return {
    protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
    pairingToken: text(raw.pairingToken, "pairingToken", 191),
    deviceName: text(raw.deviceName, "deviceName", 120),
  };
}

export function parseEdgePrintPairingGrant(
  value: unknown,
): EdgePrintPairingGrant {
  const raw = object(value, "pairingGrant");
  requireProtocolVersion(raw.protocolVersion);
  return {
    protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
    deviceId: text(raw.deviceId, "deviceId", 191),
    deviceSecret: text(raw.deviceSecret, "deviceSecret", 191),
    tenantId: text(raw.tenantId, "tenantId", 191),
    branchId: text(raw.branchId, "branchId", 191),
    pairedAt: iso(raw.pairedAt, "pairedAt"),
  };
}

function requireProtocolVersion(value: unknown) {
  if (value !== EDGE_PRINT_PROTOCOL_VERSION) invalid("protocolVersion");
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid(field);
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string, max = 64): string {
  if (
    typeof value !== "string" ||
    value.trim() !== value ||
    value.length < 1 ||
    value.length > max
  ) {
    invalid(field);
  }
  return value;
}

function base64(value: unknown, field: string): string {
  const parsed = text(value, field, 5 * 1024 * 1024);
  if (parsed.length % 4 !== 0 || !BASE64_PATTERN.test(parsed)) invalid(field);
  return parsed;
}

function checksum(value: unknown, field: string): string {
  if (!isEdgePrintChecksum(value)) invalid(field);
  return value;
}

function positiveInteger(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || Number(value) <= 0) invalid(field);
  return Number(value);
}

function iso(value: unknown, field: string): string {
  const parsed = text(value, field, 64);
  const date = new Date(parsed);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== parsed)
    invalid(field);
  return parsed;
}

function invalid(field: string): never {
  throw new EdgePrintContractError(field);
}
