import {
  AUDIT_REDACTED,
  redactAuditPayload,
} from '../audit/audit-personal-data-redaction';
import type { JwtPayload } from '../auth/auth.types';
import { pseudonymousOperationalRef } from '../observability/safe-log';
import { DeliveryService } from './delivery.service';

/**
 * A PLACA DO ENTREGADOR NA TRILHA QUE DURA CINCO ANOS.
 *
 * `courier.created` e `courier.updated` despejam a LINHA INTEIRA do `Courier`
 * em `AuditLog.before`/`after`. A rede de redacao pega quase tudo dela pelo
 * nome — `name`, `phone`, `document`, `notes` — e nao tem como pegar `plate`:
 * "placa" nao e nome de dado pessoal em lugar nenhum, e um radical `plate`
 * redigiria `plateCount` e `platedItems` no dia em que existissem, sem nunca
 * ter sido escrito para pessoas.
 *
 * O QUE ESTA EM JOGO. `Courier.document` — o CPF do entregador — ja e tratado
 * como dado pessoal por este repositorio: o radical `document` o transforma em
 * `<redigido>` antes da gravacao. Placa e o outro identificador estavel da
 * mesma pessoa: ela nao muda quando o telefone muda, e liga a pessoa a um
 * veiculo registrado em nome dela. Tratar o CPF e deixar a placa passar e
 * proteger uma porta e deixar a outra aberta.
 *
 * A DECISAO DE POLITICA — "placa e dado pessoal?" — NAO E DESTE ARQUIVO, e
 * esta escrita no relatorio como pergunta para o dono. O que este arquivo fixa
 * e o piso: o valor CRU nao entra numa tabela ARCHIVE_ONLY de 1.825 dias sem
 * alguem ter decidido que ele deve entrar.
 *
 * A FORMA E A MESMA DE `auth/**`: `pseudonymousOperationalRef` com
 * `LOG_PSEUDONYM_KEY`. Nao redacao — o `<redigido>` responderia "mudou alguma
 * coisa na placa" e nada mais. O pseudonimo responde as duas perguntas que a
 * trilha de frota precisa: "a placa mudou nesta edicao?" e "estes dois
 * cadastros sao o mesmo veiculo?".
 */

const CHAVE = process.env.LOG_PSEUDONYM_KEY;

/** Placas SINTETICAS, no formato Mercosul, de ninguem. */
const PLACA_ANTIGA = 'ABC1D23';
const PLACA_NOVA = 'XYZ9W87';

const USUARIO: JwtPayload = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'operador@exemplo.invalid',
};

function linhaDeEntregador(overrides: Record<string, unknown> = {}) {
  return {
    id: 'courier-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    name: 'Entregador de Teste',
    phone: '11900000000',
    vehicle: 'MOTO',
    plate: PLACA_ANTIGA,
    document: null,
    notes: null,
    isActive: true,
    status: 'AVAILABLE',
    payModel: 'UNSET',
    payFixedCents: null,
    payPerKmCents: null,
    payPercentBps: null,
    payZoneCents: [],
    createdAt: new Date('2026-08-01T12:00:00.000Z'),
    updatedAt: new Date('2026-08-01T12:00:00.000Z'),
    ...overrides,
  };
}

type Trilha = Array<Record<string, unknown>>;

function montar() {
  const trilha: Trilha = [];

  const prisma = {
    courier: {
      create: ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve(linhaDeEntregador({ plate: data.plate })),
      findFirst: () => Promise.resolve(linhaDeEntregador()),
      update: ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve(
          linhaDeEntregador({
            ...data,
            updatedAt: new Date('2026-08-02T12:00:00.000Z'),
          }),
        ),
    },
    deliveryOrder: { count: () => Promise.resolve(0) },
  };

  const audit = {
    create: (entrada: Record<string, unknown>) => {
      trilha.push(entrada);
      return Promise.resolve(undefined);
    },
  };

  const service = new DeliveryService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    {} as never,
    {} as never,
  );

  return { service, trilha };
}

