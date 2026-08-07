import {
  EDGE_PRINT_PROTOCOL_VERSION,
  EdgePrintContractError,
  canTransitionEdgePrintJob,
  isEdgePrintChecksum,
  isRetryableEdgePrintRejectCode,
  parseEdgePrintAck,
  parseEdgePrintJobEnvelope,
  parseEdgePrintPairingClaim,
  parseEdgePrintPairingGrant,
} from "./edge-print.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function expectRejection(fn: () => unknown, message: string) {
  let rejected = false;
  try {
    fn();
  } catch (error) {
    rejected = error instanceof EdgePrintContractError;
  }
  assert(rejected, message);
}

assert(EDGE_PRINT_PROTOCOL_VERSION === 1, "protocol version drifted");

const validChecksum = "a".repeat(64);

const validEnvelope = {
  protocolVersion: 1,
  jobId: "job-1",
  tenantId: "tenant-1",
  branchId: "branch-1",
  deviceId: "device-1",
  idempotencyKey: "kitchen-ticket:order-1:v1",
  documentType: "kitchen-ticket",
  encoding: "escpos-base64",
  payloadBase64: "SGVsbG8=",
  checksumSha256: validChecksum,
  attempt: 1,
  createdAt: "2026-08-06T12:00:00.000Z",
  leaseExpiresAt: "2026-08-06T12:00:30.000Z",
} as const;

{
  const parsed = parseEdgePrintJobEnvelope(validEnvelope);
  assert(parsed.jobId === "job-1", "valid envelope was rejected");
  assert(parsed.attempt === 1, "attempt was not preserved");
}

const invalidEnvelopes: Array<[string, unknown]> = [
  ["protocolVersion", { ...validEnvelope, protocolVersion: 2 }],
  ["encoding", { ...validEnvelope, encoding: "escpos-raw" }],
  ["payloadBase64 empty", { ...validEnvelope, payloadBase64: "" }],
  ["payloadBase64 charset", { ...validEnvelope, payloadBase64: "abc!" }],
  ["payloadBase64 padding", { ...validEnvelope, payloadBase64: "abcde" }],
  ["checksum uppercase", { ...validEnvelope, checksumSha256: "A".repeat(64) }],
  ["checksum short", { ...validEnvelope, checksumSha256: "ab" }],
  ["attempt zero", { ...validEnvelope, attempt: 0 }],
  ["attempt float", { ...validEnvelope, attempt: 1.5 }],
  ["createdAt loose", { ...validEnvelope, createdAt: "2026-08-06" }],
  ["tenantId blank", { ...validEnvelope, tenantId: " " }],
];

for (const [field, envelope] of invalidEnvelopes) {
  expectRejection(
    () => parseEdgePrintJobEnvelope(envelope),
    `envelope with invalid ${field} was accepted`,
  );
}

const validAck = {
  protocolVersion: 1,
  jobId: "job-1",
  deviceId: "device-1",
  attempt: 1,
  outcome: "PRINTED",
  checksumSha256: validChecksum,
  ackedAt: "2026-08-06T12:00:05.000Z",
} as const;

{
  const parsed = parseEdgePrintAck(validAck);
  assert(parsed.outcome === "PRINTED", "valid PRINTED ack was rejected");
  assert(parsed.rejectCode === undefined, "rejectCode leaked into PRINTED");
}

{
  const parsed = parseEdgePrintAck({
    ...validAck,
    outcome: "REJECTED",
    rejectCode: "CHECKSUM_MISMATCH",
    message: "checksum divergiu",
  });
  assert(
    parsed.rejectCode === "CHECKSUM_MISMATCH",
    "valid REJECTED ack was rejected",
  );
}

expectRejection(
  () => parseEdgePrintAck({ ...validAck, outcome: "REJECTED" }),
  "REJECTED ack without rejectCode was accepted",
);

expectRejection(
  () => parseEdgePrintAck({ ...validAck, rejectCode: "PRINTER_ERROR" }),
  "PRINTED ack with rejectCode was accepted",
);

expectRejection(
  () =>
    parseEdgePrintAck({
      ...validAck,
      outcome: "REJECTED",
      rejectCode: "OUT_OF_INK",
    }),
  "unknown rejectCode was accepted",
);

expectRejection(
  () => parseEdgePrintAck({ ...validAck, outcome: "MAYBE" }),
  "unknown outcome was accepted",
);

{
  const claim = parseEdgePrintPairingClaim({
    protocolVersion: 1,
    pairingToken: "tok-1",
    deviceName: "Impressora cozinha",
  });
  assert(claim.pairingToken === "tok-1", "valid pairing claim was rejected");
}

expectRejection(
  () =>
    parseEdgePrintPairingClaim({
      protocolVersion: 1,
      pairingToken: "",
      deviceName: "x",
    }),
  "empty pairing token was accepted",
);

{
  const grant = parseEdgePrintPairingGrant({
    protocolVersion: 1,
    deviceId: "device-1",
    deviceSecret: "secret-1",
    tenantId: "tenant-1",
    branchId: "branch-1",
    pairedAt: "2026-08-06T12:00:00.000Z",
  });
  assert(grant.deviceId === "device-1", "valid pairing grant was rejected");
}

// Maquina de estados: retries voltam para a fila, terminais nao andam.
assert(canTransitionEdgePrintJob("QUEUED", "DISPATCHED"), "QUEUED->DISPATCHED");
assert(canTransitionEdgePrintJob("DISPATCHED", "ACKED"), "DISPATCHED->ACKED");
assert(canTransitionEdgePrintJob("DISPATCHED", "QUEUED"), "retry transition");
assert(canTransitionEdgePrintJob("DISPATCHED", "FAILED"), "DISPATCHED->FAILED");
assert(!canTransitionEdgePrintJob("QUEUED", "ACKED"), "ack without dispatch");
assert(!canTransitionEdgePrintJob("ACKED", "QUEUED"), "ACKED is terminal");
assert(!canTransitionEdgePrintJob("FAILED", "QUEUED"), "FAILED is terminal");

assert(
  isRetryableEdgePrintRejectCode("CHECKSUM_MISMATCH"),
  "checksum mismatch must be retryable",
);
assert(
  isRetryableEdgePrintRejectCode("PRINTER_ERROR"),
  "printer error must be retryable",
);
assert(
  !isRetryableEdgePrintRejectCode("UNSUPPORTED_ENCODING"),
  "unsupported encoding must be permanent",
);
assert(
  !isRetryableEdgePrintRejectCode("UNSUPPORTED_PROTOCOL_VERSION"),
  "unsupported protocol version must be permanent",
);

assert(isEdgePrintChecksum("f".repeat(64)), "hex checksum was rejected");
assert(!isEdgePrintChecksum("F".repeat(64)), "uppercase checksum accepted");
assert(!isEdgePrintChecksum(42), "non-string checksum accepted");

console.log("edge-print contract tests passed");
