import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Emitter } from '@socket.io/redis-emitter';
import Redis from 'ioredis';
import { resolveBackgroundJobsRuntime } from '../config/runtime-flags';
import { PrismaService } from '../database/prisma.service';
import type { ConsumableIntegrationEvent } from './domain-events.types';

type RealtimeContext = { tenantId?: string; branchId?: string };

@Injectable()
export class RedisRealtimeEffectPublisher
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(RedisRealtimeEffectPublisher.name);
  private client: Redis | null = null;
  private connected = false;

  constructor(
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  async onModuleInit(): Promise<void> {
    if (!this.shouldConnect()) return;
    if (this.raw('REALTIME_REDIS_ADAPTER_ENABLED', 'auto') === 'false') {
      throw new Error(
        'Realtime worker effects require REALTIME_REDIS_ADAPTER_ENABLED.',
      );
    }

    const redisUrl = this.raw('REDIS_URL');
    const options = {
      lazyConnect: true,
      connectTimeout: 2_000,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    } as const;
    const client = redisUrl
      ? new Redis(redisUrl, options)
      : new Redis(
          Number(this.raw('REDIS_PORT', '6379')),
          this.raw('REDIS_HOST', 'localhost'),
          options,
        );
    client.on('error', (error) => {
      this.connected = false;
      this.logger.error(
        JSON.stringify({
          event: 'realtime_effect_redis_error',
          errorType: error.name.slice(0, 64),
        }),
      );
    });
    client.on('ready', () => {
      this.connected = true;
    });
    client.on('close', () => {
      this.connected = false;
    });

    await client.connect();
    this.client = client;
    this.connected = true;
    this.logger.log(
      JSON.stringify({ event: 'realtime_effect_publisher_connected' }),
    );
  }

  async onModuleDestroy(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.connected = false;
    if (client) await client.quit().catch(() => client.disconnect());
  }

  isReady(): boolean {
    return this.connected && this.client?.status === 'ready';
  }

  /**
   * Espera limitada pelo estado 'ready'. O connect() do ioredis pode resolver
   * antes do ready-check do servidor e o Redis costuma piscar no boot;
   * consumidores que dependem deste publisher aguardam aqui em vez de correr
   * contra o lifecycle. Sem client algum (publisher desabilitado ou destruido)
   * falha imediatamente — fail-closed, sem espera inutil.
   */
  async whenReady(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      if (this.isReady()) return;
      if (!this.client || Date.now() >= deadline) {
        throw new Error('Realtime Redis effect publisher is not ready.');
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  /**
   * Publica apenas uma dica de invalidacao sanitizada. O payload de dominio
   * nunca atravessa este caminho; o browser refaz a leitura autorizada via API.
   */
  async publishIntegrationInvalidation(
    event: ConsumableIntegrationEvent,
  ): Promise<void> {
    const context: RealtimeContext = { tenantId: event.tenantId };
    const rooms: string[] = [];
    if (event.branchId) {
      context.branchId = event.branchId;
      const permissions = realtimePermissionsForEvent(event.eventType);
      if (permissions.length > 0) {
        rooms.push(
          ...permissions.map(
            (permission) =>
              `tenant:${event.tenantId}:branch:${event.branchId}:permission:${permission}`,
          ),
        );
      } else {
        rooms.push(`tenant:${event.tenantId}:branch:${event.branchId}`);
      }
    } else {
      rooms.push(`tenant:${event.tenantId}`);
    }

    await this.publish(
      rooms,
      event.eventType,
      {
        eventId: event.id,
        deliveryId: event.deliveryId ?? null,
        identityVersion: event.identityVersion ?? 'delivery-v1',
      },
      context,
    );
  }

  async publishOperationalAlertsInvalidated(
    scheduledAt: Date,
    effectId: string,
  ): Promise<{ branches: number }> {
    const branches = await this.prisma.branch.findMany({
      select: { id: true, tenantId: true },
    });
    for (const branch of branches) {
      await this.publish(
        [`tenant:${branch.tenantId}:branch:${branch.id}:permission:alert.view`],
        'operational_alert.summary_updated',
        { effectId, scheduledAt: scheduledAt.toISOString() },
        { tenantId: branch.tenantId, branchId: branch.id },
      );
    }
    return { branches: branches.length };
  }

  async writeHeartbeat(key: string, ttlMs: number): Promise<void> {
    const client = this.requiredClient();
    await client.set(key, new Date().toISOString(), 'PX', ttlMs);
  }

  private async publish(
    rooms: string[],
    event: string,
    data: unknown,
    context: RealtimeContext,
  ): Promise<void> {
    const client = this.requiredClient();
    const publications: Array<Promise<number>> = [];
    const awaitedClient = {
      publish: (channel: string, message: Buffer) => {
        const publication = client.publish(channel, message);
        publications.push(publication);
        return publication;
      },
    };
    const envelope = {
      event,
      ...context,
      data,
      emittedAt: new Date().toISOString(),
    };
    new Emitter(awaitedClient)
      .of('/realtime')
      .to([...new Set(rooms)])
      .emit(event, envelope);
    const publication = publications[0];
    if (publication === undefined) {
      throw new Error('Realtime publication was not created.');
    }
    await publication;
  }

  private requiredClient(): Redis {
    if (!this.isReady() || !this.client) {
      throw new Error('Realtime Redis effect publisher is not ready.');
    }
    return this.client;
  }

  private shouldConnect(): boolean {
    const explicit = this.raw('REALTIME_REDIS_EMITTER_ENABLED', 'auto');
    if (explicit === 'false') return false;
    if (explicit === 'true') return true;
    return (
      resolveBackgroundJobsRuntime(this.config).consumer ||
      this.raw('KAFKA_CONSUMER_ENABLED', 'false') === 'true'
    );
  }

  private raw(key: string, fallback = ''): string {
    const value = this.config.get<string>(key) ?? process.env[key] ?? fallback;
    return typeof value === 'string' ? value.trim() : fallback;
  }
}

export function realtimePermissionsForEvent(event: string): readonly string[] {
  if (event.startsWith('cash_register.') || event.startsWith('shift.')) {
    return ['cash_register.view'];
  }
  if (event.startsWith('bill.') || event.includes('payment')) {
    return ['bill.view', 'cash_register.view'];
  }
  if (
    event.startsWith('stock.') ||
    event.startsWith('inventory.') ||
    event.startsWith('ingredient.') ||
    event.startsWith('purchase_order.') ||
    event.startsWith('supplier.') ||
    event.startsWith('recipe.')
  ) {
    return ['inventory.view'];
  }
  if (
    event.startsWith('product.') ||
    event.startsWith('category.') ||
    event.startsWith('modifier.') ||
    event === 'menu.updated'
  ) {
    return ['product.view'];
  }
  if (event.startsWith('customer.')) return ['customer.view'];
  if (event.startsWith('reservation.')) return ['reservation.manage'];
  if (event.startsWith('waitlist.')) return ['waitlist.manage'];
  if (event.startsWith('operational_alert.')) return ['alert.view'];
  if (event.startsWith('user.')) return ['user.view'];
  if (event.startsWith('role.')) return ['role.view'];
  if (event.startsWith('settings.')) return ['settings.view'];
  if (event.startsWith('table.') || event.startsWith('table_session.')) {
    return ['table.view'];
  }
  if (event.startsWith('order.')) return ['order.view'];
  return [];
}
