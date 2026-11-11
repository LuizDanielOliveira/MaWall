import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import {
  AUDIT_REDACTED,
  redactAuditPayload,
} from '../audit/audit-personal-data-redaction';
import { ERASED_SUBJECT_NAME } from '../customers/data-subject.service';
import { PERSONAL_DATA_MODELS } from '../data-retention/retention-policy';
import type { PrismaService } from '../database/prisma.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { USER_ANONYMIZATION_FIELDS } from '../tenants/tenant-lifecycle.service';
import type { UserAuthorizationService } from './user-authorization.service';
import {
  EXTRA_SUBJECT_CLEANUP,
  UserDataSubjectService,
  validateUserAnonymizationBoundary,
} from './user-data-subject.service';

/**
 * OS DIREITOS DO FUNCIONARIO, PROVADOS PELA FALHA.
 *
 * Cada bloco existe porque um estado ERRADO era possivel, e quase nenhum deles
 * produziria sintoma. Os tres mais caros:
 *
 *  - ANONIMIZAR SEM MATAR A SESSAO. Sem o `authVersion`, o access token ja
 *    emitido continua valendo ate expirar: a tela responde, o pedido entra, e o
 *    dono acredita que resolveu. "Anonimizei mas ele segue lancando" e pior que
 *    nao anonimizar.
 *  - ANONIMIZAR O ULTIMO DONO. Status INACTIVE mais senha inutilizavel tranca o
 *    restaurante para fora do proprio sistema, sem volta e sem ninguem do outro
 *    lado para desfazer.
 *  - EXPORTAR O DADO DE OUTRA PESSOA. O teto de privilegio existe para que um
 *    gerente nao exporte o dono; sem ele, `user.manage` viraria uma porta para
 *    baixar o dossie de quem tem mais autoridade que voce.
 */

const TENANT = 'tenant-1';
const FILIAL = 'filial-1';

const TITULAR = {
  id: 'usuario-alvo',
  name: 'Marta Nogueira',
  email: 'marta@example.test',
  status: UserStatus.ACTIVE,
  operationalView: 'FULL',
  branchId: FILIAL,
  lastLoginAt: new Date('2026-08-20T12:00:00.000Z'),
  createdAt: new Date('2025-02-03T12:00:00.000Z'),
  updatedAt: new Date('2026-08-20T12:00:00.000Z'),
};

const GERENTE = {
  sub: 'usuario-gerente',
  tenantId: TENANT,
  branchId: FILIAL,
  email: 'gerente@example.test',
} as never;

const O_PROPRIO = {
  sub: TITULAR.id,
  tenantId: TENANT,
  branchId: FILIAL,
  email: TITULAR.email,
} as never;

type Chamada = { model: string; op: string; args: unknown };

type Overrides = {
  user?: Record<string, unknown> | null;
  holds?: Array<Record<string, unknown>>;
  openRegisters?: number;
  openOrders?: number;
  ordersCreated?: number;
  registersOpened?: number;
  registersClosed?: number;
  auditRows?: number;
  outrosDonosAtivos?: number;
  sessions?: number;
  devices?: Array<Record<string, unknown>>;
  notifications?: number;
  mfa?: number;
  roles?: Array<Record<string, unknown>>;
  cannotManage?: boolean;
  redactedCount?: number;
};

