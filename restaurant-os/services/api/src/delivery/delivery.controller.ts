import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  Param,
  Patch,
  Post,
  Get,
  Query,
  HttpException,
  HttpStatus,
  Optional,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import type { JwtPayload } from '../auth/auth.types';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { normalizeIdempotencyKey } from '../domain-events/idempotency-key';
import { runCriticalBranchCommand } from '../domain-events/critical-command';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { CourierLinkService } from './courier-link.service';
import {
  DeliveryAccountGate,
  OPEN_DELIVERY_ACCOUNT_GATE,
} from './delivery-account-gate';
import { DeliveryRunReceiptCorrectionService } from './delivery-run-receipt-correction.service';
import {
  DeliveryRunReceiptService,
  STAFF_RECEIPT_SCOPE,
} from './delivery-run-receipt.service';
import { DeliveryRunReplanService } from './delivery-run-replan.service';
import { DeliveryRunService } from './delivery-run.service';
import { DeliveryIncidentService } from './delivery-incident.service';
import { DeliveryService } from './delivery.service';
import { ApprovalGrantService } from '../auth/approval-grant.service';
import { CurrentPermissions } from '../auth/decorators/current-permissions.decorator';
import { FinancialStepUpPolicy } from '../auth/financial-step-up-policy.service';
import { panelAdjustmentsFrom } from '../orders/panel-adjustments-input';
import {
  AddressSearchDto,
  AssignDeliveryDto,
  CancelDeliveryDto,
  CollectDeliveryRunDto,
  CompleteDeliveryDto,
  ConfirmCourierReturnDto,
  CorrectRunCountDto,
  CourierSummaryQueryDto,
  CreateCourierDto,
  CreateDeliveryDto,
  DeliveryAddressDto,
  DeliveryConfigDto,
  DeliveryDestinationDto,
  DeliveryIncidentInstructionDto,
  DeliveryIncidentListQueryDto,
  DeliveryIncidentResolveDto,
  DeliveryMapGeometryQueryDto,
  DeliveryMapSnapshotQueryDto,
  DeliveryQuoteDto,
  DispatchDeliveryDto,
  FinanceRunHistoryQueryDto,
  IssueCourierLinkDto,
  ReassignDeliveryDto,
  UnassignDeliveryDto,
  ReplanApplyDto,
  ReplanPreviewDto,
  RunHistoryQueryDto,
  UpdateCourierDto,
  UpdateCourierStatusDto,
  WaiveDeliveryCodeDto,
} from './delivery.dto';

/**
 * ROTAS & ENTREGAS — API. Leitura do mapa vivo (origem + entregas + entregadores
 * + inteligência da Sinapse) e as ações reais de operação. Isolado por tenant/
 * filial via JWT e protegido por permissões específicas de delivery. Nenhuma
 * ação administrativa herda implicitamente o poder genérico de criar pedidos.
 */
