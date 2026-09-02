import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import { IdentityActionService } from './identity-action.service';

/**
 * O CODIGO da recusa, sem `expect.objectContaining` — que devolve `any` e faz o
 * orcamento de lint pagar por cada asserção. Aqui o corpo do erro e lido com
 * tipo, que e o mesmo rigor que a rota cobra de quem a chama.
 */
async function codeOfRejection(promise: Promise<unknown>): Promise<unknown> {
  const rejection: unknown = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  if (!(rejection instanceof HttpException)) return null;
  const body = rejection.getResponse();
  return typeof body === 'object' && body !== null
    ? (body as Record<string, unknown>).code
    : null;
}

/**
 * A ENTREGA DA PRIMEIRA CREDENCIAL, E O QUE ELA NAO PODE VIRAR.
 *
 * O DEFEITO MEDIDO (29/08/2026). Provisionar uma conta assistida gerava uma
 * senha SENTINELA aleatoria que ninguem conhece (`tenants.service.ts`) mais um
 * convite de uso unico devolvido como URL na resposta HTTP. Dali em diante o
 * segredo viajava a MAO: o dono da plataforma copiava o link e o repassava por
 * fora do sistema. O correio transacional (MAIL-001) ja existia, ligado em
 * producao, com o template `owner-invite` escrito e testado — e o
 * `TenantsModule` simplesmente nao importava o `MailModule`. O caminho
 * automatico existia inteiro e ninguem o tinha ligado.
 *
 * A SEGUNDA METADE do defeito e que nao havia rota nenhuma para DEFINIR a
 * senha de um usuario de outro tenant. A versao por tenant existe desde sempre
 * (`users.service.ts:732`, `PATCH /users/:id/password`, com step-up); ela e
 * presa ao tenant do ator na primeira linha, e o super-admin nao pertence ao
 * tenant do cliente.
 *
 * A LINHA QUE ESTE ARQUIVO DEFENDE. Definir a senha de um cliente e poder de
 * TOMAR A CONTA dele. O que separa isso de um sequestro nao e a intencao de
 * quem aperta: e (1) a finalidade escrita, (2) o registro ANTES da mutacao,
 * (3) a escrita condicional que reafirma o estado lido e (4) — a unica que o
 * titular enxerga — o AVISO por e-mail com o caminho de volta. Por isso a
 * maioria das provas abaixo sao provas de RECUSA e de AVISO.
 */
