import { createHash } from 'crypto';
import {
  EDGE_PRINT_JOB_STATES,
  EDGE_PRINT_JOB_TRANSITIONS,
  EDGE_PRINT_PROTOCOL_VERSION,
  EdgePrintAck,
  EdgePrintContractError,
  EdgePrintJobEnvelope,
  EdgePrintPairingGrant,
  parseEdgePrintAck,
  parseEdgePrintJobEnvelope,
} from '@restaurant-os/contracts';
import {
  EdgePrintDevicePort,
  ProcessQueueOptions,
  ProcessedDelivery,
} from './edge-print-device.port';
import {
  EdgePrintSpoolError,
  EdgePrintSpoolErrorCode,
  EdgePrintSpoolService,
} from './edge-print-spool.service';
import { FakeEdgePrinterDevice } from './fake-edge-printer-device';

/**
 * EDGE-PRINT-FOUNDATION-001 — provas nomeadas por tipo (perfil
 * EXTERNAL_ADAPTER) da fundacao de impressao de borda.
 *
 * O que cada tipo cobre aqui:
 * - CONTRACT: envelope e ack emitidos batem campo a campo com um GOLDEN
 *   escrito a mao (nenhuma expectativa vem do parser), cada classe de falha
 *   tem erro tipado proprio, e nenhum erro vaza segredo de dispositivo, token
 *   de pareamento ou o conteudo do documento.
 * - FAKE_ADAPTER: o dispositivo fake implementa a porta e registra as
 *   chamadas; o spool so troca mensagens do contrato, sem conhecer o fake.
 * - FAULT_INJECTION: impressora offline, papel acabou, timeout sem ack,
 *   resposta malformada, agente sem rede e queda no meio da entrega — em
 *   todos o job segue pendente com retry e NUNCA aparece como impresso.
 * - REPLAY_IDEMPOTENCY: mesma idempotency key N vezes = 1 job e 1 via; ack
 *   repetido e reenfileiramento em estado terminal sao no-op.
 * - NEGATIVE_AUTH: revogacao com a entrega em voo, id desconhecido sem
 *   enumeracao e leitura cruzada de tenant.
 *
 * ONDE MORA O EXACTLY-ONCE: o transporte do spool e at-least-once POR
 * PROJETO (lease + reentrega). O servidor garante que a reentrega repete o
 * MESMO jobId e o MESMO checksum; transformar isso em uma unica via no papel
 * e obrigacao contratual do AGENTE, pelo livro-razao de jobId. As duas
 * metades estao medidas: os invariantes server-side nos testes de reentrega,
 * e o custo de ignorar a outra metade no teste com um dispositivo sem
 * livro-razao, que imprime a segunda via.
 *
 * O spec vizinho `edge-print.spec.ts` cobre a mesma fundacao pelo angulo do
 * comportamento (fencing, FIFO, lease); aqui a organizacao e por tipo de
 * prova.
 */

const TENANT_A = 'tenant-a';
const TENANT_B = 'tenant-b';
const BRANCH_A = 'branch-a';
const BRANCH_B = 'branch-b';

const T0 = new Date('2026-08-06T12:00:00.000Z');
const HEX64 = 'a'.repeat(64);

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
  return { spool, device, pairingToken };
}

function enqueue(
  spool: EdgePrintSpoolService,
  device: { deviceId: string },
  overrides: {
    idempotencyKey: string;
    documentType?: string;
    text?: string;
    maxAttempts?: number;
  },
) {
  return spool.enqueue(
    {
      tenantId: TENANT_A,
      branchId: BRANCH_A,
      deviceId: device.deviceId,
      documentType: overrides.documentType ?? 'kitchen-ticket',
      idempotencyKey: overrides.idempotencyKey,
      payload: payload(overrides.text ?? overrides.idempotencyKey),
      ...(overrides.maxAttempts !== undefined
        ? { maxAttempts: overrides.maxAttempts }
        : {}),
    },
    T0,
  );
}

function capture(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('Esperava uma falha, mas a chamada passou.');
}

function expectSpoolError(fn: () => unknown, code: EdgePrintSpoolErrorCode) {
  const caught = capture(fn);
  expect(caught).toBeInstanceOf(EdgePrintSpoolError);
  expect((caught as EdgePrintSpoolError).code).toBe(code);
}

/** Tudo que um operador conseguiria ler de uma falha: mensagem + stack. */
function leakSurface(error: unknown): string {
  const err = error as Error;
  return `${String(err?.message ?? '')}\n${String(err?.stack ?? '')}`;
}

