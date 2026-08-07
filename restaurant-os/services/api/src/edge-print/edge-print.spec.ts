import { createHash } from 'crypto';
import {
  EDGE_PRINT_PROTOCOL_VERSION,
  EdgePrintContractError,
} from '@restaurant-os/contracts';
import {
  EdgePrintSpoolError,
  EdgePrintSpoolErrorCode,
  EdgePrintSpoolService,
} from './edge-print-spool.service';
import { FakeEdgePrinterDevice } from './fake-edge-printer-device';

/**
 * EDGE-PRINT-FOUNDATION-001 — prova executavel da fundacao:
 * exactly-once com ack, replay de idempotency key sem reimpressao,
 * checksum invalido rejeitado, lease/retry, pareamento e revogacao.
 */

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const BRANCH_A = 'branch-a';

const T0 = new Date('2026-08-06T12:00:00.000Z');

function at(seconds: number): Date {
  return new Date(T0.getTime() + seconds * 1000);
}

function payload(text: string): Buffer {
  return Buffer.from(`ESC/POS ${text}`, 'utf8');
}

function setup(tenantId = TENANT_A, branchId = BRANCH_A) {
  const spool = new EdgePrintSpoolService();
  const { pairingToken } = spool.createPairingToken({ tenantId, branchId }, T0);
  const device = new FakeEdgePrinterDevice(spool);
  device.pair(pairingToken, T0);
  return { spool, device };
}

function expectSpoolError(fn: () => unknown, code: EdgePrintSpoolErrorCode) {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(EdgePrintSpoolError);
  expect((caught as EdgePrintSpoolError).code).toBe(code);
}

describe('EDGE-PRINT — pareamento e revogacao', () => {
  it('pareia com token de uso unico e recusa reuso, token invalido e expirado', () => {
    const spool = new EdgePrintSpoolService();
    const { pairingToken } = spool.createPairingToken(
      { tenantId: TENANT_A, branchId: BRANCH_A },
      T0,
    );

    const device = new FakeEdgePrinterDevice(spool);
    const grant = device.pair(pairingToken, T0);
    expect(grant.tenantId).toBe(TENANT_A);
    expect(grant.branchId).toBe(BRANCH_A);
    expect(grant.deviceSecret).toHaveLength(64);
    expect(spool.getDevice(TENANT_A, grant.deviceId)?.status).toBe('ACTIVE');

    // Reuso, token desconhecido e token expirado: MESMO codigo, fail-closed.
    const second = new FakeEdgePrinterDevice(spool);
    expectSpoolError(
      () => second.pair(pairingToken, at(1)),
      'PAIRING_TOKEN_INVALID',
    );
    expectSpoolError(
      () => second.pair('token-que-nunca-existiu', at(1)),
      'PAIRING_TOKEN_INVALID',
    );
    const expiring = spool.createPairingToken(
      { tenantId: TENANT_A, branchId: BRANCH_A, ttlMs: 1000 },
      T0,
    );
    expectSpoolError(
      () => second.pair(expiring.pairingToken, at(2)),
      'PAIRING_TOKEN_INVALID',
    );
  });

  it('revogacao corta pull, ack e enqueue imediatamente; revogar de novo e idempotente', () => {
    const { spool, device } = setup();
    spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'kitchen-ticket',
        idempotencyKey: 'ticket-1',
        payload: payload('ticket-1'),
      },
      T0,
    );

    spool.revokeDevice(TENANT_A, device.deviceId, at(1));
    expect(spool.getDevice(TENANT_A, device.deviceId)?.status).toBe('REVOKED');
    expectSpoolError(
      () => device.processQueue({ now: at(2) }),
      'DEVICE_REVOKED',
    );
    expect(() =>
      spool.revokeDevice(TENANT_A, device.deviceId, at(3)),
    ).not.toThrow();
    expectSpoolError(
      () =>
        spool.enqueue(
          {
            tenantId: TENANT_A,
            branchId: BRANCH_A,
            deviceId: device.deviceId,
            documentType: 'kitchen-ticket',
            idempotencyKey: 'ticket-2',
            payload: payload('ticket-2'),
          },
          at(3),
        ),
      'DEVICE_REVOKED',
    );
  });

  it('outro tenant nao revoga nem enxerga o dispositivo', () => {
    const { spool, device } = setup();
    expectSpoolError(
      () => spool.revokeDevice(TENANT_B, device.deviceId),
      'DEVICE_NOT_FOUND',
    );
    expect(spool.getDevice(TENANT_B, device.deviceId)).toBeNull();
  });

  it('segredo errado nao autentica', () => {
    const { spool, device } = setup();
    expectSpoolError(
      () =>
        spool.pull(
          { deviceId: device.deviceId, deviceSecret: 'errado' },
          at(1),
        ),
      'DEVICE_AUTH_FAILED',
    );
  });
});