@RequireTransactionalMutations('delivery')
@RequireReleaseCapability('DELIVERY_ENABLED')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller('delivery')
export class DeliveryController {
  constructor(
    private readonly delivery: DeliveryService,
    /*
     * O PORTAO DA CONTA DO RESTAURANTE — ver `delivery-account-gate.ts` para o
     * defeito que ele fecha, para o que ele deliberadamente NAO fecha e para
     * por que a recusa fala com o operador em vez de ser traduzida.
     *
     * ELE MORA NO CONTROLLER, e nao dentro de `DeliveryService`, pelo mesmo
     * motivo que o irmao do storefront mora em `PublicStoreController`: o
     * portao precisa alcancar TRES rotas e nao pode alcancar as outras
     * VINTE. Terminar entrega — atribuir, despachar, dar baixa, cancelar,
     * confirmar retorno — nunca passou por portao de assinatura e nao passa por
     * este; e, como `TenantLifecycleService` avisa por escrito a quem corta uma
     * conta, entrega paga NAO tem rede automatica: se estas rotas fechassem, o
     * dinheiro do consumidor ficaria congelado sem ninguem para mexer nele.
     *
     * NAO e `@Optional()`, de proposito e pelo mesmo contrato do
     * `OPEN_POS_CORE_GATE` em `orders.controller.ts`: o tipo continua
     * declarado, entao o Nest resolve o provider de verdade e o boot morre se
     * ele faltar. O default so alcanca quem constroi este controller a mao com
     * menos argumentos — um spec, nunca producao.
     */
    private readonly account: DeliveryAccountGate = OPEN_DELIVERY_ACCOUNT_GATE,
    /*
     * O LINK DO ENTREGADOR. Servico proprio, e nao mais tres metodos no
     * `DeliveryService`, porque ele tem dois lados (o painel emite; o portal
     * anonimo le e relata) e o segundo lado precisa de um guard e um
     * controller que o `DeliveryService` nao deve conhecer. Mesmo contrato
     * de construcao do portao acima: o Nest injeta o real, o default so
     * alcanca quem constroi este controller a mao.
     */
    private readonly links?: CourierLinkService,
    /*
     * A CORRIDA E O RECOLHIMENTO (26/09/2026). Servico proprio pelo mesmo
     * motivo do link: ele orquestra a baixa de N paradas, o retorno e o recibo
     * sobre o nucleo do `DeliveryService`, e nao o contrario. Mesmo contrato
     * de construcao: o Nest injeta o real, o default so alcanca quem constroi
     * este controller a mao.
     */
    private readonly runs?: DeliveryRunService,
    /*
     * O KERNEL DE COMANDOS CRITICOS, para a recuperacao dos efeitos fisicos
     * (V3). Mesmo contrato dos vizinhos: o Nest injeta o real; construido a
     * mao sem ele, a rota responde 503 `IDEMPOTENCY_KERNEL_UNAVAILABLE`.
     */
    @Optional() private readonly idempotency?: IdempotencyService,
    /*
     * O RECIBO CANONICO E O HISTORICO (Entregas V3 6.2): a unica leitura do
     * recibo, para a doca e para o caixa. No FIM da lista pelo contrato de
     * construcao por posicao; `grafo-de-injecao.spec.ts` confere que o Nest o
     * injeta de verdade.
     */
    @Optional() private readonly receipts?: DeliveryRunReceiptService,
    /*
     * AS OCORRENCIAS DA ENTREGA (Entregas V3 4.5): ler, dar ciencia, instruir e
     * resolver. No FIM pelo mesmo contrato de construcao por posicao;
     * `grafo-de-injecao.spec.ts` confere a injecao.
     */
    @Optional() private readonly incidents?: DeliveryIncidentService,
    /**
     * A CORRECAO DA CONTAGEM DO RECIBO (Entregas V3 6.5). No FIM da lista,
     * pelo mesmo contrato; `grafo-de-injecao.spec.ts` confere a injecao real.
     */
    @Optional()
    private readonly receiptCorrections?: DeliveryRunReceiptCorrectionService,
    /*
     * O REPLANEJAMENTO DA CORRIDA (Entregas V3 5.5): previa e aplicacao. No
     * FIM da lista pelo mesmo contrato de construcao por posicao — depois das
     * ocorrencias (4.5) e da correcao do recibo (6.5), que chegaram antes na
     * branch de integracao; `grafo-de-injecao.spec.ts` confere que o Nest o
     * injeta de verdade.
     */
    @Optional() private readonly replans?: DeliveryRunReplanService,
    /*
     * AJUSTES DO PEDIDO (10/11/2026): comprovante do gerente e o limite do
     * desconto alto. No FIM pelo mesmo contrato de construcao por posicao.
     */
    @Optional() private readonly approvals?: ApprovalGrantService,
    @Optional() private readonly financialStepUp?: FinancialStepUpPolicy,
  ) {}

  /*
   * AS OCORRENCIAS (Entregas V3 4.5, §3) — D8, as permissoes que ja existem:
   * LER e DAR CIENCIA e `delivery.view` (quem acompanha a Central); INSTRUIR e
   * RESOLVER sao `delivery.dispatch` (quem manda na rua). Estorno, ajuste de
   * estoque e baixa NAO moram aqui: sao do dono, no endpoint do dono, com a
   * permissao dele — a ocorrencia so e encaminhada e fechada com a prova.
   * As mutacoes passam pelo recibo HTTP da classe; a resposta e so id, estado e
   * versao (o texto fica na linha e no fio, nunca no recibo).
   */
  @RequirePermissions('delivery.view')
  @Get('incidents')
  listIncidents(
    @CurrentUser() user: JwtPayload,
    @Query() query: DeliveryIncidentListQueryDto,
  ) {
    return this.deliveryIncidents().list(this.scope(user), query);
  }

  @RequirePermissions('delivery.view')
  @Get('incidents/:incidentId')
  incident(
    @CurrentUser() user: JwtPayload,
    @Param('incidentId') incidentId: string,
  ) {
    return this.deliveryIncidents().detail(this.scope(user), incidentId);
  }

  @RequirePermissions('delivery.view')
  @Post('incidents/:incidentId/seen')
  incidentSeen(
    @CurrentUser() user: JwtPayload,
    @Param('incidentId') incidentId: string,
  ) {
    return this.deliveryIncidents().seen(user, this.scope(user), incidentId);
  }

  @RequirePermissions('delivery.dispatch')
  @Post('incidents/:incidentId/instruction')
  incidentInstruction(
    @CurrentUser() user: JwtPayload,
    @Param('incidentId') incidentId: string,
    @Body() body: DeliveryIncidentInstructionDto,
  ) {
    return this.deliveryIncidents().instruction(
      user,
      this.scope(user),
      incidentId,
      body,
    );
  }

  @RequirePermissions('delivery.dispatch')
  @Post('incidents/:incidentId/resolve')
  resolveIncident(
    @CurrentUser() user: JwtPayload,
    @Param('incidentId') incidentId: string,
    @Body() body: DeliveryIncidentResolveDto,
  ) {
    return this.deliveryIncidents().resolve(
      user,
      this.scope(user),
      incidentId,
      body,
    );
  }

