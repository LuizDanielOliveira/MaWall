import type { ExecutionContext } from '@nestjs/common';
import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../database/prisma.service';
import type { TenantContextService } from '../database/tenant-context.service';
import { CourierLinkGuard, type CourierRunRequest } from './courier-link.guard';
import * as courierRun from './courier-run';

/**
 * A PORTA DO PORTAL, provada pela recusa.
 *
 * O que estes casos fixam nao e a forma da resposta: e que TODO motivo de
 * recusa — token torto, inexistente, vencido, revogado, errado — sai pela
 * mesma porta, com o mesmo 404 e o mesmo texto, e que a comparacao em tempo
 * constante roda mesmo quando nao ha linha. Um 403 confirmaria que o link
 * existiu; um 410 diria que foi revogado; um "nao existe" mais rapido que um
 * "nao confere" seria o oraculo que a comparacao constante existe para fechar.
 */

const NOW = new Date('2026-09-18T12:00:00.000Z');
const TOKEN = courierRun.randomCourierLinkToken();

type Row = {
  id: string;
  tenantId: string;
  branchId: string;
  courierId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
};

function linha(overrides: Partial<Row> = {}): Row {
  return {
    id: 'run-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    courierId: 'courier-1',
    tokenHash: TOKEN.hash,
    expiresAt: new Date(NOW.getTime() + 60_000),
    revokedAt: null,
    ...overrides,
  };
}

function montar(row: Row | null) {
  const findUnique = jest.fn().mockResolvedValue(row);
  const bindCourierRunTenant = jest.fn();
  const runWithSystemScope = jest.fn(
    (_request: unknown, callback: () => unknown) => callback(),
  );
  const guard = new CourierLinkGuard(
    { courierRunToken: { findUnique } } as unknown as PrismaService,
    {
      runWithSystemScope,
      bindCourierRunTenant,
    } as unknown as TenantContextService,
  );
  return { guard, findUnique, bindCourierRunTenant, runWithSystemScope };
}

function contexto(token: string) {
  const request = { params: { token } } as unknown as CourierRunRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { request, context };
}

async function recusa(promise: Promise<unknown>) {
  const error: unknown = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(NotFoundException);
  return (error as NotFoundException).message;
}

beforeAll(() => {
  jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] });
});

afterAll(() => {
  jest.useRealTimers();
});

describe('CourierLinkGuard', () => {
  it('link vivo abre, vincula o tenant DA LINHA e entrega a corrida ao handler', async () => {
    const { guard, bindCourierRunTenant, runWithSystemScope, findUnique } =
      montar(linha());
    const { request, context } = contexto(TOKEN.token);

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(request.courierRun).toEqual({
      linkId: 'run-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      courierId: 'courier-1',
    });
    expect(bindCourierRunTenant).toHaveBeenCalledWith('tenant-1', 'branch-1');
    // A busca e pelo HASH, sob escopo de sistema nomeado: o tenant ainda nao
    // e conhecido, e a auditoria de escopo precisa saber quem perguntou.
    expect(findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tokenHash: TOKEN.hash } }),
    );
    expect(runWithSystemScope).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'courier-link-resolution',
        owner: 'CourierLinkGuard.canActivate',
      }),
      expect.any(Function),
    );
  });

  it('inexistente, vencido, revogado e errado recebem o MESMO 404', async () => {
    const casos: Array<[string, Row | null, string]> = [
      ['inexistente', null, TOKEN.token],
      [
        'vencido',
        linha({ expiresAt: new Date(NOW.getTime() - 1) }),
        TOKEN.token,
      ],
      ['revogado', linha({ revokedAt: NOW }), TOKEN.token],
      [
        'errado',
        linha({ tokenHash: courierRun.hashRunToken('outro') }),
        TOKEN.token,
      ],
    ];
    const mensagens = new Set<string>();
    for (const [, row, token] of casos) {
      const { guard, bindCourierRunTenant } = montar(row);
      const { request, context } = contexto(token);
      mensagens.add(await recusa(guard.canActivate(context)));
      // Recusado nao vincula tenant nem deixa corrida no request.
      expect(bindCourierRunTenant).not.toHaveBeenCalled();
      expect(request.courierRun).toBeUndefined();
    }
    expect(mensagens.size).toBe(1);
  });

  it('token com forma invalida e recusado ANTES de tocar no banco, com o mesmo 404', async () => {
    const valido = montar(linha());
    const { context: ok } = contexto(TOKEN.token);
    await valido.guard.canActivate(ok);

    for (const torto of [
      '',
      'curto',
      'tem espaco aqui',
      'x'.repeat(129),
      'a/b',
    ]) {
      const { guard, findUnique } = montar(linha());
      const { context } = contexto(torto);
      const mensagem = await recusa(guard.canActivate(context));
      expect(findUnique).not.toHaveBeenCalled();
      // O mesmo texto do inexistente: a forma do token nao vira oraculo.
      const { guard: semLinha } = montar(null);
      expect(mensagem).toBe(
        await recusa(semLinha.canActivate(contexto(TOKEN.token).context)),
      );
    }
  });

  it('a comparacao em tempo constante roda mesmo sem linha', async () => {
    const spy = jest.spyOn(courierRun, 'runTokenMatches');
    try {
      const { guard } = montar(null);
      await recusa(guard.canActivate(contexto(TOKEN.token).context));
      // Sem linha, o guard compara contra um hash de forma valida que nao e
      // de ninguem — e nao pula a comparacao. E isso que mantem "nao existe"
      // e "nao confere" com o mesmo tempo de resposta.
      expect(spy).toHaveBeenCalledTimes(1);
      const [candidato, guardado] = spy.mock.calls[0];
      expect(candidato).toBe(TOKEN.token);
      expect(guardado).toHaveLength(64);
    } finally {
      spy.mockRestore();
    }
  });

  it('o token nunca e lido de query nem de cabecalho', async () => {
    const { guard, findUnique } = montar(linha());
    const request = {
      params: {},
      query: { token: TOKEN.token },
      headers: { authorization: `Bearer ${TOKEN.token}` },
    } as unknown as CourierRunRequest;
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;

    await recusa(guard.canActivate(context));
    expect(findUnique).not.toHaveBeenCalled();
  });
});
