import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { firstValueFrom, of, throwError } from 'rxjs';
import type { PrismaService } from '../database/prisma.service';
import { PlatformController } from '../tenants/platform.controller';
import { AuditLogService } from './audit.service';
import { PlatformPersonalDataRead } from './platform-personal-data-read.decorator';
import { PlatformReadAuditInterceptor } from './platform-read-audit.interceptor';
import {
  PLATFORM_PERSONAL_DATA_READ_ACTION,
  PLATFORM_READ_AUDIT_WINDOW_MS,
  PlatformReadAuditService,
} from './platform-read-audit.service';

/**
 * O SUPER-ADMIN LE OS FUNCIONARIOS DE UM CLIENTE — E FICA A LINHA.
 *
 * O defeito que estas provas fecham: `GET /platform/tenants/:id` devolvia nome,
 * e-mail, situacao e cargo de TODA a equipe de um cliente e nao deixava
 * registro nenhum. A elevacao cross-tenant era "auditada" so em memoria de
 * processo, com um contador que nao dizia QUAL cliente foi lido nem QUANDO.
 *
 * Cada bloco abaixo nomeia, no proprio texto, o que precisa ficar VERMELHO
 * quando a protecao correspondente e removida — e quais provas ficam VERDES na
 * mesma mutacao, que sao os controles negativos: sem eles, um teste que passa
 * nao distingue "a protecao existe" de "a prova nao mede nada".
 */

type AuditRow = {
  tenantId: string;
  userId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  metadata?: unknown;
};

function auditWithFakePrisma() {
  const rows: AuditRow[] = [];
  const prisma = {
    auditLog: {
      create: jest.fn((args: { data: AuditRow }) => {
        rows.push(args.data);
        return Promise.resolve(args.data);
      }),
    },
  };
  const service = new AuditLogService(prisma as unknown as PrismaService);
  return { rows, prisma, service };
}

const ACTOR = 'super-admin-user-1';
const CLIENTE_A = 'tenant-a';
const CLIENTE_B = 'tenant-b';
const ROTA_GAVETA = 'GET /platform/tenants/:id';
const ROTA_RUN = 'GET /platform/provision-runs/:onboardingRunId';

function leitura(
  overrides: Partial<Parameters<PlatformReadAuditService['record']>[0]> = {},
) {
  return {
    actorUserId: ACTOR,
    actorTenantId: 'tenant-da-plataforma',
    subjectTenantId: CLIENTE_A,
    route: ROTA_GAVETA,
    purpose:
      'Atendimento ao cliente: conferir quem tem acesso a conta antes de agir sobre ela.',
    records: ['user.name', 'user.email'],
    ...overrides,
  };
}

describe('a declaracao que a rota carrega', () => {
  const DECLARACAO_BOA = {
    purpose:
      'Atendimento ao cliente: conferir quem tem acesso a conta antes de agir sobre ela.',
    subjectTenantPath: 'id',
    records: ['user.email'],
  };

  it('aceita a declaracao completa', () => {
    expect(() => PlatformPersonalDataRead(DECLARACAO_BOA)).not.toThrow();
  });

  it('recusa finalidade curta demais para responder "por que?" meses depois', () => {
    /*
     * O piso existe contra um rotulo — "suporte", "verificacao" — no lugar de
     * uma frase. Um rotulo e a constante de `tenant-context.service.ts` com
     * outro nome, e foi ela que motivou esta frente inteira.
     */
    expect(() =>
      PlatformPersonalDataRead({ ...DECLARACAO_BOA, purpose: 'suporte' }),
    ).toThrow('@PlatformPersonalDataRead exige finalidade escrita');
  });

  it('recusa declaracao sem o caminho do cliente lido e sem os campos entregues', () => {
    expect(() =>
      PlatformPersonalDataRead({ ...DECLARACAO_BOA, subjectTenantPath: '' }),
    ).toThrow('@PlatformPersonalDataRead exige subjectTenantPath');
    expect(() =>
      PlatformPersonalDataRead({ ...DECLARACAO_BOA, records: ['  '] }),
    ).toThrow('@PlatformPersonalDataRead exige records');
  });
});

