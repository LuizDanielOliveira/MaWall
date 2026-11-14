import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Optional,
  Param,
  Patch,
  Post,
  Query,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentPermissions } from '../auth/decorators/current-permissions.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { OPEN_POS_CORE_GATE, PosCoreGate } from '../commercial/pos-core.gate';
import { runCriticalBranchCommand } from '../domain-events/critical-command';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import {
  isCursorRequest,
  OpaqueCursorCodec,
} from '../common/pagination/cursor-page';
import { AddOrderItemDto } from './dto/add-order-item.dto';
import { AutoPrintCandidatesQueryDto } from './dto/auto-print-candidates-query.dto';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { CancelOrderItemDto } from './dto/cancel-order-item.dto';
import { CreateOrderDto } from './dto/create-order.dto';
import { CreateDirectOrderDto } from './dto/create-direct-order.dto';
import {
  AmendOrderDto,
  OrderCustomerSuggestionQueryDto,
  VoidOrderDto,
} from './dto/amend-order.dto';
import { OrderAmendService } from './order-amend.service';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { OrderCustomerBookService } from './order-customer-book.service';
import { OrderIntakeContextService } from './order-intake-context.service';
import { OrderQueryDto, OrderSummaryQueryDto } from './dto/order-query.dto';
import { SendOrderDto } from './dto/send-order.dto';
import { UpdateOrderItemDto } from './dto/update-order-item.dto';
import { OrdersService } from './orders.service';
import { OrderStateQueryService } from './order-state.query';
import { DirectOrderService } from './direct-order.service';
import { ApprovalGrantService } from '../auth/approval-grant.service';
import { FinancialStepUpPolicy } from '../auth/financial-step-up-policy.service';
import { withoutApprovalTokens } from './order-adjustments';
import { panelAdjustmentsFrom } from './panel-adjustments-input';
import { OrderChannel } from '@prisma/client';
import { RateLimitFailClosed } from '../rate-limit/rate-limit-failure-policy.decorator';