describe('EDGE-PRINT — enfileiramento idempotente', () => {
  it('mesma idempotency key devolve o MESMO job e nunca cria segundo', () => {
    const { spool, device } = setup();
    const input = {
      tenantId: TENANT_A,
      branchId: BRANCH_A,
      deviceId: device.deviceId,
      documentType: 'kitchen-ticket',
      idempotencyKey: 'order-77:kitchen:v1',
      payload: payload('pedido 77'),
    };

    const first = spool.enqueue(input, T0);
    const replay = spool.enqueue(input, at(1));
    expect(first.created).toBe(true);
    expect(replay.created).toBe(false);
    expect(replay.job.jobId).toBe(first.job.jobId);
    expect(spool.listJobs(TENANT_A)).toHaveLength(1);
  });

  it('replay da key depois do ACK nao reimprime: prova fim a fim', () => {
    const { spool, device } = setup();
    const input = {
      tenantId: TENANT_A,
      branchId: BRANCH_A,
      deviceId: device.deviceId,
      documentType: 'kitchen-ticket',
      idempotencyKey: 'order-77:kitchen:v1',
      payload: payload('pedido 77'),
    };
    spool.enqueue(input, T0);
    device.processQueue({ now: at(1) });
    expect(device.printedReceipts).toHaveLength(1);

    // Cliente reenvia a mesma intencao de impressao (retry de rede, F5...).
    const replay = spool.enqueue(input, at(2));
    expect(replay.created).toBe(false);
    expect(replay.job.state).toBe('ACKED');

    // Nada novo para o dispositivo: o papel continua com UMA via.
    expect(device.processQueue({ now: at(3) })).toHaveLength(0);
    expect(device.printedReceipts).toHaveLength(1);
  });

  it('a mesma key em tenants diferentes sao jobs diferentes', () => {
    const spool = new EdgePrintSpoolService();
    const tokenA = spool.createPairingToken(
      { tenantId: TENANT_A, branchId: BRANCH_A },
      T0,
    );
    const tokenB = spool.createPairingToken(
      { tenantId: TENANT_B, branchId: 'branch-b' },
      T0,
    );
    const deviceA = new FakeEdgePrinterDevice(spool, 'impressora-a');
    const deviceB = new FakeEdgePrinterDevice(spool, 'impressora-b');
    deviceA.pair(tokenA.pairingToken, T0);
    deviceB.pair(tokenB.pairingToken, T0);

    const a = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: deviceA.deviceId,
        documentType: 'kitchen-ticket',
        idempotencyKey: 'mesma-key',
        payload: payload('do tenant A'),
      },
      T0,
    );
    const b = spool.enqueue(
      {
        tenantId: TENANT_B,
        branchId: 'branch-b',
        deviceId: deviceB.deviceId,
        documentType: 'kitchen-ticket',
        idempotencyKey: 'mesma-key',
        payload: payload('do tenant B'),
      },
      T0,
    );
    expect(a.created).toBe(true);
    expect(b.created).toBe(true);
    expect(a.job.jobId).not.toBe(b.job.jobId);
  });

  it('enfileirar no dispositivo de OUTRO tenant falha fechado', () => {
    const { spool, device } = setup();
    expectSpoolError(
      () =>
        spool.enqueue(
          {
            tenantId: TENANT_B,
            branchId: BRANCH_A,
            deviceId: device.deviceId,
            documentType: 'kitchen-ticket',
            idempotencyKey: 'intruso',
            payload: payload('intruso'),
          },
          T0,
        ),
      'DEVICE_TENANT_MISMATCH',
    );
  });

  it('payload vazio, key invalida e tipo invalido sao recusados', () => {
    const { spool, device } = setup();
    const base = {
      tenantId: TENANT_A,
      branchId: BRANCH_A,
      deviceId: device.deviceId,
      documentType: 'kitchen-ticket',
      idempotencyKey: 'ok',
    };
    expectSpoolError(
      () => spool.enqueue({ ...base, payload: Buffer.alloc(0) }, T0),
      'EMPTY_PAYLOAD',
    );
    expectSpoolError(
      () =>
        spool.enqueue(
          { ...base, idempotencyKey: ' ', payload: payload('x') },
          T0,
        ),
      'IDEMPOTENCY_KEY_INVALID',
    );
    expectSpoolError(
      () =>
        spool.enqueue({ ...base, documentType: '', payload: payload('x') }, T0),
      'DOCUMENT_TYPE_INVALID',
    );
  });
});