describe('cadastro de entregador: a placa nao entra crua na trilha', () => {
  it('`courier.created` nao carrega a placa digitada', async () => {
    const { service, trilha } = montar();

    await service.createCourier(USUARIO, {
      name: 'Entregador de Teste',
      plate: PLACA_ANTIGA,
    });

    expect(JSON.stringify(trilha[0])).not.toContain(PLACA_ANTIGA);
  });

  it('`courier.updated` nao carrega NENHUMA das duas placas — nem a que saiu, nem a que entrou', async () => {
    /*
     * O lado `before` e o mais facil de esquecer: o conserto que so olha para
     * `after` deixa a placa antiga gravada para sempre, e o sintoma e zero.
     */
    const { service, trilha } = montar();

    await service.updateCourier(USUARIO, 'courier-1', {
      plate: PLACA_NOVA,
    });

    const serializado = JSON.stringify(trilha[0]);
    expect(serializado).not.toContain(PLACA_ANTIGA);
    expect(serializado).not.toContain(PLACA_NOVA);
  });

  it('CONTROLE NEGATIVO: a trilha continua respondendo "a placa mudou nesta edicao?"', async () => {
    const { service, trilha } = montar();

    await service.updateCourier(USUARIO, 'courier-1', {
      plate: PLACA_NOVA,
    });

    const entrada = trilha[0];
    const antes = entrada.before as Record<string, unknown>;
    const depois = entrada.after as Record<string, unknown>;

    expect(antes.plateRef).toBe(
      pseudonymousOperationalRef(PLACA_ANTIGA, CHAVE),
    );
    expect(depois.plateRef).toBe(pseudonymousOperationalRef(PLACA_NOVA, CHAVE));
    expect(antes.plateRef).not.toBe(depois.plateRef);
  });

  it('CONTROLE NEGATIVO: entregador sem placa continua dizendo que nao tem — e nao vira uma placa inventada', async () => {
    const { service, trilha } = montar();

    await service.createCourier(USUARIO, {
      name: 'Entregador a pe',
    });

    const depois = trilha[0].after as Record<string, unknown>;
    expect(depois.plateRef).toBeNull();
    // O resto da linha continua inteiro: a auditoria de frota nao foi apagada.
    expect(depois).toMatchObject({ id: 'courier-1', vehicle: 'MOTO' });
  });

  it('CONTROLE NEGATIVO: `plateRef` ATRAVESSA a rede de redacao, e o resto da linha continua redigido', async () => {
    /*
     * Duas perdas silenciosas de uma vez. Se um radical novo passasse a casar
     * `plateRef`, ele viraria `<redigido>` — que tambem e `string`, e nenhuma
     * assercao de tipo notaria. E se este conserto tivesse trocado a linha
     * inteira por um resumo, o nome e o telefone do entregador PARARIAM de ser
     * redigidos por acidente. Esta prova roda a redacao de verdade sobre o
     * mesmo payload que o servico entrega.
     */
    const { service, trilha } = montar();

    await service.createCourier(USUARIO, {
      name: 'Entregador de Teste',
      plate: PLACA_ANTIGA,
    });

    const gravado = redactAuditPayload(trilha[0].after as never) as Record<
      string,
      unknown
    >;

    expect(gravado.plateRef).toBe(
      pseudonymousOperationalRef(PLACA_ANTIGA, CHAVE),
    );
    expect(gravado.name).toBe(AUDIT_REDACTED);
    expect(gravado.phone).toBe(AUDIT_REDACTED);
    expect(gravado.document).toBe(AUDIT_REDACTED);
    expect(gravado.notes).toBe(AUDIT_REDACTED);
    // O que a frota precisa ler continua legivel.
    expect(gravado).toMatchObject({ vehicle: 'MOTO', status: 'AVAILABLE' });
  });

  it('CONTROLE NEGATIVO: a mesma placa em dois cadastros produz a MESMA referencia', async () => {
    /*
     * A pergunta de fraude de frota ("este veiculo ja esta cadastrado em outro
     * nome?") continua tendo resposta. Um pseudonimo instavel responderia
     * "nao" sempre, sem parecer defeito.
     */
    const primeiro = montar();
    await primeiro.service.createCourier(USUARIO, {
      name: 'Entregador Um',
      plate: PLACA_ANTIGA,
    });

    const segundo = montar();
    await segundo.service.createCourier(USUARIO, {
      name: 'Entregador Dois',
      plate: PLACA_ANTIGA,
    });

    const um = primeiro.trilha[0].after as Record<string, unknown>;
    const dois = segundo.trilha[0].after as Record<string, unknown>;
    expect(um.plateRef).toBe(dois.plateRef);
    expect(um.plateRef).toEqual(expect.stringMatching(/^[0-9a-f]{24}$/));
  });
});