const ORDER_IDEMPOTENCY = {
  createDirect: {
    scope: 'order.direct.create',
    // `/items/*/modifiers` pela mesma razao de `/items`: reordenar as escolhas
    // do mesmo item nao e outro pedido. Sem isso, um retry cujo cliente serializa
    // "bacon, cheddar" na ordem inversa geraria fingerprint novo — e uma segunda
    // venda de balcao para o mesmo cliente.
    unorderedArrayPaths: ['/items', '/items/*/modifiers'],
  },
  create: { scope: 'order.create' },
  addItem: {
    scope: 'order.item.add',
    unorderedArrayPaths: ['/modifiers'],
  },
  updateItem: {
    scope: 'order.item.update',
    unorderedArrayPaths: ['/modifiers'],
  },
  cancelItem: { scope: 'order.item.cancel' },
  send: { scope: 'order.send' },
  cancel: { scope: 'order.cancel' },
  amend: {
    scope: 'order.amend',
    unorderedArrayPaths: ['/items', '/items/*/modifiers', '/baseItemIds'],
  },
  void: { scope: 'order.void' },
} as const;

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly orderStateQuery: OrderStateQueryService,
    private readonly directOrders: DirectOrderService,
    @Optional() private readonly cursors?: OpaqueCursorCodec,
    @Optional() private readonly idempotency?: IdempotencyService,
    /*
     * POR ULTIMO, E COM DEFAULT, por causa das duas suites que constroem este
     * controller com argumentos POSICIONAIS: um parametro no meio da lista
     * empurraria `idempotency` para a posicao errada. Nao e opcional para o
     * Nest — sem `@Optional()` o container exige o provider e explode no boot
     * se ele faltar; o default so alcanca construcao manual.
     */
    private readonly posCoreGate: PosCoreGate = OPEN_POS_CORE_GATE,
    // Depois do gate, opcionais pela mesma razao: as suites posicionais.
    @Optional() private readonly amendService?: OrderAmendService,
    @Optional() private readonly customerBook?: OrderCustomerBookService,
    // Por ultimo e opcional pelo mesmo motivo; `grafo-de-injecao.spec.ts`
    // trava que o Nest de fato o injeta (sem ele a rota responde 503).
    @Optional() private readonly intakeContext?: OrderIntakeContextService,
    // Ajustes do pedido (10/11/2026): comprovante do gerente e o limite do
    // desconto alto. Opcionais pelas mesmas suites posicionais.
    @Optional() private readonly approvals?: ApprovalGrantService,
    @Optional() private readonly financialStepUp?: FinancialStepUpPolicy,
  ) {}

  // Diagnóstico do spine: consistência do read model (OrderStateView) vs a
  // verdade CRUD. Declarado ANTES de @Get(':id') para não casar como param.
  @RequirePermissions('order.view')
  @Get('projection/consistency')
  checkProjectionConsistency(@CurrentUser() user: JwtPayload) {
    return this.orderStateQuery.checkConsistency(
      user.tenantId,
      user.branchId ?? undefined,
    );
  }

  @RequirePermissions('order.view')
  @Get('projection/session/:tableSessionId')
  projectionBySession(
    @CurrentUser() user: JwtPayload,
    @Param('tableSessionId') tableSessionId: string,
  ) {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return this.orderStateQuery.bySession(
      user.tenantId,
      user.branchId,
      tableSessionId,
    );
  }

  @RequirePermissions('order.view')
  @Get('summary')
  summary(
    @CurrentUser() user: JwtPayload,
    @Query() query: OrderSummaryQueryDto,
  ) {
    return this.ordersService.summary(user, query);
  }

  @RequirePermissions('order.view')
  @Get('auto-print-candidates')
  async autoPrintCandidates(
    @CurrentUser() user: JwtPayload,
    @Query() query: AutoPrintCandidatesQueryDto,
  ) {
    if (!user.branchId) {
      throw new BadRequestException({
        code: 'ACTIVE_BRANCH_REQUIRED',
        message: 'Usuario sem filial ativa.',
      });
    }
    const now = new Date();
    const since = new Date(query.since);
    if (
      typeof query.since !== 'string' ||
      !Number.isFinite(since.getTime()) ||
      since.getTime() > now.getTime()
    ) {
      throw new BadRequestException({
        code: 'AUTO_PRINT_SINCE_INVALID',
        message: 'since deve ser um instante ISO valido e nao futuro.',
      });
    }

    const canonicalSince = since.toISOString();
    const cursors = this.cursorCodec();
    const request = cursors.prepare(
      query,
      {
        tenantId: user.tenantId,
        branchId: user.branchId,
        resource: 'orders-auto-print-candidates',
        filters: {
          since: canonicalSince,
          ...(query.scope ? { scope: query.scope } : {}),
        },
      },
      now,
    );
    const rows = await this.ordersService.findAutoPrintCandidatePage(
      user,
      since,
      request,
      query.scope === 'central',
    );
    const page = cursors.page(
      rows,
      request,
      ({ cursorPosition }) => cursorPosition,
    );
    return {
      ...page,
      items: page.items.map(({ ticketId, candidateAt, order }) => ({
        ticketId,
        candidateAt,
        order,
      })),
    };
  }

  @RequirePermissions('order.view')
  @Get('auto-print-receipts')
  async autoPrintReceipts(
    @CurrentUser() user: JwtPayload,
    @Query() query: AutoPrintCandidatesQueryDto,
  ) {
    if (!user.branchId) {
      throw new BadRequestException({
        code: 'ACTIVE_BRANCH_REQUIRED',
        message: 'Usuario sem filial ativa.',
      });
    }
    const now = new Date();
    const since = new Date(query.since);
    if (
      typeof query.since !== 'string' ||
      !Number.isFinite(since.getTime()) ||
      since.getTime() > now.getTime()
    ) {
      throw new BadRequestException({
        code: 'AUTO_PRINT_SINCE_INVALID',
        message: 'since deve ser um instante ISO valido e nao futuro.',
      });
    }

    const canonicalSince = since.toISOString();
    const cursors = this.cursorCodec();
    const request = cursors.prepare(
      query,
      {
        tenantId: user.tenantId,
        branchId: user.branchId,
        resource: 'orders-auto-print-receipts',
        filters: {
          since: canonicalSince,
          ...(query.scope ? { scope: query.scope } : {}),
        },
      },
      now,
    );
    const rows = await this.ordersService.findAutoPrintReceiptPage(
      user,
      since,
      request,
    );
    const page = cursors.page(
      rows,
      request,
      ({ cursorPosition }) => cursorPosition,
    );
    return {
      ...page,
      items: page.items.map(
        ({ orderId, candidateAt, order, documentType }) => ({
          orderId,
          documentType,
          candidateAt,
          order,
        }),
      ),
    };
  }

  @RequirePermissions('order.view')
  @Get()
  async findAll(
    @CurrentUser() user: JwtPayload,
    @Query() query: OrderQueryDto,
  ) {
    if (!isCursorRequest(query)) {
      return this.ordersService.findAll(user, query);
    }
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    const cursors = this.cursorCodec();
    const request = cursors.prepare(query, {
      tenantId: user.tenantId,
      branchId: user.branchId,
      resource: 'orders',
      filters: {
        status: query.status ?? null,
        origin: query.origin ?? null,
        originGroup: query.originGroup ?? null,
        connectionPublicId: query.connectionPublicId ?? null,
        brandId: query.brandId ?? null,
        tableId: query.tableId ?? null,
        tableSessionId: query.tableSessionId ?? null,
        search: query.search?.trim() ?? null,
        from: query.from ?? null,
        to: query.to ?? null,
        lateOnly: query.lateOnly ?? false,
        sort: query.sort ?? 'recent',
      },
    });
    const rows = await this.ordersService.findCursorPage(user, query, request);
    return cursors.page(rows, request, ({ createdAt, id }) => ({
      createdAt,
      id,
    }));
  }

  @RequirePermissions('order.view')
  @Get('session/:tableSessionId')
  findBySession(
    @CurrentUser() user: JwtPayload,
    @Param('tableSessionId') tableSessionId: string,
  ) {
    return this.ordersService.findBySession(user, tableSessionId);
  }

  /**
   * Sugestoes de cliente do modal de pedido (balcao, retirada e entrega):
   * quem LANCA pedido acha o cliente salvo sem precisar ver o CRM inteiro.
   * Antes de `:id` de proposito: senao o Nest leria "customer-suggestions"
   * como id de pedido.
   */
  @RequirePermissions('order.create')
  @Get('customer-suggestions')
  customerSuggestions(
    @CurrentUser() user: JwtPayload,
    @Query() query: OrderCustomerSuggestionQueryDto,
  ) {
    if (!user.branchId || !this.customerBook) return [];
    return this.customerBook.suggest(user, user.branchId, query.search);
  }

  /**
   * O contexto do modal "Novo pedido": recursos do servidor, loja online
   * pausada/fechada, preparo e marcas — com a permissao de quem LANCA pedido,
   * nao a do gerente (ver `OrderIntakeContextService`). Antes de `:id` pelo
   * mesmo motivo de `customer-suggestions`.
   */
  @RequirePermissions('order.create')
  @Get('intake-context')
  intakeContextOf(@CurrentUser() user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException({
        code: 'ACTIVE_BRANCH_REQUIRED',
        message: 'Usuario sem filial ativa.',
      });
    }
    if (!this.intakeContext) {
      throw new ServiceUnavailableException({
        code: 'ORDER_INTAKE_CONTEXT_UNAVAILABLE',
        message: 'Contexto do novo pedido indisponivel.',
      });
    }
    return this.intakeContext.read(user);
  }

  @RequirePermissions('order.view')
  @Get(':id')
  findOne(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.ordersService.findOne(user, id);
  }

  /** O que a edicao faria (papeis por praca e total), sem gravar nada. */
  @RequirePermissions('order.item.add')
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Previa da edicao de pedido: le o pedido e o cardapio e devolve o plano, sem escrita persistente.',
  })
  @Post(':id/amend/preview')
  amendPreview(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AmendOrderDto,
    @CurrentPermissions() permissions: string[],
  ) {
    return this.requireAmend().preview(user, id, dto, permissions);
  }

  /**
   * Edita o pedido sem mesa ja enviado: o servidor decide o papel de cada praca.
   * Abre com `order.item.add`; quando a sacola nova RETIRA item, o servico exige
   * tambem `order.item.cancel` (as permissoes vem de `@CurrentPermissions()`,
   * porque o `JwtPayload` nao as carrega).
   */
  @RequirePermissions('order.item.add')
  @RateLimitFailClosed()
  @RequireIdempotency(ORDER_IDEMPOTENCY.amend)
  @Post(':id/amend')
  amend(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AmendOrderDto,
    @CurrentPermissions() permissions: string[],
    @Headers('idempotency-key') key?: string,
  ) {
    const amend = this.requireAmend();
    return runCriticalBranchCommand(this.idempotency, user, {
      ...ORDER_IDEMPOTENCY.amend,
      key,
      request: { orderId: id, ...dto },
      resourceType: 'Order',
      resourceId: id,
      handler: () => amend.amend(user, id, dto, permissions),
    });
  }

  /** Cancela o pedido sem mesa ja enviado, com aviso CANCELADA por praca. */
  @RequirePermissions('order.item.cancel')
  @RateLimitFailClosed()
  @RequireIdempotency(ORDER_IDEMPOTENCY.void)
  @Post(':id/void')
  voidOrder(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: VoidOrderDto,
    @Headers('idempotency-key') key?: string,
  ) {
    const amend = this.requireAmend();
    return runCriticalBranchCommand(this.idempotency, user, {
      ...ORDER_IDEMPOTENCY.void,
      key,
      request: { orderId: id, ...dto },
      resourceType: 'Order',
      resourceId: id,
      handler: () => amend.cancel(user, id, dto),
    });
  }

  private requireAmend() {
    if (!this.amendService)
      throw new BadRequestException('Edição de pedido indisponível.');
    return this.amendService;
  }

  @RequirePermissions('order.create')
  @RateLimitFailClosed()
  @RequireIdempotency(ORDER_IDEMPOTENCY.createDirect)
  @Post('direct')
  async createDirect(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateDirectOrderDto,
    @Headers('idempotency-key') key?: string,
    @CurrentPermissions() permissions: string[] = [],
  ) {
    if (
      dto.channel !== OrderChannel.COUNTER &&
      dto.channel !== OrderChannel.TAKEAWAY
    ) {
      throw new BadRequestException(
        'Use mesa para consumo local ou o fluxo de delivery para entrega.',
      );
    }
    /*
     * O PORTAO DO CONTRATO NA VENDA DE BALCAO (`commercial/pos-core.gate.ts`).
     *
     * ELE FICA AQUI, E NAO DENTRO DE `DirectOrderService.create`, E A RAZAO E
     * DINHEIRO DE CLIENTE. Aquele service tem tres chamadores, e dois deles
     * MATERIALIZAM pedido que o cliente ja fez — o inbox do link publico
     * (`public-order-inbox.service.ts`) e o delivery. No caminho do link
     * publico o ticket pode ja estar PAGO por Pix ou cartao; recusar a
     * materializacao ali ficaria com o dinheiro sem nunca produzir o pedido.
     * Isso nao e cobrar assinatura, e prejudicar quem nao deve nada.
     *
     * Esta rota nao tem esse risco: ela e COUNTER/TAKEAWAY (a validacao logo
     * acima recusa o resto), quem opera esta no balcao e nada foi cobrado
     * ainda. Aqui a venda esta COMECANDO, e comecar e o que a doutrina fecha.
     *
     * ANTES do `runCriticalBranchCommand` de proposito: recusar antes de
     * reservar a chave de idempotencia deixa a chave livre para a mesma venda
     * ser refeita assim que a assinatura for regularizada.
     *
     * FICA UM BURACO CONHECIDO, e ele esta no relatorio: link publico, delivery
     * e canais (iFood) continuam abrindo pedido com a assinatura bloqueada. O
     * lugar certo de fecha-los e onde o cliente FAZ o pedido — `public-store/`
     * e `integrations/` —, que sao de outra frente nesta onda.
     */
    await this.posCoreGate.assertCanStart(user.tenantId, 'ORDER_OPEN');
    const channel = dto.channel;
    return runCriticalBranchCommand(this.idempotency, user, {
      ...ORDER_IDEMPOTENCY.createDirect,
      key,
      // O comprovante do gerente e credencial, nao parte do pedido: fora da
      // impressao digital (`withoutApprovalTokens`).
      request: withoutApprovalTokens(dto),
      resourceType: 'Order',
      handler: () =>
        this.directOrders.create(user, {
          channel,
          panelAdjustments: panelAdjustmentsFrom(
            dto,
            user,
            permissions,
            this.approvals,
            (cents) =>
              this.financialStepUp?.isHighDiscount(cents) ?? cents >= 5_000,
          ),
          ...(dto.brandId ? { brandId: dto.brandId } : {}),
          customerName: dto.customerName,
          customerPhone: dto.customerPhone,
          fulfillmentNote: dto.fulfillmentNote,
          ...(dto.payment
            ? {
                paymentIntent: {
                  paymentIntent: dto.payment.paymentIntent,
                  cashTenderedCents: dto.payment.cashTenderedCents ?? null,
                },
              }
            : {}),
          items: dto.items.map((item) => ({
            productId: item.productId,
            quantity: item.quantity,
            // Omitir a lista e diferente de mandar lista vazia so quando o
            // servico decide; aqui `undefined` segue como `undefined` para que
            // `resolveModifiers` receba exatamente o que o cliente escolheu.
            // Quantidade ausente e UMA unidade — quem escolhe "mal passado" nao
            // digita numero.
            modifiers: item.modifiers?.map((modifier) => ({
              modifierId: modifier.modifierId,
              quantity: modifier.quantity ?? 1,
            })),
            // A observacao do item ja chega aparada pelo DTO; ausente continua
            // ausente. Ela tambem esta em `request: dto` acima, entao entra na
            // impressao digital: o mesmo corpo com outro recado e outro pedido.
            ...(item.notes ? { notes: item.notes } : {}),
          })),
        }),
    });
  }

  @RequirePermissions('order.create')
  @RateLimitFailClosed()
  @RequireIdempotency(ORDER_IDEMPOTENCY.create)
  @Post()
  create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateOrderDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...ORDER_IDEMPOTENCY.create,
      key,
      request: dto,
      resourceType: 'Order',
      handler: () => this.ordersService.create(user, dto),
    });
  }

  @RequirePermissions('order.item.add')
  @RateLimitFailClosed()
  @RequireIdempotency(ORDER_IDEMPOTENCY.addItem)
  @Post(':id/items')
  addItem(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: AddOrderItemDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...ORDER_IDEMPOTENCY.addItem,
      key,
      request: { orderId: id, ...dto },
      resourceType: 'Order',
      resourceId: id,
      handler: () => this.ordersService.addItem(user, id, dto),
    });
  }

  @RequirePermissions('order.item.add')
  @RateLimitFailClosed()
  @RequireIdempotency(ORDER_IDEMPOTENCY.updateItem)
  @Patch(':id/items/:itemId')
  updateItem(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateOrderItemDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...ORDER_IDEMPOTENCY.updateItem,
      key,
      request: { orderId: id, itemId, ...dto },
      resourceType: 'Order',
      resourceId: id,
      handler: () => this.ordersService.updateItem(user, id, itemId, dto),
    });
  }

  @RequirePermissions('order.item.cancel')
  @RateLimitFailClosed()
  @RequireIdempotency(ORDER_IDEMPOTENCY.cancelItem)
  @Patch(':id/items/:itemId/cancel')
  cancelItem(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() dto: CancelOrderItemDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...ORDER_IDEMPOTENCY.cancelItem,
      key,
      request: { orderId: id, itemId, ...dto },
      resourceType: 'Order',
      resourceId: id,
      handler: () => this.ordersService.cancelItem(user, id, itemId, dto),
    });
  }

  @RequirePermissions('order.send_to_kitchen')
  @RateLimitFailClosed()
  @RequireIdempotency(ORDER_IDEMPOTENCY.send)
  @Patch(':id/send')
  send(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: SendOrderDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...ORDER_IDEMPOTENCY.send,
      key,
      request: { orderId: id, ...dto },
      resourceType: 'Order',
      resourceId: id,
      handler: () => this.ordersService.send(user, id, dto),
    });
  }

  @RequirePermissions('order.item.cancel')
  @RateLimitFailClosed()
  @RequireIdempotency(ORDER_IDEMPOTENCY.cancel)
  @Patch(':id/cancel')
  cancel(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() dto: CancelOrderDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      ...ORDER_IDEMPOTENCY.cancel,
      key,
      request: { orderId: id, ...dto },
      resourceType: 'Order',
      resourceId: id,
      handler: () => this.ordersService.cancel(user, id, dto),
    });
  }

  private cursorCodec() {
    if (!this.cursors) {
      throw new ServiceUnavailableException({
        code: 'CURSOR_CODEC_UNAVAILABLE',
        message: 'Paginacao por cursor indisponivel.',
      });
    }
    return this.cursors;
  }
}