describe('EDGE-PRINT-FOUNDATION-001 — CONTRACT', () => {
  it('CONTRACT: envelope e ack emitidos batem CAMPO A CAMPO com o golden escrito a mao do protocolo v1', () => {
    const { spool, device } = setup();
    const { job } = enqueue(spool, device, {
      idempotencyKey: 'pedido-1:cozinha',
    });

    // Lease implicito: o servidor aplica o padrao de 30s, e o golden abaixo
    // congela esse prazo junto com o resto do envelope.
    const [delivery] = device.processQueue({ now: at(1) });

    // GOLDEN independente do emissor: valores concretos, escritos a mao a
    // partir do PROTOCOL.md. Nada aqui vem de parser nem do snapshot do job —
    // o base64 e o SHA-256 sao recalculados neste teste. Como `toEqual` cobre
    // os dois sentidos, renomear, somar ou perder um campo no caminho de
    // emissao reprova a comparacao em vez de reescrever a expectativa junto.
    const documentBytes = Buffer.from('ESC/POS pedido-1:cozinha', 'utf8');
    const goldenChecksum = createHash('sha256')
      .update(documentBytes)
      .digest('hex');
    const goldenEnvelope = {
      protocolVersion: 1,
      jobId: job.jobId,
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      deviceId: device.deviceId,
      idempotencyKey: 'pedido-1:cozinha',
      documentType: 'kitchen-ticket',
      encoding: 'escpos-base64',
      payloadBase64: documentBytes.toString('base64'),
      checksumSha256: goldenChecksum,
      attempt: 1,
      createdAt: '2026-08-06T12:00:00.000Z',
      leaseExpiresAt: '2026-08-06T12:00:31.000Z',
    };

    expect(delivery.envelope).toEqual(goldenEnvelope);
    expect(goldenEnvelope.protocolVersion).toBe(EDGE_PRINT_PROTOCOL_VERSION);

    // Sentido inverso: o golden, que nunca passou por parser nenhum, e aceito
    // e volta INTEIRO — nenhum campo documentado e descartado na entrada.
    expect(parseEdgePrintJobEnvelope(goldenEnvelope)).toEqual(goldenEnvelope);

    const goldenAck = {
      protocolVersion: 1,
      jobId: job.jobId,
      deviceId: device.deviceId,
      attempt: 1,
      outcome: 'PRINTED',
      checksumSha256: goldenChecksum,
      ackedAt: '2026-08-06T12:00:01.000Z',
    };

    expect(delivery.ack).toEqual(goldenAck);
    expect(parseEdgePrintAck(goldenAck)).toEqual(goldenAck);

    // Estados terminais nao tem saida: o contrato de estados e fechado.
    expect([...EDGE_PRINT_JOB_STATES]).toEqual([
      'QUEUED',
      'DISPATCHED',
      'ACKED',
      'FAILED',
    ]);
    expect(EDGE_PRINT_JOB_TRANSITIONS.ACKED).toEqual([]);
    expect(EDGE_PRINT_JOB_TRANSITIONS.FAILED).toEqual([]);
  });

  it('CONTRACT: cada classe de falha tem erro tipado proprio — spool responde por codigo, contrato por campo', () => {
    const { spool, device } = setup();
    const { job } = enqueue(spool, device, { idempotencyKey: 'pedido-2' });
    const secret = device.credentials.deviceSecret;

    expectSpoolError(
      () =>
        spool.claimPairing({
          protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
          pairingToken: 'token-que-nunca-existiu',
          deviceName: 'impressora-intrusa',
        }),
      'PAIRING_TOKEN_INVALID',
    );
    expectSpoolError(
      () =>
        spool.pull({
          deviceId: device.deviceId,
          deviceSecret: 'segredo-errado',
        }),
      'DEVICE_AUTH_FAILED',
    );
    expectSpoolError(
      () => spool.revokeDevice(TENANT_A, 'dispositivo-inexistente'),
      'DEVICE_NOT_FOUND',
    );
    expectSpoolError(
      () =>
        spool.enqueue({
          tenantId: TENANT_B,
          branchId: BRANCH_B,
          deviceId: device.deviceId,
          documentType: 'kitchen-ticket',
          idempotencyKey: 'pedido-de-outro-tenant',
          payload: payload('vizinho'),
        }),
      'DEVICE_TENANT_MISMATCH',
    );
    expectSpoolError(
      () =>
        spool.enqueue({
          tenantId: TENANT_A,
          branchId: BRANCH_A,
          deviceId: device.deviceId,
          documentType: 'kitchen-ticket',
          idempotencyKey: 'pedido-vazio',
          payload: new Uint8Array(0),
        }),
      'EMPTY_PAYLOAD',
    );
    expectSpoolError(
      () =>
        spool.enqueue({
          tenantId: TENANT_A,
          branchId: BRANCH_A,
          deviceId: device.deviceId,
          documentType: 'kitchen-ticket',
          idempotencyKey: '  ',
          payload: payload('chave torta'),
        }),
      'IDEMPOTENCY_KEY_INVALID',
    );
    expectSpoolError(
      () =>
        spool.enqueue({
          tenantId: TENANT_A,
          branchId: BRANCH_A,
          deviceId: device.deviceId,
          documentType: '',
          idempotencyKey: 'pedido-sem-tipo',
          payload: payload('tipo torto'),
        }),
      'DOCUMENT_TYPE_INVALID',
    );

    const validAck: EdgePrintAck = {
      protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
      jobId: job.jobId,
      deviceId: device.deviceId,
      attempt: 1,
      outcome: 'PRINTED',
      checksumSha256: HEX64,
      ackedAt: at(1).toISOString(),
    };
    device.processQueue({ now: at(1), dropAck: true });
    expectSpoolError(
      () => spool.ack(validAck, { deviceSecret: secret }, at(2)),
      'ACK_CHECKSUM_MISMATCH',
    );
    expectSpoolError(
      () =>
        spool.ack(
          { ...validAck, jobId: 'job-que-nao-existe' },
          { deviceSecret: secret },
          at(2),
        ),
      'JOB_NOT_FOUND',
    );

    // Violacao de SHAPE nao vira erro de spool: e o contrato que recusa, e
    // ele diz qual campo caiu.
    const shapeError = capture(() =>
      spool.ack(
        { ...validAck, checksumSha256: 'nao-e-checksum' },
        { deviceSecret: secret },
        at(2),
      ),
    );
    expect(shapeError).toBeInstanceOf(EdgePrintContractError);
    expect((shapeError as EdgePrintContractError).code).toBe(
      'EDGE_PRINT_CONTRACT_INVALID',
    );
    expect((shapeError as EdgePrintContractError).field).toBe('checksumSha256');
  });

  it('CONTRACT: erro nunca vaza segredo do dispositivo, token de pareamento nem o conteudo do documento', () => {
    const { spool, device, pairingToken } = setup();
    const secret = device.credentials.deviceSecret;
    const documentText = 'CLIENTE MARIA DE SOUSA CPF 000.000.000-00';
    const { job } = enqueue(spool, device, {
      idempotencyKey: 'conta-mesa-9',
      text: documentText,
    });
    const documentBase64 = payload(documentText).toString('base64');

    const surfaces = [
      leakSurface(
        capture(() =>
          spool.pull({ deviceId: device.deviceId, deviceSecret: secret + 'x' }),
        ),
      ),
      leakSurface(
        capture(() =>
          spool.claimPairing({
            protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
            pairingToken,
            deviceName: 'reuso-do-token',
          }),
        ),
      ),
      leakSurface(
        capture(() =>
          spool.enqueue({
            tenantId: TENANT_B,
            branchId: BRANCH_B,
            deviceId: device.deviceId,
            documentType: 'pre-bill',
            idempotencyKey: 'vazamento',
            payload: payload(documentText),
          }),
        ),
      ),
      leakSurface(
        capture(() =>
          spool.ack(
            {
              protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
              deviceSecret: secret,
            },
            { deviceSecret: secret },
            at(1),
          ),
        ),
      ),
    ];

    for (const surface of surfaces) {
      expect(surface).not.toContain(secret);
      expect(surface).not.toContain(pairingToken);
      expect(surface).not.toContain(documentText);
      expect(surface).not.toContain(documentBase64);
    }

    // A leitura operacional do job carrega checksum, nunca os bytes nem
    // qualquer credencial.
    const snapshot = spool.getJob(TENANT_A, job.jobId);
    const snapshotText = JSON.stringify(snapshot);
    expect(snapshotText).not.toContain(secret);
    expect(snapshotText).not.toContain(documentBase64);
    expect(snapshotText).not.toContain(documentText);
    expect(snapshot?.checksumSha256).toMatch(/^[0-9a-f]{64}$/);

    // O envelope leva o documento (e o proposito dele), mas nunca a
    // credencial do dispositivo.
    const [delivery] = device.processQueue({ now: at(1) });
    expect(JSON.stringify(delivery.envelope)).not.toContain(secret);
    expect(JSON.stringify(delivery.envelope)).not.toContain(pairingToken);
  });
});