function montar(overrides: Overrides = {}) {
  const chamadas: Chamada[] = [];
  const auditoria: Array<Record<string, unknown>> = [];
  const desconectados: Array<{ userId: string; motivo: string }> = [];

  const registrar = (model: string, op: string, args: unknown) => {
    chamadas.push({ model, op, args });
  };

  const where = (args: unknown) =>
    (args as { where?: Record<string, unknown> } | undefined)?.where ?? {};

  const delegates = {
    user: {
      findFirst: (args: unknown) => {
        registrar('user', 'findFirst', args);
        const w = where(args);
        // O escopo por conta e o CONTROLE NEGATIVO central: id certo em conta
        // errada nao pode devolver linha.
        if (w.tenantId !== TENANT) return Promise.resolve(null);
        return Promise.resolve(
          overrides.user === undefined ? TITULAR : (overrides.user as never),
        );
      },
      count: (args: unknown) => {
        registrar('user', 'count', args);
        return Promise.resolve(overrides.outrosDonosAtivos ?? 1);
      },
      updateMany: (args: unknown) => {
        registrar('user', 'updateMany', args);
        return Promise.resolve({ count: overrides.redactedCount ?? 1 });
      },
    },
    userRole: {
      findMany: (args: unknown) => {
        registrar('userRole', 'findMany', args);
        return Promise.resolve(
          overrides.roles ?? [
            {
              role: {
                key: 'waiter',
                name: 'Garcom',
                permissions: [{ permission: { key: 'order.create' } }],
              },
            },
          ],
        );
      },
    },
    // Ajustes do pedido (11/11/2026): os nomes copiados de quem aprovou.
    ...Object.fromEntries(
      ['approvalGrant', 'bill', 'deliveryOrder'].map((model) => [
        model,
        {
          updateMany: (args: unknown) => {
            registrar(model, 'updateMany', args);
            return Promise.resolve({ count: 1 });
          },
        },
      ]),
    ),
    refreshToken: {
      count: (args: unknown) => {
        registrar('refreshToken', 'count', args);
        return Promise.resolve(overrides.sessions ?? 2);
      },
      deleteMany: (args: unknown) => {
        registrar('refreshToken', 'deleteMany', args);
        return Promise.resolve({ count: overrides.sessions ?? 2 });
      },
    },
    pushSubscription: {
      /*
       * O FALSO PRISMA OBEDECE AO `select`, e isso nao e capricho.
       *
       * A primeira versao deste dublê devolvia um objeto fixo sem `endpoint`, e
       * a assercao "o documento nao contem o endpoint" passava por AUSENCIA no
       * dublê e nao por decisao do codigo: acrescentar `endpoint: true` ao
       * `select` do servico deixava o teste verde. Prova que nao prova. Aqui a
       * LINHA INTEIRA existe — com a credencial do canal de push dentro — e so
       * chega ao servico o que ele pediu.
       */
      findMany: (args: unknown) => {
        registrar('pushSubscription', 'findMany', args);
        if (overrides.devices) return Promise.resolve(overrides.devices);
        const linhaInteira: Record<string, unknown> = {
          id: 'push-1',
          tenantId: TENANT,
          branchId: FILIAL,
          userId: TITULAR.id,
          endpoint: 'https://push.example.test/enviar/AAA-BBB-CCC',
          p256dh: 'chave-publica-sintetica',
          auth: 'segredo-sintetico',
          deviceLabel: 'Celular do salao',
          createdAt: new Date('2026-01-05T12:00:00.000Z'),
          lastSuccessAt: new Date('2026-08-20T12:00:00.000Z'),
          failureCount: 0,
          lastFailureAt: null,
          updatedAt: new Date('2026-08-20T12:00:00.000Z'),
        };
        const select = (args as { select?: Record<string, boolean> }).select;
        const projetada = select
          ? Object.fromEntries(
              Object.keys(select)
                .filter((coluna) => select[coluna])
                .map((coluna) => [coluna, linhaInteira[coluna]]),
            )
          : linhaInteira;
        return Promise.resolve([projetada]);
      },
      deleteMany: (args: unknown) => {
        registrar('pushSubscription', 'deleteMany', args);
        return Promise.resolve({ count: 1 });
      },
    },
    notification: {
      count: (args: unknown) => {
        registrar('notification', 'count', args);
        return Promise.resolve(overrides.notifications ?? 7);
      },
    },
    multiFactorCredential: {
      count: (args: unknown) => {
        registrar('multiFactorCredential', 'count', args);
        return Promise.resolve(overrides.mfa ?? 1);
      },
      deleteMany: (args: unknown) => {
        registrar('multiFactorCredential', 'deleteMany', args);
        return Promise.resolve({ count: 1 });
      },
    },
    mfaEnrollment: {
      deleteMany: (args: unknown) => {
        registrar('mfaEnrollment', 'deleteMany', args);
        return Promise.resolve({ count: 0 });
      },
    },
    mfaRecoveryCode: {
      deleteMany: (args: unknown) => {
        registrar('mfaRecoveryCode', 'deleteMany', args);
        return Promise.resolve({ count: 8 });
      },
    },
    mfaLoginChallenge: {
      deleteMany: (args: unknown) => {
        registrar('mfaLoginChallenge', 'deleteMany', args);
        return Promise.resolve({ count: 0 });
      },
    },
    accountActionToken: {
      updateMany: (args: unknown) => {
        registrar('accountActionToken', 'updateMany', args);
        return Promise.resolve({ count: 1 });
      },
    },
    order: {
      count: (args: unknown) => {
        registrar('order', 'count', args);
        const w = where(args);
        if (w.status) return Promise.resolve(overrides.openOrders ?? 0);
        return Promise.resolve(overrides.ordersCreated ?? 41);
      },
      // Ajustes do pedido (11/11/2026): o nome copiado de quem aprovou.
      updateMany: (args: unknown) => {
        registrar('order', 'updateMany', args);
        return Promise.resolve({ count: 1 });
      },
    },
    cashRegister: {
      count: (args: unknown) => {
        registrar('cashRegister', 'count', args);
        const w = where(args);
        if (w.status) return Promise.resolve(overrides.openRegisters ?? 0);
        if (w.closedBy) return Promise.resolve(overrides.registersClosed ?? 3);
        return Promise.resolve(overrides.registersOpened ?? 5);
      },
    },
    auditLog: {
      count: (args: unknown) => {
        registrar('auditLog', 'count', args);
        return Promise.resolve(overrides.auditRows ?? 912);
      },
      findFirst: (args: unknown) => {
        registrar('auditLog', 'findFirst', args);
        return Promise.resolve({
          createdAt: new Date('2025-02-04T12:00:00.000Z'),
        });
      },
    },
    dataRetentionHold: {
      findMany: (args: unknown) => {
        registrar('dataRetentionHold', 'findMany', args);
        return Promise.resolve(overrides.holds ?? []);
      },
    },
  };

  const prisma = {
    ...delegates,
    $queryRaw: (...args: unknown[]) => {
      registrar('$queryRaw', 'exec', args);
      return Promise.resolve([{ locked: true }]);
    },
    $transaction: (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        ...delegates,
        $queryRaw: (...args: unknown[]) => {
          registrar('$queryRaw', 'exec', args);
          return Promise.resolve([{ locked: true }]);
        },
      }),
  } as unknown as PrismaService;

  const auditLogService = {
    create: (input: Record<string, unknown>) => {
      auditoria.push({ ...input, within: false });
      return Promise.resolve({});
    },
    createWithin: (_tx: unknown, input: Record<string, unknown>) => {
      auditoria.push({ ...input, within: true });
      return Promise.resolve({});
    },
  } as unknown as AuditLogService;

  const realtimeService = {
    disconnectUser: (userId: string, motivo: string) => {
      desconectados.push({ userId, motivo });
    },
    emitToBranch: () => undefined,
  } as unknown as RealtimeService;

  const authorization = {
    assertCanManageUser: () => {
      chamadas.push({
        model: 'authorization',
        op: 'assertCanManageUser',
        args: null,
      });
      if (overrides.cannotManage) {
        return Promise.reject(
          new ForbiddenException(
            'Não é permitido administrar privilégios superiores aos próprios.',
          ),
        );
      }
      return Promise.resolve();
    },
  } as unknown as UserAuthorizationService;

  const service = new UserDataSubjectService(
    prisma,
    auditLogService,
    realtimeService,
    authorization,
  );

  return { service, chamadas, auditoria, desconectados };
}

