import {
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import {
  COURIER_LINK_NOT_FOUND_MESSAGE,
  type CourierRunContext,
} from './courier-link.guard';
import { CourierPortalSignals } from './courier-portal-signals';
import { checkCourierRun } from './courier-run';

/**
 * O CORPO DO CANAL DE MUDANCAS — de proposito, so isto: a revisao do
 * entregador e o relogio do servidor. Nenhum nome, endereco, valor ou parada:
 * o portal rele a vista (`GET :token`) sob a autorizacao atual.
 */
export type CourierPortalChange = { revision: number; serverNow: string };

export type CourierPortalChangesOptions = {
  /** Quanto um pedido pode ficar segurado. */
  holdMs?: number;
  /** A releitura do banco enquanto segura (o NOTIFY perdido). */
  recheckMs?: number;
  /** Quanto esperar o LISTEN ficar de pe antes da primeira leitura. */
  readyMs?: number;
};

export const COURIER_PORTAL_CHANGES_OPTIONS = Symbol(
  'COURIER_PORTAL_CHANGES_OPTIONS',
);

export const COURIER_PORTAL_HOLD_MS = 25_000;
export const COURIER_PORTAL_RECHECK_MS = 10_000;
/** O `Retry-After` do 503 de instancia cheia: o ritmo do polling do portal. */
export const COURIER_PORTAL_BUSY_RETRY_AFTER_SECONDS = 15;

/** A instancia ja segura o maximo de pedidos; o portal volta depois. */
export class CourierPortalChangesBusy extends ServiceUnavailableException {
  readonly retryAfterSeconds = COURIER_PORTAL_BUSY_RETRY_AFTER_SECONDS;
  constructor() {
    super({
      code: 'COURIER_PORTAL_CHANGES_BUSY',
      message: 'Canal de atualização cheio. Tente de novo em instantes.',
    });
  }
}

/**
 * O CANAL DE MUDANCAS DO PORTAL (Entregas V3 3.6, `GET :token/changes`).
 *
 * O portal pergunta "mudou algo depois da revisao X?" com o X da vista que ele
 * MOSTRA — e e isso que fecha a lacuna entre ler a vista e comecar a escutar
 * (V3-SYN04): o que mudou nesse meio ja tem revisao maior que X.
 *
 *   1. Registra o esperante (antes de ler: o aviso que chegar depois conta).
 *   2. Le credencial e revisao. Revisao > X: responde na hora.
 *   3. Senao segura ate 25 s, relendo o banco a cada 10 s (NOTIFY perdido,
 *      prazo do link vencendo) e a cada aviso do escopo ou do link.
 *   4. Toda resposta sai depois de uma leitura da credencial: link revogado,
 *      vencido ou entregador desativado viram o MESMO 404 do guard, com o
 *      pedido ainda segurado e sem clique nenhum (V3-SYN07).
 *   5. O pedido fechado pelo aparelho solta o esperante na hora.
 *
 * Toda consulta leva `tenantId`/`branchId` do link resolvido pelo guard.
 */
@Injectable()
export class CourierPortalChanges {
  private readonly holdMs: number;
  private readonly recheckMs: number;
  private readonly readyMs: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly signals: CourierPortalSignals,
    @Optional()
    @Inject(COURIER_PORTAL_CHANGES_OPTIONS)
    options: CourierPortalChangesOptions | null = null,
  ) {
    this.holdMs = options?.holdMs ?? COURIER_PORTAL_HOLD_MS;
    this.recheckMs = options?.recheckMs ?? COURIER_PORTAL_RECHECK_MS;
    this.readyMs = options?.readyMs ?? 1_000;
  }

  async hold(
    run: CourierRunContext,
    after: number,
    closed: AbortSignal,
  ): Promise<CourierPortalChange> {
    const subscription = this.signals.subscribe(run);
    if (!subscription) throw new CourierPortalChangesBusy();
    const release = () => subscription.close();
    closed.addEventListener('abort', release, { once: true });
    try {
      await this.signals.ready(this.readyMs);
      const deadline = Date.now() + this.holdMs;
      for (;;) {
        if (closed.aborted) return this.change(after);
        const revision = await this.currentRevision(run);
        const left = deadline - Date.now();
        if (revision > after || left <= 0) return this.change(revision);
        const outcome = await subscription.wait(Math.min(this.recheckMs, left));
        // O aparelho foi embora: nada mais a ler, nada vai ser enviado.
        if (outcome === 'closed') return this.change(after);
      }
    } finally {
      closed.removeEventListener('abort', release);
      subscription.close();
    }
  }

  /**
   * A credencial AINDA vale e a revisao de agora. Link revogado, vencido ou
   * de outro entregador, e entregador desativado ou apagado: o 404 do guard,
   * letra por letra.
   */
  private async currentRevision(run: CourierRunContext): Promise<number> {
    const [link, courier, revision] = await Promise.all([
      this.prisma.courierRunToken.findFirst({
        where: {
          id: run.linkId,
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
        },
        select: { expiresAt: true, revokedAt: true },
      }),
      this.prisma.courier.findFirst({
        where: {
          id: run.courierId,
          tenantId: run.tenantId,
          branchId: run.branchId,
        },
        select: { isActive: true },
      }),
      this.prisma.courierPortalRevision.findFirst({
        where: {
          tenantId: run.tenantId,
          branchId: run.branchId,
          courierId: run.courierId,
        },
        select: { revision: true },
      }),
    ]);
    if (!link || !checkCourierRun(link).ok || !courier?.isActive) {
      throw new NotFoundException(COURIER_LINK_NOT_FOUND_MESSAGE);
    }
    return revision?.revision ?? 0;
  }

  private change(revision: number): CourierPortalChange {
    return { revision, serverNow: new Date().toISOString() };
  }
}