describe('EDGE-PRINT-FOUNDATION-001 — FAKE_ADAPTER', () => {
  it('FAKE_ADAPTER: o fake cumpre a porta do dispositivo e registra o laco puxa-imprime-confirma', () => {
    const spool = new EdgePrintSpoolService();
    const { pairingToken } = spool.createPairingToken(
      { tenantId: TENANT_A, branchId: BRANCH_A },
      T0,
    );
    const fake = new FakeEdgePrinterDevice(spool);
    // O teste so enxerga a PORTA; o fake e apenas quem a implementa hoje.
    const port: EdgePrintDevicePort = fake;

    port.pair(pairingToken, T0);
    spool.enqueue(
      {
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        deviceId: port.deviceId,
        documentType: 'kitchen-ticket',
        idempotencyKey: 'pedido-porta',
        payload: payload('pedido porta'),
      },
      T0,
    );

    const deliveries = port.processQueue({ now: at(1) });

    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].ack.outcome).toBe('PRINTED');
    expect(fake.calls.map((call) => call.name)).toEqual([
      'pair',
      'pull',
      'receive',
      'ack',
    ]);
    expect(fake.calls[1].attempt).toBe(1);
    expect(fake.calls[3]).toMatchObject({
      jobId: deliveries[0].envelope.jobId,
      outcome: 'PRINTED',
    });
    expect(fake.printedReceipts).toHaveLength(1);
  });

  it('FAKE_ADAPTER: o spool nao conhece o fake — ack montado a mao fecha o mesmo job pelo contrato', () => {
    const { spool, device } = setup();
    const { job } = enqueue(spool, device, {
      idempotencyKey: 'pedido-sem-fake',
    });

    // Ninguem chama o dispositivo: puxamos direto do spool com a credencial
    // e devolvemos um ack que e apenas JSON do contrato.
    const [envelope] = spool.pull(
      {
        deviceId: device.credentials.deviceId,
        deviceSecret: device.credentials.deviceSecret,
      },
      at(1),
    );
    const handmadeAck = {
      protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
      jobId: envelope.jobId,
      deviceId: envelope.deviceId,
      attempt: envelope.attempt,
      outcome: 'PRINTED',
      checksumSha256: envelope.checksumSha256,
      ackedAt: at(2).toISOString(),
    };

    const result = spool.ack(
      handmadeAck,
      { deviceSecret: device.credentials.deviceSecret },
      at(2),
    );

    expect(result).toEqual({ jobId: job.jobId, state: 'ACKED', replay: false });
    expect(spool.getJob(TENANT_A, job.jobId)?.printedAt).toBe(
      at(2).toISOString(),
    );
    // A prova de que o spool falou so com o contrato: o fake nunca imprimiu.
    expect(device.printedReceipts).toHaveLength(0);
    expect(device.calls.map((call) => call.name)).toEqual(['pair']);
  });
});