describe('EDGE-PRINT — entrega exactly-once com ack', () => {
  it('caminho feliz: entrega, imprime, ack, e a fila esvazia', () => {
    const { spool, device } = setup();
    const { job } = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'pre-bill',
        idempotencyKey: 'mesa-12:conta',
        payload: payload('conta mesa 12'),
      },
      T0,
    );

    const deliveries = device.processQueue({ now: at(1) });
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].ack.outcome).toBe('PRINTED');
    expect(deliveries[0].envelope.attempt).toBe(1);

    const acked = spool.getJob(TENANT_A, job.jobId);
    expect(acked?.state).toBe('ACKED');
    expect(acked?.printedAt).toBe(at(1).toISOString());
    expect(device.printedReceipts).toHaveLength(1);
    expect(
      device.printedReceipts[0].bytes.equals(payload('conta mesa 12')),
    ).toBe(true);

    expect(device.processQueue({ now: at(2) })).toHaveLength(0);
  });

  it('replay do MESMO ack e idempotente: estado nao muda, papel nao sai', () => {
    const { spool, device } = setup();
    const { job } = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'pre-bill',
        idempotencyKey: 'mesa-1:conta',
        payload: payload('conta'),
      },
      T0,
    );
    const [delivery] = device.processQueue({ now: at(1) });

    const replayed = spool.ack(
      delivery.ack,
      { deviceSecret: device.credentials.deviceSecret },
      at(5),
    );
    expect(replayed).toEqual({
      jobId: job.jobId,
      state: 'ACKED',
      replay: true,
    });
    expect(spool.getJob(TENANT_A, job.jobId)?.printedAt).toBe(
      at(1).toISOString(),
    );
    expect(device.printedReceipts).toHaveLength(1);
  });

  it('ack perdido + lease expirado: reentrega, dedupe no dispositivo, UMA via no papel', () => {
    const { spool, device } = setup();
    const { job } = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'kitchen-ticket',
        idempotencyKey: 'order-9:kitchen',
        payload: payload('pedido 9'),
      },
      T0,
    );

    // Imprime mas o ack se perde no caminho de volta.
    const first = device.processQueue({ now: at(1), dropAck: true });
    expect(first[0].ack.outcome).toBe('PRINTED');
    expect(first[0].ackDelivered).toBe(false);
    expect(spool.getJob(TENANT_A, job.jobId)?.state).toBe('DISPATCHED');

    // Antes do lease vencer, nada e reentregue.
    expect(device.processQueue({ now: at(10) })).toHaveLength(0);

    // Lease venceu (30s): reentrega com attempt=2; o livro-razao do
    // dispositivo reconhece o job e reemite o ack SEM imprimir de novo.
    const second = device.processQueue({ now: at(40) });
    expect(second).toHaveLength(1);
    expect(second[0].envelope.attempt).toBe(2);
    expect(second[0].ack.outcome).toBe('PRINTED');
    expect(device.printedReceipts).toHaveLength(1);

    const final = spool.getJob(TENANT_A, job.jobId);
    expect(final?.state).toBe('ACKED');
    expect(final?.attempts).toBe(2);
  });

  it('ack TARDIO depois do requeue ainda vale e evita reimpressao', () => {
    const { spool, device } = setup();
    const { job } = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'kitchen-ticket',
        idempotencyKey: 'order-10:kitchen',
        payload: payload('pedido 10'),
      },
      T0,
    );
    const [delivery] = device.processQueue({ now: at(1), dropAck: true });

    // Lease expira e o job volta para a fila sem reentrega ainda.
    expect(spool.expireLeases(at(40))).toBe(1);
    expect(spool.getJob(TENANT_A, job.jobId)?.state).toBe('QUEUED');

    // O ack atrasado da primeira entrega chega antes da reentrega.
    const late = spool.ack(
      delivery.ack,
      { deviceSecret: device.credentials.deviceSecret },
      at(41),
    );
    expect(late).toEqual({ jobId: job.jobId, state: 'ACKED', replay: false });
    expect(device.processQueue({ now: at(42) })).toHaveLength(0);
    expect(device.printedReceipts).toHaveLength(1);
  });

  it('ack PRINTED com eco de checksum divergente NAO confirma o job', () => {
    const { spool, device } = setup();
    const { job } = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'receipt',
        idempotencyKey: 'recibo-3',
        payload: payload('recibo 3'),
      },
      T0,
    );
    const [delivery] = device.processQueue({ now: at(1), dropAck: true });
    const forged = {
      ...delivery.ack,
      checksumSha256: createHash('sha256').update('outros bytes').digest('hex'),
    };
    expectSpoolError(
      () =>
        spool.ack(
          forged,
          { deviceSecret: device.credentials.deviceSecret },
          at(2),
        ),
      'ACK_CHECKSUM_MISMATCH',
    );
    expect(spool.getJob(TENANT_A, job.jobId)?.state).toBe('DISPATCHED');
  });
});