const PEDIDO = {
  confirmation: TITULAR.name,
  reason: 'Pedido de eliminacao entregue por escrito em 30/08/2026.',
};

describe('a fronteira, conferida no boot', () => {
  it('liga inventario, plano de conta e execucao — e reprova se divergirem', () => {
    expect(() => validateUserAnonymizationBoundary()).not.toThrow();

    const declarado = PERSONAL_DATA_MODELS.find(
      (entry) => entry.model === 'User',
    );
    expect(declarado?.subject).toBe('EMPLOYEE');
    // A prova que importa: o que este servico redige e EXATAMENTE o que o
    // plano de anonimizacao de conta declara. Uma coluna pessoal nova em
    // `User` sem decisao derruba o boot, e nao a producao.
    expect([...USER_ANONYMIZATION_FIELDS].sort()).toEqual(
      [...(declarado?.fields ?? [])].sort(),
    );
  });
});

describe('acesso e portabilidade do funcionario', () => {
  it('o proprio titular le os proprios dados SEM passar por teto de privilegio', async () => {
    const { service, chamadas, auditoria } = montar();

    const relatorio = await service.exportPersonalData(O_PROPRIO, TITULAR.id);

    expect(relatorio.pedidoPeloProprioTitular).toBe(true);
    expect(relatorio.titular.nome).toBe(TITULAR.name);
    /*
     * O teto compara as permissoes do ALVO contra as do ATOR. Sobre si mesmo
     * ele recusaria toda pessoa que tenha qualquer permissao — ou seja, todo
     * mundo. Um direito nao pode depender de um privilegio.
     */
    expect(chamadas.some((c) => c.op === 'assertCanManageUser')).toBe(false);
    expect(auditoria).toHaveLength(1);
  });

  it('CONTROLE NEGATIVO: o gerente que nao alcanca o alvo nao recebe nada e nao deixa recibo', async () => {
    const { service, auditoria } = montar({ cannotManage: true });

    await expect(
      service.exportPersonalData(GERENTE, TITULAR.id),
    ).rejects.toBeInstanceOf(ForbiddenException);
    // Recibo de leitura sobre leitura que nao aconteceu seria pior que recibo
    // nenhum: a trilha afirmaria que um documento saiu.
    expect(auditoria).toHaveLength(0);
  });

  it('CONTROLE NEGATIVO: usuario de OUTRA conta nao existe para esta sessao', async () => {
    const { service, auditoria } = montar();

    await expect(
      service.exportPersonalData(
        { ...(GERENTE as object), tenantId: 'tenant-2' } as never,
        TITULAR.id,
      ),
    ).rejects.toThrow('Usuário não encontrado.');
    expect(auditoria).toHaveLength(0);
  });

  it('audita a LEITURA, e o recibo sobrevive a rede de redacao', async () => {
    const { service, auditoria } = montar({ auditRows: 912 });

    await service.exportPersonalData(GERENTE, TITULAR.id);

    const [linha] = auditoria;
    expect(linha.action).toBe('user.personal_data.exported');
    expect(linha.entity).toBe('User');
    expect(linha.userId).toBe(GERENTE.sub);

    /*
     * O DEFEITO QUE ESTE BLOCO IMPEDE ja aconteceu no irmao deste servico: o
     * campo se chamava `notes`, casava com a lista de dado pessoal, e a
     * CONTAGEM chegava na trilha como `<redigido>` — o unico registro que prova
     * o tamanho do que saiu dizia nada.
     */
    const redigido = redactAuditPayload(
      linha.metadata as never,
    ) as unknown as Record<string, unknown>;
    expect(redigido.auditTrailCount).toBe(912);
    expect(redigido.rolesCount).toBe(1);
    expect(redigido.pushDevicesCount).toBe(1);
    expect(JSON.stringify(redigido)).not.toContain(AUDIT_REDACTED);
    // E o recibo NAO carrega o dado que ele descreve.
    expect(JSON.stringify(redigido)).not.toContain(TITULAR.email);
    expect(JSON.stringify(redigido)).not.toContain(TITULAR.name);
  });

  it('nao entrega a CREDENCIAL do canal de push nem o conteudo do trabalho alheio', async () => {
    const { service, chamadas } = montar();

    const relatorio = await service.exportPersonalData(GERENTE, TITULAR.id);

    const documento = JSON.stringify(relatorio);
    /*
     * O rotulo do aparelho SAI (e dado da pessoa, e util para ela); o
     * `endpoint` e as chaves NAO. Os tres identificam o aparelho, mas os dois
     * ultimos sao a CREDENCIAL do canal: quem os tiver entrega notificacao
     * naquele navegador. Um relatorio de acesso que os imprimisse transformaria
     * o exercicio de um direito na entrega de uma chave, num arquivo que passa
     * a viver fora do sistema.
     */
    expect(documento).not.toContain('push.example.test');
    expect(documento).not.toContain('chave-publica-sintetica');
    expect(documento).not.toContain('segredo-sintetico');
    expect(relatorio.acesso.aparelhos[0].rotulo).toBe('Celular do salao');

    // O trabalho sai em NUMERO. Um pedido carrega nome e telefone do cliente:
    // atender o acesso de um titular despejando pedidos entregaria a base de
    // centenas de outros num arquivo que sai do sistema.
    expect(relatorio.trabalhoRegistrado.pedidosCriados).toBe(41);
    expect(
      chamadas.some((c) => c.model === 'order' && c.op === 'findMany'),
    ).toBe(false);
  });
});