describe('EDGE-PRINT-FOUNDATION-001 — FAULT_INJECTION', () => {
  it('FAULT_INJECTION: impressora offline rejeita sem imprimir, o job volta para a fila e sai UMA via quando o aparelho volta', () => {
    const { spool, device } = setup();
    const { job } = enqueue(spool, device, {
      idempotencyKey: 'pedido-offline',
    });

    device.setPrinterFault('OFFLINE');
    const [rejected] = device.processQueue({ now: at(1) });

    expect(rejected.ack.outcome).toBe('REJECTED');
    expect(rejected.ack.rejectCode).toBe('PRINTER_ERROR');
    expect(device.printedReceipts).toHaveLength(0);
    const pending = spool.getJob(TENANT_A, job.jobId);
    expect(pending?.state).toBe('QUEUED');
    expect(pending?.printedAt).toBeNull();
    expect(pending?.failureCode).toBe('PRINTER_ERROR');
    expect(pending?.attempts).toBe(1);

    device.clearPrinterFault();
    const [printed] = device.processQueue({ now: at(2) });

    expect(printed.ack.outcome).toBe('PRINTED');
    expect(printed.envelope.attempt).toBe(2);
    const done = spool.getJob(TENANT_A, job.jobId);
    expect(done?.state).toBe('ACKED');
    expect(done?.failureCode).toBeNull();
    expect(device.printedReceipts).toHaveLength(1);
  });

  it('FAULT_INJECTION: papel acabou mantem o job PENDENTE com retry e nunca marcado como impresso', () => {
    const { spool, device } = setup();
    const { job } = enqueue(spool, device, {
      idempotencyKey: 'pedido-sem-papel',
      maxAttempts: 4,
    });

    device.setPrinterFault('PAPER_OUT');
    const [first] = device.processQueue({ now: at(1) });

    // O que se mede e o efeito no SERVIDOR: rejeicao retryavel devolve o job
    // para a fila com a tentativa consumida e o motivo registrado. A frase
    // humana do aparelho e do dispositivo, nao do contrato — nao e asserida.
    expect(first.ack.outcome).toBe('REJECTED');
    const afterFirst = spool.getJob(TENANT_A, job.jobId);
    expect(afterFirst?.state).toBe('QUEUED');
    expect(afterFirst?.attempts).toBe(1);
    expect(afterFirst?.failureCode).toBe('PRINTER_ERROR');

    const [second] = device.processQueue({ now: at(2) });

    expect(second.ack.rejectCode).toBe('PRINTER_ERROR');
    const pending = spool.getJob(TENANT_A, job.jobId);
    expect(pending?.state).toBe('QUEUED');
    expect(pending?.attempts).toBe(2);
    expect(pending?.printedAt).toBeNull();
    expect(device.printedReceipts).toHaveLength(0);

    device.clearPrinterFault();
    device.processQueue({ now: at(3) });

    expect(spool.getJob(TENANT_A, job.jobId)?.state).toBe('ACKED');
    expect(device.printedReceipts).toHaveLength(1);
  });

  it('FAULT_INJECTION: teto de tentativas com impressora offline mata o job como FAILED sem nunca imprimir', () => {
    const { spool, device } = setup();
    const { job } = enqueue(spool, device, {
      idempotencyKey: 'pedido-teto',
      maxAttempts: 2,
    });

    device.setPrinterFault('OFFLINE');
    device.processQueue({ now: at(1) });
    device.processQueue({ now: at(2) });

    const failed = spool.getJob(TENANT_A, job.jobId);
    expect(failed?.state).toBe('FAILED');
    expect(failed?.failureCode).toBe('PRINTER_ERROR');
    expect(failed?.attempts).toBe(2);
    expect(failed?.printedAt).toBeNull();
    expect(device.printedReceipts).toHaveLength(0);

    // Job morto nao volta a ser entregue nem depois do conserto.
    device.clearPrinterFault();
    expect(device.processQueue({ now: at(3) })).toHaveLength(0);
    expect(device.printedReceipts).toHaveLength(0);
  });

  it('FAULT_INJECTION: timeout sem ack expira o lease e a reentrega repete jobId e checksum — a chave do dedupe do agente', () => {
    const { spool, device } = setup();
    const { job } = enqueue(spool, device, {
      idempotencyKey: 'pedido-timeout',
    });

    const [lost] = device.processQueue({
      now: at(1),
      dropAck: true,
      leaseMs: 1000,
    });

    expect(lost.ackDelivered).toBe(false);
    const inFlight = spool.getJob(TENANT_A, job.jobId);
    expect(inFlight?.state).toBe('DISPATCHED');
    expect(inFlight?.printedAt).toBeNull();
    expect(device.printedReceipts).toHaveLength(1);

    // Antes de o lease vencer o servidor nao reentrega nada.
    expect(device.processQueue({ now: at(1.5) })).toHaveLength(0);

    // Lease vencido: o servidor reentrega e o dispositivo reconhece o job.
    const [redelivered] = device.processQueue({ now: at(5) });

    expect(redelivered.envelope.attempt).toBe(2);
    // INVARIANTE SERVER-SIDE do qual o exactly-once do agente depende: a
    // reentrega repete o MESMO jobId e o MESMO checksum. Sao exatamente a
    // chave e a prova de integridade que o livro-razao do dispositivo usa
    // para nao imprimir a segunda via; se o servidor emitisse jobId novo,
    // nenhum agente conforme conseguiria deduplicar.
    expect(redelivered.envelope.jobId).toBe(job.jobId);
    expect(redelivered.envelope.checksumSha256).toBe(job.checksumSha256);
    expect(redelivered.ack.outcome).toBe('PRINTED');
    expect(spool.getJob(TENANT_A, job.jobId)?.state).toBe('ACKED');
    expect(device.printedReceipts).toHaveLength(1);
  });

  it('FAULT_INJECTION: resposta malformada e recusada pelo contrato, o job nao vira impresso e a reentrega nao duplica', () => {
    const { spool, device } = setup();
    const { job } = enqueue(spool, device, { idempotencyKey: 'pedido-torto' });

    const malformed = capture(() =>
      device.processQueue({ now: at(1), malformAck: true, leaseMs: 1000 }),
    );

    expect(malformed).toBeInstanceOf(EdgePrintContractError);
    expect((malformed as EdgePrintContractError).field).toBe('checksumSha256');
    // Estado anterior preservado: a entrega continua em voo, nao impressa.
    const preserved = spool.getJob(TENANT_A, job.jobId);
    expect(preserved?.state).toBe('DISPATCHED');
    expect(preserved?.printedAt).toBeNull();
    expect(preserved?.attempts).toBe(1);
    expect(device.printedReceipts).toHaveLength(1);

    const [redelivered] = device.processQueue({ now: at(5) });

    // Mesma cerca do teste de timeout: reentrega preserva jobId e checksum.
    expect(redelivered.envelope.jobId).toBe(job.jobId);
    expect(redelivered.envelope.checksumSha256).toBe(job.checksumSha256);
    expect(redelivered.ack.outcome).toBe('PRINTED');
    expect(spool.getJob(TENANT_A, job.jobId)?.state).toBe('ACKED');
    expect(device.printedReceipts).toHaveLength(1);
  });

  it('FAULT_INJECTION: agente sem rede nao consome tentativa e o job segue pendente ate a rede voltar', () => {
    const { spool, device } = setup();
    const { job } = enqueue(spool, device, {
      idempotencyKey: 'pedido-sem-rede',
    });

    expect(device.processQueue({ now: at(1), offline: true })).toHaveLength(0);
    expect(device.processQueue({ now: at(2), offline: true })).toHaveLength(0);
    expect(device.calls.map((call) => call.name)).not.toContain('pull');

    // O caminho REAL medido aqui e o do servidor com o agente ausente: o
    // varredor de leases roda, o tempo passa e mesmo assim nenhuma tentativa
    // e consumida nem o job muda — so um `pull` de verdade mexe no job.
    expect(spool.expireLeases(at(2))).toBe(0);

    const pending = spool.getJob(TENANT_A, job.jobId);
    expect(pending?.state).toBe('QUEUED');
    expect(pending?.attempts).toBe(0);
    expect(pending?.printedAt).toBeNull();
    expect(pending?.updatedAt).toBe(T0.toISOString());

    device.processQueue({ now: at(3) });

    expect(spool.getJob(TENANT_A, job.jobId)?.state).toBe('ACKED');
    expect(device.printedReceipts).toHaveLength(1);
  });
});