describe('EDGE-PRINT — integridade por checksum', () => {
  it('payload corrompido em transito e rejeitado SEM imprimir e reentregue integro', () => {
    const { spool, device } = setup();
    const { job } = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'kitchen-ticket',
        idempotencyKey: 'order-13:kitchen',
        payload: payload('pedido 13'),
      },
      T0,
    );

    const corrupted = device.processQueue({ now: at(1), corruptPayload: true });
    expect(corrupted[0].ack.outcome).toBe('REJECTED');
    expect(corrupted[0].ack.rejectCode).toBe('CHECKSUM_MISMATCH');
    expect(corrupted[0].ack.checksumSha256).not.toBe(job.checksumSha256);
    expect(device.printedReceipts).toHaveLength(0);
    expect(spool.getJob(TENANT_A, job.jobId)?.state).toBe('QUEUED');

    // Segunda entrega chega integra: agora imprime e confirma.
    const clean = device.processQueue({ now: at(2) });
    expect(clean[0].envelope.attempt).toBe(2);
    expect(clean[0].ack.outcome).toBe('PRINTED');
    expect(device.printedReceipts).toHaveLength(1);
    const final = spool.getJob(TENANT_A, job.jobId);
    expect(final?.state).toBe('ACKED');
    expect(final?.failureCode).toBeNull();
  });

  it('corrupcao persistente esgota as tentativas e o job morre FAILED', () => {
    const { spool, device } = setup();
    const { job } = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'kitchen-ticket',
        idempotencyKey: 'order-14:kitchen',
        payload: payload('pedido 14'),
        maxAttempts: 2,
      },
      T0,
    );

    device.processQueue({ now: at(1), corruptPayload: true });
    device.processQueue({ now: at(2), corruptPayload: true });

    const failed = spool.getJob(TENANT_A, job.jobId);
    expect(failed?.state).toBe('FAILED');
    expect(failed?.failureCode).toBe('CHECKSUM_MISMATCH');
    expect(failed?.attempts).toBe(2);
    expect(device.printedReceipts).toHaveLength(0);
    expect(device.processQueue({ now: at(3) })).toHaveLength(0);
  });

  it('rejeicao permanente (encoding nao suportado) falha direto, sem retry', () => {
    const { spool, device } = setup();
    const { job } = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'kitchen-ticket',
        idempotencyKey: 'order-15:kitchen',
        payload: payload('pedido 15'),
      },
      T0,
    );
    const [delivery] = device.processQueue({ now: at(1), dropAck: true });
    const rejected = spool.ack(
      {
        ...delivery.ack,
        outcome: 'REJECTED',
        rejectCode: 'UNSUPPORTED_ENCODING',
      },
      { deviceSecret: device.credentials.deviceSecret },
      at(2),
    );
    expect(rejected.state).toBe('FAILED');
    expect(spool.getJob(TENANT_A, job.jobId)?.failureCode).toBe(
      'UNSUPPORTED_ENCODING',
    );
    expect(device.processQueue({ now: at(3) })).toHaveLength(0);
  });

  it('dispositivo v1 rejeita envelope de versao futura sem imprimir', () => {
    const { spool, device } = setup();
    const { job } = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'kitchen-ticket',
        idempotencyKey: 'order-16:kitchen',
        payload: payload('pedido 16'),
      },
      T0,
    );
    const [envelope] = spool.pull(device.credentials, at(1));
    const ack = device.receive({ ...envelope, protocolVersion: 2 }, at(2));
    expect(ack.outcome).toBe('REJECTED');
    expect(ack.rejectCode).toBe('UNSUPPORTED_PROTOCOL_VERSION');
    expect(device.printedReceipts).toHaveLength(0);

    // A rejeicao permanente chega ao spool e o job morre FAILED.
    const result = spool.ack(
      ack,
      { deviceSecret: device.credentials.deviceSecret },
      at(3),
    );
    expect(result.state).toBe('FAILED');
    expect(spool.getJob(TENANT_A, job.jobId)?.failureCode).toBe(
      'UNSUPPORTED_PROTOCOL_VERSION',
    );
  });

  it('envelope que nem parseia derruba fail-closed no contrato', () => {
    const { device } = setup();
    expect(() => device.receive({ lixo: true })).toThrow(
      EdgePrintContractError,
    );
  });
});