describe('definir a senha de um usuario de outro tenant', () => {
  const ACTOR = 'dono@mawall.com.br';
  const TARGET_ID = 'user-alvo';
  const TARGET_EMAIL = 'dono@restaurante.com.br';
  const REASON = 'Primeira credencial do dono no provisionamento assistido.';
  const STRONG = 'trombone-azul-cavalo-9';

  type UserRow = {
    id: string;
    tenantId: string;
    branchId: string | null;
    email: string;
    name: string;
    status: UserStatus;
    passwordConfiguredAt: Date | null;
    roles: Array<{
      role: {
        key: string;
        permissions: Array<{ permission: { key: string } }>;
      };
    }>;
  };

  function baseUser(overrides: Partial<UserRow> = {}): UserRow {
    return {
      id: TARGET_ID,
      tenantId: 'tenant-cliente',
      branchId: 'branch-cliente',
      email: TARGET_EMAIL,
      name: 'Dono do Restaurante',
      status: UserStatus.ACTIVE,
      passwordConfiguredAt: null,
      // Dono de restaurante: cargo PRIVILEGIADO, e por isso a politica forte de
      // senha (zxcvbn >= 3) vale nesta rota como vale no convite.
      // Chave E permissoes: desde 02/09/2026 a politica de senha le as duas.
      roles: [{ role: { key: 'owner', permissions: [] } }],
      ...overrides,
    };
  }

  /**
   * O `tx` finge o suficiente para que a ORDEM das escritas seja observavel:
   * cada chamada empurra seu nome em `calls`. Uma prova que so olhasse o estado
   * final nao veria a auditoria acontecer ANTES da mutacao, que e metade do que
   * esta rota promete.
   */
  function setup(user: UserRow | null, options: { updated?: number } = {}) {
    const calls: string[] = [];
    const auditRows: Array<Record<string, unknown>> = [];
    const updateArgs: Array<Record<string, unknown>> = [];

    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      tenant: {
        findFirst: jest
          .fn()
          .mockResolvedValue(
            user ? { id: user.tenantId, name: 'Restaurante do Cliente' } : null,
          ),
      },
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          locale: 'pt-BR',
          timezone: 'America/Sao_Paulo',
        }),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue(user),
        updateMany: jest.fn((args: Record<string, unknown>) => {
          calls.push('user.updateMany');
          updateArgs.push(args);
          return Promise.resolve({ count: options.updated ?? (user ? 1 : 0) });
        }),
      },
      refreshToken: {
        deleteMany: jest.fn(() => {
          calls.push('refreshToken.deleteMany');
          return Promise.resolve({ count: 0 });
        }),
      },
      accountActionToken: {
        updateMany: jest.fn(() => {
          calls.push('accountActionToken.updateMany');
          return Promise.resolve({ count: 0 });
        }),
        create: jest.fn(() => {
          calls.push('accountActionToken.create');
          return Promise.resolve(undefined);
        }),
      },
    };

    const prisma = {
      // A regionalizacao do aviso e lida DEPOIS do commit, fora do `tx`.
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          locale: 'pt-BR',
          timezone: 'America/Sao_Paulo',
        }),
      },
      $transaction: jest.fn(
        (handler: (client: typeof tx) => Promise<unknown>) => handler(tx),
      ),
    };
    const config = {
      get: jest.fn((key: string, fallback?: unknown) => {
        if (key === 'LOG_PSEUDONYM_KEY') return 'chave-de-teste';
        if (key === 'SUPER_ADMIN_EMAILS') {
          return `${ACTOR},outro-super@mawall.com.br`;
        }
        return fallback;
      }),
    };
    const audit = {
      create: jest.fn((row: Record<string, unknown>) => {
        calls.push(`audit:${String(row.action)}`);
        auditRows.push(row);
        return Promise.resolve(undefined);
      }),
      createWithin: jest.fn((_tx: unknown, row: Record<string, unknown>) => {
        calls.push(`audit:${String(row.action)}`);
        auditRows.push(row);
        return Promise.resolve(undefined);
      }),
    };
    const tenantContext = {
      runWithSystemScope: (_scope: unknown, run: () => unknown) => run(),
      runWithTenant: (_tenantId: string, run: () => unknown) => run(),
    };
    const mail = {
      isEnabled: jest.fn().mockReturnValue(true),
      send: jest.fn((input: Record<string, unknown>) => {
        calls.push(`mail:${String(input.template)}`);
        return Promise.resolve({
          status: 'SENT',
          attemptId: 'attempt-1',
          idempotencyKey: 'key-1',
          providerMessageId: 'msg-1',
        });
      }),
    };

    const service = new IdentityActionService(
      prisma as never,
      config as never,
      audit as never,
      tenantContext as never,
      mail as never,
    );

    return { service, tx, calls, auditRows, updateArgs, mail };
  }

  function request(overrides: Record<string, unknown> = {}) {
    return {
      password: STRONG,
      reason: REASON,
      confirmation: TARGET_EMAIL,
      ...overrides,
    };
  }

  it('define a senha e devolve o desfecho SEM ecoar o segredo', async () => {
    const { service, updateArgs } = setup(baseUser());

    const result = await service.setPlatformPassword(
      ACTOR,
      TARGET_ID,
      request(),
    );

    expect(result.userId).toBe(TARGET_ID);
    expect(result.email).toBe(TARGET_EMAIL);
    expect(result.tenantId).toBe('tenant-cliente');
    // Quem escolheu a senha ja a tem. Devolve-la colocaria um segredo vivo em
    // log de proxy, em recibo de idempotencia e na tela de quem passar atras.
    expect(JSON.stringify(result)).not.toContain(STRONG);
    expect(updateArgs).toHaveLength(1);
  });

  it('escreve a auditoria ANTES da mutacao, na mesma transacao', async () => {
    const { service, calls } = setup(baseUser());

    await service.setPlatformPassword(ACTOR, TARGET_ID, request());

    const audited = calls.indexOf('audit:platform.user_password_set');
    const mutated = calls.indexOf('user.updateMany');
    expect(audited).toBeGreaterThanOrEqual(0);
    expect(mutated).toBeGreaterThanOrEqual(0);
    expect(audited).toBeLessThan(mutated);
  });

  it('registra finalidade, e identidades so em pseudonimo — nunca o segredo', async () => {
    const { service, auditRows } = setup(baseUser());

    await service.setPlatformPassword(ACTOR, TARGET_ID, request());

    const row = auditRows.find(
      (entry) => entry.action === 'platform.user_password_set',
    );
    expect(row).toBeDefined();
    expect(row!.tenantId).toBe('tenant-cliente');
    const metadata = row!.metadata as Record<string, unknown>;
    expect(metadata.reason).toBe(REASON);
    expect(metadata.actorEmailRef).toEqual(expect.any(String));
    expect(metadata.hadOwnCredential).toBe(false);
    expect(JSON.stringify(row)).not.toContain(STRONG);
    expect(JSON.stringify(row)).not.toContain(ACTOR);
    expect(JSON.stringify(row)).not.toContain(TARGET_EMAIL);
  });

  it('marca no registro quando a conta JA ERA do titular — isto e uma tomada', async () => {
    const { service, auditRows } = setup(
      baseUser({ passwordConfiguredAt: new Date('2026-08-01T00:00:00.000Z') }),
    );

    await service.setPlatformPassword(ACTOR, TARGET_ID, request());

    const row = auditRows.find(
      (entry) => entry.action === 'platform.user_password_set',
    );
    expect((row!.metadata as Record<string, unknown>).hadOwnCredential).toBe(
      true,
    );
  });

  it('reafirma o estado LIDO na escrita: senha propria nao muda debaixo do pe', async () => {
    const configured = new Date('2026-08-01T00:00:00.000Z');
    const { service, updateArgs } = setup(
      baseUser({ passwordConfiguredAt: configured }),
    );

    await service.setPlatformPassword(ACTOR, TARGET_ID, request());

    const where = updateArgs[0].where as Record<string, unknown>;
    expect(where.id).toBe(TARGET_ID);
    expect(where.tenantId).toBe('tenant-cliente');
    expect(where.status).toBe(UserStatus.ACTIVE);
    // O valor EXATO que a leitura viu. Se o titular ativou a conta no meio, a
    // escrita atinge zero linhas em vez de passar por cima em silencio.
    expect(where.passwordConfiguredAt).toEqual(configured);
  });

  it('RECUSA quando a corrida mudou o estado entre a leitura e a escrita', async () => {
    const { service } = setup(baseUser(), { updated: 0 });

    await expect(
      service.setPlatformPassword(ACTOR, TARGET_ID, request()),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('derruba as sessoes vivas do alvo e revoga os links pendentes', async () => {
    const { service, tx, updateArgs } = setup(baseUser());

    await service.setPlatformPassword(ACTOR, TARGET_ID, request());

    expect(tx.refreshToken.deleteMany).toHaveBeenCalled();
    const data = updateArgs[0].data as Record<string, unknown>;
    expect(data.authVersion).toEqual({ increment: 1 });
    expect(data.failedLoginAttempts).toBe(0);
    expect(data.loginLockedUntil).toBeNull();
  });

  /**
   * O AVISO E A UNICA PECA QUE O TITULAR ENXERGA. Sem ele, a diferenca entre
   * "o suporte me ajudou" e "alguem tomou minha conta" nao existe do lado de
   * quem foi afetado.
   */
  it('AVISA o titular por e-mail, com um caminho de volta que so ele consome', async () => {
    const { service, mail, calls } = setup(baseUser());

    const result = await service.setPlatformPassword(
      ACTOR,
      TARGET_ID,
      request(),
    );

    expect(mail.send).toHaveBeenCalledTimes(1);
    const sent = mail.send.mock.calls[0][0];
    // Template PROPRIO, e nao `password-recovery`: aquela conta a historia
    // errada aqui ("recebemos um pedido SEU" e "sua senha atual continua
    // valendo") — as duas frases falsas exatamente neste caso.
    expect(sent.template).toBe('platform-password-changed');
    expect(sent.recipient).toBe(TARGET_EMAIL);
    expect(sent.tenantId).toBe('tenant-cliente');
    const data = sent.data as Record<string, unknown>;
    expect(data.actionUrl).toEqual(
      expect.stringContaining('/auth/set-password'),
    );
    expect(data.changedAt).toBeInstanceOf(Date);
    expect(result.notice.status).toBe('SENT');
    // O aviso sai DEPOIS do commit: avisar sobre uma troca que a transacao
    // ainda pode reverter e avisar sobre um fato que nunca aconteceu.
    expect(calls.indexOf('mail:platform-password-changed')).toBeGreaterThan(
      calls.indexOf('user.updateMany'),
    );
  });

  /**
   * A CAIXA "EXIGIR TROCA NO PRIMEIRO ACESSO". Marcada por padrao — o caminho
   * seguro e o default, e o poder total continua a um clique.
   */
  it('por PADRAO entrega credencial PROVISORIA: o titular continua sem ter escolhido nada', async () => {
    const { service, updateArgs } = setup(baseUser());

    const result = await service.setPlatformPassword(
      ACTOR,
      TARGET_ID,
      request(),
    );

    const data = updateArgs[0].data as Record<string, unknown>;
    // `passwordConfiguredAt` significa "O TITULAR escolheu", e ele nao
    // escolheu. Escrever agora aqui corromperia o unico campo que responde de
    // quem e o segredo — e que o replay do provisionamento e o verificador
    // `team_access` do onboarding leem.
    expect(data.passwordConfiguredAt).toBeNull();
    expect(data.provisionalPasswordAt).toBeInstanceOf(Date);
    expect(result.requireChange).toBe(true);
  });

  it('com a caixa DESMARCADA entrega credencial definitiva, e diz isso', async () => {
    const { service, updateArgs, auditRows } = setup(baseUser());

    const result = await service.setPlatformPassword(
      ACTOR,
      TARGET_ID,
      request({ requireChange: false }),
    );

    const data = updateArgs[0].data as Record<string, unknown>;
    expect(data.passwordConfiguredAt).toBeInstanceOf(Date);
    expect(data.provisionalPasswordAt).toBeNull();
    expect(result.requireChange).toBe(false);
    // Fica REGISTRADO qual das duas foi: e a diferenca entre um segredo com
    // prazo e um segredo compartilhado para sempre.
    expect(
      (
        auditRows.find((row) => row.action === 'platform.user_password_set')!
          .metadata as Record<string, unknown>
      ).requireChange,
    ).toBe(false);
  });

  it('revoga TODO link pendente do alvo, e nao so os do mesmo tipo', async () => {
    const { service, tx } = setup(baseUser());

    await service.setPlatformPassword(ACTOR, TARGET_ID, request());

    // Um OWNER_INVITE emitido no provisionamento sobreviveria a esta troca e
    // continuaria valendo como segunda chave para a mesma conta.
    const revokedAllTypes = tx.accountActionToken.updateMany.mock.calls.some(
      (call) => {
        const where = (call[0] as Record<string, unknown>).where as Record<
          string,
          unknown
        >;
        return where.userId === TARGET_ID && !('type' in where);
      },
    );
    expect(revokedAllTypes).toBe(true);
  });

  it('RECUSA mirar outra conta da plataforma', async () => {
    const { service, tx } = setup(
      baseUser({ email: 'outro-super@mawall.com.br' }),
    );

    await expect(
      service.setPlatformPassword(
        ACTOR,
        TARGET_ID,
        request({ confirmation: 'outro-super@mawall.com.br' }),
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(
      await codeOfRejection(
        service.setPlatformPassword(
          ACTOR,
          TARGET_ID,
          request({ confirmation: 'outro-super@mawall.com.br' }),
        ),
      ),
    ).toBe('PLATFORM_PASSWORD_TARGET_IS_PLATFORM_ACCOUNT');
    expect(tx.user.updateMany).not.toHaveBeenCalled();
  });

  it('nao derruba a operacao quando o correio falha, e diz isso na resposta', async () => {
    const { service, mail } = setup(baseUser());
    mail.send.mockRejectedValueOnce(new Error('provedor fora do ar'));

    const result = await service.setPlatformPassword(
      ACTOR,
      TARGET_ID,
      request(),
    );

    expect(result.notice.status).toBe('FAILED');
  });

  it('RECUSA confirmacao que nao repete o e-mail do alvo', async () => {
    const { service, tx } = setup(baseUser());

    await expect(
      service.setPlatformPassword(
        ACTOR,
        TARGET_ID,
        request({ confirmation: 'outro@restaurante.com.br' }),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.user.updateMany).not.toHaveBeenCalled();
  });

  it('RECUSA finalidade curta demais para significar alguma coisa', async () => {
    const { service, tx } = setup(baseUser());

    await expect(
      service.setPlatformPassword(ACTOR, TARGET_ID, request({ reason: 'ok' })),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.user.updateMany).not.toHaveBeenCalled();
  });

  it('RECUSA senha fraca para conta privilegiada, devolvendo os requisitos', async () => {
    const { service } = setup(baseUser());

    await expect(
      service.setPlatformPassword(
        ACTOR,
        TARGET_ID,
        request({ password: 'senha123' }),
      ),
    ).rejects.toThrow(BadRequestException);
    expect(
      await codeOfRejection(
        service.setPlatformPassword(
          ACTOR,
          TARGET_ID,
          request({ password: 'senha123' }),
        ),
      ),
    ).toBe('PRIVILEGED_PASSWORD_WEAK');
  });

  it('RECUSA usuario inexistente sem tocar em nada', async () => {
    const { service, tx } = setup(null);

    await expect(
      service.setPlatformPassword(ACTOR, TARGET_ID, request()),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tx.user.updateMany).not.toHaveBeenCalled();
  });

  it('RECUSA usuario bloqueado ou inativo', async () => {
    const { service, tx } = setup(baseUser({ status: UserStatus.BLOCKED }));

    await expect(
      service.setPlatformPassword(ACTOR, TARGET_ID, request()),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.user.updateMany).not.toHaveBeenCalled();
  });
});

/**
 * O LINK QUE PARA DE PRECISAR DE CARTEIRO.
 *
 * `issuePlatformResetLink` sempre devolveu a URL na resposta HTTP para o
 * super-admin repassar a mao. Com o correio ligado, o titular recebe o link
 * direto; a URL continua na resposta porque ela e a saida quando o e-mail nao
 * chega (endereco errado, dominio do cliente bloqueando).
 */
describe('link de recuperacao emitido pela plataforma', () => {
  function setup(mailEnabled: boolean) {
    const user = {
      id: 'user-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      email: 'dono@restaurante.com.br',
      name: 'Dono',
      status: UserStatus.ACTIVE,
    };
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      tenant: { findFirst: jest.fn().mockResolvedValue({ id: 'tenant-1' }) },
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          locale: 'pt-BR',
          timezone: 'America/Sao_Paulo',
        }),
      },
      user: { findUnique: jest.fn().mockResolvedValue(user) },
      accountActionToken: {
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue(undefined),
      },
    };
    const sent: Array<{ template: string; recipient: string }> = [];
    const mail = {
      isEnabled: jest.fn().mockReturnValue(mailEnabled),
      send: jest.fn((input: { template: string; recipient: string }) => {
        sent.push(input);
        return Promise.resolve({
          status: 'SENT',
          attemptId: 'a1',
          idempotencyKey: 'k1',
          providerMessageId: 'm1',
        });
      }),
    };
    const service = new IdentityActionService(
      {
        branch: {
          findFirst: jest.fn().mockResolvedValue({
            locale: 'pt-BR',
            timezone: 'America/Sao_Paulo',
          }),
        },
        $transaction: jest.fn((handler: (client: typeof tx) => unknown) =>
          handler(tx),
        ),
      } as never,
      {
        get: jest.fn((key: string, fallback?: unknown) =>
          key === 'LOG_PSEUDONYM_KEY' ? 'chave' : fallback,
        ),
      } as never,
      { createWithin: jest.fn().mockResolvedValue(undefined) } as never,
      {
        runWithSystemScope: (_s: unknown, run: () => unknown) => run(),
        runWithTenant: (_t: string, run: () => unknown) => run(),
      } as never,
      mail as never,
    );
    return { service, mail, sent };
  }

  it('entrega o link ao titular pelo correio quando ele esta ligado', async () => {
    const { service, mail, sent } = setup(true);

    const result = await service.issuePlatformResetLink(
      'dono@mawall.com.br',
      'user-1',
    );

    expect(mail.send).toHaveBeenCalledTimes(1);
    expect(sent[0].template).toBe('password-recovery');
    expect(sent[0].recipient).toBe('dono@restaurante.com.br');
    expect(result.notice.status).toBe('SENT');
    // A URL continua na resposta: quando o e-mail nao chega, ela e a saida.
    expect(result.actionUrl).toEqual(
      expect.stringContaining('/auth/set-password'),
    );
  });

  it('com o correio desligado nao promete envio nenhum', async () => {
    const { service, mail } = setup(false);

    const result = await service.issuePlatformResetLink(
      'dono@mawall.com.br',
      'user-1',
    );

    expect(mail.send).not.toHaveBeenCalled();
    expect(result.notice.status).toBe('SKIPPED_DISABLED');
  });
});

