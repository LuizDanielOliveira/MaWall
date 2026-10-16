import type {
  FiscalDocument,
  FiscalDocumentAttempt,
  Prisma,
} from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import {
  FISCAL_GUARD_INSERT_ROUNDS,
  FiscalDocumentRepository,
} from './fiscal-document.repository';
import { FISCAL_ATTEMPT_MAX_SEQUENCE } from './fiscal-document-keys';

/**
 * As duas guardas do repositorio contra um banco FALSO: o canto da corrida
 * que o Postgres de verdade quase nunca mostra (o INSERT perde para a linha
 * de outra replica, e essa linha deixa de segurar a conta antes da leitura
 * seguinte). O desfecho tem de ser nomeado (`RETRY`) ou um INSERT de novo,
 * nunca um erro cru. A integracao (`fiscal-document.integration.spec.ts`)
 * prova o resto contra o banco real.
 */
const escopo = { tenantId: 'tenant-a', branchId: 'filial-a' };

const abertura = {
  billId: '6f1c9a52-3d47-4e8b-9a0f-2b7c5d1e8a43',
  environment: 'HOMOLOGACAO' as const,
  totalCents: 5_900,
  presenceIndicator: 1 as const,
};

function nota(extra: Partial<FiscalDocument>): FiscalDocument {
  return {
    id: 'nota-1',
    tenantId: escopo.tenantId,
    branchId: escopo.branchId,
    billId: abertura.billId,
    status: 'PENDING',
    ...extra,
  } as FiscalDocument;
}

function tentativa(
  extra: Partial<FiscalDocumentAttempt>,
): FiscalDocumentAttempt {
  return {
    id: 'tentativa-1',
    tenantId: escopo.tenantId,
    branchId: escopo.branchId,
    billId: abertura.billId,
    documentId: 'nota-1',
    kind: 'ISSUE',
    status: 'PENDING',
    ...extra,
  } as FiscalDocumentAttempt;
}

/** O banco falso: cada metodo devolve, em ordem, o que o teste mandou. */
function bancoFalso(roteiro: {
  documentInserts?: number[];
  openDocuments?: Array<FiscalDocument | null>;
  documentById?: FiscalDocument | null;
  attemptInserts?: number[];
  attemptsByKey?: Array<FiscalDocumentAttempt | null>;
  liveAttempts?: Array<FiscalDocumentAttempt | null>;
}) {
  const fila = <T>(valores: T[] | undefined, padrao: T) => {
    const resto = [...(valores ?? [])];
    return jest.fn(() =>
      Promise.resolve(resto.length ? resto.shift() : padrao),
    );
  };
  const db = {
    fiscalDocument: {
      createMany: jest.fn(() =>
        Promise.resolve({ count: roteiro.documentInserts?.shift() ?? 0 }),
      ),
      findFirst: fila(roteiro.openDocuments, null),
      findUnique: jest.fn(
        (args: { where: { tenantId_branchId_id: { id: string } } }) =>
          Promise.resolve(
            roteiro.documentById === undefined
              ? nota({ id: args.where.tenantId_branchId_id.id })
              : roteiro.documentById,
          ),
      ),
    },
    fiscalDocumentAttempt: {
      createMany: jest.fn(() =>
        Promise.resolve({ count: roteiro.attemptInserts?.shift() ?? 0 }),
      ),
      findUnique: fila(roteiro.attemptsByKey, null),
      findFirst: fila(roteiro.liveAttempts, null),
    },
    fiscalDocumentEvent: { create: jest.fn(() => Promise.resolve({})) },
  };
  return { db, tx: db as unknown as Prisma.TransactionClient };
}

const repositorio = () =>
  new FiscalDocumentRepository({} as unknown as PrismaService);

