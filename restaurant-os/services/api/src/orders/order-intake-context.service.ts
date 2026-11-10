import { BadRequestException, Injectable } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { decideStoreOpen } from '../public-store/branch-opening-hours';
import { readStoreOpenInput } from '../public-store/branch-opening-hours.service';

/**
 * O QUE O MODAL "NOVO PEDIDO" PRECISA SABER ANTES DO PRIMEIRO ITEM
 * (`GET /orders/intake-context`, 08/11/2026).
 *
 * Quem lanca pedido no painel tem `order.create`, e ate aqui tres coisas que o
 * modal precisa mostrar so vinham por rotas de GERENTE (`branch.manage`):
 *
 * - a loja online pausada ou fora do horario. Decisao do dono: o pedido manual
 *   ENTRA mesmo assim, mas com aviso — e o caixa sem `branch.manage` nunca via
 *   o aviso;
 * - o nome das marcas da filial, para o chip de marca do caixa;
 * - o preparo declarado da loja, para a estimativa "preparo + rota".
 *
 * Esta rota devolve SO o que o modal mostra, lido aqui no servico com a
 * permissao de quem lanca pedido. Nada de configuracao inteira: o texto da
 * pausa (`publicStorePauseReason`) e o resto da vitrine continuam sendo do
 * gerente.
 *
 * `features` anuncia o que o servidor desta versao sabe fazer. O painel
 * esconde o campo que depende de um recurso ausente, e um 404 desta rota (API
 * antiga no ar) significa "nenhum recurso". Recurso novo entra na lista no
 * MESMO PR que o implementa, nunca antes.
 */
export const ORDER_INTAKE_FEATURES = Object.freeze([
  // `notes` por item em `POST /orders/direct` e `POST /delivery`.
  'item-notes',
  // `note` livre em `POST /delivery`, que o endereco nao apaga mais.
  'delivery-note',
  // Ajustes do pedido (10/11/2026, `order-adjustments.ts`): desconto com
  // motivo em `POST /orders/direct` e `POST /delivery`; taxa trocada em
  // `POST /delivery`; acrescimo; servico da conta (`PATCH /bills/:id/service`);
  // aprovacao do gerente (`POST /auth/step-up/approve` e a lista de quem
  // aprova em `GET /auth/step-up/approvers`).
  'order-discount',
  'delivery-fee-override',
  'order-surcharge',
  'bill-service-adjust',
  'manager-approval',
] as const);

export type OrderIntakeFeature = (typeof ORDER_INTAKE_FEATURES)[number];

export type OrderIntakeStoreState = {
  /** A pausa manual esta valendo agora. */
  paused: boolean;
  /** ISO em UTC; `null` sem pausa valendo. */
  pausedUntil: string | null;
  /** A loja online aceitaria um pedido agora (horario, turno e pausa). */
  openNow: boolean;
};

export type OrderIntakeContext = {
  features: OrderIntakeFeature[];
  /** `null` quando a filial nao vende online (`publicOrderingEnabled`). */
  store: OrderIntakeStoreState | null;
  prepMinutes: { min: number; max: number };
  brands: Array<{ id: string; name: string }>;
};

/**
 * Os padroes da coluna (`BranchSettings`, schema): filial que nunca abriu a
 * aba da loja nao tem linha de configuracao, e o preparo dela e o do schema —
 * o mesmo que `storefront-admin.service.ts` mostra ao gerente e que a entrega
 * usa na promessa.
 */
const DEFAULT_PREP_MINUTES = Object.freeze({ min: 20, max: 40 });

@Injectable()
export class OrderIntakeContextService {
  constructor(private readonly prisma: PrismaService) {}

  async read(
    user: JwtPayload,
    now: Date = new Date(),
  ): Promise<OrderIntakeContext> {
    const branchId = user.branchId;
    if (!branchId) {
      throw new BadRequestException({
        code: 'ACTIVE_BRANCH_REQUIRED',
        message: 'Usuario sem filial ativa.',
      });
    }
    const tenantId = user.tenantId;

    const [branch, settings, brands] = await Promise.all([
      this.prisma.branch.findFirst({
        where: { tenantId, id: branchId },
        select: { publicOrderingEnabled: true },
      }),
      this.prisma.branchSettings.findFirst({
        where: { tenantId, branchId },
        select: {
          publicStorePrepMinutesMin: true,
          publicStorePrepMinutesMax: true,
        },
      }),
      // As marcas REAIS da filial, na ordem da lente de marca do painel
      // (`storefront-brands.service.ts#list`). A loja principal nao e uma
      // linha de `Brand`: o pedido sem marca e o dela.
      this.prisma.brand.findMany({
        where: { tenantId, branchId },
        select: { id: true, name: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    ]);

    return {
      features: [...ORDER_INTAKE_FEATURES],
      store: branch?.publicOrderingEnabled
        ? await this.storeState(tenantId, branchId, now)
        : null,
      prepMinutes: {
        min: settings?.publicStorePrepMinutesMin ?? DEFAULT_PREP_MINUTES.min,
        max: settings?.publicStorePrepMinutesMax ?? DEFAULT_PREP_MINUTES.max,
      },
      brands,
    };
  }

  /**
   * A MESMA DECISAO da rota publica de status (`readPublicStoreStatus`), na
   * loja principal da filial: `readStoreOpenInput` + `decideStoreOpen`. Uma
   * segunda regra aqui divergiria da vitrine no primeiro feriado, e o aviso
   * do painel diria "aberta" com o link dizendo "fechada".
   *
   * `paused` e a pausa que essa decisao enxerga (a da filial ou a da loja
   * principal, a que acaba mais tarde) — e por isso `openNow` e `paused` nunca
   * se contradizem.
   */
  private async storeState(
    tenantId: string,
    branchId: string,
    now: Date,
  ): Promise<OrderIntakeStoreState> {
    const input = await readStoreOpenInput(
      this.prisma,
      { tenantId, branchId },
      now,
    );
    const state = decideStoreOpen(input);
    // Pausa vencida e pausa nenhuma: ela expira sozinha (schema).
    const pausedUntil =
      input.pausedUntil && input.pausedUntil.getTime() > now.getTime()
        ? input.pausedUntil
        : null;
    return {
      paused: pausedUntil !== null,
      pausedUntil: pausedUntil?.toISOString() ?? null,
      openNow: state.open,
    };
  }
}