describe('correcao pelo proprio titular', () => {
  it('corrige o nome, escreve com a conta no WHERE e audita sem vazar o valor', async () => {
    const { service, chamadas, auditoria } = montar();

    const resposta = await service.correctOwnPersonalData(O_PROPRIO, {
      name: '  Marta N. Ribeiro  ',
    });

    expect(resposta.nome).toBe('Marta N. Ribeiro');
    const escrita = chamadas.find(
      (c) => c.model === 'user' && c.op === 'updateMany',
    );
    const args = escrita?.args as {
      where: Record<string, unknown>;
      data: Record<string, unknown>;
    };
    // Escopo que existe so na leitura nao protege a escrita.
    expect(args.where.tenantId).toBe(TENANT);
    expect(args.where.id).toBe(TITULAR.id);
    /*
     * CONTROLE NEGATIVO DO CAMPO: a correcao do proprio titular NAO pode
     * alcancar o e-mail. Ele e o identificador de login, unico global, e
     * troca-lo por auto-servico seria uma primitiva de tomada de conta — quem
     * roubasse uma sessao aberta no salao moveria a conta para um e-mail
     * proprio sem passar por segundo fator.
     */
    expect(Object.keys(args.data)).toEqual(['name']);

    const [linha] = auditoria;
    expect(linha.action).toBe('user.personal_data.corrected');
    const antes = redactAuditPayload(linha.before as never) as unknown as {
      name: string;
    };
    expect(antes.name).toBe(AUDIT_REDACTED);
  });

  it('CONTROLE NEGATIVO: corrige SEMPRE a si, nunca um id vindo de fora', async () => {
    const { service, chamadas } = montar();

    await service.correctOwnPersonalData(GERENTE, { name: 'Outro Nome' });

    const leitura = chamadas.find(
      (c) => c.model === 'user' && c.op === 'findFirst',
    );
    // O alvo sai da SESSAO (`sub`) e nao de um parametro: nao ha id na URL
    // para trocar.
    expect((leitura?.args as { where: { id: string } }).where.id).toBe(
      GERENTE.sub,
    );
  });
});