  /**
   * A CORRECAO DO DESTINO (Entregas V3 4.6, INC02): `delivery.dispatch` (D8),
   * como instruir e resolver — quem manda na rua corrige para onde a rua vai.
   * Nao mexe em preco, taxa nem repasse; a geometria nova e do replanejamento
   * (inc. 5). A versao da ENTREGA vai em `If-Match` (obrigatorio), como na
   * troca de entregador; o recibo HTTP da classe guarda so ids e versoes.
   */
  @RequirePermissions('delivery.dispatch')
  @Post(':id/destination')
  async correctDestination(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: DeliveryDestinationDto,
    @Headers('if-match') ifMatch?: string,
  ) {
    // `async`: a falta do If-Match vira recusa da promessa, como as outras.
    return await this.deliveryIncidents().correctDestination(
      user,
      this.scope(user),
      id,
      body,
      this.deliveryVersion(ifMatch, true)!,
    );
  }

  @RequirePermissions('delivery.view')
  @Get('overview')
  overview(@CurrentUser() user: JwtPayload) {
    return this.delivery.overview(user.tenantId, this.branch(user));
  }

  @RequirePermissions('delivery.view')
  @Get('map-snapshot')
  mapSnapshot(
    @CurrentUser() user: JwtPayload,
    @Query() query: DeliveryMapSnapshotQueryDto,
  ) {
    const branchId = this.branch(user);
    const includeReturned = query.includeReturned === 'true';
    // V2-P23: a geometria por referencia so com o pedido explicito do
    // cliente; sem ele, a resposta de sempre (o bundle antigo nao muda nada).
    return query.geometry === 'ref'
      ? this.delivery.mapSnapshotByRef(user.tenantId, branchId, includeReturned)
      : this.delivery.mapSnapshot(user.tenantId, branchId, includeReturned);
  }

  /**
   * AS COORDENADAS POR REFERENCIA (V2-P23): a outra metade de
   * `map-snapshot?geometry=ref`. Leitura (`delivery.view`, como o mapa),
   * escopada pela filial do token — a referencia e endereco de conteudo, nao
   * chave de acesso: a de outra filial nao e achada.
   *
   * O CONTEUDO DE UMA REFERENCIA NUNCA MUDA, entao a resposta completa e
   * imutavel e o navegador pode guarda-la. Com alguma referencia de fora (a
   * perna mudou entre o instantaneo e esta leitura), `no-store`: a mesma URL
   * nao pode ficar presa a uma falta.
   */
  @RequirePermissions('delivery.view')
  @Get('map-geometry')
  async mapGeometry(
    @CurrentUser() user: JwtPayload,
    @Query() query: DeliveryMapGeometryQueryDto,
    @Res({ passthrough: true }) response: Pick<Response, 'setHeader'>,
  ) {
    const refs = new Set(query.refs.split(','));
    const lines = await this.delivery.mapGeometry(
      user.tenantId,
      this.branch(user),
      [...refs],
    );
    response.setHeader(
      'Cache-Control',
      Object.keys(lines).length === refs.size
        ? 'private, max-age=31536000, immutable'
        : 'no-store',
    );
    return lines;
  }

  @RequirePermissions('delivery.view')
  @Get('summary')
  summary(@CurrentUser() user: JwtPayload) {
    return this.delivery.summary(user.tenantId, this.branch(user));
  }

  // Localização real da filial (origem das entregas).
  @RequirePermissions('delivery.view')
  @Get('location')
  location(@CurrentUser() user: JwtPayload) {
    return this.delivery.location(user.tenantId, this.branch(user));
  }

  @RequirePermissions('delivery.config.manage')
  @Post('location')
  setLocation(
    @CurrentUser() user: JwtPayload,
    @Body() body: DeliveryAddressDto,
  ) {
    return this.delivery.setLocation(
      user.tenantId,
      this.branch(user),
      body.address,
      body.lat != null && body.lng != null
        ? { lat: body.lat, lng: body.lng }
        : null,
    );
  }

  // Isochrone: área REALMENTE alcançável em 10/20/30 min pela rua com trânsito.
  @RequirePermissions('delivery.view')
  @Get('isochrone')
  isochrone(@CurrentUser() user: JwtPayload) {
    return this.delivery.isochrone(user.tenantId, this.branch(user));
  }

  // Zonas de entrega (raio + taxa por km).
  @RequirePermissions('delivery.view')
  @Get('config')
  getConfig(@CurrentUser() user: JwtPayload) {
    return this.delivery.getConfig(user.tenantId, this.branch(user));
  }

  @RequirePermissions('delivery.view')
  @Get('couriers')
  couriers(@CurrentUser() user: JwtPayload) {
    return this.delivery.listCouriers(user.tenantId, this.branch(user));
  }

  @RequirePermissions('delivery.view')
  @Get('couriers/summary')
  courierSummary(
    @CurrentUser() user: JwtPayload,
    @Query() query: CourierSummaryQueryDto,
  ) {
    return this.delivery.courierSummary(
      user.tenantId,
      this.branch(user),
      query,
    );
  }

  @RequirePermissions('delivery.courier.manage')
  @Post('couriers')
  createCourier(
    @CurrentUser() user: JwtPayload,
    @Body() body: CreateCourierDto,
  ) {
    return this.delivery.createCourier(user, body);
  }

  @RequirePermissions('delivery.courier.manage')
  @Patch('couriers/:id')
  updateCourier(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: UpdateCourierDto,
  ) {
    return this.delivery.updateCourier(user, id, body);
  }

  @RequirePermissions('delivery.courier.manage')
  @Patch('couriers/:id/status')
  updateCourierStatus(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: UpdateCourierStatusDto,
  ) {
    return this.delivery.updateCourierStatus(user, id, body.status);
  }

