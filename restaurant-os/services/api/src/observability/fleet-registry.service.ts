import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import {
  computeConfigFingerprint,
  resolveBuildIdentity,
} from '../config/build-identity';
import { RedisConnectionFactory } from '../config/redis-connection';
import { safeErrorDescriptor, type SafeErrorDescriptor } from './safe-log';
import { TenantGuardPolicy } from '../database/tenant-guard.policy';
import {
  FLEET_KEY_PATTERN,
  FLEET_PROCESS_ROLES,
  type FleetMember,
  type FleetProcessRole,
  HEARTBEAT_INTERVAL_MS,
  MEMBER_TTL_SECONDS,
  fleetCapabilitySnapshot,
  fleetMemberKey,
  parseFleetMember,
  serializeFleetMember,
} from './fleet-registry';

const FLEET_OPERATION_TIMEOUT_MS = 2_000;

class FleetRegistryTimeoutError extends Error {
  readonly code = 'FLEET_REGISTRY_TIMEOUT';

  constructor() {
    super('Fleet registry operation timed out.');
    this.name = 'FleetRegistryTimeoutError';
  }
}

export type FleetRegistrySnapshot = {
  configured: boolean;
  members: FleetMember[];
  error: SafeErrorDescriptor | null;
};

/**
 * O lado com efeito colateral do registro de frota: cada processo escreve quem
 * e, com TTL, e a API le todos.
 *
 * MORA NO `AppModule`, QUE E COMPARTILHADO — e essa e a decisao central. A API e
 * os quatro workers sobem do MESMO modulo raiz, entao registrar aqui faz os
 * cinco aparecerem sem que nenhum deles precise de codigo proprio. Um provider
 * so no lado da API, com os workers registrando por um caminho separado, seria
 * a receita conhecida para os dois caminhos divergirem — que e o defeito que
 * `build-identity.ts` ja evitou uma vez, ao ser o dono unico da resposta
 * "qual commit?".
 *
 * DEGRADA CALADO, DE PROPOSITO. Sem `REDIS_URL` (o `pnpm dev`, os testes) o
 * servico nao registra nada e nao reclama: a ausencia do registro nao pode
 * derrubar um processo cujo trabalho de verdade e outro. O que NAO degrada
 * calado e a leitura: `readFleet` distingue "nao ha Redis configurado" de
 * "Redis configurado e mudo", porque a sonda precisa saber se esta olhando um
 * ambiente sem registro ou um registro vazio — sao diagnosticos opostos.
 */