describe('registro de leitura de dado pessoal pelo dono da plataforma', () => {
  describe('o registro em si', () => {
    it('grava a leitura na conta do CLIENTE LIDO, com o operador como autor', async () => {
      const { rows, service } = auditWithFakePrisma();
      const register = new PlatformReadAuditService(service);

      await expect(register.record(leitura())).resolves.toBe('recorded');

      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        tenantId: CLIENTE_A,
        userId: ACTOR,
        action: PLATFORM_PERSONAL_DATA_READ_ACTION,
        entity: 'Tenant',
        entityId: CLIENTE_A,
      });
      expect(rows[0].metadata).toMatchObject({
        route: ROTA_GAVETA,
        records: ['user.name', 'user.email'],
        dedupWindowSeconds: PLATFORM_READ_AUDIT_WINDOW_MS / 1000,
      });
    });

    it('nunca copia dado pessoal para a trilha: so nomes de campo e ids tecnicos', async () => {
      const { rows, service } = auditWithFakePrisma();
      const register = new PlatformReadAuditService(service);

      await register.record(leitura());

      /*
       * `AuditLog` e ARCHIVE_ONLY por 1.825 dias e a purga recusa a classe: o
       * que entrar aqui nao sai mais. A linha responde QUE o e-mail da equipe
       * foi lido, jamais QUAL era — e `before`/`after` ficam vazios porque
       * leitura nao muda nada.
       */
      const serialized = JSON.stringify(rows[0]);
      expect(serialized).not.toMatch(/@/);
      expect(rows[0]).toMatchObject({ before: undefined, after: undefined });
    });
  });

  describe('a janela de deduplicacao', () => {
    /*
     * MUTACAO QUE ESTES BLOCOS VIGIAM (as duas direcoes):
     *
     *  - Apagar o `return 'within-window'` de `record` (auditar toda
     *    requisicao) reprova "reconhece a repeticao". Ficam VERDES, de
     *    proposito, os tres controles negativos abaixo — cliente diferente,
     *    rota diferente, operador diferente —, porque eles nao medem a janela:
     *    medem que ela nao engole o que nao pode engolir.
     *  - Alargar a chave para so o operador (a janela "esconder" um cliente
     *    novo) reprova "cliente diferente escreve SEMPRE" sem tocar em
     *    "reconhece a repeticao". Uma mutacao, um vermelho, endereco certo.
     */
    it('reconhece a repeticao do mesmo olhar e nao duplica a linha', async () => {
      const { rows, service } = auditWithFakePrisma();
      const register = new PlatformReadAuditService(service);

      await register.record(leitura());
      await expect(register.record(leitura())).resolves.toBe('within-window');
      await expect(register.record(leitura())).resolves.toBe('within-window');

      expect(rows).toHaveLength(1);
    });

    it('CONTROLE NEGATIVO: cliente diferente escreve SEMPRE, dentro da janela', async () => {
      const { rows, service } = auditWithFakePrisma();
      const register = new PlatformReadAuditService(service);

      await register.record(leitura({ subjectTenantId: CLIENTE_A }));
      await expect(
        register.record(leitura({ subjectTenantId: CLIENTE_B })),
      ).resolves.toBe('recorded');

      expect(rows.map((row) => row.tenantId)).toEqual([CLIENTE_A, CLIENTE_B]);
    });

    it('CONTROLE NEGATIVO: rota diferente do MESMO cliente escreve', async () => {
      const { rows, service } = auditWithFakePrisma();
      const register = new PlatformReadAuditService(service);

      await register.record(leitura({ route: ROTA_GAVETA }));
      await expect(register.record(leitura({ route: ROTA_RUN }))).resolves.toBe(
        'recorded',
      );

      expect(rows).toHaveLength(2);
    });

    it('CONTROLE NEGATIVO: outro operador lendo o mesmo cliente escreve', async () => {
      const { rows, service } = auditWithFakePrisma();
      const register = new PlatformReadAuditService(service);

      await register.record(leitura());
      await expect(
        register.record(leitura({ actorUserId: 'outro-super-admin' })),
      ).resolves.toBe('recorded');

      expect(rows).toHaveLength(2);
    });

    it('fecha depois de cinco minutos: o olhar seguinte volta a escrever', async () => {
      jest.useFakeTimers();
      try {
        jest.setSystemTime(new Date('2026-08-30T10:00:00.000Z'));
        const { rows, service } = auditWithFakePrisma();
        const register = new PlatformReadAuditService(service);

        await register.record(leitura());
        jest.setSystemTime(
          new Date(Date.now() + PLATFORM_READ_AUDIT_WINDOW_MS - 1),
        );
        await expect(register.record(leitura())).resolves.toBe('within-window');

        jest.setSystemTime(new Date(Date.now() + 1));
        await expect(register.record(leitura())).resolves.toBe('recorded');

        expect(rows).toHaveLength(2);
      } finally {
        jest.useRealTimers();
      }
    });
  });

  describe('falha do registro', () => {
    /*
     * MUTACAO: envolver a gravacao num `catch` que devolve 'recorded' (o
     * "registro best-effort") reprova os dois blocos daqui. A medicao que
     * decidiu falhar fechado: as 103 chamadas de `AuditLogService.create` do
     * servidor sao aguardadas e nenhuma e engolida — inclusive a exportacao do
     * titular em `data-subject.service.ts`, que grava ANTES de responder.
     */
    it('propaga a falha em vez de entregar o dado sem rastro', async () => {
      const service = {
        create: jest.fn(() => Promise.reject(new Error('banco fora'))),
      } as unknown as AuditLogService;
      const register = new PlatformReadAuditService(service);

      await expect(register.record(leitura())).rejects.toThrow('banco fora');
    });

    it('nao abre a janela numa gravacao que falhou (senao seriam 5 min sem rastro)', async () => {
      const create = jest
        .fn<Promise<unknown>, unknown[]>()
        .mockRejectedValueOnce(new Error('banco fora'))
        .mockResolvedValue({});
      const service = { create } as unknown as AuditLogService;
      const register = new PlatformReadAuditService(service);

      await expect(register.record(leitura())).rejects.toThrow('banco fora');
      await expect(register.record(leitura())).resolves.toBe('recorded');
      expect(create).toHaveBeenCalledTimes(2);
    });
  });
});