describe('EDGE-PRINT — fencing por tentativa (acks fora de ordem)', () => {
  it('REJECTED obsoleto de tentativa anterior nao falha o job nem engole o PRINTED da tentativa nova', () => {
    const { spool, device } = setup();
    const { job } = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'kitchen-ticket',
        idempotencyKey: 'order-30:kitchen',
        payload: payload('pedido 30'),
        maxAttempts: 2,
      },
      T0,
    );

    // Tentativa 1 chega corrompida; o REJECTED fica preso na rede (dropAck).
    const [corrupted] = device.processQueue({
      now: at(1),
      corruptPayload: true,
      dropAck: true,
    });
    expect(corrupted.ack.outcome).toBe('REJECTED');
    expect(corrupted.ack.attempt).toBe(1);

    // Lease expira, o job volta para a fila e a tentativa 2 chega INTEGRA:
    // imprime, mas o PRINTED tambem ainda esta em transito.
    expect(spool.expireLeases(at(40))).toBe(1);
    const [clean] = device.processQueue({ now: at(41), dropAck: true });
    expect(clean.envelope.attempt).toBe(2);
    expect(clean.ack.outcome).toBe('PRINTED');
    expect(device.printedReceipts).toHaveLength(1);

    // A rede reordena: o REJECTED da tentativa 1 chega PRIMEIRO. Sem fence,
    // attempts >= maxAttempts derrubaria o job para FAILED e o PRINTED
    // genuino seria engolido como replay terminal (papel diz uma coisa, o
    // livro-razao diria outra).
    const stale = spool.ack(
      corrupted.ack,
      { deviceSecret: device.credentials.deviceSecret },
      at(42),
    );
    expect(stale).toEqual({
      jobId: job.jobId,
      state: 'DISPATCHED',
      replay: true,
      stale: true,
    });
    expect(spool.getJob(TENANT_A, job.jobId)?.failureCode).toBeNull();

    // O PRINTED genuino da tentativa 2 confirma normalmente.
    const printed = spool.ack(
      clean.ack,
      { deviceSecret: device.credentials.deviceSecret },
      at(43),
    );
    expect(printed).toEqual({
      jobId: job.jobId,
      state: 'ACKED',
      replay: false,
    });
    const final = spool.getJob(TENANT_A, job.jobId);
    expect(final?.state).toBe('ACKED');
    expect(final?.printedAt).toBe(at(43).toISOString());
    expect(final?.failureCode).toBeNull();
    expect(device.printedReceipts).toHaveLength(1);
  });

  it('REJECTED obsoleto nao derruba o lease VIVO da tentativa em voo (sem entrega extra)', () => {
    const { spool, device } = setup();
    const { job } = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'bar-ticket',
        idempotencyKey: 'order-31:bar',
        payload: payload('pedido 31'),
      },
      T0,
    );

    // Tentativa 1 corrompida, REJECTED preso na rede; lease expira.
    const [corrupted] = device.processQueue({
      now: at(1),
      corruptPayload: true,
      dropAck: true,
    });
    expect(spool.expireLeases(at(40))).toBe(1);

    // Tentativa 2 esta EM VOO sob lease vivo (pull sem ack ainda).
    const [second] = spool.pull(device.credentials, at(41));
    expect(second.attempt).toBe(2);

    // O REJECTED obsoleto da tentativa 1 chega agora. Sem fence ele
    // reenfileiraria o job e limparia o lease vivo => entrega extra
    // (tentativa 3) com a tentativa 2 ainda sendo processada.
    const stale = spool.ack(
      corrupted.ack,
      { deviceSecret: device.credentials.deviceSecret },
      at(42),
    );
    expect(stale.stale).toBe(true);
    expect(spool.getJob(TENANT_A, job.jobId)?.state).toBe('DISPATCHED');
    expect(spool.pull(device.credentials, at(43))).toHaveLength(0);

    // A tentativa 2 termina, imprime UMA via e confirma.
    const ack = device.receive(second, at(44));
    expect(ack.outcome).toBe('PRINTED');
    spool.ack(ack, { deviceSecret: device.credentials.deviceSecret }, at(44));
    const final = spool.getJob(TENANT_A, job.jobId);
    expect(final?.state).toBe('ACKED');
    expect(final?.attempts).toBe(2);
    expect(device.printedReceipts).toHaveLength(1);
  });

  it('REJECTED da tentativa CORRENTE que chega tarde (job requeuado) continua valendo', () => {
    const { spool, device } = setup();
    const { job } = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'kitchen-ticket',
        idempotencyKey: 'order-32:kitchen',
        payload: payload('pedido 32'),
      },
      T0,
    );

    // Tentativa 1 rejeita permanente, mas o ack chega DEPOIS do lease expirar
    // (job ja QUEUED). attempt do ack == attempts do job: nao e obsoleto.
    const [envelope] = spool.pull(device.credentials, at(1));
    const ack = device.receive({ ...envelope, protocolVersion: 2 }, at(2));
    expect(ack.rejectCode).toBe('UNSUPPORTED_PROTOCOL_VERSION');
    expect(spool.expireLeases(at(40))).toBe(1);

    const result = spool.ack(
      ack,
      { deviceSecret: device.credentials.deviceSecret },
      at(41),
    );
    expect(result).toEqual({
      jobId: job.jobId,
      state: 'FAILED',
      replay: false,
    });
    expect(spool.getJob(TENANT_A, job.jobId)?.failureCode).toBe(
      'UNSUPPORTED_PROTOCOL_VERSION',
    );
  });
});

