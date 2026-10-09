import {
  Controller,
  Get,
  Headers,
  Inject,
  Logger,
  NotFoundException,
  Optional,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { performance } from 'node:perf_hooks';
import { BackgroundJobsService } from '../background-jobs/background-jobs.service';
import {
  CONFIG_FINGERPRINT_KEYS,
  computeConfigFingerprint,
  observabilityAccessGranted,
  resolveBuildIdentity,
} from '../config/build-identity';
import { PrismaService } from '../database/prisma.service';
import { OutboxObservabilityService } from '../domain-events/outbox-observability.service';
import {
  FLEET_ROSTER,
  type FleetProblem,
  fleetCapabilityFingerprint,
  fleetOperationalReady,
  fleetVerdict,
} from '../observability/fleet-registry';
import { FleetRegistryService } from '../observability/fleet-registry.service';
import { resolveComponent } from '../observability/fleet-registry.service';
import { resolveReleaseCapabilities } from '../config/release-capabilities';
import { MetricsService } from '../observability/metrics.service';
import { WebPushTransport } from '../operational-alerts/alert-push.transport';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import {
  SHUTDOWN_STATE,
  processShutdownState,
  type ShutdownState,
} from '../telemetry/shutdown-state';

@PublicRoute(
  'Sondas de liveness/readiness do balanceador, que consulta antes de existir sessao. ' +
    'Nao expoem dado de tenant; /health/operations/outbox, /health/version e ' +
    '/health/fleet exigem METRICS_TOKEN internamente.',
)
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly metrics: MetricsService,
    private readonly config: ConfigService,
    private readonly outboxObservability: OutboxObservabilityService,
    private readonly fleetRegistry: FleetRegistryService,
    private readonly backgroundJobs: BackgroundJobsService,
    private readonly alertPush: WebPushTransport,
    // Escrito pelo handler de sinal fora do Nest; opcional para que os
    // testes que nao falam de encerramento nao precisem passa-lo.
    @Optional()
    @Inject(SHUTDOWN_STATE)
    private readonly shutdownState: ShutdownState = processShutdownState,
  ) {}

  /** Liveness: responde sem tocar no banco (barato, para load balancers). */
  @Get()
  check() {
    return {
      status: 'ok',
      service: 'restaurant-os-api',
      timestamp: new Date().toISOString(),
    };
  }

  /** Alias explicito: liveness nunca consulta DB, Redis, filas ou frota. */
  @Get('live')
  live() {
    return this.check();
  }

  /**
   * Readiness: SO o que ESTE processo precisa para servir HTTP com seguranca.
   *
   * Duas perguntas que viviam juntas e foram separadas em 02/09/2026:
   *  - "esta replica pode receber trafego?" — respondida AQUI, com o banco
   *    (sem ele nenhum pedido e gravado) e a topologia de jobs deste processo;
   *  - "a frota esta inteira, fresca e no mesmo commit?" — respondida em
   *    `/health/fleet` (autenticada), sondada pelo vigia externo (cron de
   *    5 min) — e, para a metrica, pelo `FleetHealthObserver` em processo a
   *    cada 60 s, para que a serie exista sem que ninguem a peca.
   *
   * Ate entao esta rota — o `healthcheckPath` da Railway — exigia os cinco
   * processos do FLEET_ROSTER vivos E o snapshot operacional dos jobs
   * (heartbeat de todas as lanes, lag, DLQ recente). Um worker-analytics em
   * OOM, que nao participa de pedido nenhum, tirava a loja do ar; um failover
   * de 5 s do Redis onde mora o registro de frota fazia o mesmo (CACE-01,
   * CACE-06). O registro nem e lido aqui: e um SCAN de ate 200 rodadas sobre o
   * Redis do BullMQ (87k chaves em producao) com deadline de 2 s dentro do
   * healthcheck — custo sem pergunta.
   *
   * REDIS NAO ENTRA, e a justificativa e medida no codigo: nada no caminho da
   * requisicao usa o producer de jobs (`enqueueCritical` nao tem chamador fora
   * dos testes; `BackgroundJobsService` so e injetado nas sondas de health), a
   * protecao de taxa degrada para memoria com metrica propria
   * (redis-throttler.storage.ts), a cota de cotacao idem (common/quota-window.store.ts)
   * e o realtime falha suave. A API grava pedido com Redis mudo, e
   * `producer.state` oscila com ele (`client.on('close')` -> down). O que fica
   * e a TOPOLOGIA deste processo — mode=queue, role=api, producer ligado —,
   * configuracao de boot que nao oscila: uma API que subiu em `inline` rodaria
   * jobs dentro do processo HTTP, e em `off` nunca sincronizaria os
   * schedulers compartilhados; as duas sao erro de deploy, nao de frota.
   *
   * O corpo do 503 e PUBLICO (o balanceador sonda antes de existir sessao):
   * veredito por dependencia, sem topologia, sem nomes de servico Railway
   * (CACE-10). Diagnostico completo vai para o log `readiness_failed` e para
   * `/health/fleet`.
   */
  @Get('ready')
  async ready() {
    // DRAINING primeiro, antes de qualquer sonda: o processo recebeu SIGTERM e
    // quer que o balanceador pare de mandar trafego novo enquanto termina o
    // que esta em voo. Responder 200 aqui seria convidar um POST de pedido
    // para um socket que fecha em segundos (CACE-13).
    if (this.shutdownState.isDraining()) {
      throw new ServiceUnavailableException({
        status: 'draining',
        service: 'restaurant-os-api',
        drainingSince: this.shutdownState.drainingSince(),
      });
    }

    const startedAt = performance.now();
    const timeoutMs = this.config.get<number>(
      'HEALTH_DATABASE_TIMEOUT_MS',
      2_000,
    );
    try {
      await this.withTimeout(this.prisma.probeReadiness(), timeoutMs);
    } catch {
      this.metrics.observeDependency(
        'database',
        false,
        (performance.now() - startedAt) / 1000,
      );
      throw new ServiceUnavailableException({
        status: 'error',
        database: 'unavailable',
      });
    }

    const durationMs = performance.now() - startedAt;
    this.metrics.observeDependency('database', true, durationMs / 1000);

    const jobs = this.backgroundJobs.status();
    const production =
      this.config.get<string>('NODE_ENV', 'development') === 'production';
    const backgroundJobsReady = production
      ? this.apiJobsTopologyReady(jobs)
      : jobs.ready;
    // A METRICA continua medindo o pipeline inteiro (producer de pe + snapshot
    // operacional), que e o que o runbook `MaWallJobsReadinessFailed` le.
    // Medir nao e reprovar: o gate acima e so a topologia deste processo.
    this.metrics.observeDependency(
      'background_jobs',
      production ? this.apiJobsReady(jobs) : jobs.ready,
      0,
    );

    const alertChannel = this.alertPush.diagnostico();
    const checks = {
      database: {
        status: 'up' as const,
        durationMs: Number(durationMs.toFixed(2)),
      },
      backgroundJobs: {
        status: backgroundJobsReady ? ('up' as const) : ('down' as const),
        mode: jobs.mode,
        role: jobs.role,
        producerState: jobs.producer.state,
        reason: jobs.reason,
      },
      // O CANAL DE AVISO, visivel sem reiniciar o processo.
      //
      // Ele NAO reprova a readiness de proposito, e a distincao importa: um
      // canal de aviso desligado nao impede o restaurante de vender, e derrubar
      // o container por causa dele trocaria "ninguem e avisado" por "ninguem
      // atende". O que ele nao pode continuar sendo e invisivel — ate 15/08/2026
      // a unica forma de descobrir que as chaves VAPID nunca existiram era ler o
      // codigo. Aqui a sonda externa pergunta e recebe resposta.
      //
      // `missing` sao NOMES de variavel. O corpo desta rota e publico.
      alertChannel: {
        status:
          alertChannel.estado === 'PRONTO'
            ? ('up' as const)
            : ('down' as const),
        state: alertChannel.estado,
        missing: [...alertChannel.ausentes],
      },
    };

    if (!backgroundJobsReady) {
      // Um healthcheck reprovando some com o deployment antes de qualquer
      // sonda externa alcancar o corpo do 503 — sem este evento, o motivo da
      // reprova e indiagnosticavel pelos logs (medido no handover de
      // 14/08/2026). Apenas estados e reasons; nada de payload/PII.
      // Achatado de proposito: o structured logger reduz objetos aninhados a
      // contagens de campos; cada chave abaixo esta na allowlist de texto.
      this.logger.warn(
        JSON.stringify({
          event: 'readiness_failed',
          mode: jobs.mode,
          role: jobs.role,
          reason: jobs.reason,
          jobsReady: backgroundJobsReady,
          producerEnabled: jobs.producer.enabled,
          producerState: jobs.producer.state,
          workerEnabled: jobs.worker.enabled,
          workerState: jobs.worker.state,
          operationalReady: jobs.operational.ready,
        }),
      );
      throw new ServiceUnavailableException({
        status: 'error',
        service: 'restaurant-os-api',
        checks,
      });
    }

    return {
      status: 'ok',
      service: 'restaurant-os-api',
      database: 'connected',
      checks,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Identidade do artefato que esta rodando AGORA.
   *
   * "Online" e "e o release aprovado" sao afirmacoes independentes, e a
   * distancia entre as duas e onde a evidencia morre: um frontend servindo
   * cabecalhos que o repositorio nao descreve mais nao acusa nada por conta
   * propria. Com esta rota, a sonda de deploy compara o commit publicado com o
   * commit aprovado e reprova a promocao quando divergem.
   *
   * Fechada pelo mesmo METRICS_TOKEN do outbox, e pela mesma razao: saber a
   * versao exata em producao diz a um terceiro quais vulnerabilidades
   * conhecidas se aplicam. O publico e o mesmo — ferramenta de deploy e
   * observabilidade —, entao nao ha motivo para um segundo segredo.
   */
  @Get('version')
  version(@Headers('authorization') authorization: string | undefined) {
    this.assertObservabilityAuthorized(authorization);
    // Resolucao delegada ao helper unico de release (build-identity.ts):
    // APP_GIT_SHA vence, RAILWAY_GIT_COMMIT_SHA cobre a plataforma e o
    // dist/build-info.json gravado pelo buildCommand fecha o builtAt sem
    // depender de variavel configurada a mao. Workers respondem pela MESMA
    // funcao — divergencia de politica entre processos deixa de ser possivel.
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
    const configValues: Record<string, unknown> = {};
    for (const key of CONFIG_FINGERPRINT_KEYS) {
      configValues[key] = this.config.get(key);
    }

    return {
      service: 'restaurant-os-api',
      // `null`, e nao `'unknown'`: a sonda precisa distinguir "build sem
      // procedencia" de um commit chamado unknown, e string vazia some no JSON.
      commit: identity.commit,
      commitSource: identity.commitSource,
      // Instante do BUILD. Nunca derivado do uptime: um contêiner reiniciado
      // as 3h nao virou artefato novo, e reportar isso como data de build
      // fabrica exatamente a evidencia que a rota existe para dar.
      builtAt: identity.builtAt,
      processRole: resolveComponent(process.env),
      migrationHead: identity.migrationHead,
      schemaFingerprint: identity.schemaFingerprint,
      // Hash truncado da configuracao NAO-secreta (allowlist explicita em
      // build-identity.ts; segredo nao entra nem por presenca — o spec prova).
      // Responde "o container mudou de configuracao desde ontem?" sem revelar
      // qual configuracao e.
      configFingerprint: computeConfigFingerprint(configValues),
      featureFlags: resolveReleaseCapabilities(configValues),
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * A FROTA INTEIRA num pedido so: cada processo vivo, o commit que ele serve, e
   * o veredito de "todos no mesmo SHA".
   *
   * POR QUE ELA PRECISOU EXISTIR. `/health/version` responde por UM processo. A
   * API tem dominio publico; os quatro workers nao — a porta de health deles so
   * existe na rede privada da Railway. Entao a pergunta que importa depois de um
   * deploy ("os sete processos estao no mesmo commit?") so tinha uma resposta
   * manual: abrir o painel e olhar servico por servico. A reauditoria de
   * 08/08/2026 registrou isso como lacuna, e ela e do tipo que so aparece no
   * pior momento — um deploy parcial as 2h de domingo tem exatamente a mesma
   * aparencia de um deploy inteiro.
   *
   * Cada processo escreve quem e num registro com TTL curto
   * (`FleetRegistryService`), e esta rota le. Nenhum worker ganhou porta
   * publica, e a sonda cobre os cinco processos de backend com uma requisicao.
   *
   * Mesmo METRICS_TOKEN de `/health/version`, pela mesma razao — aqui com mais
   * forca ainda: uma unica resposta descreve a topologia inteira do parque.
   */
  @Get('fleet')
  async fleet(
    @Headers('authorization') authorization: string | undefined,
    @Res({ passthrough: true }) response?: Response,
  ) {
    this.assertObservabilityAuthorized(authorization);
    const now = new Date();
    const startedAt = performance.now();
    const snapshot = await this.fleetRegistry.readFleet();
    const verdict = fleetVerdict({
      members: snapshot.members,
      now,
    });
    const jobs = this.backgroundJobs.status();
    const jobsUnreadyCause = this.apiJobsUnreadyCause(jobs);
    const jobsReady = jobsUnreadyCause === null;
    const operationalProblems: FleetProblem[] =
      jobsUnreadyCause === null
        ? []
        : [
            {
              kind: 'jobs-unready',
              component: 'background-jobs',
              // `causa=` vem PRIMEIRO porque e o unico campo que muda o
              // telefonema. O vigia externo le exatamente esta chave.
              detail: `pipeline de jobs nao esta pronto: causa=${jobsUnreadyCause} mode=${jobs.mode} reason=${jobs.reason}`,
            },
          ];
    const problems = [...verdict.problems, ...operationalProblems];
    const ok =
      snapshot.configured && snapshot.error === null && verdict.ok && jobsReady;
    // `restaurant_os_dependency_ready{dependency="fleet"}` saiu da readiness
    // em 02/09/2026 (ela deixou de ler a frota). Quem GARANTE a serie e o
    // `FleetHealthObserver` (timer em processo, a cada 60 s): esta rota so a
    // renova quando e chamada — o vigia externo passa aqui num cron de 5 min,
    // e uma serie que dependesse disso ficaria ausente apos cada deploy, que
    // `or vector(0)` no alerta le como frota doente. A regra e UMA para as
    // duas casas (`fleetOperationalReady`): processo ausente/velho, papel
    // trocado ou registro ilegivel; deriva de commit fica fora (e `ok: false`
    // aqui, nunca 0 na metrica, senao todo rollout alertaria).
    this.metrics.observeDependency(
      'fleet',
      fleetOperationalReady({
        configured: snapshot.configured,
        error: snapshot.error,
        problems: verdict.problems,
      }),
      (performance.now() - startedAt) / 1000,
    );
    response?.status(ok ? 200 : 503);
    return {
      service: 'restaurant-os-api',
      // `registryConfigured: false` nao e falha: e "este ambiente nao tem
      // registro" (o `pnpm dev` sem Redis). Sem esta distincao a sonda leria
      // frota vazia como frota derivada, que e o oposto do diagnostico.
      registryConfigured: snapshot.configured,
      registryError: snapshot.error,
      ok,
      commit: verdict.commit,
      commits: verdict.commits,
      migrationHeads: verdict.migrationHeads,
      schemaFingerprints: verdict.schemaFingerprints,
      /*
       * AS CAPACIDADES DE RELEASE QUE OS PROCESSOS DISCORDAM (09/10/2026).
       * Vazio e a frota coerente. Cada item nomeia a chave e quem pede cada
       * valor — `PUBLIC_DELIVERY` com `api=true` e os quatro workers em
       * `false` foi a leitura de 26/09 que nada no sistema acusava. Os nomes
       * de capacidade viajam como VALOR de `key`, nunca como chave JSON: o
       * vigia externo trata chave com "address"/"customer" e valor texto como
       * vazamento (`assertNoSensitiveKeys`).
       */
      capabilityDrift: verdict.capabilityDrift,
      expected: FLEET_ROSTER.map((entry) => entry.component),
      members: verdict.members.map((member) => ({
        component: member.component,
        role: member.role,
        instance: member.instance,
        commit: member.commit,
        commitSource: member.commitSource,
        builtAt: member.builtAt,
        configFingerprint: member.configFingerprint,
        // Mesma impressao = mesmas capacidades pedidas; `null` = processo de
        // build anterior, que ainda nao declara.
        capabilityFingerprint: fleetCapabilityFingerprint(
          member.releaseCapabilities,
        ),
        migrationHead: member.migrationHead,
        schemaFingerprint: member.schemaFingerprint,
        /*
         * O modo do tenant guard POR PROCESSO — 02/09/2026. O registro ja
         * guardava os dois campos e a rota os deixava cair, entao "frota
         * inteira em enforce" (fase 2 do runbook do canario) so podia ser
         * afirmado abrindo o painel servico a servico. Sao os unicos dois
         * valores que a policy declara publicaveis: o modo e o hash canonico
         * do escopo — nunca o JSON nem um ID de cliente.
         */
        tenantGuardMode: member.tenantGuardMode,
        tenantGuardScopeHash: member.tenantGuardScopeHash,
        startedAt: member.startedAt,
        seenAt: member.seenAt,
        heartbeatAgeSeconds: this.heartbeatAgeSeconds(member.seenAt, now),
      })),
      oldestPendingAgeSeconds: jobs.operational.oldestPendingAgeSeconds,
      schedulerLagSeconds: jobs.operational.schedulerLagSeconds,
      problems,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Saude do outbound. Monitorar sem usar como gatilho de restart da API.
   *
   * Diferente de `/health` e `/health/ready`, esta rota EXECUTA trabalho:
   * `refreshNow()` agrega sobre OutboxEvent, uma tabela de alto volume. Aberta,
   * ela convertia uma requisicao HTTP barata numa agregacao de banco — e ainda
   * revelava a um terceiro se o pipeline de eventos esta degradado, que e
   * inteligencia util para escolher o momento de um ataque.
   *
   * Reusa o mesmo METRICS_TOKEN do endpoint de metricas: e o mesmo publico
   * (a coleta de observabilidade), e em producao falha fechado sem o segredo.
   */
  @Get('operations/outbox')
  async outboxOperations(
    @Headers('authorization') authorization: string | undefined,
  ) {
    this.assertObservabilityAuthorized(authorization);
    const startedAt = performance.now();
    const outboxTimeoutMs = this.config.get<number>(
      'HEALTH_OUTBOX_TIMEOUT_MS',
      2_000,
    );
    try {
      await this.withTimeout(
        this.outboxObservability.refreshNow(),
        outboxTimeoutMs,
      );
    } catch {
      this.metrics.observeDependency(
        'outbox',
        false,
        (performance.now() - startedAt) / 1000,
      );
      throw new ServiceUnavailableException({
        status: 'error',
        component: 'outbox',
        outbox: 'unavailable',
        reason: 'probe_timeout',
      });
    }

    const outbox = this.outboxObservability.getReadiness();
    const outboxDurationSeconds = (performance.now() - startedAt) / 1000;
    this.metrics.observeDependency(
      'outbox',
      outbox.ready,
      outboxDurationSeconds,
    );
    if (!outbox.ready) {
      throw new ServiceUnavailableException({
        status: 'error',
        component: 'outbox',
        outbox: 'unavailable',
        reason: outbox.reason,
        snapshotAgeSeconds: outbox.snapshotAgeSeconds,
      });
    }

    return {
      status: 'ok',
      component: 'outbox',
      outbox: outbox.enabled ? 'operational' : 'disabled',
      reason: outbox.reason,
      snapshotAgeSeconds: outbox.snapshotAgeSeconds,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Mesma politica de `MetricsController`: em producao, sem `METRICS_TOKEN`
   * configurado a rota some (404). Fora de producao, sem token configurado ela
   * fica aberta para nao atrapalhar o desenvolvimento local.
   *
   * A decisao vive em `observabilityAccessGranted` (build-identity.ts) porque o
   * servidor de health dos workers expoe `/health/version` FORA do Nest e
   * precisa da politica identica — reimplementa-la la seria o jeito classico de
   * as duas copias divergirem em silencio.
   */
  private assertObservabilityAuthorized(authorization: string | undefined) {
    const granted = observabilityAccessGranted({
      authorization,
      configuredToken: this.config.get<string>('METRICS_TOKEN', ''),
      nodeEnv: this.config.get<string>('NODE_ENV', 'development'),
    });
    if (!granted) {
      throw new NotFoundException();
    }
  }

  private heartbeatAgeSeconds(seenAt: string, now: Date): number | null {
    const seenAtMs = Date.parse(seenAt);
    if (!Number.isFinite(seenAtMs)) return null;
    return Number(Math.max(0, (now.getTime() - seenAtMs) / 1000).toFixed(3));
  }

  /**
   * "A FILA NAO ESTA PRONTA" NAO E UM DIAGNOSTICO.
   *
   * Ate 09/09/2026 `jobs-unready` saia com `mode=` e `reason=` e nada mais.
   * Os dois descrevem a CONFIGURACAO, e a configuracao quase nunca e o que
   * quebrou: `mode=queue reason=queue-configured` e exatamente o que se le
   * quando esta tudo certo no papel e o Redis caiu. Um episodio de 55 minutos
   * as 23:00 chegou ao dono com essa frase e ficou sem explicacao ate hoje.
   *
   * A causa e o PRIMEIRO teste que reprova, na ordem em que reprovar importa:
   * topologia errada e configuracao (arruma-se no painel), `producer-down` e
   * o Redis (infraestrutura), `fleet-not-ready` e worker sem batimento, lag ou
   * DLQ (a frota). Sao tres telefonemas diferentes.
   *
   * `apiJobsReady` passa a ser esta funcao — uma fonte so, sem chance de a
   * causa dizer uma coisa e a decisao de prontidao dizer outra.
   */
  private apiJobsUnreadyCause(
    jobs: ReturnType<BackgroundJobsService['status']>,
  ): string | null {
    if (jobs.mode !== 'queue') return 'mode-not-queue';
    if (jobs.role !== 'api') return 'role-not-api';
    if (!jobs.producer.enabled) return 'producer-disabled';
    if (jobs.producer.state !== 'up') return 'producer-down';
    if (!jobs.ready) return 'fleet-not-ready';
    return null;
  }

  private apiJobsReady(
    jobs: ReturnType<BackgroundJobsService['status']>,
  ): boolean {
    return this.apiJobsUnreadyCause(jobs) === null;
  }

  /**
   * O que a readiness exige dos jobs: a topologia DESTE processo, e so ela.
   * Nao entra `producer.state` (oscila com o Redis) nem `jobs.ready` (agrega
   * heartbeat das lanes de worker, lag e DLQ — saude da frota, `/health/fleet`).
   */
  private apiJobsTopologyReady(
    jobs: ReturnType<BackgroundJobsService['status']>,
  ): boolean {
    return (
      jobs.mode === 'queue' && jobs.role === 'api' && jobs.producer.enabled
    );
  }

  private async withTimeout<T>(operation: Promise<T>, timeoutMs: number) {
    let timeout: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error('database readiness timeout')),
            timeoutMs,
          );
          timeout.unref();
        }),
      ]);
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }
}
