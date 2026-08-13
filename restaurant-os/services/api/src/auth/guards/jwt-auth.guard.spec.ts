import {
  ForbiddenException,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { TenantContextService } from '../../database/tenant-context.service';
import type { AuthUser, JwtPayload } from '../auth.types';
import { PUBLIC_ROUTE_KEY } from '../decorators/public-route.decorator';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  const payload: JwtPayload = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'manager@example.com',
    authVersion: 3,
  };
  const authUser: AuthUser = {
    id: payload.sub,
    tenantId: payload.tenantId,
    branchId: payload.branchId,
    email: payload.email,
    name: 'Manager',
    authVersion: payload.authVersion,
    roles: ['manager'],
    permissions: ['system.access'],
  };

  function setup(currentUser: AuthUser | null = authUser) {
    const request = {
      headers: { authorization: 'Bearer signed-token' },
      method: 'GET',
      path: '/orders',
    } as Record<string, unknown>;
    const jwtService = {
      verifyAsync: jest.fn().mockResolvedValue(payload),
    };
    const configService = {
      getOrThrow: jest.fn().mockReturnValue('secret'),
    };
    const usersService = {
      findAuthUserById: jest.fn().mockResolvedValue(currentUser),
    };
    const authService = {
      assertSupportSessionActive: jest.fn().mockResolvedValue(undefined),
    };
    const auditActorContext = {
      bindSupportSession: jest.fn(),
    };
    const tenantContext = new TenantContextService();
    // Handlers distintos para que o Reflector consiga diferenciar a rota
    // marcada da rota comum — é assim que o Nest resolve no runtime real.
    const guardedHandler = () => undefined;
    const publicHandler = () => undefined;
    class GuardedController {}
    SetMetadata(
      PUBLIC_ROUTE_KEY,
      'motivo revisado desta excecao publica',
    )(publicHandler as never);

    const context = {
      getType: () => 'http',
      getHandler: () => guardedHandler,
      getClass: () => GuardedController,
      switchToHttp: () => ({ getRequest: () => request }),
    };
    const publicContext = { ...context, getHandler: () => publicHandler };
    const wsContext = {
      ...context,
      getType: () => 'ws',
      // Um contexto de socket não tem requisição HTTP. Se o guard tentar ler
      // uma, o teste estoura aqui em vez de falhar silenciosamente.
      switchToHttp: () => {
        throw new Error('switchToHttp não existe em contexto de WebSocket');
      },
    };

    return {
      guard: new JwtAuthGuard(
        jwtService as never,
        configService as never,
        usersService as never,
        tenantContext,
        authService as never,
        auditActorContext as never,
        new Reflector(),
      ),
      request,
      jwtService,
      usersService,
      authService,
      auditActorContext,
      tenantContext,
      context,
      publicContext,
      wsContext,
    };
  }

  it('attaches only the current active user resolved from the database', async () => {
    const { guard, request, usersService, context } = setup();

    await expect(guard.canActivate(context as never)).resolves.toBe(true);

    expect(usersService.findAuthUserById).toHaveBeenCalledWith('user-1');
    expect(request).toMatchObject({ user: payload, authUser });
  });

  it('ignora branch/source/selection forjados e vincula somente o estado do banco', async () => {
    const { guard, context, request, jwtService, tenantContext } = setup();
    Object.assign(request, {
      headers: {
        authorization: 'Bearer signed-token',
        'x-tenant-id': 'tenant-attacker',
        'x-branch-id': 'branch-attacker',
        'x-tenant-guard-source': 'public-store',
        'x-tenant-guard-selection': 'observe',
      },
    });
    jwtService.verifyAsync.mockResolvedValueOnce({
      ...payload,
      source: 'public-store',
      selection: { action: 'observe' },
    });

    await tenantContext.open(async () => {
      await expect(guard.canActivate(context as never)).resolves.toBe(true);
      expect(tenantContext.current()).toMatchObject({
        tenantId: authUser.tenantId,
        branchId: authUser.branchId,
        source: 'http-jwt',
        scope: {
          kind: 'tenant',
          selection: { action: 'enforce', matched: 'global' },
        },
      });
    });
  });

  it('revokes a valid JWT when the user was deactivated', async () => {
    const { guard, context } = setup(null);

    await expect(guard.canActivate(context as never)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it.each([
    [{ tenantId: 'tenant-2' }, 'tenant changed'],
    [{ branchId: 'branch-2' }, 'branch changed'],
    [{ email: 'renamed@example.com' }, 'email changed'],
    [{ authVersion: 4 }, 'session version changed'],
  ])('revokes a JWT whose security context is stale: %s', async (change) => {
    const { guard, context } = setup({ ...authUser, ...change });

    await expect(guard.canActivate(context as never)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects a signed token without mandatory tenant claims', async () => {
    const { guard, context, jwtService } = setup();
    jwtService.verifyAsync.mockResolvedValueOnce({ sub: 'user-1' });

    await expect(guard.canActivate(context as never)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  describe('support session read-only', () => {
    const supportPayload = {
      ...payload,
      act: { sub: 'support-actor' },
      sessionKind: 'SUPPORT' as const,
      supportSessionId: 'support-session-1',
      supportTicketId: 'SUP-101',
      supportScope: 'READ_ONLY' as const,
      exp: Math.floor(Date.now() / 1000) + 300,
    };

    it('checks the journal before binding actor and subject on a GET', async () => {
      const { guard, context, jwtService, authService, auditActorContext } =
        setup();
      jwtService.verifyAsync.mockResolvedValueOnce(supportPayload);

      await expect(guard.canActivate(context as never)).resolves.toBe(true);

      expect(authService.assertSupportSessionActive).toHaveBeenCalledWith(
        supportPayload,
      );
      expect(auditActorContext.bindSupportSession).toHaveBeenCalledWith({
        sessionId: supportPayload.supportSessionId,
        actorUserId: supportPayload.act.sub,
        subjectUserId: supportPayload.sub,
      });
    });

    it('recusa branch support stale antes de consultar journal tenant-scoped', async () => {
      const { guard, context, jwtService, authService } = setup();
      jwtService.verifyAsync.mockResolvedValueOnce({
        ...supportPayload,
        branchId: 'branch-forjada-ou-antiga',
      });

      await expect(guard.canActivate(context as never)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(authService.assertSupportSessionActive).not.toHaveBeenCalled();
    });

    it.each(['POST', 'PATCH', 'DELETE'])(
      'rejects %s after checking revocation, without binding an audit actor',
      async (method) => {
        const {
          guard,
          context,
          request,
          jwtService,
          authService,
          auditActorContext,
        } = setup();
        request.method = method;
        jwtService.verifyAsync.mockResolvedValueOnce(supportPayload);

        await expect(guard.canActivate(context as never)).rejects.toMatchObject(
          {
            response: {
              code: 'SUPPORT_SESSION_READ_ONLY',
              message: 'A sessão de suporte permite apenas leitura.',
            },
          },
        );
        expect(authService.assertSupportSessionActive).toHaveBeenCalledTimes(1);
        expect(auditActorContext.bindSupportSession).not.toHaveBeenCalled();
      },
    );

    it.each(['/graphql', '/batch', '/socket.io/', '/realtime'])(
      'fails closed for a GET multiplexing or socket path: %s',
      async (path) => {
        const { guard, context, request, jwtService } = setup();
        request.path = path;
        jwtService.verifyAsync.mockResolvedValueOnce(supportPayload);

        await expect(
          guard.canActivate(context as never),
        ).rejects.toBeInstanceOf(ForbiddenException);
      },
    );

    it('rejects a signed act claim without the complete support contract', async () => {
      const { guard, context, jwtService, authService } = setup();
      jwtService.verifyAsync.mockResolvedValueOnce({
        ...payload,
        act: { sub: 'support-actor' },
      });

      await expect(guard.canActivate(context as never)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(authService.assertSupportSessionActive).not.toHaveBeenCalled();
    });
  });

  /**
   * O guard passou a rodar como `APP_GUARD` global sem que os `@UseGuards`
   * explícitos fossem removidos dos controllers. Os três testes abaixo cobrem
   * exatamente o que essa mudança introduziu.
   */
  describe('como guard global', () => {
    it('resolve o usuário UMA vez por requisição, mesmo executando duas vezes', async () => {
      const { guard, usersService, context, request } = setup();

      // Primeira passagem: o guard global.
      await expect(guard.canActivate(context as never)).resolves.toBe(true);
      // Segunda: o `@UseGuards(JwtAuthGuard)` declarado no controller.
      await expect(guard.canActivate(context as never)).resolves.toBe(true);

      // `findAuthUserById` roda em toda requisição autenticada. Duas execuções
      // por requisição dobrariam a carga em ~356 rotas e desfariam a redução de
      // 5 statements para 1. Este número é o contrato.
      expect(usersService.findAuthUserById).toHaveBeenCalledTimes(1);
      expect(request).toMatchObject({ user: payload, authUser });
    });

    it('não confia numa requisição que se declara resolvida', async () => {
      const { guard, usersService, context, request } = setup();

      // Superfície de ataque da memoização: se a marca fosse uma chave de
      // string, um corpo ou querystring com esse nome poderia forjá-la. Ela é
      // um Symbol privado do módulo, então isto não tem efeito nenhum.
      Object.assign(request, {
        'jwtAuthGuard.resolved': true,
        resolved: true,
        authUser: { id: 'intruso', tenantId: 'tenant-2' },
      });

      await expect(guard.canActivate(context as never)).resolves.toBe(true);

      expect(usersService.findAuthUserById).toHaveBeenCalledTimes(1);
      // O authUser plantado foi substituído pelo que veio do banco.
      expect(request).toMatchObject({ authUser });
    });

    it('libera rota marcada com @PublicRoute sem tocar no banco', async () => {
      const { guard, usersService, jwtService, publicContext } = setup();

      await expect(guard.canActivate(publicContext as never)).resolves.toBe(
        true,
      );

      expect(jwtService.verifyAsync).not.toHaveBeenCalled();
      expect(usersService.findAuthUserById).not.toHaveBeenCalled();
    });

    it('não interfere em contexto de WebSocket', async () => {
      const { guard, usersService, wsContext } = setup();

      // O RealtimeGateway autentica no `handleConnection` e cada
      // `@SubscribeMessage` reexamina `client.data.user`. Aqui o guard só
      // precisa sair da frente: `switchToHttp()` não devolve requisição num
      // contexto de socket, então executar significaria quebrar o realtime.
      await expect(guard.canActivate(wsContext as never)).resolves.toBe(true);

      expect(usersService.findAuthUserById).not.toHaveBeenCalled();
    });
  });
});
