import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { performance } from 'node:perf_hooks';
import { fleetOperationalReady, fleetVerdict } from './fleet-registry';
import {
  FleetRegistryService,
  resolveFleetRole,
} from './fleet-registry.service';
import { MetricsService } from './metrics.service';
import { safeErrorDescriptor } from './safe-log';

/**
 * Primeira leitura ~10 s depois do boot. No instante zero o registro ainda
 * esta recebendo as primeiras batidas do proprio deploy; ler ali acusaria a
 * frota que esta subindo. 10 s cabem folgados no `for: 1m` do alerta.
 */
export const FLEET_OBSERVER_FIRST_DELAY_MS = 10_000;

/**
 * Cadencia depois da primeira leitura. Um SCAN sobre o Redis do BullMQ (ate
 * 200 rodadas, deadline de 2 s) a cada 60 s e quatro vezes mais barato que
 * o blackbox de 15 s que renovava a serie ate 02/09/2026, e ainda detecta
 * uma frota quebrada em 1-2 min — dentro do `sla: 10m` de
 * `MaWallFleetUnhealthy`.
 */
export const FLEET_OBSERVER_INTERVAL_MS = 60_000;

/**
 * Publica `restaurant_os_dependency_ready{dependency="fleet"}` por timer,
 * de dentro do processo da API.
 *
 * POR QUE UM TIMER, E NAO A SONDA. Ate 02/09/2026 a serie nascia na
 * readiness: o healthcheck da Railway a escrevia no boot e o blackbox
 * `restaurant-os-readiness` a renovava a cada 15 s. Quando a readiness parou
 * de ler a frota (CACE-01/06), a serie passou a depender de `/health/fleet`
 * — que em producao so o vigia externo chama, num cron de 5 min. O alerta le
 * `(max(...) or vector(0)) < 1` com `for: 1m`: AUSENCIA conta como frota
 * doente. Resultado medido na revisao: depois de CADA deploy da API o gauge
 * ficava ausente ate a proxima rodada do vigia e o SEV1 tocava em falso por
 * ate ~4 min; e uma frota de fato quebrada so era vista na rodada seguinte.
 * Uma serie que descreve "a frota esta inteira?" precisa existir enquanto o
 * processo existir, sem que ninguem a peca.
 *
 * SO NA API, SO EM PRODUCAO, SO COM REGISTRO. `ObservabilityModule` e
 * `@Global` e sobe nos cinco processos; publicar a serie de um worker faria
 * `max()` no alerta ler o processo errado. Fora de producao nao ha frota a
 * provar. Sem Redis configurado o timer so publicaria "registro ausente"
 * para sempre — a ausencia da serie ja diz isso, sem custo.
 *
 * `/health/fleet` continua emitindo a mesma serie, pela mesma regra
 * (`fleetOperationalReady`): a rota e o diagnostico sob demanda, este
 * observador e a garantia de que ele existe sem demanda.
 */
@Injectable()
export class FleetHealthObserver implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FleetHealthObserver.name);
  private firstRun: NodeJS.Timeout | null = null;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<void> | null = null;
  private lastReady: boolean | null = null;

  constructor(
    private readonly fleetRegistry: FleetRegistryService,
    private readonly metrics: MetricsService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    if (!this.shouldObserve()) return;
    this.firstRun = setTimeout(() => {
      this.firstRun = null;
      void this.observe();
      this.timer = setInterval(
        () => void this.observe(),
        FLEET_OBSERVER_INTERVAL_MS,
      );
      // Sem `unref` um processo que so tinha este timer ficaria vivo para
      // sempre apos o resto encerrar (mesma regra do heartbeat do registro).
      this.timer.unref?.();
    }, FLEET_OBSERVER_FIRST_DELAY_MS);
    this.firstRun.unref?.();
  }

  onModuleDestroy() {
    if (this.firstRun) clearTimeout(this.firstRun);
    if (this.timer) clearInterval(this.timer);
    this.firstRun = null;
    this.timer = null;
  }

  /** Este processo e quem publica a serie? Publico para o teste e o boot. */
  shouldObserve(): boolean {
    const production =
      this.config.get<string>('NODE_ENV', 'development') === 'production';
    const role =
      this.config.get<string>('FLEET_PROCESS_ROLE') ??
      resolveFleetRole(process.env);
    return (
      production && role === 'api' && this.fleetRegistry.registryConfigured()
    );
  }

  /**
   * Uma leitura: registro -> veredito -> metrica. Uma leitura em voo nao e
   * empilhada (um SCAN lento sob um timer de 60 s viraria fila de SCANs).
   */
  observe(): Promise<void> {
    this.inFlight ??= this.observeOnce().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async observeOnce(): Promise<void> {
    const startedAt = performance.now();
    let ready = false;
    let reason = 'ok';
    try {
      const snapshot = await this.fleetRegistry.readFleet();
      const verdict = fleetVerdict({
        members: snapshot.members,
        now: new Date(),
      });
      ready = fleetOperationalReady({
        configured: snapshot.configured,
        error: snapshot.error,
        problems: verdict.problems,
      });
      if (!ready) {
        reason = snapshot.error
          ? `registry:${snapshot.error.errorCode ?? snapshot.error.errorType}`
          : [...new Set(verdict.problems.map((problem) => problem.kind))]
              .sort()
              .join(',') || 'registry:unconfigured';
      }
    } catch (error) {
      // `readFleet` ja converte falha em `error` no snapshot; chegar aqui e
      // bug ou lixo no Redis. A metrica vai a 0 — o unico valor honesto para
      // "nao consegui provar a frota" — e o timer segue vivo.
      reason = `exception:${safeErrorDescriptor(error).errorType}`;
    }
    this.metrics.observeDependency(
      'fleet',
      ready,
      (performance.now() - startedAt) / 1000,
    );
    // So nas TRANSICOES: um SCAN a cada 60 s nao pode virar uma linha de log
    // a cada 60 s. Apenas estados e kinds; nada de instancia, host ou URL.
    if (ready !== this.lastReady) {
      this.lastReady = ready;
      const line = JSON.stringify({
        event: 'fleet_observer_state_changed',
        fleetStatus: ready ? 'up' : 'down',
        reason,
      });
      if (ready) this.logger.log(line);
      else this.logger.warn(line);
    }
  }
}