/**
 * Agente NAO conforme: puxa, imprime e confirma, mas SEM o livro-razao de
 * `jobId` que o PROTOCOL.md exige do dispositivo. Existe para medir de quem e
 * a obrigacao do exactly-once — o transporte do spool e at-least-once por
 * projeto (lease + reentrega), entao o servidor sozinho nao tem como impedir
 * a segunda via.
 */
class LedgerlessEdgePrinterDevice implements EdgePrintDevicePort {
  readonly printedReceipts: EdgePrintJobEnvelope[] = [];

  private grant: EdgePrintPairingGrant | null = null;

  constructor(private readonly spool: EdgePrintSpoolService) {}

  get deviceId(): string {
    return this.identity().deviceId;
  }

  get credentials(): { deviceId: string; deviceSecret: string } {
    const identity = this.identity();
    return {
      deviceId: identity.deviceId,
      deviceSecret: identity.deviceSecret,
    };
  }

  pair(pairingToken: string, now = new Date()): EdgePrintPairingGrant {
    this.grant = this.spool.claimPairing(
      {
        protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
        pairingToken,
        deviceName: 'agente-sem-livro-razao',
      },
      now,
    );
    return this.grant;
  }

  receive(value: unknown, now = new Date()): EdgePrintAck {
    const envelope = parseEdgePrintJobEnvelope(value);
    // Sem dedupe: toda entrega que chega vira papel.
    this.printedReceipts.push(envelope);
    return {
      protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
      jobId: envelope.jobId,
      deviceId: this.identity().deviceId,
      attempt: envelope.attempt,
      outcome: 'PRINTED',
      checksumSha256: envelope.checksumSha256,
      ackedAt: now.toISOString(),
    };
  }