describe('eliminacao = anonimizacao do funcionario', () => {
  it('recusa a auto-anonimizacao antes de tocar em qualquer estado', async () => {
    const { service, chamadas, auditoria } = montar();

    await expect(
      service.anonymize(O_PROPRIO, TITULAR.id, PEDIDO),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(auditoria).toHaveLength(0);
    expect(
      chamadas.some((c) => c.model === 'user' && c.op === 'updateMany'),
    ).toBe(false);
  });

  it('recusa quando a confirmacao nao repete o nome', async () => {
    const { service, chamadas } = montar();

    await expect(
      service.anonymize(GERENTE, TITULAR.id, {
        ...PEDIDO,
        confirmation: 'Marta',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(
      chamadas.some((c) => c.model === 'user' && c.op === 'updateMany'),
    ).toBe(false);
  });

  it('recusa sob bloqueio legal — e REGISTRA a recusa', async () => {
    const { service, auditoria, chamadas } = montar({
      holds: [{ id: 'hold-1', reason: 'ordem judicial', expiresAt: null }],
    });

    await expect(
      service.anonymize(GERENTE, TITULAR.id, PEDIDO),
    ).rejects.toBeInstanceOf(ConflictException);

    // Bloqueio que barra sem deixar rastro vira, meses depois, "pedimos e nada
    // aconteceu" sem uma linha para mostrar ao titular nem ao juizo.
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0].action).toBe(
      'user.personal_data.anonymization_blocked_by_legal_hold',
    );
    expect(
      chamadas.some((c) => c.model === 'user' && c.op === 'updateMany'),
    ).toBe(false);
  });

  it('o bloqueio de AUDITORIA nao congela o direito do titular', async () => {
    const { service, chamadas } = montar();

    await service.anonymize(GERENTE, TITULAR.id, PEDIDO);

    const consulta = chamadas.find(
      (c) => c.model === 'dataRetentionHold' && c.op === 'findMany',
    );
    const clausulas = (
      consulta?.args as { where: { AND: Array<Record<string, unknown>> } }
    ).where.AND;
    const porClasse = clausulas.find((clausula) => 'OR' in clausula) as {
      OR: Array<Record<string, unknown>>;
    };
    // Sem este filtro, QUALQUER hold aberto na conta — inclusive um sobre a
    // trilha, que este pedido nao toca — congelaria o direito para sempre.
    expect(JSON.stringify(clausulas)).toContain('PERSONAL_REGISTRY');
    expect(porClasse).toBeTruthy();
  });

  it('recusa com caixa aberto por ele, e recusa com pedido em aberto', async () => {
    const comCaixa = montar({ openRegisters: 1 });
    await expect(
      comCaixa.service.anonymize(GERENTE, TITULAR.id, PEDIDO),
    ).rejects.toMatchObject({
      response: { code: 'USER_ANONYMIZATION_OPEN_CASH_REGISTER' },
    });
    expect(
      comCaixa.chamadas.some(
        (c) => c.model === 'user' && c.op === 'updateMany',
      ),
    ).toBe(false);

    const comPedido = montar({ openOrders: 3 });
    await expect(
      comPedido.service.anonymize(GERENTE, TITULAR.id, PEDIDO),
    ).rejects.toMatchObject({
      response: { code: 'USER_ANONYMIZATION_OPEN_ORDERS' },
    });
    expect(
      comPedido.chamadas.some(
        (c) => c.model === 'user' && c.op === 'updateMany',
      ),
    ).toBe(false);
  });

  it('recusa anonimizar o ULTIMO dono ativo — a conta nao pode ficar sem ninguem', async () => {
    const { service, chamadas } = montar({ outrosDonosAtivos: 0 });

    await expect(
      service.anonymize(GERENTE, TITULAR.id, PEDIDO),
    ).rejects.toThrow('último administrador ativo');

    // E a trava de autoridade foi tomada ANTES da leitura: sem ela, duas
    // anonimizacoes concorrentes sobre os dois ultimos donos passam as duas.
    const ordem = chamadas.map((c) => `${c.model}.${c.op}`);
    expect(ordem.indexOf('$queryRaw.exec')).toBeLessThan(
      ordem.lastIndexOf('user.count'),
    );
    expect(
      chamadas.some((c) => c.model === 'user' && c.op === 'updateMany'),
    ).toBe(false);
  });

  it('anonimiza: redige a identidade, mata a credencial E mata a sessao', async () => {
    const { service, chamadas, auditoria, desconectados } = montar();

    const relatorio = await service.anonymize(GERENTE, TITULAR.id, PEDIDO);

    const escrita = chamadas.find(
      (c) => c.model === 'user' && c.op === 'updateMany',
    );
    const data = (escrita?.args as { data: Record<string, unknown> }).data;

    expect(data.name).toBe(ERASED_SUBJECT_NAME);
    // E-MAIL UNICO POR LINHA: a coluna e unique GLOBAL e um marcador repetido
    // colidiria no segundo usuario anonimizado da mesma conta.
    expect(data.email).toBe(`anonimizado+${TITULAR.id}@invalido.invalid`);
    expect(data.status).toBe(UserStatus.INACTIVE);
    expect(typeof data.passwordHash).toBe('string');
    expect(data.passwordHash).toMatch(/^\$argon2/);
    /*
     * O `authVersion` E O QUE MATA O TOKEN JA EMITIDO. Sem ele a pessoa
     * continua lancando pedido ate o access token expirar, com o dono
     * acreditando que resolveu.
     */
    expect(data.authVersion).toEqual({ increment: 1 });
    /*
     * `platformSuspendedAt` NAO pode ser carimbado aqui, ao contrario do
     * encerramento de conta: ele marca quem a PLATAFORMA trancou, e o `resume`
     * dela destranca exatamente quem ele marcou — uma reativacao futura
     * devolveria o acesso de uma identidade anonimizada.
     */
    expect('platformSuspendedAt' in data).toBe(false);

    const modelosLimpos = chamadas
      .filter((c) => c.op === 'deleteMany' || c.op === 'updateMany')
      .map((c) => c.model);
    expect(modelosLimpos).toEqual(
      expect.arrayContaining([
        'refreshToken',
        'accountActionToken',
        'pushSubscription',
        'multiFactorCredential',
        'mfaRecoveryCode',
      ]),
    );

    // O socket cai junto: sem isto a tela do aparelho continua recebendo mesa
    // e comanda ate a proxima requisicao HTTP falhar.
    expect(desconectados).toEqual([
      { userId: TITULAR.id, motivo: 'identity_changed' },
    ]);

    const trilha = auditoria.find(
      (linha) => linha.action === 'user.personal_data.anonymized',
    );
    // NA MESMA TRANSACAO: se a auditoria falhar, a anonimizacao desfaz. O
    // contrario — anonimizar e nao registrar — e o estado que nao tem como ser
    // explicado depois, sobre o unico modelo cuja razao de sobreviver E a
    // auditoria.
    expect(trilha?.within).toBe(true);
    expect(JSON.stringify(trilha?.metadata)).not.toContain(TITULAR.email);
    expect(JSON.stringify(trilha?.metadata)).not.toContain(TITULAR.name);

    expect(relatorio.redactedRows).toEqual({ User: 1 });
    expect(relatorio.remainders.map((r) => r.resource)).toEqual(
      expect.arrayContaining(['AuditLog', 'Order', 'CashRegister']),
    );
    expect(
      relatorio.remainders.find((r) => r.resource === 'AuditLog')?.basis,
    ).toBe('AUDIT_AUTHORSHIP');
  });

  it('troca o nome copiado de quem aprovou ajustes, por id e na conta dele (11/11/2026)', async () => {
    const { service, chamadas } = montar();

    await service.anonymize(GERENTE, TITULAR.id, PEDIDO);

    const nomes = chamadas
      .filter((c) => c.op === 'updateMany' && c.model !== 'user')
      .filter((c) =>
        ['approvalGrant', 'bill', 'order', 'deliveryOrder'].includes(c.model),
      )
      .map((c) => c.args as { where: object; data: object });
    expect(nomes).toEqual([
      {
        where: { tenantId: TENANT, approverUserId: TITULAR.id },
        data: { approverName: expect.any(String) as unknown },
      },
      {
        where: { tenantId: TENANT, discountApprovedById: TITULAR.id },
        data: { discountApprovedByName: expect.any(String) as unknown },
      },
      {
        where: { tenantId: TENANT, serviceApprovedById: TITULAR.id },
        data: { serviceApprovedByName: expect.any(String) as unknown },
      },
      {
        where: { tenantId: TENANT, discountApprovedById: TITULAR.id },
        data: { discountApprovedByName: expect.any(String) as unknown },
      },
      {
        where: { tenantId: TENANT, feeApprovedById: TITULAR.id },
        data: { feeApprovedByName: expect.any(String) as unknown },
      },
    ]);
  });

  it('a limpeza executada e exatamente a DECLARADA em EXTRA_SUBJECT_CLEANUP', async () => {
    const { service, chamadas } = montar();

    await service.anonymize(GERENTE, TITULAR.id, PEDIDO);

    const escritos = new Set(
      chamadas
        .filter(
          (c) =>
            (c.op === 'deleteMany' || c.op === 'updateMany') &&
            c.model !== 'user',
        )
        .map((c) => c.model),
    );
    const declarados = EXTRA_SUBJECT_CLEANUP.map(
      (entry) => entry.model.charAt(0).toLowerCase() + entry.model.slice(1),
    );
    // Declaracao e execucao nao podem divergir em silencio: tabela declarada e
    // nao limpa deixa dado pessoal para tras, e tabela limpa e nao declarada e
    // uma fronteira que ninguem aprovou.
    expect([...escritos].sort()).toEqual([...declarados].sort());
    for (const entrada of EXTRA_SUBJECT_CLEANUP) {
      expect(entrada.reason.length).toBeGreaterThan(40);
    }
  });

  it('aborta quando a linha muda no meio do caminho', async () => {
    const { service } = montar({ redactedCount: 0 });

    await expect(
      service.anonymize(GERENTE, TITULAR.id, PEDIDO),
    ).rejects.toMatchObject({
      response: { code: 'USER_ANONYMIZATION_LOST_RACE' },
    });
  });
});