describe('o interceptor que liga a rota ao registro', () => {
  const reflector = new Reflector();

  function contextFor(handlerName: 'tenant' | 'overview', method = 'GET') {
    const prototype = PlatformController.prototype as unknown as Record<
      string,
      () => unknown
    >;
    return {
      getType: () => 'http',
      getClass: () => PlatformController,
      getHandler: () => prototype[handlerName],
      switchToHttp: () => ({
        getRequest: () => ({
          method,
          authUser: { id: ACTOR, tenantId: 'tenant-da-plataforma' },
        }),
      }),
    } as unknown as ExecutionContext;
  }

  function handlerReturning(payload: unknown): CallHandler {
    return { handle: () => of(payload) };
  }

  it('nao toca nas leituras que NAO carregam dado pessoal', async () => {
    /*
     * CONTROLE NEGATIVO do interceptor inteiro: apagar a chamada ao registro
     * dentro do `mergeMap` deixa este teste VERDE e reprova todos os outros
     * deste bloco. Ele mede o silencio — as ~360 leituras cross-tenant por hora
     * do console ocioso que nao podem virar linha nenhuma.
     */
    const record = jest.fn(() => Promise.resolve('recorded' as const));
    const interceptor = new PlatformReadAuditInterceptor(reflector, {
      record,
    } as unknown as PlatformReadAuditService);

    const payload = { tenants: 3, users: 12 };
    await expect(
      firstValueFrom(
        interceptor.intercept(
          contextFor('overview'),
          handlerReturning(payload),
        ),
      ),
    ).resolves.toBe(payload);
    expect(record).not.toHaveBeenCalled();
  });

  it('registra a gaveta do cliente com a rota em MOLDE e a finalidade declarada', async () => {
    const record = jest.fn(() => Promise.resolve('recorded' as const));
    const interceptor = new PlatformReadAuditInterceptor(reflector, {
      record,
    } as unknown as PlatformReadAuditService);

    const payload = { id: CLIENTE_A, users: [{ email: 'chef@cliente.test' }] };
    await expect(
      firstValueFrom(
        interceptor.intercept(contextFor('tenant'), handlerReturning(payload)),
      ),
    ).resolves.toBe(payload);

    expect(record).toHaveBeenCalledTimes(1);
    const [input] = record.mock.calls[0] as unknown as [
      { route: string; subjectTenantId: string; purpose: string },
    ];
    expect(input.route).toBe(ROTA_GAVETA);
    expect(input.subjectTenantId).toBe(CLIENTE_A);
    expect(input.purpose.length).toBeGreaterThanOrEqual(40);
  });

  it('falha fechado quando a resposta nao diz de QUEM e o dado', async () => {
    /*
     * Um `select` que deixasse de trazer o id, ou um campo renomeado, desligaria
     * o registro em silencio — sem log e sem teste vermelho. Aqui isso derruba
     * a requisicao, e o dado nao chega ao fio.
     */
    const record = jest.fn(() => Promise.resolve('recorded' as const));
    const interceptor = new PlatformReadAuditInterceptor(reflector, {
      record,
    } as unknown as PlatformReadAuditService);

    await expect(
      firstValueFrom(
        interceptor.intercept(
          contextFor('tenant'),
          handlerReturning({ nome: 'sem id' }),
        ),
      ),
    ).rejects.toThrow('PLATFORM_READ_AUDIT_SUBJECT_UNRESOLVED');
    expect(record).not.toHaveBeenCalled();
  });

  it('segura a resposta quando o registro falha: nao existe leitura sem rastro', async () => {
    const interceptor = new PlatformReadAuditInterceptor(reflector, {
      record: jest.fn(() => Promise.reject(new Error('banco fora'))),
    } as unknown as PlatformReadAuditService);

    const emitidos: unknown[] = [];
    await expect(
      firstValueFrom(
        interceptor.intercept(
          contextFor('tenant'),
          handlerReturning({ id: CLIENTE_A }),
        ),
      ).then((value) => emitidos.push(value)),
    ).rejects.toThrow('banco fora');
    expect(emitidos).toHaveLength(0);
  });

  it('nao inventa acesso quando o handler falhou (404 nao e leitura)', async () => {
    const record = jest.fn(() => Promise.resolve('recorded' as const));
    const interceptor = new PlatformReadAuditInterceptor(reflector, {
      record,
    } as unknown as PlatformReadAuditService);

    await expect(
      firstValueFrom(
        interceptor.intercept(contextFor('tenant'), {
          handle: () => throwError(() => new Error('Cliente nao encontrado.')),
        }),
      ),
    ).rejects.toThrow('Cliente nao encontrado.');
    expect(record).not.toHaveBeenCalled();
  });
});