  processQueue(options: ProcessQueueOptions = {}): ProcessedDelivery[] {
    const identity = this.identity();
    const now = options.now ?? new Date();
    const envelopes = this.spool.pull(
      {
        deviceId: identity.deviceId,
        deviceSecret: identity.deviceSecret,
        max: options.max ?? 10,
        ...(options.leaseMs !== undefined ? { leaseMs: options.leaseMs } : {}),
      },
      now,
    );
    return envelopes.map((envelope) => {
      const ack = this.receive(envelope, now);
      let ackDelivered = false;
      if (!options.dropAck) {
        this.spool.ack(ack, { deviceSecret: identity.deviceSecret }, now);
        ackDelivered = true;
      }
      return { envelope, ack, ackDelivered };
    });
  }

  private identity(): EdgePrintPairingGrant {
    if (!this.grant) {
      throw new Error('Dispositivo sem pareamento: chame pair() antes.');
    }
    return this.grant;
  }
}

describe('EDGE-PRINT-FOUNDATION-001 — REPLAY_IDEMPOTENCY', () => {
  it('REPLAY_IDEMPOTENCY: enfileirar a MESMA chave N vezes cria UM job e imprime UMA via', () => {
    const { spool, device } = setup();

    const results = [1, 2, 3, 4, 5].map(() =>
      enqueue(spool, device, { idempotencyKey: 'pedido-77:cozinha' }),
    );

    expect(new Set(results.map((r) => r.job.jobId)).size).toBe(1);
    expect(results.map((r) => r.created)).toEqual([
      true,
      false,
      false,
      false,
      false,
    ]);
    expect(spool.listJobs(TENANT_A)).toHaveLength(1);

    const deliveries = device.processQueue({ now: at(1), max: 10 });

    expect(deliveries).toHaveLength(1);
    expect(device.printedReceipts).toHaveLength(1);
  });

  it('REPLAY_IDEMPOTENCY: reenfileirar a chave de um job ja impresso e no-op e nao reimprime', () => {
    const { spool, device } = setup();
    const { job } = enqueue(spool, device, { idempotencyKey: 'pedido-88' });
    device.processQueue({ now: at(1) });
    expect(spool.getJob(TENANT_A, job.jobId)?.state).toBe('ACKED');

    const again = enqueue(spool, device, { idempotencyKey: 'pedido-88' });

    expect(again.created).toBe(false);
    expect(again.job.jobId).toBe(job.jobId);
    expect(again.job.state).toBe('ACKED');
    expect(spool.listJobs(TENANT_A)).toHaveLength(1);
    expect(device.processQueue({ now: at(2) })).toHaveLength(0);
    expect(device.printedReceipts).toHaveLength(1);
  });

  it('REPLAY_IDEMPOTENCY: o MESMO envelope entregue N vezes ao dispositivo reemite o mesmo ack e sai UMA via', () => {
    const { spool, device } = setup();
    enqueue(spool, device, { idempotencyKey: 'pedido-99' });
    const [envelope] = spool.pull(
      {
        deviceId: device.credentials.deviceId,
        deviceSecret: device.credentials.deviceSecret,
      },
      at(1),
    );

    const acks = [1, 2, 3].map(() => device.receive(envelope, at(1)));

    expect(acks[1]).toEqual(acks[0]);
    expect(acks[2]).toEqual(acks[0]);
    expect(acks[0].outcome).toBe('PRINTED');
    expect(device.printedReceipts).toHaveLength(1);
  });

  it('REPLAY_IDEMPOTENCY: replay do mesmo ack N vezes nao muda o estado terminal nem o instante da impressao', () => {
    const { spool, device } = setup();
    const { job } = enqueue(spool, device, { idempotencyKey: 'pedido-ack' });
    const [delivery] = device.processQueue({ now: at(1) });

    const replays = [5, 6, 7].map((second) =>
      spool.ack(
        delivery.ack,
        { deviceSecret: device.credentials.deviceSecret },
        at(second),
      ),
    );

    for (const replay of replays) {
      expect(replay).toEqual({
        jobId: job.jobId,
        state: 'ACKED',
        replay: true,
      });
    }
    expect(spool.getJob(TENANT_A, job.jobId)?.printedAt).toBe(
      at(1).toISOString(),
    );
    expect(device.printedReceipts).toHaveLength(1);
  });

  it('REPLAY_IDEMPOTENCY: ack em job terminal FAILED e no-op, inclusive um PRINTED atrasado', () => {
    const { spool, device } = setup();
    const { job } = enqueue(spool, device, {
      idempotencyKey: 'pedido-morto',
      maxAttempts: 1,
    });

    device.setPrinterFault('OFFLINE');
    const [rejected] = device.processQueue({ now: at(1) });
    expect(spool.getJob(TENANT_A, job.jobId)?.state).toBe('FAILED');

    const replayRejected = spool.ack(
      rejected.ack,
      { deviceSecret: device.credentials.deviceSecret },
      at(2),
    );
    const latePrinted = spool.ack(
      {
        protocolVersion: EDGE_PRINT_PROTOCOL_VERSION,
        jobId: job.jobId,
        deviceId: device.deviceId,
        attempt: 1,
        outcome: 'PRINTED',
        checksumSha256: job.checksumSha256,
        ackedAt: at(3).toISOString(),
      },
      { deviceSecret: device.credentials.deviceSecret },
      at(3),
    );

    expect(replayRejected).toEqual({
      jobId: job.jobId,
      state: 'FAILED',
      replay: true,
    });
    expect(latePrinted).toEqual({
      jobId: job.jobId,
      state: 'FAILED',
      replay: true,
    });
    expect(spool.getJob(TENANT_A, job.jobId)?.printedAt).toBeNull();
    expect(device.printedReceipts).toHaveLength(0);
  });

  it('REPLAY_IDEMPOTENCY: exactly-once no papel e obrigacao do AGENTE — sem livro-razao a reentrega imprime a segunda via', () => {
    // MESMO servidor, MESMO roteiro (ack perdido, lease vencido, reentrega),
    // dois agentes: o conforme, com livro-razao de jobId, e o que ignora essa
    // parte do protocolo.
    const conform = setup();
    enqueue(conform.spool, conform.device, {
      idempotencyKey: 'pedido-exactly-once',
    });
    conform.device.processQueue({ now: at(1), dropAck: true, leaseMs: 1000 });
    conform.device.processQueue({ now: at(5) });

    const spool = new EdgePrintSpoolService();
    const { pairingToken } = spool.createPairingToken(
      { tenantId: TENANT_A, branchId: BRANCH_A },
      T0,
    );
    const naive = new LedgerlessEdgePrinterDevice(spool);
    naive.pair(pairingToken, T0);
    const { job } = enqueue(spool, naive, {
      idempotencyKey: 'pedido-exactly-once',
    });

    const [lost] = naive.processQueue({
      now: at(1),
      dropAck: true,
      leaseMs: 1000,
    });
    const [redelivered] = naive.processQueue({ now: at(5) });

    // O servidor fez a MESMA coisa nos dois casos: reentregou o mesmo job,
    // com o mesmo checksum, na tentativa 2.
    expect(redelivered.envelope.jobId).toBe(lost.envelope.jobId);
    expect(redelivered.envelope.checksumSha256).toBe(job.checksumSha256);
    expect(redelivered.envelope.attempt).toBe(2);
    expect(spool.getJob(TENANT_A, job.jobId)?.state).toBe('ACKED');

    // E o papel diverge. Medido, sem eufemismo: o spool NAO garante uma via
    // sozinho — quem transforma o at-least-once do transporte em
    // exactly-once e o livro-razao do agente. Sem ele, sai a segunda via, e
    // e por isso que o agente fisico so pode ser homologado com esse dedupe.
    expect(conform.device.printedReceipts).toHaveLength(1);
    expect(naive.printedReceipts).toHaveLength(2);
    expect(naive.printedReceipts[0].jobId).toBe(naive.printedReceipts[1].jobId);
  });
});

