import { Logger } from '@nestjs/common';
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
import type { Server, Socket } from 'socket.io';
import type { AuthUser, JwtPayload } from '../auth/auth.types';
import { UsersService } from '../users/users.service';
import { RealtimeService } from './realtime.service';

type JoinTablePayload = {
  tableId?: string;
};

type JoinSessionPayload = {
  tableSessionId?: string;
};

const realtimeAllowedOrigins = [
  process.env.CORS_ORIGIN,
  process.env.FRONTEND_URL,
]
  .filter((value): value is string => Boolean(value))
  .flatMap((value) => value.split(','))
  .map((value) => value.trim())
  .filter(Boolean);

@WebSocketGateway({
  namespace: '/realtime',
  cors: {
    origin:
      realtimeAllowedOrigins.length > 0 ? realtimeAllowedOrigins : true,
    credentials: true,
  },
  transports: ['websocket'],
  pingInterval: 20_000,
  pingTimeout: 30_000,
})
export class RealtimeGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly realtimeService: RealtimeService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly usersService: UsersService,
  ) {}

  afterInit(server: Server) {
    this.realtimeService.bindServer(server);
    this.logger.log('Realtime gateway initialized at /realtime');
  }

  async handleConnection(client: Socket) {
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
        user: authUser,
        rooms,
      });

      this.logger.log(
        [
          `Client connected socket=${client.id}`,
          `user=${authUser.id}`,
          `tenant=${authUser.tenantId}`,
          `branch=${authUser.branchId ?? 'none'}`,
          `transport=${client.conn.transport.name}`,
          `rooms=${rooms.join(',')}`,
          `clients=${this.server.engine.clientsCount}`,
        ].join(' '),
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unknown authentication error';
      this.logger.warn(
        `Client rejected socket=${client.id} reason=${message}`,
      );
      client.emit('realtime.error', {
        message: 'Token inválido',
      });
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    const user = client.data.user as AuthUser | undefined;

    if (user) {
      this.logger.log(
        `Client disconnected socket=${client.id} user=${user.id} tenant=${user.tenantId} branch=${user.branchId ?? 'none'} clients=${this.server.engine.clientsCount}`,
      );
      return;
    }

    this.logger.log(`Client disconnected: ${client.id}`);
  }

  @SubscribeMessage('table.join')
  async joinTable(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: JoinTablePayload,
  ) {
    const user = client.data.user as AuthUser | undefined;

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

    await client.join(room);

    return {
      ok: true,
      room,
    };
  }

  @SubscribeMessage('table.leave')
  async leaveTable(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: JoinTablePayload,
  ) {
    const user = client.data.user as AuthUser | undefined;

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
      room,
    };
  }

  @SubscribeMessage('session.join')
  async joinSession(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: JoinSessionPayload,
  ) {
    const user = client.data.user as AuthUser | undefined;

    if (!user?.branchId || !payload?.tableSessionId) {
      return {
        ok: false,
        message: 'Dados inválidos',
      };
    }

    const room = this.realtimeService.sessionRoom(
      user.tenantId,
      user.branchId,
      payload.tableSessionId,
    );

    await client.join(room);

    return {
      ok: true,
      room,
    };
  }

  @SubscribeMessage('session.leave')
  async leaveSession(
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: JoinSessionPayload,
  ) {
    const user = client.data.user as AuthUser | undefined;

    if (!user?.branchId || !payload?.tableSessionId) {
      return {
        ok: false,
        message: 'Dados inválidos',
      };
    }

    const room = this.realtimeService.sessionRoom(
      user.tenantId,
      user.branchId,
      payload.tableSessionId,
    );

    await client.leave(room);

    return {
      ok: true,
      room,
    };
  }

  private extractToken(client: Socket) {
    const authToken = client.handshake.auth?.token;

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

    return null;
  }
}