  /*
   * O LINK DO ENTREGADOR (18/09/2026) — tres rotas, tres autoridades, e a
   * capacidade `COURIER_LINK` no METODO: ela vence o `DELIVERY_ENABLED` da
   * classe e resolve `false` sem ele, entao o portal desligado faz estas
   * tres sumirem (404) sem tocar nas outras vinte.
   *
   *   - MANDAR e `delivery.dispatch`: quem despacha e quem poe o motoboy na
   *     rua com o link na mao. Renova o mesmo link se ele esta vivo.
   *   - VER o estado e `delivery.view`, como a ficha.
   *   - REVOGAR e `delivery.courier.manage`: e a mesma autoridade de
   *     desativar a pessoa — o link e a credencial dela.
   *
   * O token cru sai SO na resposta de MANDAR, dentro de `href` e `message`.
   */
  @RequirePermissions('delivery.dispatch')
  @RequireReleaseCapability('COURIER_LINK')
  @Post('couriers/:id/link')
  issueCourierLink(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: IssueCourierLinkDto,
  ) {
    return this.courierLinks().issue(user, id, body.via ?? 'WA_ME');
  }

  @RequirePermissions('delivery.view')
  @RequireReleaseCapability('COURIER_LINK')
  @Get('couriers/:id/link')
  courierLinkStatus(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.courierLinks().status(user, id);
  }

  @RequirePermissions('delivery.courier.manage')
  @RequireReleaseCapability('COURIER_LINK')
  @Post('couriers/:id/link/revoke')
  revokeCourierLink(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.courierLinks().revoke(user, id);
  }

  @RequirePermissions('delivery.config.manage')
  @Post('config')
  setConfig(@CurrentUser() user: JwtPayload, @Body() body: DeliveryConfigDto) {
    return this.delivery.setConfig(user.tenantId, this.branch(user), body);
  }

