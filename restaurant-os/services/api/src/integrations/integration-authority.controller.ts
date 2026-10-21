import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import { IntegrationAuthorityMode } from '@prisma/client';
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  ReleaseCapabilityGuard,
  RequireReleaseCapability,
} from '../config/release-capability.guard';
import {
  AUTHORITY_MODES,
  IntegrationAuthorityPolicyService,
} from './integration-authority-policy.service';

export class SaveIntegrationAuthorityDto {
  @IsOptional()
  @IsIn([...AUTHORITY_MODES])
  authorityMode?: IntegrationAuthorityMode;

  /**
   * Os cinco interruptores da matriz. TODOS opcionais: campo ausente e
   * mesclado sobre o valor atual (ver `omitted`), nunca zerado por omissao —
   * um PUT com dois campos nao pode desligar a materializacao de pedido de uma
   * loja que esta vendendo.
   */
  @IsOptional()
  @IsBoolean()
  ownsOrderLifecycle?: boolean;

  @IsOptional()
  @IsBoolean()
  ownsStockEffects?: boolean;

  @IsOptional()
  @IsBoolean()
  ownsKitchenTickets?: boolean;

  @IsOptional()
  @IsBoolean()
  ownsBilling?: boolean;

  @IsOptional()
  @IsBoolean()
  ownsFiscal?: boolean;

  /** Justificativa OBRIGATORIA — a matriz e decisao de negocio revisavel. */
  @IsString()
  @MinLength(8)
  @MaxLength(500)
  reason!: string;

  /**
   * `reset` = campo ausente volta ao padrao do sistema. E a unica forma de
   * apagar por omissao, e ela e explicita.
   */
  @IsOptional()
  @IsIn(['keep', 'reset'])
  omitted?: 'keep' | 'reset';

  /**
   * `updatedAt` que a tela leu antes de editar. `null` afirma "li o default";
   * ausente desliga a checagem (integracao maquina-a-maquina).
   */
  @IsOptional()
  @IsISO8601()
  expectedUpdatedAt?: string | null;
}

/**
 * Matriz de autoridade por conexao: quem manda em que.
 *
 * FORA de `IntegrationsController` pelo mesmo motivo do painel Merchant:
 * aquele controlador exige `settings.manage` na CLASSE, e a LEITURA daqui e de
 * `settings.view` — quem opera precisa poder descobrir por que o pedido do
 * iFood nao abriu comanda sem ganhar, junto, o poder de reconfigurar
 * integracoes. Escrever (que e mudar se a venda do canal baixa estoque e emite
 * nota) segue `settings.manage`.
 */
@RequireReleaseCapability('IFOOD_CONNECTION_MANAGEMENT')
@UseGuards(JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard)
@Controller('integrations')
@RequireTransactionalMutations('integration-authority')
export class IntegrationAuthorityController {
  constructor(private readonly policies: IntegrationAuthorityPolicyService) {}

  /**
   * Politica atual — ou o default marcado com `isDefault: true`.
   *
   * Devolver o default como se fosse escolha do dono foi exatamente o defeito
   * que fez a matriz passar meses invisivel: a ausencia de linha e o estado
   * mais comum do sistema e o mais caro de confundir.
   */
  @Get('connections/:publicId/authority')
  @RequirePermissions('settings.view')
  find(@CurrentUser() user: JwtPayload, @Param('publicId') publicId: string) {
    return this.policies.find(user, publicId);
  }

  @Put('connections/:publicId/authority')
  @HttpCode(200)
  @RequirePermissions('settings.manage')
  save(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() body: SaveIntegrationAuthorityDto,
  ) {
    return this.policies.save(user, publicId, {
      authorityMode: body.authorityMode,
      ownsOrderLifecycle: body.ownsOrderLifecycle,
      ownsStockEffects: body.ownsStockEffects,
      ownsKitchenTickets: body.ownsKitchenTickets,
      ownsBilling: body.ownsBilling,
      ownsFiscal: body.ownsFiscal,
      reason: body.reason,
      omitted: body.omitted,
      expectedUpdatedAt: body.expectedUpdatedAt,
    });
  }
}
