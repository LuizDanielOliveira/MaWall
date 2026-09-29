import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client, type ClientConfig, type Notification } from 'pg';

/**
 * O CANAL DO BANCO que a migration `20260928090000_courier_portal_notify`
 * alimenta: `<tenant>:<branch>:<courier>:<revisao>` quando a revisao de um
 * entregador sobe (no COMMIT de quem escreveu) e `revoked:<linkId>` quando um
 * link muda de validade ou some. So ids.
 */
export const COURIER_PORTAL_CHANNEL = 'courier_portal';

export type CourierPortalSignal =
  | {
      kind: 'revision';
      tenantId: string;
      branchId: string;
      courierId: string;
      revision: number;
    }
  | { kind: 'revoked'; linkId: string };

/**
 * Le o aviso. Qualquer outra forma e ignorada (`null`): o canal e do banco,
 * mas quem escuta nao confia em formato que nao conhece.
 */
export function parseCourierPortalSignal(
  payload: string | undefined,
): CourierPortalSignal | null {
  if (!payload || payload.length > 512) return null;
  const parts = payload.split(':');
  if (parts.length === 2 && parts[0] === 'revoked' && parts[1])
    return { kind: 'revoked', linkId: parts[1] };
  if (parts.length !== 4 || parts.slice(0, 3).some((part) => !part))
    return null;
  const revision = Number(parts[3]);
  if (!Number.isSafeInteger(revision) || revision < 0) return null;
  return {
    kind: 'revision',
    tenantId: parts[0],
    branchId: parts[1],
    courierId: parts[2],
    revision,
  };
}

/** Quem espera: o escopo do entregador e o link que o guard resolveu. */
export type CourierPortalWaitScope = {
  tenantId: string;
  branchId: string;
  courierId: string;
  linkId: string;
};

/**
 * UM ESPERANTE. `wait` resolve com `signal` quando chega um aviso do escopo
 * dele (ou do link dele), com `timeout` quando o prazo passa e com `closed`
 * quando o pedido HTTP fechou ou o servico parou. Um aviso que chega ENTRE duas
 * esperas nao se perde: o proximo `wait` volta na hora (`dirty`).
 */
export type CourierPortalSubscription = {
  wait(ms: number): Promise<'signal' | 'timeout' | 'closed'>;
  close(): void;
};

export type CourierPortalSignalsOptions = {
  /** Esperantes por instancia; o seguinte recebe 503 + Retry-After. */
  maxWaiters?: number;
  /** A primeira espera de reconexao; dobra ate `reconnectMaxMs`. */
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  /** Troca o `pg.Client` (so testes). */
  clientFactory?: (config: ClientConfig) => Client;
};

export const COURIER_PORTAL_SIGNALS_OPTIONS = Symbol(
  'COURIER_PORTAL_SIGNALS_OPTIONS',
);

export const COURIER_PORTAL_MAX_WAITERS = 500;
const APPLICATION_NAME = 'mawall-courier-portal-signals';

type Waiter = {
  scopeKey: string;
  linkId: string;
  dirty: boolean;
  closed: boolean;
  settle: ((outcome: 'signal' | 'timeout' | 'closed') => void) | null;
};

/**
 * O OUVIDO DO PORTAL NO BANCO (Entregas V3 3.6).
 *
 * Um `pg.Client` DEDICADO faz `LISTEN courier_portal` — fora do pool do Prisma,
 * porque LISTEN prende a conexao e o pool as reaproveita. Sem pooler na frente
 * do banco, o NOTIFY chega aqui no COMMIT de quem escreveu.
 *
 *   - PREGUICOSO: conecta no primeiro esperante. Processo que nunca abre o
 *     canal (jobs, e2e, a maioria dos testes) nunca abre a conexao.
 *   - RECONEXAO COM RECUO: caiu (erro, `end`, backend derrubado), tenta de
 *     novo em 250 ms, 500 ms, 1 s... ate 30 s, com jitter. Enquanto esta
 *     fora, a releitura de 10 s de cada esperante cobre; quando volta, TODO
 *     esperante e acordado para reler (o que caiu no buraco nao se perde).
 *   - TETO POR INSTANCIA: cada esperante e um pedido HTTP segurado ate 25 s.
 *     Passou do teto, `subscribe` devolve `null` e a rota responde 503 com
 *     `Retry-After` — em vez de a instancia inteira ficar sem socket.
 *
 * O aviso so ACORDA. Quem acordou rele a credencial e a revisao no banco, sob
 * o tenant do link (`CourierPortalChanges`); nada do aviso vira resposta.
 */
@Injectable()
export class CourierPortalSignals implements OnModuleDestroy {
  private readonly logger = new Logger(CourierPortalSignals.name);
  private readonly maxWaiters: number;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly clientFactory: (config: ClientConfig) => Client;
  private readonly waiters = new Set<Waiter>();
  private client: Client | null = null;
  private listening = false;
  private connecting: Promise<void> | null = null;
  private readyWaiters: Array<() => void> = [];
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private stopped = false;
  private counters = { received: 0, delivered: 0, reconnects: 0 };

  constructor(
    private readonly config: ConfigService,
    @Optional()
    @Inject(COURIER_PORTAL_SIGNALS_OPTIONS)
    options: CourierPortalSignalsOptions | null = null,
  ) {
    this.maxWaiters = options?.maxWaiters ?? COURIER_PORTAL_MAX_WAITERS;
    this.reconnectBaseMs = options?.reconnectBaseMs ?? 250;
    this.reconnectMaxMs = options?.reconnectMaxMs ?? 30_000;
    this.clientFactory =
      options?.clientFactory ?? ((config) => new Client(config));
  }