  /**
   * Busca de endereço conforme o operador digita.
   *
   * É `POST` e não `GET` porque o endereço de um cliente não pode virar query
   * string: ela vaza para log de acesso, histórico do navegador e referer — os
   * três lugares onde dado pessoal não deveria ficar. A permissão é a MESMA de
   * criar entrega: quem não pode criar não tem por que consultar onde mora um
   * cliente, e a busca gasta cota paga de geocoder.
   */
  @RequirePermissions('delivery.create')
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Consulta privada ao geocoder sem qualquer escrita persistente no dominio.',
  })
  @Post('address/search')
  async searchAddress(
    @CurrentUser() user: JwtPayload,
    @Body() body: AddressSearchDto,
  ) {
    /*
     * A CONTA DO RESTAURANTE — mesma recusa das outras duas rotas de
     * `delivery.create`.
     *
     * ANTES do geocoder, que e cobrado POR CHAMADA e roda a cada busca do
     * operador. Sem esta linha a conta cortada seguiria gastando o orcamento da
     * plataforma numa tela cujo unico botao final o `POST /delivery` recusa de
     * qualquer jeito. E e o que faz a recusa aparecer no PRIMEIRO campo do
     * modal, e nao depois de o operador montar o pedido inteiro com o cliente
     * esperando no telefone.
     */
    await this.account.assertCanStartDelivery(user.tenantId, 'ADDRESS_SEARCH');
    return this.delivery.searchAddress(
      user.tenantId,
      this.branch(user),
      body.query,
    );
  }

  // Cotação ao vivo de um endereço (distância + taxa) — para o modal de pedido.
  @RequirePermissions('delivery.create')
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Calcula distancia e tarifa sem criar entrega nem persistir qualquer estado.',
  })
  @Post('quote')
  async quote(@CurrentUser() user: JwtPayload, @Body() body: DeliveryQuoteDto) {
    // Mesma recusa e mesmo argumento da busca de endereco: a cotacao gasta
    // roteador PAGO por chamada, e ela e o penultimo passo de uma venda que a
    // rota seguinte ja nao deixa nascer.
    await this.account.assertCanStartDelivery(user.tenantId, 'QUOTE');
    const point =
      body.lat != null && body.lng != null
        ? { lat: body.lat, lng: body.lng }
        : null;
    return this.delivery.quote(
      user.tenantId,
      this.branch(user),
      body.address,
      point,
      body.courierId ?? null,
    );
  }

  // Criar pedido de entrega (a partir de "Pedidos").
  @RequirePermissions('delivery.create')
  @Post()
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() body: CreateDeliveryDto,
    @CurrentPermissions() permissions: string[] = [],
  ) {
    /*
     * A VENDA ESTA COMECANDO, E COMECAR E O QUE A DOUTRINA FECHA.
     *
     * A frase e a mesma de `orders.controller.ts`, e aqui ela vale sem
     * ressalva: `DeliveryService.create` tem UM chamador — este — e nada foi
     * cobrado do consumidor antes dele. Os outros dois caminhos que gravam
     * `DeliveryOrder` (o inbox do link publico e o aceite de canal) escrevem a
     * linha por conta propria e ja tem os portoes deles, que de proposito NAO
     * derrubam pedido ja pago.
     *
     * A recusa acontece dentro do envelope de idempotencia da classe
     * (`@RequireTransactionalMutations('delivery')`), e isso foi medido: chave
     * `FAILED` e retentavel no kernel, entao a mesma venda pode ser refeita com
     * a mesma chave assim que a assinatura for regularizada.
     */
    await this.account.assertCanStartDelivery(user.tenantId, 'ORDER');
    return this.delivery.create(user, {
      // A entrega lancada de dentro de uma marca sai com ela: o DTO ja aceitava
      // o campo e o painel ja o mandava, mas ele morria aqui — toda entrega
      // criada pelo painel nascia sem marca (achado da simulacao das 3 marcas,
      // 05/11/2026). O servico confere que a marca e desta filial.
      ...(body.brandId ? { brandId: body.brandId } : {}),
      customerName: body.customerName,
      phone: body.phone,
      address: body.address,
      lat: body.lat,
      lng: body.lng,
      outOfRangeReason: body.outOfRangeReason,
      // A observacao livre ja chega aparada pelo DTO; ausente continua
      // ausente. Os itens seguem inteiros abaixo, com a observacao de cada um.
      // As duas entram na impressao digital pelo corpo HTTP
      // (`@RequireTransactionalMutations('delivery')`).
      ...(body.note ? { note: body.note } : {}),
      ...(body.payment
        ? {
            paymentIntent: {
              paymentIntent: body.payment.paymentIntent,
              cashTenderedCents: body.payment.cashTenderedCents ?? null,
            },
          }
        : {}),
      items: body.items,
      panelAdjustments: panelAdjustmentsFrom(
        body,
        user,
        permissions,
        this.approvals,
        (cents) =>
          this.financialStepUp?.isHighDiscount(cents) ?? cents >= 5_000,
      ),
      ...(body.deliveryFeeOverrideCents !== undefined
        ? {
            feeOverride: {
              cents: body.deliveryFeeOverrideCents,
              reason: body.deliveryFeeOverrideReason ?? null,
              note: body.deliveryFeeOverrideNote ?? null,
              // Dentro da transacao do pedido: entrega que nao nasce devolve o
              // comprovante. Quem tem a permissao troca sem gerente.
              authorize: (tx, cents, orderId) => {
                if (!this.approvals) {
                  throw new ServiceUnavailableException({
                    statusCode: 503,
                    code: 'APPROVAL_UNAVAILABLE',
                    message: 'Aprovação indisponível.',
                  });
                }
                return this.approvals.authorizeWithin(tx, user, permissions, {
                  action: 'order.delivery_fee.override',
                  amountCents: cents,
                  token: body.deliveryFeeApprovalToken ?? null,
                  ref: `order:${orderId}`,
                });
              },
            },
          }
        : {}),
    });
  }

  @RequirePermissions('delivery.dispatch')
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Calcula alternativas de rota sem alterar a entrega ou o entregador.',
  })
  @Post(':id/route-options')
  routeOptions(@CurrentUser() user: JwtPayload, @Param('id') id: string) {
    return this.delivery.routeOptions(user.tenantId, this.branch(user), id);
  }

  @RequirePermissions('delivery.assign')
  @Post(':id/assign')
  assign(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: AssignDeliveryDto,
    @Headers('if-match') ifMatch?: string,
  ) {
    return this.delivery.assign(
      user.tenantId,
      this.branch(user),
      id,
      body.courierId,
      user.sub,
      this.deliveryVersion(ifMatch, false),
    );
  }

  /** Troca explicita: courier diferente nunca e um replay de assign. */
  @RequirePermissions('delivery.assign')
  @Post(':id/reassign')
  reassign(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: ReassignDeliveryDto,
    @Headers('if-match') ifMatch?: string,
  ) {
    return this.delivery.reassign(
      user.tenantId,
      this.branch(user),
      id,
      body.courierId,
      body.reason,
      user.sub,
      this.deliveryVersion(ifMatch, true)!,
    );
  }

  /**
   * Tirar o entregador herda `delivery.assign`: e a mesma autoridade — decidir
   * QUEM leva o pedido —, e uma permissao propria criaria um cargo que pode
   * tirar e nao pode devolver.
   */
  @RequirePermissions('delivery.assign')
  @Post(':id/unassign')
  unassign(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body?: UnassignDeliveryDto,
  ) {
    return this.delivery.unassign(
      user.tenantId,
      this.branch(user),
      id,
      user.sub,
      body?.reason,
    );
  }

  /**
   * Cancelar tem permissao PROPRIA (`delivery.cancel`) e nao herda de
   * `delivery.deliver`: baixar e receber dinheiro por uma venda que aconteceu;
   * cancelar e decidir perder a venda. Quem entrega na porta nao precisa
   * decidir isso, e quem decide isso nem sempre esta na porta.
   */
  @RequirePermissions('delivery.cancel')
  @Post(':id/cancel')
  cancel(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: CancelDeliveryDto,
  ) {
    return this.delivery.cancelDelivery(
      user.tenantId,
      this.branch(user),
      id,
      body,
      user.sub,
    );
  }

  /**
   * LIBERAR A ENTREGA SEM O CODIGO DA PORTA — a saida da entrega presa na rua.
   *
   * Permissao PROPRIA (`delivery.code.waive`), e nao `delivery.cancel` logo
   * acima: cancelar MATA a entrega e perde a venda; liberar deixa ela SEGUIR
   * sem a prova de que o motoboy chegou. Sao decisoes de sinais opostos, e
   * quem pode uma nao necessariamente pode a outra — reusar a chave do
   * cancelamento faria a unica saida honesta custar a autoridade de jogar a
   * venda fora.
   *
   * O CORPO NAO TEM CODIGO NENHUM, so o motivo: conferir e o caminho do
   * motoboy, pelo portal dele. Aqui se declara que a conferencia nao vai
   * acontecer, e quem declara assina.
   */
  @RequirePermissions('delivery.code.waive')
  @Post(':id/code/waive')
  waiveCode(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: WaiveDeliveryCodeDto,
  ) {
    return this.delivery.waiveDeliveryCode(
      user.tenantId,
      this.branch(user),
      id,
      body,
      user.sub,
    );
  }

  @RequirePermissions('delivery.dispatch')
  @Post(':id/dispatch')
  dispatch(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: DispatchDeliveryDto,
  ) {
    return this.delivery.dispatch(
      user.tenantId,
      this.branch(user),
      id,
      body.routeIndex ?? 0,
      user.sub,
      // Ausente e nulo: a loja nao registrou fundo. Nunca vira zero aqui.
      body.changeFundCents ?? null,
      // So `true` declara presenca (V2-C07); ausente nunca vira sim.
      {
        courierPresent: body.courierPresent === true,
        // A composicao que o planejador mostrou (V2-U05). Ausente: sem
        // conferencia, como o painel antigo.
        ...(body.expectedStopIds
          ? { expectedStopIds: body.expectedStopIds }
          : {}),
      },
    );
  }

  /*
   * A CORRIDA (26/09/2026) — tres rotas sob `runs/`.
   *
   *   - LER a corrida e `delivery.view`, como o mapa: o resumo do recolhimento
   *     (especie esperada, eletronicos, pendencias) e leitura de estado.
   *   - RECOLHER exige `delivery.deliver` E `delivery.return`, as duas: o
   *     clique registra DINHEIRO (a baixa de cada parada, que no caminho
   *     unitario custa `delivery.deliver`) e registra PRESENCA (o retorno, que
   *     no unitario custa `delivery.return`). Um cargo que pode uma e nao a
   *     outra nao pode o gesto que faz as duas. `@RequirePermissions` com
   *     varias chaves e E logico — `PermissionGuard` exige TODAS
   *     (`requiredPermissions.every`) —, entao as duas cabem no decorador.
   *   - O RECIBO e `delivery.view`: e o que se confere depois.
   *
   * `runId` aceita o id persistido ou a chave legada `legacy:<courier>@<iso>`
   * (codificada na URL; o Nest decodifica o parametro).
   */
  /*
   * O HISTORICO E O RECIBO CANONICO (Entregas V3 6.2) — uma leitura so
   * (`DeliveryRunReceiptService`), duas portas com a MESMA resposta:
   *
   *   - a da OPERACAO, `delivery.view`: `GET runs` e `GET runs/:runId/receipt`
   *     (o recibo v2, com os campos v1 que a doca de hoje le);
   *   - a do CAIXA, `cash_register.view`: `GET finance/runs` (com o filtro por
   *     caixa) e `GET finance/runs/:runId/receipt`.
   *
   * Duas rotas, e nao uma com "uma OU outra": `PermissionGuard` exige TODAS
   * as chaves listadas. E as do caixa moram AQUI porque um controller de
   * caixa importando o modulo de entregas fecharia um ciclo (Delivery importa
   * Bills, que importa CashRegisters).
   */
  @RequirePermissions('delivery.view')
  @Get('runs')
  listRuns(
    @CurrentUser() user: JwtPayload,
    @Query() query: RunHistoryQueryDto,
  ) {
    return this.runReceipts().list(user.tenantId, this.branch(user), query);
  }

  @RequirePermissions('delivery.view')
  @Get('runs/:runId')
  readRun(@CurrentUser() user: JwtPayload, @Param('runId') runId: string) {
    return this.deliveryRuns().readRun(user.tenantId, this.branch(user), runId);
  }

  @RequirePermissions('delivery.view')
  @Get('runs/:runId/receipt')
  runReceipt(@CurrentUser() user: JwtPayload, @Param('runId') runId: string) {
    return this.runReceipts().receipt(
      user.tenantId,
      this.branch(user),
      runId,
      STAFF_RECEIPT_SCOPE,
    );
  }

  @RequirePermissions('cash_register.view')
  @Get('finance/runs')
  listFinanceRuns(
    @CurrentUser() user: JwtPayload,
    @Query() query: FinanceRunHistoryQueryDto,
  ) {
    return this.runReceipts().list(user.tenantId, this.branch(user), query);
  }

  @RequirePermissions('cash_register.view')
  @Get('finance/runs/:runId/receipt')
  financeRunReceipt(
    @CurrentUser() user: JwtPayload,
    @Param('runId') runId: string,
  ) {
    return this.runReceipts().receipt(
      user.tenantId,
      this.branch(user),
      runId,
      STAFF_RECEIPT_SCOPE,
    );
  }

  /**
   * CORRIGIR A CONTAGEM DO RECIBO (Entregas V3 6.5, FIN03, P5). Exige as DUAS
   * autoridades (`PermissionGuard` e E logico): `delivery.deliver`, de quem
   * mexe no dinheiro da porta, e `cash_register.adjust`, de quem pode
   * reescrever o saldo esperado do caixa — corrigir o que foi CONTADO e a
   * mesma autoridade. Uma revisao nova, so de acrescimo; nada de dinheiro se
   * move. Mesmo contrato do Recolher: `Idempotency-Key` obrigatorio (400
   * legivel), `If-Match` com a versao da corrida entre aspas (428 sem ele),
   * journal de dominio proprio (`delivery.run.receipt.correct`) e o recibo
   * HTTP herdado de `@RequireTransactionalMutations('delivery')`.
   */
  @RequirePermissions('delivery.deliver', 'cash_register.adjust')
  @Post('runs/:runId/receipt/corrections')
  correctRunCount(
    @CurrentUser() user: JwtPayload,
    @Param('runId') runId: string,
    @Body() body: CorrectRunCountDto,
    @Headers('idempotency-key') idempotencyKey?: string,
    @Headers('if-match') ifMatch?: string,
  ) {
    const key = normalizeIdempotencyKey(idempotencyKey);
    if (!key) {
      throw new BadRequestException(
        'Envie Idempotency-Key (8 a 200 caracteres) para corrigir a contagem.',
      );
    }
    return this.runReceiptCorrections().correct(
      user.tenantId,
      this.branch(user),
      runId,
      body,
      user,
      key,
      this.deliveryVersion(ifMatch, true, 'corrida')!,
    );
  }

  /**
   * RECOLHER. Journal de dominio proprio (`delivery.run.collect`), como a
   * baixa unitaria; `Idempotency-Key` e obrigatorio e recusado com 400 legivel
   * antes de tocar o servico — o interceptor HTTP ja o exige, e esta linha e
   * o que mantem a exigencia quando o controller e chamado sem ele (spec,
   * chamada interna). `If-Match` e a versao da corrida entre aspas (ETag
   * forte), `"0"` para o grupo legado; sem ele, 428.
   */
  @RequirePermissions('delivery.deliver', 'delivery.return')
  @Post('runs/:runId/collect')
  collectRun(
    @CurrentUser() user: JwtPayload,
    @Param('runId') runId: string,
    @Body() body: CollectDeliveryRunDto,
    @Headers('idempotency-key') idempotencyKey?: string,
    @Headers('if-match') ifMatch?: string,
  ) {
    const key = normalizeIdempotencyKey(idempotencyKey);
    if (!key) {
      throw new BadRequestException(
        'Envie Idempotency-Key (8 a 200 caracteres) para recolher a corrida.',
      );
    }
    return this.deliveryRuns().collect(
      user.tenantId,
      this.branch(user),
      runId,
      body,
      user,
      key,
      this.deliveryVersion(ifMatch, true, 'corrida')!,
    );
  }

  /**
   * O REPLANEJAMENTO DA CORRIDA (Entregas V3 5.5). `delivery.dispatch`, a mesma
   * autoridade de quem monta a saida (D12). Os dois sao comandos de DOMINIO
   * (`execution: 'domain'`): a previa mede as pernas FORA de qualquer
   * transacao e so grava a linha PREVIEW pelo kernel; a aplicacao roda
   * inteira na transacao do kernel, sem roteirizador. `Idempotency-Key`
   * obrigatorio nos dois; a aplicacao exige `If-Match` com a revisao da base
   * (428 sem ele).
   */
  @RequirePermissions('delivery.dispatch')
  @RequireIdempotency({
    scope: 'delivery.run.replan.preview',
    execution: 'domain',
  })
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('runs/:runId/replan/preview')
  replanPreview(
    @CurrentUser() user: JwtPayload,
    @Param('runId') runId: string,
    @Body() body: ReplanPreviewDto,
    @Headers('idempotency-key') key?: string,
  ) {
    return this.runReplans().preview(user, runId, body, key);
  }

  @RequirePermissions('delivery.dispatch')
  @RequireIdempotency({
    scope: 'delivery.run.replan.apply',
    execution: 'domain',
  })
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('runs/:runId/replan/apply')
  replanApply(
    @CurrentUser() user: JwtPayload,
    @Param('runId') runId: string,
    @Body() body: ReplanApplyDto,
    @Headers('idempotency-key') key?: string,
    @Headers('if-match') ifMatch?: string,
  ) {
    return this.runReplans().apply(
      user,
      runId,
      body,
      key,
      this.deliveryVersion(ifMatch, true, 'corrida')!,
    );
  }

  /**
   * O journal de dominio da baixa (scope `delivery.complete`) vincula o
   * recebimento ao comando e ja deduplica o retry; o wrapper HTTP generico so
   * abriria um SEGUNDO journal para a mesma intencao, com a resposta em cache e
   * sem efeito vinculado.
   */
  @RequirePermissions('delivery.deliver')
  @Post(':id/deliver')
  deliver(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: CompleteDeliveryDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.delivery.completeDelivery(
      user.tenantId,
      this.branch(user),
      id,
      body,
      // O payload INTEIRO, e não `user.sub`: o fechamento canônico da conta
      // resolve tenant/filial pelo ator para decidir a baixa de estoque.
      user,
      idempotencyKey,
    );
  }

  /**
   * REAPLICAR OS EFEITOS DE UMA ENTREGA JA ENTREGUE (V3, incremento 2).
   *
   * A saida da pendencia `DELIVERY_PHYSICAL_EFFECT_PENDING`: a regra de
   * estoque recusou a baixa depois do fato (piso sem saldo, insumo ausente),
   * alguem registrou a entrada, e agora o mesmo nucleo do "Entreguei" roda de
   * novo — ou a entrega e legada, de antes da V3. `delivery.deliver` porque e
   * a mesma autoridade de quem baixa a entrega; nada de dinheiro passa por
   * aqui.
   *
   * Comando CRITICO de dominio (`runCriticalBranchCommand`, execucao
   * `domain`): o kernel abre a transacao ambiente, o nucleo trava conta ->
   * entrega e aplica, o recibo guarda so contagens e ids, e os avisos saem
   * depois do commit. A mesma chave repete o recibo; outra chave e um no-op
   * quando nao ha mais nada pendente.
   */
  @RequirePermissions('delivery.deliver')
  @RequireIdempotency({
    scope: 'delivery.physical-effects.apply',
    execution: 'domain',
  })
  @Post(':id/physical-effects/apply')
  applyPhysicalEffects(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Headers('idempotency-key') key?: string,
  ) {
    return runCriticalBranchCommand(this.idempotency, user, {
      scope: 'delivery.physical-effects.apply',
      key,
      request: { deliveryId: id },
      resourceType: 'DeliveryOrder',
      resourceId: id,
      handler: () => this.delivery.applyPhysicalEffects(user, id),
    });
  }

  @RequirePermissions('delivery.return')
  @Post(':id/return')
  confirmReturn(
    @CurrentUser() user: JwtPayload,
    @Param('id') id: string,
    @Body() body: ConfirmCourierReturnDto,
  ) {
    return this.delivery.confirmReturn(
      user.tenantId,
      this.branch(user),
      id,
      body,
      user.sub,
    );
  }

  @RequirePermissions('delivery.dispatch')
  @Post('courier/:courierId/optimize')
  optimize(
    @CurrentUser() user: JwtPayload,
    @Param('courierId') courierId: string,
  ) {
    return this.delivery.optimizeCourierRoute(
      user.tenantId,
      this.branch(user),
      courierId,
    );
  }

  private branch(user: JwtPayload): string {
    if (!user.branchId)
      throw new BadRequestException('Usuário sem filial ativa');
    return user.branchId;
  }

  private scope(user: JwtPayload) {
    return { tenantId: user.tenantId, branchId: this.branch(user) };
  }

  /** Falha alto se alguem construiu o controller sem o servico das ocorrencias. */
  private deliveryIncidents(): DeliveryIncidentService {
    if (!this.incidents) {
      throw new ServiceUnavailableException('Ocorrências indisponíveis');
    }
    return this.incidents;
  }

  /** Falha alto se alguem construiu o controller sem o servico do link. */
  private courierLinks(): CourierLinkService {
    if (!this.links) {
      throw new ServiceUnavailableException('Link do entregador indisponível');
    }
    return this.links;
  }

  /** Falha alto se alguem construiu o controller sem o servico da corrida. */
  private deliveryRuns(): DeliveryRunService {
    if (!this.runs) {
      throw new ServiceUnavailableException('Corrida indisponível');
    }
    return this.runs;
  }

  /** Falha alto se alguem construiu o controller sem o replanejamento. */
  private runReplans(): DeliveryRunReplanService {
    if (!this.replans) {
      throw new ServiceUnavailableException('Replanejamento indisponível');
    }
    return this.replans;
  }

  /** Falha alto se alguem construiu o controller sem a leitura do recibo. */
  private runReceipts(): DeliveryRunReceiptService {
    if (!this.receipts) {
      throw new ServiceUnavailableException('Recibo da corrida indisponível');
    }
    return this.receipts;
  }

  /** Falha alto se alguem construiu o controller sem a correcao do recibo. */
  private runReceiptCorrections(): DeliveryRunReceiptCorrectionService {
    if (!this.receiptCorrections) {
      throw new ServiceUnavailableException(
        'Correção do recibo da corrida indisponível',
      );
    }
    return this.receiptCorrections;
  }

  /**
   * `subject` so muda a frase: a versao da ENTREGA (assign/reassign) e a da
   * CORRIDA (recolher) sao ETags fortes lidas do mesmo jeito.
   */
  private deliveryVersion(
    raw: string | undefined,
    required: boolean,
    subject: 'entrega' | 'corrida' = 'entrega',
  ): number | null {
    if (!raw) {
      if (required) {
        throw new HttpException(
          `Envie If-Match com a versao atual da ${subject}.`,
          HttpStatus.PRECONDITION_REQUIRED,
        );
      }
      return null;
    }
    // ETag forte apenas. W/"3" admite uma representacao que pode ter mudado e
    // nao serve como precondicao de uma troca de entregador.
    const match = raw.trim().match(/^(?:"(0|[1-9]\d*)"|(0|[1-9]\d*))$/u);
    const value = Number(match?.[1] ?? match?.[2]);
    if (!match || !Number.isSafeInteger(value)) {
      throw new BadRequestException(`If-Match de ${subject} invalido.`);
    }
    return value;
  }
}
