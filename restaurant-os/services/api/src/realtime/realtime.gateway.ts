import { Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, TokenExpiredError } from '@nestjs/jwt';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { createAdapter } from '@socket.io/redis-adapter';
import Redis from 'ioredis';
import type { Namespace, Socket } from 'socket.io';
import type { AuthUser, JwtPayload } from '../auth/auth.types';
import { isSuperAdminEmail } from '../auth/super-admin';
import { featureMode, shouldUseRealtimeRedis } from '../config/runtime-flags';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { UsersService } from '../users/users.service';
import { RealtimeService } from './realtime.service';

type JoinTablePayload = {
  tableId?: string;
};

type JoinSessionPayload = {
  tableSessionId?: string;
};

type RealtimeSocket = Omit<Socket, 'data'> & {
  data: {
    user?: AuthUser;
    tokenExpiresAtMs?: number;
    authorizationFingerprint?: string;
  };
};

function configuredRealtimeOrigins() {
  const railwayPublicDomain = process.env.RAILWAY_PUBLIC_DOMAIN ?? '';
  const railwayOrigin = railwayPublicDomain
    ? railwayPublicDomain.startsWith('http')
      ? railwayPublicDomain
      : `https://${railwayPublicDomain}`
    : '';

  const origins = [
    process.env.CORS_ORIGIN,
    process.env.FRONTEND_URL,
    railwayOrigin,
  ]
    .filter((value): value is string => Boolean(value))
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter(Boolean);

  return origins.length > 0 ? origins : ['http://localhost:5173'];
}

// Nunca usar wildcard (`origin: true`) com credenciais. Sem origem configurada,
// cai para o frontend de desenvolvimento — sempre uma allowlist explícita.
function isRealtimeOriginAllowed(origin?: string) {
  if (!origin) {
    return true;
  }

  return configuredRealtimeOrigins().includes(origin);
}

const sessionScopedPermissions = new Set([
  'table.view',
  'order.view',
  'bill.view',
  'cash_register.view',
]);