/**
 * A RECUPERACAO PUBLICA DE SENHA, que ate hoje era uma porta fechada.
 *
 * `RECOVERY_UNAVAILABLE` existia porque nao havia transportador: emitir token
 * sem ter como entrega-lo so permitiria a um terceiro revogar repetidamente o
 * link legitimo de outra pessoa. O comentario ao lado dela dizia, por escrito,
 * "quando o provedor de e-mail chegar, esta constante para de ser alcancada" —
 * e o provedor chegou na campanha MAIL-001. Quem esquecer de ligar o correio
 * continua recebendo a recusa honesta; quem ligar passa a ter a porta.
 */
describe('recuperacao publica de senha com correio ligado', () => {
  function setup(mailEnabled: boolean) {
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      accountActionToken: {
        // Sem link vivo: a emissao publica segue em frente. A supressao por
        // link de operador vivo mora em `identity-action.public-reset.spec.ts`.
        findFirst: jest.fn().mockResolvedValue(null),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        create: jest.fn().mockResolvedValue(undefined),
      },
    };
    const prisma = {
      tenant: { findFirst: jest.fn().mockResolvedValue({ id: 'tenant-1' }) },
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          locale: 'pt-BR',
          timezone: 'America/Sao_Paulo',
        }),
      },
      user: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'user-1',
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          email: 'garcom@restaurante.com.br',
          name: 'Garcom',
          status: UserStatus.ACTIVE,
        }),
      },
      $transaction: jest.fn((handler: (client: typeof tx) => unknown) =>
        handler(tx),
      ),
    };
    const mail = {
      isEnabled: jest.fn().mockReturnValue(mailEnabled),
      send: jest.fn().mockResolvedValue({
        status: 'SENT',
        attemptId: 'a1',
        idempotencyKey: 'k1',
        providerMessageId: 'm1',
      }),
    };
    const service = new IdentityActionService(
      prisma as never,
      {
        get: jest.fn((key: string, fallback?: unknown) => {
          if (key === 'NODE_ENV') return 'production';
          if (key === 'LOG_PSEUDONYM_KEY') return 'chave';
          return fallback;
        }),
      } as never,
      { createWithin: jest.fn().mockResolvedValue(undefined) } as never,
      {
        runWithSystemScope: (_s: unknown, run: () => unknown) => run(),
        runWithTenant: (_t: string, run: () => unknown) => run(),
      } as never,
      mail as never,
    );
    return { service, mail };
  }

  it('emite e envia o link quando o correio esta ligado', async () => {
    const { service, mail } = setup(true);

    const result = await service.requestPasswordReset(
      'garcom@restaurante.com.br',
      '203.0.113.7',
    );

    expect(mail.send).toHaveBeenCalledTimes(1);
    expect(result.accepted).toBe(true);
    // Resposta UNIFORME: nunca devolve a URL no fluxo publico, nem para conta
    // existente. Quem consulta esta rota nao pode descobrir se a conta existe.
    expect(JSON.stringify(result)).not.toContain('/auth/set-password');
  });

  it('com o correio desligado continua recusando com honestidade', async () => {
    const { service, mail } = setup(false);

    const result = await service.requestPasswordReset(
      'garcom@restaurante.com.br',
    );

    expect(mail.send).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      accepted: false,
      code: 'PASSWORD_RESET_EMAIL_UNAVAILABLE',
    });
  });
});