describe('as guardas do documento fiscal (banco falso)', () => {
  it('a nota aberta que calou o INSERT terminou antes da leitura: o INSERT tenta de novo e a nota nasce', async () => {
    const { db, tx } = bancoFalso({
      documentInserts: [0, 1],
      openDocuments: [null],
    });

    const aberta = await repositorio().openDocument(escopo, abertura, tx);

    expect(aberta.outcome).toBe('CREATED');
    expect(db.fiscalDocument.createMany).toHaveBeenCalledTimes(2);
    // So a nota que nasceu ganha o evento CREATED.
    expect(db.fiscalDocumentEvent.create).toHaveBeenCalledTimes(1);
  });

  it('a disputa que nao assenta volta RETRY, sem erro cru e sem evento', async () => {
    const { db, tx } = bancoFalso({});

    await expect(
      repositorio().openDocument(escopo, abertura, tx),
    ).resolves.toEqual({ outcome: 'RETRY' });
    expect(db.fiscalDocument.createMany).toHaveBeenCalledTimes(
      FISCAL_GUARD_INSERT_ROUNDS,
    );
    expect(db.fiscalDocumentEvent.create).not.toHaveBeenCalled();
  });

  it('a rejeitada da conta volta RESUBMIT para o reenvio; a viva volta EXISTING', async () => {
    const rejeitada = nota({ id: 'nota-rejeitada', status: 'REJECTED' });
    const viva = nota({ id: 'nota-viva', status: 'AUTHORIZED' });
    const primeiro = bancoFalso({
      documentInserts: [0],
      openDocuments: [rejeitada],
    });
    const segundo = bancoFalso({ documentInserts: [0], openDocuments: [viva] });

    expect(
      await repositorio().openDocument(escopo, abertura, primeiro.tx),
    ).toEqual({ outcome: 'RESUBMIT', document: rejeitada });
    expect(
      await repositorio().openDocument(escopo, abertura, segundo.tx),
    ).toEqual({ outcome: 'EXISTING', document: viva });

    // A leitura procura a nota ABERTA: a rejeitada entra no filtro.
    const filtro = primeiro.db.fiscalDocument.findFirst.mock
      .calls[0] as unknown as [{ where: { status: { in: string[] } } }];
    expect(filtro[0].where.status.in).toContain('REJECTED');
    expect(filtro[0].where.status.in).not.toContain('CANCELLED');
    expect(filtro[0].where.status.in).not.toContain('DENIED');
    expect(filtro[0].where.status.in).not.toContain('DISCARDED');
  });

  it('a tentativa viva que calou o INSERT terminou antes da leitura: o INSERT tenta de novo e a tentativa abre', async () => {
    const aberta = tentativa({ id: 'tentativa-nova' });
    const { db, tx } = bancoFalso({
      attemptInserts: [0, 1],
      attemptsByKey: [null, aberta],
      liveAttempts: [null],
    });

    const desfecho = await repositorio().openAttempt(
      escopo,
      { documentId: 'nota-1', kind: 'ISSUE', sequence: 2 },
      tx,
    );

    expect(desfecho).toEqual({ outcome: 'OPENED', attempt: aberta });
    expect(db.fiscalDocumentAttempt.createMany).toHaveBeenCalledTimes(2);
  });

  it('a tentativa cuja disputa nao assenta volta RETRY, sem erro cru', async () => {
    const { db, tx } = bancoFalso({});

    await expect(
      repositorio().openAttempt(
        escopo,
        { documentId: 'nota-1', kind: 'CANCEL', sequence: 1 },
        tx,
      ),
    ).resolves.toEqual({ outcome: 'RETRY' });
    expect(db.fiscalDocumentAttempt.createMany).toHaveBeenCalledTimes(
      FISCAL_GUARD_INSERT_ROUNDS,
    );
  });

  it('a tentativa viva de outra chave segura a conta: BUSY na primeira volta, sem novo INSERT', async () => {
    const viva = tentativa({ id: 'tentativa-viva', status: 'SENDING' });
    const { db, tx } = bancoFalso({ liveAttempts: [viva] });

    expect(
      await repositorio().openAttempt(
        escopo,
        { documentId: 'nota-1', kind: 'ISSUE', sequence: 2 },
        tx,
      ),
    ).toEqual({ outcome: 'BUSY', live: viva });
    expect(db.fiscalDocumentAttempt.createMany).toHaveBeenCalledTimes(1);
  });

  it('a sequencia acima do teto volta EXHAUSTED, sem erro cru e sem tocar o banco', async () => {
    const { db, tx } = bancoFalso({ attemptInserts: [1] });

    await expect(
      repositorio().openAttempt(
        escopo,
        {
          documentId: 'nota-1',
          kind: 'ISSUE',
          sequence: FISCAL_ATTEMPT_MAX_SEQUENCE + 1,
        },
        tx,
      ),
    ).resolves.toEqual({
      outcome: 'EXHAUSTED',
      maxSequence: FISCAL_ATTEMPT_MAX_SEQUENCE,
    });
    expect(db.fiscalDocument.findUnique).not.toHaveBeenCalled();
    expect(db.fiscalDocumentAttempt.createMany).not.toHaveBeenCalled();

    // A ultima sequencia do teto ainda abre.
    const ultima = tentativa({ id: 'tentativa-100', sequence: 100 });
    const noTeto = bancoFalso({
      attemptInserts: [1],
      attemptsByKey: [ultima],
    });
    expect(
      await repositorio().openAttempt(
        escopo,
        {
          documentId: 'nota-1',
          kind: 'ISSUE',
          sequence: FISCAL_ATTEMPT_MAX_SEQUENCE,
        },
        noTeto.tx,
      ),
    ).toEqual({ outcome: 'OPENED', attempt: ultima });
  });
});