describe('EDGE-PRINT-FOUNDATION-001 — NEGATIVE_AUTH', () => {
  it('NEGATIVE_AUTH: revogacao no meio do voo nao deixa fechar o job, id desconhecido nao se distingue de segredo errado e o tenant vizinho nao le nada', () => {
    // Complementa (nao repete) os negativos de `edge-print.spec.ts`, que ja
    // cobrem pull/enqueue de dispositivo revogado e segredo errado.
    const { spool, device } = setup();
    const { job } = enqueue(spool, device, { idempotencyKey: 'pedido-auth' });
    const secret = device.credentials.deviceSecret;

    const [delivery] = device.processQueue({
      now: at(1),
      dropAck: true,
      leaseMs: 60_000,
    });
    expect(spool.getJob(TENANT_A, job.jobId)?.state).toBe('DISPATCHED');

    // Credencial revogada com a entrega EM VOO: o ack daquele envelope e
    // recusado e o job nao vira impresso. Fail-closed vale tambem para quem
    // ja estava com o envelope na mao.
    spool.revokeDevice(TENANT_A, device.deviceId, at(2));
    expectSpoolError(
      () => spool.ack(delivery.ack, { deviceSecret: secret }, at(3)),
      'DEVICE_REVOKED',
    );
    const afterRevoke = spool.getJob(TENANT_A, job.jobId);
    expect(afterRevoke?.state).toBe('DISPATCHED');
    expect(afterRevoke?.printedAt).toBeNull();

    // Sem enumeracao: dispositivo inexistente responde o MESMO codigo que
    // segredo errado, entao um atacante nao descobre quais ids existem.
    expectSpoolError(
      () =>
        spool.pull(
          { deviceId: 'dispositivo-que-nao-existe', deviceSecret: secret },
          at(4),
        ),
      'DEVICE_AUTH_FAILED',
    );

    // Leitura cruzada de tenant: nem o job, nem a lista, nem o dispositivo.
    expect(spool.getJob(TENANT_B, job.jobId)).toBeNull();
    expect(spool.listJobs(TENANT_B)).toEqual([]);
    expect(spool.getDevice(TENANT_B, device.deviceId)).toBeNull();
  });
});