@Injectable()
export class FleetRegistryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FleetRegistryService.name);
  private readonly redis: Redis | null;
  private readonly component: string;
  private readonly instance: string;
  private readonly startedAt = new Date().toISOString();
  private heartbeat: NodeJS.Timeout | null = null;
  private connecting: Promise<void> | null = null;

  constructor(private readonly config: ConfigService) {
    this.component = resolveComponent(process.env);
    // Uma instancia por PROCESSO, nao por deploy: duas replicas do mesmo worker
    // precisam aparecer como duas linhas, senao a segunda sobrescreveria a
    // primeira e a frota pareceria menor do que e.
    this.instance =
      process.env.RAILWAY_REPLICA_ID?.trim() || randomUUID().slice(0, 8);
    this.redis = new RedisConnectionFactory(this.config).createClient({
      lazyConnect: true,
      connectTimeout: FLEET_OPERATION_TIMEOUT_MS,
      commandTimeout: FLEET_OPERATION_TIMEOUT_MS,
      maxRetriesPerRequest: 1,
      // Sem fila offline: uma batida atrasada nao vale nada, e enfileirar
      // batidas faria o processo acumular escrita morta enquanto o Redis
      // esta fora.
      enableOfflineQueue: false,
    });
  }

  async onModuleInit() {
    if (!this.redis) return;
    await this.announce();
    this.heartbeat = setInterval(() => {
      void this.announce();
    }, HEARTBEAT_INTERVAL_MS);
    // Sem `unref` um processo que so tinha este timer ficaria vivo para sempre
    // apos o resto encerrar.
    this.heartbeat.unref?.();
  }

  async onModuleDestroy() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (!this.redis) return;
    try {
      // Saida limpa apaga a propria linha: esperar o TTL faria a frota parecer
      // ter um membro a mais durante ate 90s depois de um shutdown ordenado.
      await this.withOperationDeadline(() =>
        this.redis!.del(fleetMemberKey(this.component, this.instance)),
      );
    } catch {
      // O TTL resolve. Falhar aqui atrasaria o shutdown por nada.
    }
    try {
      await this.withOperationDeadline(() => this.redis!.quit());
    } catch {
      this.redis.disconnect();
    }
  }

  /**
   * Ha registro para ler? `false` e "este ambiente nao tem Redis" (o `pnpm
   * dev`, os testes) — nao e falha. O observador em processo usa isto para
   * nao abrir um timer que so publicaria "registro ausente" para sempre.
   */
  registryConfigured(): boolean {
    return this.redis !== null;
  }

  /** O que ESTE processo declara. Publico para o log de boot e para o teste. */
  describeSelf(): FleetMember {
    const identity = resolveBuildIdentity({
      APP_GIT_SHA: this.config.get<string>('APP_GIT_SHA', ''),
      RAILWAY_GIT_COMMIT_SHA: this.config.get<string>(
        'RAILWAY_GIT_COMMIT_SHA',
        '',
      ),
      APP_BUILD_AT: this.config.get<string>('APP_BUILD_AT', ''),
      APP_SCHEMA_MIGRATION_HEAD: this.config.get<string>(
        'APP_SCHEMA_MIGRATION_HEAD',
        '',
      ),
      APP_SCHEMA_FINGERPRINT: this.config.get<string>(
        'APP_SCHEMA_FINGERPRINT',
        '',
      ),
    });
    const tenantGuard = new TenantGuardPolicy({
      configuredMode: this.config.get<string>('TENANT_GUARD_MODE'),
      nodeEnvironment: this.config.get<string>('NODE_ENV'),
      canaryScopes: this.config.get<string>('TENANT_GUARD_CANARY_SCOPES'),
    }).descriptor();
    return {
      component: this.component,
      role: resolveFleetRole(process.env),
      instance: this.instance,
      commit: identity.commit,
      commitSource: identity.commitSource,
      builtAt: identity.builtAt,
      configFingerprint: computeConfigFingerprint(process.env),
      migrationHead: identity.migrationHead,
      schemaFingerprint: identity.schemaFingerprint,
      tenantGuardMode: tenantGuard.mode,
      tenantGuardScopeHash: /^sha256:[a-f0-9]{64}$/.test(tenantGuard.scopeHash)
        ? tenantGuard.scopeHash
        : null,
      // `process.env` cru nos cinco processos, de proposito (como o
      // fingerprint acima): a API le a visao do zod com defaults e os workers
      // nao, e so a env crua e comparavel ENTRE processos.
      releaseCapabilities: fleetCapabilitySnapshot(process.env),
      startedAt: this.startedAt,
      seenAt: new Date().toISOString(),
    };
  }

  /**
   * Le a frota inteira.
   *
   * `configured: false` NAO e um erro — e "este ambiente nao tem registro". A
   * sonda usa essa diferenca para nao acusar frota vazia num ambiente que nunca
   * teve Redis.
   */
  async readFleet(): Promise<FleetRegistrySnapshot> {
    if (!this.redis) {
      return { configured: false, members: [], error: null };
    }
    try {
      return await this.withOperationDeadline(async () => {
        await this.connected();
        const keys = await this.scanKeys();
        if (keys.length === 0) {
          return { configured: true, members: [], error: null };
        }
        const raw = await this.redis!.mget(keys);
        const members: FleetMember[] = [];
        for (const value of raw) {
          const member = parseFleetMember(value);
          if (member) members.push(member);
        }
        members.sort((left, right) =>
          `${left.component}:${left.instance}`.localeCompare(
            `${right.component}:${right.instance}`,
          ),
        );
        return { configured: true, members, error: null };
      });
    } catch (error) {
      return {
        configured: true,
        members: [],
        error: safeErrorDescriptor(error),
      };
    }
  }

  private async announce() {
    if (!this.redis) return;
    try {
      await this.withOperationDeadline(async () => {
        await this.connected();
        await this.redis!.set(
          fleetMemberKey(this.component, this.instance),
          serializeFleetMember(this.describeSelf()),
          'EX',
          MEMBER_TTL_SECONDS,
        );
      });
    } catch (error) {
      // Nivel debug: um Redis piscando nao pode encher o log de um worker cujo
      // trabalho real nao depende disto. A ausencia ja aparece, alto, no lugar
      // certo — no veredito da sonda.
      this.logger.debug(
        JSON.stringify({
          event: 'fleet_registry_heartbeat_failed',
          ...safeErrorDescriptor(error),
        }),
      );
    }
  }

  /**
   * `SCAN` e nao `KEYS`: `KEYS` percorre o keyspace inteiro bloqueando o Redis,
   * e este Redis e o mesmo do BullMQ — travar a fila para responder uma sonda
   * seria trocar observabilidade por incidente.
   */
  private async scanKeys(): Promise<string[]> {
    if (!this.redis) return [];
    const found = new Set<string>();
    let cursor = '0';
    // Teto de iteracoes: um cursor que nunca fecha (Redis se comportando mal)
    // nao pode segurar a requisicao para sempre — mas quem limita TEMPO e o
    // withOperationDeadline. O teto anterior (50 rodadas x COUNT 100 = ~5k
    // posicoes) parava antes de 6% do keyspace real de producao (87k chaves,
    // compartilhado com BullMQ) e a frota ficava invisivel: readiness via
    // "missing" com todos os processos vivos (medido em 14/08/2026). 200
    // rodadas x COUNT 1000 cobrem 2M de posicoes com o deadline de guarda.
    for (let round = 0; round < 200; round += 1) {
      const [next, keys] = await this.redis.scan(
        cursor,
        'MATCH',
        FLEET_KEY_PATTERN,
        'COUNT',
        1000,
      );
      for (const key of keys) found.add(key);
      cursor = next;
      if (cursor === '0') break;
    }
    return [...found].sort();
  }

  private async connected() {
    if (!this.redis) return;
    if (this.redis.status === 'ready') return;
    // Mesma forma do `common/quota-window.store.ts`: uma unica conexao para todos os
    // chamadores, e a falha limpa a promessa para que a proxima tentativa
    // reconecte em vez de herdar o erro para sempre.
    this.connecting ??= this.openConnection().finally(() => {
      this.connecting = null;
    });
    await this.connecting;
  }

  private async openConnection(): Promise<void> {
    if (!this.redis || this.redis.status === 'ready') return;
    if (this.redis.status === 'wait' || this.redis.status === 'end') {
      await this.redis.connect();
      return;
    }

    await new Promise<void>((resolve, reject) => {
      const redis = this.redis!;
      const cleanup = () => {
        clearTimeout(timer);
        redis.off('ready', onReady);
        redis.off('error', onError);
        redis.off('end', onEnd);
      };
      const onReady = () => {
        cleanup();
        resolve();
      };
      const onError = (error: unknown) => {
        cleanup();
        reject(
          error instanceof Error
            ? error
            : new Error('Fleet registry Redis connection failed.', {
                cause: error,
              }),
        );
      };
      const onEnd = () => {
        cleanup();
        reject(new Error('Fleet registry Redis connection ended.'));
      };
      redis.once('ready', onReady);
      redis.once('error', onError);
      redis.once('end', onEnd);
      const timer = setTimeout(() => {
        cleanup();
        reject(new FleetRegistryTimeoutError());
      }, FLEET_OPERATION_TIMEOUT_MS);
      timer.unref?.();
    });
  }

  private async withOperationDeadline<T>(
    operation: () => Promise<T>,
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        operation(),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new FleetRegistryTimeoutError()),
            FLEET_OPERATION_TIMEOUT_MS,
          );
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

