import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import type { QuoteQuotaStore } from '../common/quota-window.store';
import { COUPON_REFUSAL } from '../coupons/coupon-rules';
import { CouponsService, type CouponScope } from '../coupons/coupons.service';
import { PrismaService } from '../database/prisma.service';
import { QUOTE_QUOTA_STORE } from './quote-quota.service';

/**
 * POR QUE O CUPOM NAO PEGOU — contado POR CUPOM, nunca por cliente (contrato c4
 * da onda R1, 02/10/2026).
 *
 * O dono cria o `BEMVINDO10`, divulga, e a pergunta seguinte e sempre a mesma:
 * "por que ninguem usa?". Os motivos ja existiam (`COUPON_REFUSAL`) e iam so
 * para um `debug` de log que ninguem le. Agora cada recusa de um cupom que
 * EXISTE (o codigo inexistente nao tem a quem contar) soma 1 num contador do
 * dia, por motivo — e a aba de cupons mostra "7 recusas por 'so no 1o pedido'
 * e 3 por 'abaixo do minimo' nesta semana".
 *
 * O QUE NAO ENTRA: telefone, conta, IP ou codigo digitado. A chave e
 * (tenant, cupom, dia, motivo) e o valor e uma contagem — nada que diga QUEM
 * foi recusado. O motivo continua sem atravessar a fronteira anonima: so o
 * dono, autenticado e com `branch.manage`, le estes numeros.
 *
 * O CONTADOR e o mesmo `QuoteQuotaStore` (Redis, com memoria de reserva) dos
 * tetos da loja, um "teto" alto o bastante para nunca recusar, numa janela de
 * 8 dias ancorada na primeira recusa do dia: a leitura de 7 dias sempre
 * encontra o dia mais antigo. FALHA ABERTA: contar e observacao — erro aqui
 * vira linha de log, nunca recusa nem 500 no caminho do cliente.
 */
export const COUPON_REFUSAL_REASONS = [
  COUPON_REFUSAL.NOT_FIRST_ORDER,
  COUPON_REFUSAL.PER_PHONE_CAP,
  COUPON_REFUSAL.BELOW_MINIMUM,
  COUPON_REFUSAL.EXPIRED,
  COUPON_REFUSAL.NOT_STARTED,
  COUPON_REFUSAL.INACTIVE,
  COUPON_REFUSAL.GLOBAL_CAP,
  COUPON_REFUSAL.WRONG_FULFILLMENT,
  'QUOTE_STALE',
  COUPON_REFUSAL.ACCOUNT_MISMATCH,
] as const;

export type CountedCouponRefusal = (typeof COUPON_REFUSAL_REASONS)[number];

export type CouponRefusalCounts = {
  /** Inicio (UTC, meia-noite) do dia mais antigo somado. */
  since: string;
  days: number;
  total: number;
  byReason: Record<CountedCouponRefusal, number>;
};

const DAY_MS = 86_400_000;
/** Oito dias: a leitura de sete sempre encontra o dia mais antigo inteiro. */
const COUNTER_WINDOW_MS = 8 * DAY_MS;
/** "Sem teto": o contador nunca recusa, so conta. */
const COUNTER_CEILING = 1_000_000_000;
export const MAX_REFUSAL_DAYS = 7;

@Injectable()
export class CouponRefusalCountsService implements OnModuleInit {
  private readonly logger = new Logger(CouponRefusalCountsService.name);
  private warned = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly coupons: CouponsService,
    @Inject(QUOTE_QUOTA_STORE) private readonly store: QuoteQuotaStore,
  ) {}

  onModuleInit() {
    this.coupons.onRefusal((scope, couponId, reason) =>
      this.count(scope, couponId, reason),
    );
  }

  /** Fire-and-forget: a recusa ja aconteceu, a contagem nao pode atrasa-la. */
  count(scope: CouponScope, couponId: string, reason: string): void {
    if (!(COUPON_REFUSAL_REASONS as readonly string[]).includes(reason)) return;
    const key = counterKey(scope.tenantId, couponId, dayOf(Date.now()), reason);
    void this.store
      .reserve(key, COUNTER_CEILING, COUNTER_WINDOW_MS)
      .catch((error: unknown) => this.warnOnce(error));
  }

  /**
   * `GET /v1/storefront/coupons/:id/refusals?days=7`. O cupom precisa ser DESTA
   * filial (404 igual ao de cupom inexistente); `days` entre 1 e 7.
   */
  async refusals(
    scope: CouponScope,
    couponId: string,
    days: number,
    now = Date.now(),
  ): Promise<CouponRefusalCounts> {
    const coupon = await this.prisma.coupon.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: couponId,
      },
      select: { id: true },
    });
    if (!coupon) throw new NotFoundException('Cupom nao encontrado');
    const window = Math.min(MAX_REFUSAL_DAYS, Math.max(1, Math.trunc(days)));
    const today = Math.floor(now / DAY_MS);
    const dayKeys = Array.from({ length: window }, (_, index) =>
      dayOf((today - index) * DAY_MS),
    );
    const byReason = Object.fromEntries(
      COUPON_REFUSAL_REASONS.map((reason) => [reason, 0]),
    ) as Record<CountedCouponRefusal, number>;
    const reads = await Promise.all(
      COUPON_REFUSAL_REASONS.flatMap((reason) =>
        dayKeys.map(async (day) => {
          try {
            const snapshot = await this.store.peek(
              counterKey(scope.tenantId, couponId, day, reason),
            );
            return { reason, used: snapshot.used };
          } catch (error) {
            this.warnOnce(error);
            return { reason, used: 0 };
          }
        }),
      ),
    );
    for (const { reason, used } of reads) {
      byReason[reason] += Number.isFinite(used) && used > 0 ? used : 0;
    }
    const total = Object.values(byReason).reduce((sum, n) => sum + n, 0);
    return {
      since: new Date((today - window + 1) * DAY_MS).toISOString(),
      days: window,
      total,
      byReason,
    };
  }

  private warnOnce(error: unknown) {
    if (this.warned) return;
    this.warned = true;
    this.logger.warn(
      JSON.stringify({
        event: 'coupon_refusal_counter_degraded',
        detail: error instanceof Error ? error.name : 'unknown',
      }),
    );
  }
}

/** `AAAAMMDD` em UTC — a fronteira do dia e a mesma para todo processo. */
function dayOf(epochMs: number): string {
  return new Date(epochMs).toISOString().slice(0, 10).replace(/-/g, '');
}

function counterKey(
  tenantId: string,
  couponId: string,
  day: string,
  reason: string,
): string {
  return `coupon-refusals:v1:${tenantId}:${couponId}:${day}:${reason}`;
}
