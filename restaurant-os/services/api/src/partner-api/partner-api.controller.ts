import {
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Query,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProduces,
  ApiSecurity,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentPartner } from './current-partner.decorator';
import {
  PartnerCursorPageQueryDto,
  PartnerTemporalPageQueryDto,
} from './dto/partner-application.dto';
import {
  PartnerBranchesPageDto,
  PartnerOrderDto,
  PartnerOrdersPageDto,
  PartnerPaymentsPageDto,
  PartnerProblemDetailsDto,
  PartnerProductsPageDto,
} from './dto/partner-openapi.dto';
import { PartnerApiKeyGuard } from './partner-api-key.guard';
import { PartnerProblemDetailsFilter } from './partner-problem-details.filter';
import { PartnerQueryService } from './partner-query.service';
import { PartnerScopeGuard } from './partner-scope.guard';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { PartnerUsageInterceptor } from './partner-usage.interceptor';
import type { PartnerPrincipal } from './partner-api.types';
import { RequirePartnerScopes } from './require-partner-scopes.decorator';

@ApiTags('Partner API v1')
@ApiSecurity('partnerApiKey')
@ApiProduces('application/json', 'application/problem+json')
@ApiBadRequestResponse({ type: PartnerProblemDetailsDto })
@ApiUnauthorizedResponse({ type: PartnerProblemDetailsDto })
@ApiForbiddenResponse({ type: PartnerProblemDetailsDto })
@ApiTooManyRequestsResponse({ type: PartnerProblemDetailsDto })
@UseFilters(PartnerProblemDetailsFilter)
// Nao e uma rota aberta: e uma rota autenticada por OUTRO mecanismo. O JWT
// global precisa sair da frente, senao devolveria 401 antes de o
// PartnerApiKeyGuard sequer olhar a chave do parceiro.
@PublicRoute(
  'API de parceiro, consumida por sistema externo sem sessao de usuario. ' +
    'Autenticada por PartnerApiKeyGuard (chave do parceiro) e autorizada por ' +
    'PartnerScopeGuard (escopo por recurso), ambos no nivel da classe.',
)
@UseGuards(PartnerApiKeyGuard, PartnerScopeGuard)
@UseInterceptors(PartnerUsageInterceptor)
@Controller('v1')
export class PartnerApiController {
  constructor(private readonly query: PartnerQueryService) {}

  @ApiOperation({ summary: 'Lista filiais no escopo da credencial' })
  @ApiOkResponse({ type: PartnerBranchesPageDto })
  @RequirePartnerScopes('branches:read')
  @Get('branches')
  branches(
    @CurrentPartner() principal: PartnerPrincipal,
    @Query() page: PartnerCursorPageQueryDto,
  ) {
    return this.query.branches(principal, page);
  }

  @ApiOperation({ summary: 'Lista produtos no escopo da credencial' })
  @ApiOkResponse({ type: PartnerProductsPageDto })
  @RequirePartnerScopes('products:read')
  @Get('products')
  products(
    @CurrentPartner() principal: PartnerPrincipal,
    @Query() page: PartnerCursorPageQueryDto,
  ) {
    return this.query.products(principal, page);
  }

  @ApiOperation({ summary: 'Lista pedidos no escopo da credencial' })
  @ApiOkResponse({ type: PartnerOrdersPageDto })
  @RequirePartnerScopes('orders:read')
  @Get('orders')
  orders(
    @CurrentPartner() principal: PartnerPrincipal,
    @Query() page: PartnerTemporalPageQueryDto,
  ) {
    return this.query.orders(principal, page);
  }

  @ApiOperation({ summary: 'Obtém um pedido por ID' })
  @ApiParam({ name: 'id', format: 'uuid' })
  @ApiOkResponse({ type: PartnerOrderDto })
  @RequirePartnerScopes('orders:read')
  @Get('orders/:id')
  order(
    @CurrentPartner() principal: PartnerPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.query.order(principal, id);
  }

  @ApiOperation({ summary: 'Lista pagamentos registrados' })
  @ApiOkResponse({ type: PartnerPaymentsPageDto })
  @RequirePartnerScopes('payments:read')
  @Get('payments')
  payments(
    @CurrentPartner() principal: PartnerPrincipal,
    @Query() page: PartnerTemporalPageQueryDto,
  ) {
    return this.query.payments(principal, page);
  }
}