  /** Numeros para teste e diagnostico — contagens, nunca ids. */
  stats() {
    return {
      waiters: this.waiters.size,
      listening: this.listening,
      ...this.counters,
    };
  }

  /**
   * Um esperante novo, ou `null` com a instancia cheia. Registrado ANTES de
   * quem chama ler a revisao: o aviso que chegar depois do registro acorda,
   * mesmo que chegue antes da primeira espera.
   */
  subscribe(scope: CourierPortalWaitScope): CourierPortalSubscription | null {
    if (this.stopped || this.waiters.size >= this.maxWaiters) return null;
    const waiter: Waiter = {
      scopeKey: scopeKeyOf(scope),
      linkId: scope.linkId,
      dirty: false,
      closed: false,
      settle: null,
    };
    this.waiters.add(waiter);
    this.ensureListening();
    return {
      wait: (ms) => this.waitOn(waiter, ms),
      close: () => this.release(waiter),
    };
  }

  /**
   * Espera o LISTEN estar de pe, ate `ms`. `false` = ainda nao (a releitura
   * periodica cobre); nunca lanca.
   */
  ready(ms: number): Promise<boolean> {
    if (this.listening) return Promise.resolve(true);
    if (this.stopped) return Promise.resolve(false);
    this.ensureListening();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        resolve(true);
      };
      const timer = setTimeout(() => {
        this.readyWaiters = this.readyWaiters.filter((entry) => entry !== done);
        resolve(this.listening);
      }, ms);
      this.readyWaiters.push(done);
    });
  }

  async onModuleDestroy() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    for (const waiter of [...this.waiters]) this.release(waiter);
    for (const done of this.readyWaiters.splice(0)) done();
    const client = this.client;
    this.client = null;
    this.listening = false;
    await client?.end().catch(() => undefined);
  }

  private waitOn(
    waiter: Waiter,
    ms: number,
  ): Promise<'signal' | 'timeout' | 'closed'> {
    if (waiter.closed || this.stopped) return Promise.resolve('closed');
    if (waiter.dirty) {
      waiter.dirty = false;
      return Promise.resolve('signal');
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        waiter.settle = null;
        resolve('timeout');
      }, ms);
      waiter.settle = (outcome) => {
        clearTimeout(timer);
        waiter.settle = null;
        resolve(outcome);
      };
    });
  }

  private release(waiter: Waiter) {
    if (waiter.closed) return;
    waiter.closed = true;
    this.waiters.delete(waiter);
    waiter.settle?.('closed');
  }

  private poke(waiter: Waiter) {
    if (waiter.settle) waiter.settle('signal');
    else waiter.dirty = true;
  }

  private onNotification = (message: Notification) => {
    if (message.channel !== COURIER_PORTAL_CHANNEL) return;
    this.counters.received += 1;
    const signal = parseCourierPortalSignal(message.payload);
    if (!signal) return;
    for (const waiter of this.waiters) {
      if (
        signal.kind === 'revoked'
          ? waiter.linkId === signal.linkId
          : waiter.scopeKey === scopeKeyOf(signal)
      ) {
        this.counters.delivered += 1;
        this.poke(waiter);
      }
    }
  };

  private ensureListening() {
    if (
      this.stopped ||
      this.listening ||
      this.connecting ||
      this.reconnectTimer
    )
      return;
    this.connecting = this.connect().finally(() => {
      this.connecting = null;
    });
  }

  private async connect(): Promise<void> {
    const connectionString = this.config.get<string>('DATABASE_URL');
    if (!connectionString) {
      this.logger.warn('Canal do portal sem DATABASE_URL; so a releitura vale');
      return;
    }
    const client = this.clientFactory({
      connectionString,
      application_name: APPLICATION_NAME,
      connectionTimeoutMillis: 5_000,
      keepAlive: true,
    });
    const lost = (error?: Error) => {
      if (this.client !== client) return;
      this.client = null;
      this.listening = false;
      if (error) this.logger.warn(`Canal do portal caiu (${error.message})`);
      client.removeAllListeners('notification');
      void client.end().catch(() => undefined);
      this.scheduleReconnect();
    };
    client.on('error', (error: Error) => lost(error));
    client.on('end', () => lost());
    client.on('notification', this.onNotification);
    this.client = client;
    try {
      await client.connect();
      await client.query(`LISTEN ${COURIER_PORTAL_CHANNEL}`);
    } catch (error) {
      lost(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    if (this.client !== client || this.stopped) {
      await client.end().catch(() => undefined);
      return;
    }
    if (this.failures > 0) this.counters.reconnects += 1;
    this.failures = 0;
    this.listening = true;
    for (const done of this.readyWaiters.splice(0)) done();
    // O que aconteceu com o ouvido fora (antes da primeira conexao ou no
    // buraco de uma queda) nao chegou: todo esperante rele o banco uma vez.
    for (const waiter of this.waiters) this.poke(waiter);
  }

  private scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    // Ninguem esperando: nao ha por que manter a conexao. O proximo
    // esperante reabre.
    this.failures += 1;
    const ceiling = Math.min(
      this.reconnectMaxMs,
      this.reconnectBaseMs * 2 ** Math.min(this.failures - 1, 16),
    );
    const delay = Math.round(ceiling / 2 + (Math.random() * ceiling) / 2);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.waiters.size === 0 && this.readyWaiters.length === 0) return;
      this.ensureListening();
    }, delay);
    this.reconnectTimer.unref?.();
  }
}

function scopeKeyOf(scope: {
  tenantId: string;
  branchId: string;
  courierId: string;
}): string {
  return `${scope.tenantId}:${scope.branchId}:${scope.courierId}`;
}
