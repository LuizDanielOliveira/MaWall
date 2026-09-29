/**
 * AS OCORRENCIAS NOS DUBLES DE TRANSACAO dos specs de unidade (Entregas V3
 * 4.5).
 *
 * Desde o 4.5 a liberacao do entregador (`releaseCourierIfIdle`) pergunta se ha
 * mercadoria com ele (`goodsCustody = WITH_COURIER`), o recolhimento trava e
 * abre as pendencias de pagamento das paradas, o "Entreguei" fecha as
 * ocorrencias que a entrega resolve e o cancelamento na rua abre a custodia.
 * Os dubles ganham aqui um delegate EM MEMORIA — comeca vazio, e o que o
 * codigo cria ele guarda —, para que "a comida esta com ele" seja o mesmo fato
 * na escrita e na leitura, e nao um numero fixo que desmentiria o codigo.
 *
 * So as formas de filtro que o escritor unico usa: igualdade, `in`, `not`,
 * `notIn` e `lte`/`gte`. Quem prova regra de ocorrencia usa o banco
 * (`*.integration.spec.ts`).
 */

type Row = Record<string, unknown>;

function matches(
  row: Row,
  where: Record<string, unknown> | undefined,
): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, expected]) => {
    const actual = row[key];
    if (expected === undefined) return true;
    if (
      expected !== null &&
      typeof expected === 'object' &&
      !(expected instanceof Date)
    ) {
      const filter = expected as Record<string, unknown>;
      if ('in' in filter) {
        return (filter.in as unknown[]).includes(actual);
      }
      if ('notIn' in filter) {
        return !(filter.notIn as unknown[]).includes(actual);
      }
      if ('not' in filter) return actual !== filter.not;
      if ('path' in filter) {
        const path = filter.path as string[];
        let cursor: unknown = actual;
        for (const segment of path) {
          cursor =
            cursor && typeof cursor === 'object'
              ? (cursor as Row)[segment]
              : undefined;
        }
        return cursor === filter.equals;
      }
      if ('lte' in filter) {
        return actual instanceof Date && actual <= (filter.lte as Date);
      }
      if ('gte' in filter) {
        return actual instanceof Date && actual >= (filter.gte as Date);
      }
      return false;
    }
    return actual === expected;
  });
}

function applyData(row: Row, data: Record<string, unknown>) {
  for (const [key, value] of Object.entries(data)) {
    if (
      value !== null &&
      typeof value === 'object' &&
      'increment' in (value as Row)
    ) {
      row[key] = (Number(row[key]) || 0) + Number((value as Row).increment);
    } else {
      row[key] = value;
    }
  }
}

const INCIDENT_DEFAULTS: Row = {
  deliveryId: null,
  runId: null,
  courierId: null,
  reasonCode: null,
  note: null,
  requestedAction: null,
  intentId: null,
  goodsCustody: null,
  notifiedAt: null,
  seenAt: null,
  seenBy: null,
  instruction: null,
  instructionSeq: 0,
  instructionAt: null,
  instructionBy: null,
  instructionFetchedAt: null,
  instructionAckAt: null,
  resolution: null,
  resolutionRef: null,
  routedTo: null,
  resolvedAt: null,
  resolvedBy: null,
  version: 0,
};

function memoryDelegate(prefix: string, defaults: Row) {
  const rows: Row[] = [];
  return {
    rows,
    count: jest.fn((args?: { where?: Row }) =>
      Promise.resolve(rows.filter((row) => matches(row, args?.where)).length),
    ),
    findMany: jest.fn((args?: { where?: Row }) =>
      Promise.resolve(
        rows
          .filter((row) => matches(row, args?.where))
          .map((row) => ({ ...row })),
      ),
    ),
    findFirst: jest.fn((args?: { where?: Row }) => {
      const found = rows.find((row) => matches(row, args?.where));
      return Promise.resolve(found ? { ...found } : null);
    }),
    create: jest.fn((args: { data: Row }) => {
      const now = new Date();
      const row: Row = {
        id: `${prefix}-${rows.length + 1}`,
        ...defaults,
        createdAt: now,
        updatedAt: now,
        ...args.data,
      };
      rows.push(row);
      return Promise.resolve({ ...row });
    }),
    updateMany: jest.fn((args: { where?: Row; data: Row }) => {
      const hit = rows.filter((row) => matches(row, args.where));
      for (const row of hit) applyData(row, args.data);
      return Promise.resolve({ count: hit.length });
    }),
  };
}

/** O delegate `deliveryIncident` em memoria: comeca sem ocorrencia nenhuma. */
export function emptyDeliveryIncidentDelegate() {
  return memoryDelegate('incident', INCIDENT_DEFAULTS);
}

/** O fio (`deliveryIncidentEntry`) em memoria, par do delegate acima. */
export function emptyDeliveryIncidentEntryDelegate() {
  return memoryDelegate('entry', { body: null, data: null });
}
