import { Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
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
  };
};

const PUBLIC_FRONTEND_ORIGIN = 'https://restaurante-os.up.railway.app';
const REALTIME_CORS_ALLOWED_HEADERS = [
  'Origin',
  'X-Requested-With',
  'Content-Type',
  'Accept',
  'Authorization',
  'X-CSRF-Token',
  'Idempotency-Key',
];

function normalizeOrigin(value: string) {
  try {
    return new URL(value).origin;
  } catch {
    return value.trim().replace(/\/+$/, '');
  }
}

const parseOrigins = (...values: Array<string | undefined>) => {
  return values
    .filter(Boolean)
    .flatMap((value) => String(value).split(','))
    .map((origin) => normalizeOrigin(origin.trim()))
    .filter(Boolean);
};

function configuredRealtimeOrigins() {
  return Array.from(
    new Set([
      ...parseOrigins(
        process.env.CORS_ORIGIN,
        process.env.CORS_ORIGEM,
        process.env.FRONTEND_URL,
      ),
      PUBLIC_FRONTEND_ORIGIN,
      ...(process.env.NODE_ENV === 'production'
        ? []
        : ['http://localhost:5173']),
    ]),
  );
}

// Nunca usar wildcard (`origin: true`) com credenciais. Sem origem configurada,
// cai para o frontend de desenvolvimento — sempre uma allowlist explícita.
function isRealtimeOriginAllowed(origin?: string) {
  if (!origin) {
    return true;
  }

  return configuredRealtimeOrigins().includes(normalizeOrigin(origin));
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
    methods: ['GET', 'POST', 'OPTIONS'],
    allowedHeaders: REALTIME_CORS_ALLOWED_HEADERS,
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

  @WebSocketServer()
  server!: Namespace;

  constructor(
    private readonly realtimeService: RealtimeService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
    private readonly prisma: PrismaService,
  ) {}

  async afterInit(server: Namespace) {
    await this.configureRedisAdapter(server);
    this.realtimeService.bindNamespace(server);
    this.logger.log('Realtime gateway initialized at /realtime');
  }

  async onModuleDestroy() {
    await this.closeSocketServer();
    await Promise.allSettled(
      this.redisClients.map((client) => client.quit()),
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

      const authUser = await this.usersService.findAuthUserById(payload.sub);

      if (!authUser) {
        client.emit('realtime.error', {
          message: 'Usuário não encontrado',
        });
        client.disconnect(true);
        return;
      }

      client.data.user = authUser;

      await client.join(this.realtimeService.tenantRoom(authUser.tenantId));
      await client.join(this.realtimeService.userRoom(authUser.id));

      const rooms = [
        this.realtimeService.tenantRoom(authUser.tenantId),
        this.realtimeService.userRoom(authUser.id),
      ];

      // Super-admins acompanham o stream global da plataforma (console neural).
      if (
        isSuperAdminEmail(
          payload.email,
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
      client.emit('realtime.error', {
        message: 'Token inválido',
      });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: RealtimeSocket) {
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

    const tableExists = await this.prisma.restaurantTable.count({
      where: {
        id: payload.tableId,
        tenantId: user.tenantId,
        branchId: user.branchId,
      },
    });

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

    const sessionExists = await this.prisma.tableSession.count({
      where: {
        id: payload.tableSessionId,
        tenantId: user.tenantId,
        branchId: user.branchId,
      },
    });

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
        client.join(
          this.realtimeService.sessionPermissionRoom(
            user.tenantId,
            branchId,
            tableSessionId,
            permission,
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
        client.leave(
          this.realtimeService.sessionPermissionRoom(
            user.tenantId,
            branchId,
            tableSessionId,
            permission,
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

    const queryToken = client.handshake.query?.token;

    if (typeof queryToken === 'string') {
      return queryToken;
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
      this.logger.log('Realtime Redis adapter enabled');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (mode === 'true') {
        throw new Error(
          `REALTIME_REDIS_ADAPTER_ENABLED=true, mas o Redis do Socket.IO falhou: ${message}`,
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
        socketServer.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
}