@WebSocketGateway({
  namespace: '/realtime',
  cors: {
    origin: (origin, callback) => {
      const allowed = isRealtimeOriginAllowed(origin);
      callback(
        allowed ? null : new Error('Origin not allowed by realtime CORS'),
        allowed,
      );
    },
    credentials: true,
  },
  transports: ['websocket'],
  pingInterval: 20_000,
  pingTimeout: 30_000,
})
export class RealtimeGateway
  implements
    OnGatewayInit,
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnModuleDestroy
{
  private readonly logger = new Logger(RealtimeGateway.name);
  private redisClients: Array<Redis> = [];
  private readonly expiryTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private authorizationSweepTimer?: ReturnType<typeof setInterval>;
  private authorizationSweepInFlight = false;
  // Counts unresolved database promises across sweeps, including timed-out
  // calls. A timeout must not create an unbounded pile of orphaned queries.
  private authorizationLookupsInFlight = 0;

  @WebSocketServer()
  server!: Namespace;

  constructor(
    private readonly realtimeService: RealtimeService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  async afterInit(server: Namespace) {
    await this.configureRedisAdapter(server);
    this.realtimeService.bindNamespace(server);
    this.startAuthorizationSweep();
    this.logger.log('Realtime gateway initialized at /realtime');
  }

  async onModuleDestroy() {
    for (const timer of this.expiryTimers.values()) {
      clearTimeout(timer);
    }
    this.expiryTimers.clear();
    if (this.authorizationSweepTimer) {
      clearInterval(this.authorizationSweepTimer);
      this.authorizationSweepTimer = undefined;
    }
    await this.closeSocketServer();
    // `quit()` num cliente `lazyConnect` que nunca abriu ABRE o socket para
    // mandar QUIT e, com a fila offline desligada, rejeita — sem `disconnect()`
    // o socket fica estabelecido ate o processo morrer (medido na suite
    // unitaria com REDIS_URL exportado, PR #202/#208).
    await Promise.allSettled(
      this.redisClients.map((client) =>
        client.quit().catch(() => client.disconnect()),
      ),
    );
    this.redisClients = [];
  }

  async handleConnection(client: RealtimeSocket) {
    try {
      const token = this.extractToken(client);

      if (!token) {
        client.emit('realtime.error', {
          message: 'Token ausente',
        });
        client.disconnect(true);
        return;
      }

      const payload = await this.jwtService.verifyAsync<JwtPayload>(token, {
        secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });

      if (
        payload.act !== undefined ||
        payload.sessionKind !== undefined ||
        payload.supportSessionId !== undefined ||
        payload.supportTicketId !== undefined ||
        payload.supportScope !== undefined
      ) {
        client.emit('realtime.error', {
          code: 'SUPPORT_SESSION_READ_ONLY',
          message: 'Sessão de suporte não permite conexão em tempo real.',
        });
        client.disconnect(true);
        return;
      }

      const expiresAtMs = this.tokenExpiryMs(payload);
      if (!expiresAtMs) {
        throw new Error('Token sem expiração válida');
      }

      const authUser = await this.usersService.findAuthUserById(payload.sub);

      if (!authUser || !this.matchesSecurityContext(payload, authUser)) {
        client.emit('realtime.error', {
          message: 'Sessão revogada',
        });
        client.disconnect(true);
        return;
      }

      client.data.user = authUser;
      client.data.tokenExpiresAtMs = expiresAtMs;
      client.data.authorizationFingerprint =
        this.authorizationFingerprint(authUser);
      this.scheduleTokenExpiry(client, expiresAtMs);
      this.installAuthorizationRevalidation(client);

      await client.join(this.realtimeService.tenantRoom(authUser.tenantId));
      await client.join(this.realtimeService.userRoom(authUser.id));

      const rooms = [
        this.realtimeService.tenantRoom(authUser.tenantId),
        this.realtimeService.userRoom(authUser.id),
      ];

      // Super-admins acompanham o stream global da plataforma (console neural).
      if (
        isSuperAdminEmail(
          authUser.email,
          this.configService.get<string>('SUPER_ADMIN_EMAILS'),
        )
      ) {
        const platformRoom = this.realtimeService.platformRoom();
        await client.join(platformRoom);
        rooms.push(platformRoom);
      }

      if (authUser.branchId) {
        const branchRoom = this.realtimeService.branchRoom(
          authUser.tenantId,
          authUser.branchId,
        );

        const kitchenRoom = this.realtimeService.kitchenRoom(
          authUser.tenantId,
          authUser.branchId,
        );

        const barRoom = this.realtimeService.barRoom(
          authUser.tenantId,
          authUser.branchId,
        );

        await client.join(branchRoom);
        for (const permission of authUser.permissions) {
          const permissionRoom = this.realtimeService.permissionRoom(
            authUser.tenantId,
            authUser.branchId,
            permission,
          );
          await client.join(permissionRoom);
          rooms.push(permissionRoom);
        }

        if (authUser.permissions.includes('kitchen.queue.view')) {
          await client.join(kitchenRoom);
          rooms.push(kitchenRoom);
        }

        if (authUser.permissions.includes('bar.queue.view')) {
          await client.join(barRoom);
          rooms.push(barRoom);
        }

        rooms.push(branchRoom);
      }

      client.emit('realtime.connected', {
        ok: true,
      });

      this.logConnectedClient(client, authUser, rooms);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown authentication error';
      this.logger.warn(`Client rejected socket=${client.id} reason=${message}`);
      // Reconnecting after sleep can present an expired access cookie before
      // HTTP rotates it. Only verified JWT expiry permits cookie revalidation;
      // other invalid tokens remain a terminal socket rejection.
      client.emit(
        'realtime.error',
        error instanceof TokenExpiredError
          ? { code: 'SESSION_EXPIRED', message: 'Sessão expirada' }
          : { message: 'Token inválido' },
      );
      client.disconnect(true);
    }
  }

  handleDisconnect(client: RealtimeSocket) {
    this.clearTokenExpiry(client.id);
    const user = client.data.user;

    if (user) {
      this.logger.log(
        `Client disconnected socket=${client.id} authenticated=true branch=${Boolean(user.branchId)} clients=${this.connectedClientsCount(client)}`,
      );
      return;
    }

    this.logger.log(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('table.join')
  async joinTable(
    @ConnectedSocket() client: RealtimeSocket,
    @MessageBody() payload: JoinTablePayload,
  ) {
    const user = client.data.user;

    if (!user?.branchId || !payload?.tableId) {
      return {
        ok: false,
        message: 'Dados inválidos',
      };
    }

    if (!this.hasPermission(user, 'table.view')) {
      return {
        ok: false,
        message: 'Sem permissao para acompanhar a mesa',
      };
    }

    const tableExists = await this.withSocketTenant(user, () =>
      this.prisma.restaurantTable.count({
        where: {
          id: payload.tableId,
          tenantId: user.tenantId,
          branchId: user.branchId!,
        },
      }),
    );

    if (tableExists === 0) {
      return {
        ok: false,
        message: 'Mesa nao encontrada',
      };
    }

    const room = this.realtimeService.tableRoom(
      user.tenantId,
      user.branchId,
      payload.tableId,
    );

    await client.join(room);

    return {
      ok: true,
    };
  }

  @SubscribeMessage('table.leave')
  async leaveTable(
    @ConnectedSocket() client: RealtimeSocket,
    @MessageBody() payload: JoinTablePayload,
  ) {
    const user = client.data.user;

    if (!user?.branchId || !payload?.tableId) {
      return {
        ok: false,
        message: 'Dados inválidos',
      };
    }

    const room = this.realtimeService.tableRoom(
      user.tenantId,
      user.branchId,
      payload.tableId,
    );

    await client.leave(room);

    return {
      ok: true,
    };
  }

  @SubscribeMessage('session.join')
  async joinSession(
    @ConnectedSocket() client: RealtimeSocket,
    @MessageBody() payload: JoinSessionPayload,
  ) {
    const user = client.data.user;

    if (!user?.branchId || !payload?.tableSessionId) {
      return {
        ok: false,
        message: 'Dados inválidos',
      };
    }

    const permissions = this.sessionPermissionsFor(user);

    if (permissions.length === 0) {
      return {
        ok: false,
        message: 'Sem permissao para acompanhar a sessao',
      };
    }

    const sessionExists = await this.withSocketTenant(user, () =>
      this.prisma.tableSession.count({
        where: {
          id: payload.tableSessionId,
          tenantId: user.tenantId,
          branchId: user.branchId!,
        },
      }),
    );

    if (sessionExists === 0) {
      return {
        ok: false,
        message: 'Sessao nao encontrada',
      };
    }

    const { branchId } = user;
    const { tableSessionId } = payload;

    await Promise.all(
      permissions.map((permission) =>
        Promise.resolve(
          client.join(
            this.realtimeService.sessionPermissionRoom(
              user.tenantId,
              branchId,
              tableSessionId,
              permission,
            ),
          ),
        ),
      ),
    );

    return {
      ok: true,
    };
  }

  @SubscribeMessage('session.leave')
  async leaveSession(
    @ConnectedSocket() client: RealtimeSocket,
    @MessageBody() payload: JoinSessionPayload,
  ) {
    const user = client.data.user;

    if (!user?.branchId || !payload?.tableSessionId) {
      return {
        ok: false,
        message: 'Dados inválidos',
      };
    }

    const permissions = this.sessionPermissionsFor(user);
    const { branchId } = user;
    const { tableSessionId } = payload;

    await Promise.all(
      permissions.map((permission) =>
        Promise.resolve(
          client.leave(
            this.realtimeService.sessionPermissionRoom(
              user.tenantId,
              branchId,
              tableSessionId,
              permission,
            ),
          ),
        ),
      ),
    );

    return {
      ok: true,
    };
  }

  private hasPermission(user: AuthUser, permission: string) {
    return user.permissions.includes(permission);
  }

  private withSocketTenant<T>(user: AuthUser, operation: () => T): T {
    return this.tenantContext.runWithTenantScope(
      {
        tenantId: user.tenantId,
        branchId: user.branchId,
        source: 'http-jwt',
      },
      operation,
    );
  }

  private tokenExpiryMs(payload: JwtPayload) {
    const exp = payload.exp;
    if (typeof exp !== 'number' || !Number.isFinite(exp)) return null;
    const expiresAtMs = exp * 1000;
    return expiresAtMs > Date.now() ? expiresAtMs : null;
  }

  private matchesSecurityContext(payload: JwtPayload, user: AuthUser) {
    return (
      payload.sub === user.id &&
      payload.tenantId === user.tenantId &&
      payload.branchId === user.branchId &&
      typeof payload.email === 'string' &&
      payload.email.toLowerCase() === user.email.toLowerCase() &&
      payload.authVersion === user.authVersion
    );
  }

  private authorizationFingerprint(user: AuthUser) {
    return JSON.stringify({
      tenantId: user.tenantId,
      branchId: user.branchId,
      email: user.email.toLowerCase(),
      authVersion: user.authVersion,
      roles: [...user.roles].sort(),
      permissions: [...user.permissions].sort(),
    });
  }

  private installAuthorizationRevalidation(client: RealtimeSocket) {
    client.use((_packet, next) => {
      void this.isClientAuthorizationCurrent(client).then(
        (current) => {
          if (current) {
            next();
            return;
          }
          client.emit('realtime.error', { message: 'Sessão revogada' });
          client.disconnect(true);
          next(new Error('Sessão revogada'));
        },
        () => {
          client.emit('realtime.error', { message: 'Sessão revogada' });
          client.disconnect(true);
          next(new Error('Sessão revogada'));
        },
      );
    });
  }

  private async isClientAuthorizationCurrent(client: RealtimeSocket) {
    const user = client.data.user;
    if (!user || (client.data.tokenExpiresAtMs ?? 0) <= Date.now()) {
      return false;
    }

    const current = await this.usersService.findAuthUserById(user.id);
    return (
      current !== null &&
      this.authorizationFingerprint(current) ===
        client.data.authorizationFingerprint
    );
  }

  private startAuthorizationSweep() {
    if (this.authorizationSweepTimer) return;
    const configured = Number(
      this.config('REALTIME_AUTH_REVALIDATE_MS', '30000'),
    );
    const intervalMs = Number.isFinite(configured)
      ? Math.min(Math.max(configured, 5_000), 60_000)
      : 30_000;

    this.authorizationSweepTimer = setInterval(() => {
      void this.revalidateConnectedClients();
    }, intervalMs);
    this.authorizationSweepTimer.unref?.();
  }

  private async revalidateConnectedClients() {
    if (this.authorizationSweepInFlight) return;
    const sockets = this.server?.sockets;
    if (!sockets) return;

    this.authorizationSweepInFlight = true;
    const startedAt = Date.now();
    const pending = new Set<RealtimeSocket>();
    const groups = new Map<string, RealtimeSocket[]>();
    let disconnected = 0;
    let queryErrors = 0;
    let lookups = 0;
    const revoke = (client: RealtimeSocket) => {
      if (!pending.delete(client)) return;
      disconnected++;
      client.emit('realtime.error', { message: 'Sessão revogada' });
      client.disconnect(true);
    };
    for (const socket of sockets.values()) {
      const client = socket as RealtimeSocket;
      pending.add(client);
      const user = client.data.user;
      if (!user || (client.data.tokenExpiresAtMs ?? 0) <= Date.now()) {
        revoke(client);
        continue;
      }
      const group = groups.get(user.id) ?? [];
      group.push(client);
      groups.set(user.id, group);
    }
    const entries = [...groups.entries()];
    let next = 0;
    let expired = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    // Interval and JWT expiry are unchanged. Queue + query share this tighter
    // fail-closed budget; no user waits an additional sweep for authorization.
    const deadline = new Promise<null>((resolve) => {
      timeout = setTimeout(() => {
        expired = true;
        for (const client of pending) revoke(client);
        resolve(null);
      }, 1_000);
      timeout.unref?.();
    });
    try {
      const worker = async () => {
        while (!expired && next < entries.length) {
          if (this.authorizationLookupsInFlight >= 4) return;
          const [id, clients] = entries[next++];
          this.authorizationLookupsInFlight++;
          lookups++;
          const lookup = Promise.resolve()
            .then(() => this.usersService.findAuthUserById(id))
            .then(
              (user) => {
                this.authorizationLookupsInFlight--;
                return user;
              },
              () => {
                this.authorizationLookupsInFlight--;
                queryErrors++;
                return null;
              },
            );
          const current = await Promise.race([lookup, deadline]);
          if (expired) return;
          const fingerprint = current
            ? this.authorizationFingerprint(current)
            : null;
          for (const client of clients) {
            if (
              !fingerprint ||
              fingerprint !== client.data.authorizationFingerprint ||
              (client.data.tokenExpiresAtMs ?? 0) <= Date.now()
            )
              revoke(client);
            else pending.delete(client);
          }
        }
      };
      await Promise.all(Array.from({ length: 4 }, () => worker()));
      // Previous unresolved queries can occupy every slot. Never keep these
      // sockets authorized simply because their lookup could not be admitted.
      for (const client of pending) revoke(client);
    } finally {
      if (timeout) clearTimeout(timeout);
      this.authorizationSweepInFlight = false;
      this.logger.debug(
        JSON.stringify({
          event: 'realtime_auth_sweep',
          sockets: sockets.size,
          users: groups.size,
          lookups,
          disconnected,
          queryErrors,
          deadlineExceeded: expired,
          unresolvedQueries: this.authorizationLookupsInFlight,
          durationMs: Date.now() - startedAt,
        }),
      );
    }
  }

  private scheduleTokenExpiry(client: RealtimeSocket, expiresAtMs: number) {
    this.clearTokenExpiry(client.id);
    const remainingMs = expiresAtMs - Date.now();
    if (remainingMs <= 0) {
      client.disconnect(true);
      return;
    }

    const timer = setTimeout(
      () => {
        if (expiresAtMs > Date.now()) {
          this.scheduleTokenExpiry(client, expiresAtMs);
          return;
        }
        client.emit('realtime.error', { message: 'Sessão expirada' });
        client.disconnect(true);
        this.clearTokenExpiry(client.id);
      },
      Math.min(remainingMs, 2_147_000_000),
    );
    timer.unref?.();
    this.expiryTimers.set(client.id, timer);
  }

  private clearTokenExpiry(socketId: string) {
    const timer = this.expiryTimers.get(socketId);
    if (timer) clearTimeout(timer);
    this.expiryTimers.delete(socketId);
  }

  private sessionPermissionsFor(user: AuthUser) {
    return user.permissions.filter((permission) =>
      sessionScopedPermissions.has(permission),
    );
  }

  private extractToken(client: RealtimeSocket) {
    const auth = client.handshake.auth as Record<string, unknown> | undefined;
    const authToken = auth?.token;

    if (typeof authToken === 'string') {
      return authToken;
    }

    const authorization = client.handshake.headers.authorization;

    if (
      typeof authorization === 'string' &&
      authorization.startsWith('Bearer ')
    ) {
      return authorization.slice('Bearer '.length);
    }

    // Cookie httpOnly enviado no handshake (withCredentials no cliente).
    const cookieHeader = client.handshake.headers.cookie;
    if (typeof cookieHeader === 'string') {
      const match = /(?:^|;\s*)access_token=([^;]+)/.exec(cookieHeader);
      if (match) {
        return decodeURIComponent(match[1]);
      }
    }

    return null;
  }

  private logConnectedClient(
    client: RealtimeSocket,
    authUser: AuthUser,
    rooms: string[],
  ) {
    this.logger.log(
      [
        `Client connected socket=${client.id}`,
        'authenticated=true',
        `branch=${Boolean(authUser.branchId)}`,
        `transport=${client.conn?.transport?.name ?? 'unknown'}`,
        `roomCount=${rooms.length}`,
        `permissionCount=${authUser.permissions.length}`,
        `clients=${this.connectedClientsCount(client)}`,
      ].join(' '),
    );
  }

  private connectedClientsCount(client?: RealtimeSocket) {
    return (
      client?.nsp?.server?.engine?.clientsCount ??
      this.server?.server?.engine?.clientsCount ??
      0
    );
  }

  private async configureRedisAdapter(namespace: Namespace) {
    const mode = featureMode(
      this.configService,
      'REALTIME_REDIS_ADAPTER_ENABLED',
      'auto',
    );
    const enabled = shouldUseRealtimeRedis(this.configService);

    if (!enabled) {
      return;
    }

    try {
      const redisUrl = this.config('REDIS_URL', '');
      const pubClient = redisUrl
        ? new Redis(redisUrl, this.redisOptions())
        : new Redis(
            Number(this.config('REDIS_PORT', '6379')),
            this.config('REDIS_HOST', 'localhost'),
            this.redisOptions(),
          );
      const subClient = pubClient.duplicate();

      await Promise.all([pubClient.connect(), subClient.connect()]);
      namespace.server.adapter(createAdapter(pubClient, subClient));
      this.redisClients.push(pubClient, subClient);
      this.logger.log(
        JSON.stringify({ event: 'realtime_redis_adapter_enabled' }),
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (mode === 'true') {
        throw new Error(
          `REALTIME_REDIS_ADAPTER_ENABLED=true, mas o Redis do Socket.IO falhou: ${message}`,
          { cause: error },
        );
      }

      this.logger.warn(
        `Realtime Redis adapter skipped in auto mode: ${message}`,
      );
    }
  }

  private config(key: string, defaultValue: string) {
    const configService = this.configService as unknown as {
      get?: (key: string, defaultValue?: string) => string | undefined;
    };

    return configService.get?.(key, defaultValue) ?? defaultValue;
  }

  private redisOptions() {
    return {
      lazyConnect: true,
      maxRetriesPerRequest: 3,
      enableOfflineQueue: false,
    };
  }

  private closeSocketServer() {
    const socketServer = this.server?.server;
    if (!socketServer) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      try {
        const internalServer = socketServer as unknown as {
          engine?: { close?: () => void };
          httpServer?: {
            closeAllConnections?: () => void;
            closeIdleConnections?: () => void;
            close?: (callback?: () => void) => void;
          };
        };
        internalServer.engine?.close?.();
        internalServer.httpServer?.closeAllConnections?.();
        internalServer.httpServer?.closeIdleConnections?.();
        internalServer.httpServer?.close?.();
        void socketServer.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
}