/**
 * Qual componente ESTE processo e.
 *
 * Derivado do mesmo par de variaveis que os manifestos da Railway ja escrevem
 * nos `startCommand` — nao de uma variavel nova que alguem teria de lembrar de
 * configurar por servico. `BACKGROUND_JOBS_ROLE` diz se e worker; as lanes
 * dizem qual worker; `KAFKA_CONSUMER_ENABLED` identifica o consumidor.
 */
export function resolveComponent(environment: NodeJS.ProcessEnv): string {
  const isWorker = environment.BACKGROUND_JOBS_ROLE === 'worker';
  // As DUAS condicoes, e nao so a do Kafka: `KAFKA_CONSUMER_ENABLED` e uma
  // variavel de servico que pode acabar ligada na API (ela tambem fala com o
  // broker). Identificar o processo so por ela faria a API se declarar
  // "kafka-consumer" — e a frota ficaria com dois consumidores e nenhuma API,
  // sem que nada acusasse.
  if (isWorker && environment.KAFKA_CONSUMER_ENABLED === 'true') {
    return 'kafka-consumer';
  }
  if (!isWorker) return 'api';
  const lanes = (environment.BACKGROUND_JOBS_WORKER_LANES ?? '')
    .split(',')
    .map((lane) => lane.trim())
    .filter(Boolean)
    .sort()
    .join('+');
  // Sem lanes declaradas o processo e um worker generico; nomea-lo "worker" (em
  // vez de "worker-") deixa o problema visivel no elenco em vez de produzir um
  // componente com nome quebrado.
  return lanes ? `worker-${lanes}` : 'worker';
}

/** Papel operacional pequeno e estavel usado por health, fleet e alertas. */
export function resolveFleetRole(
  environment: NodeJS.ProcessEnv,
): FleetProcessRole {
  const declared = environment.FLEET_PROCESS_ROLE?.trim();
  if (declared) {
    if (FLEET_PROCESS_ROLES.includes(declared as FleetProcessRole)) {
      return declared as FleetProcessRole;
    }
    throw new Error(
      `FLEET_PROCESS_ROLE invalido: esperado ${FLEET_PROCESS_ROLES.join(', ')}`,
    );
  }
  const component = resolveComponent(environment);
  switch (component) {
    case 'worker-critical':
      return 'critical';
    case 'worker-outbound':
      return 'outbound';
    case 'worker-analytics':
      return 'analytics';
    case 'kafka-consumer':
      return 'kafka';
    default:
      return 'api';
  }
}