describe('EDGE-PRINT — lease, retry e esgotamento', () => {
  it('lease expirado sem ack reenfileira ate esgotar, depois FAILED', () => {
    const { spool, device } = setup();
    const { job } = spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'bar-ticket',
        idempotencyKey: 'order-20:bar',
        payload: payload('pedido 20'),
        maxAttempts: 2,
      },
      T0,
    );

    // Duas entregas que nunca sao confirmadas (dispositivo "sumiu" apos pull).
    expect(spool.pull(device.credentials, at(1))).toHaveLength(1);
    expect(spool.pull(device.credentials, at(40))).toHaveLength(1);
    expect(spool.pull(device.credentials, at(80))).toHaveLength(0);

    const dead = spool.getJob(TENANT_A, job.jobId);
    expect(dead?.state).toBe('FAILED');
    expect(dead?.failureCode).toBe('LEASE_EXPIRED_EXHAUSTED');
    expect(dead?.attempts).toBe(2);
  });

  it('pull respeita FIFO por enfileiramento e o limite max', () => {
    const { spool, device } = setup();
    for (const key of ['a', 'b', 'c']) {
      spool.enqueue(
        {
          tenantId: TENANT_A,
          branchId: BRANCH_A,
          deviceId: device.deviceId,
          documentType: 'kitchen-ticket',
          idempotencyKey: `fifo-${key}`,
          payload: payload(key),
        },
        T0,
      );
    }
    const firstTwo = spool.pull({ ...device.credentials, max: 2 }, at(1));
    expect(firstTwo.map((e) => e.idempotencyKey)).toEqual(['fifo-a', 'fifo-b']);
  });

  it('envelope emitido pelo servidor e sempre valido no contrato', () => {
    const { spool, device } = setup();
    spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: device.deviceId,
        documentType: 'kitchen-ticket',
        idempotencyKey: 'contrato-1',
        payload: payload('contrato'),
      },
      T0,
    );
    const [envelope] = spool.pull(device.credentials, at(1));
    expect(envelope.protocolVersion).toBe(EDGE_PRINT_PROTOCOL_VERSION);
    expect(envelope.checksumSha256).toBe(
      createHash('sha256').update(payload('contrato')).digest('hex'),
    );
    expect(
      Buffer.from(envelope.payloadBase64, 'base64').equals(payload('contrato')),
    ).toBe(true);
    expect(new Date(envelope.leaseExpiresAt).getTime()).toBe(at(31).getTime());
  });
});
