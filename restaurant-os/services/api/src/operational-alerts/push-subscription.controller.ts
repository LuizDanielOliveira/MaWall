import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { PrismaService } from '../database/prisma.service';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { WebPushTransport } from './alert-push.transport';
import { parsePublicHttpsUrl } from '../security/public-https-download';

/**
 * O aparelho se apresenta para receber alerta fora da tela.
 *
 * NAO EXIGE PERMISSAO DE ADMINISTRACAO para inscrever, e sim `alert.view`: quem
 * pode VER alerta pode pedir para ser avisado dele. Quem RECEBE de fato ainda e
 * decidido pelo servico de entrega (`alert.manage`), entao inscrever-se sem o
 * papel certo nao faz o aparelho receber nada — apenas registra a vontade.
 *
 * A inscricao pertence ao usuario autenticado, SEMPRE. Nada no corpo diz de quem
 * ela e; o `userId` vem do token. Aceitar um `userId` do cliente permitiria a
 * qualquer usuario inscrever o proprio aparelho no lugar do dono e passar a
 * receber os alertas de dinheiro da filial.
 */

class InscreverAparelhoDto {
  @IsString()
  @MinLength(20)
  @MaxLength(1024)
  endpoint!: string;

  @IsString()
  @MinLength(16)
  @MaxLength(256)
  p256dh!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(256)
  auth!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  deviceLabel?: string;
}

class DescadastrarAparelhoDto {
  @IsString()
  @MinLength(20)
  @MaxLength(1024)
  endpoint!: string;
}

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('push-subscription')
@Controller('alerts/push')
export class PushSubscriptionController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly transporte: WebPushTransport,
  ) {}

  /**
   * A chave publica VAPID e o estado do canal.
   *
   * `configured: false` e uma resposta legitima e importante: a tela precisa
   * dizer "o aviso fora da tela ainda nao esta ligado neste servidor" em vez de
   * oferecer um botao que nao faz nada.
   */
  @Get('public-key')
  @RequirePermissions('alert.view')
  publicKey() {
    return {
      configured: this.transporte.configurado,
      publicKey: this.transporte.chavePublicaParaOCliente,
    };
  }

  @Post('subscribe')
  @RequirePermissions('alert.view')
  async subscribe(
    @CurrentUser() user: JwtPayload,
    @Body() dto: InscreverAparelhoDto,
  ) {
    if (!user.branchId) {
      return { subscribed: false, reason: 'SEM_FILIAL_ATIVA' };
    }
    try {
      parsePublicHttpsUrl(dto.endpoint);
    } catch {
      throw new BadRequestException('A inscricao exige uma URL HTTPS publica.');
    }

    // `upsert` pelo endpoint, e nao `create`: o navegador devolve o MESMO
    // endpoint quando o aparelho ja estava inscrito. Criar de novo faria a
    // pessoa receber o alerta em duplicata, e reinscrever e o caminho normal
    // depois de trocar de senha, limpar o site ou reinstalar a PWA.
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: dto.endpoint },
      create: {
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId: user.sub,
        endpoint: dto.endpoint,
        p256dh: dto.p256dh,
        auth: dto.auth,
        deviceLabel: dto.deviceLabel ?? null,
      },
      update: {
        // O dono da inscricao e reescrito de propósito: aparelho compartilhado
        // (o tablet do balcao) troca de usuario, e o alerta tem de seguir quem
        // esta logado agora — nao quem inscreveu o aparelho meses atras.
        tenantId: user.tenantId,
        branchId: user.branchId,
        userId: user.sub,
        p256dh: dto.p256dh,
        auth: dto.auth,
        deviceLabel: dto.deviceLabel ?? null,
        failureCount: 0,
        lastFailureAt: null,
      },
    });
    return { subscribed: true };
  }

  @Post('unsubscribe')
  @HttpCode(200)
  @RequirePermissions('alert.view')
  async unsubscribe(
    @CurrentUser() user: JwtPayload,
    @Body() dto: DescadastrarAparelhoDto,
  ) {
    // O `deleteMany` escopado pelo usuario e o que impede alguem de descadastrar
    // o aparelho de outra pessoa conhecendo o endpoint dela.
    const removidas = await this.prisma.pushSubscription.deleteMany({
      where: {
        endpoint: dto.endpoint,
        tenantId: user.tenantId,
        userId: user.sub,
      },
    });
    return { unsubscribed: removidas.count > 0 };
  }

  /** Os aparelhos DESTE usuario, para a tela poder mostrar e descadastrar. */
  @Get('devices')
  @RequirePermissions('alert.view')
  async devices(@CurrentUser() user: JwtPayload) {
    const aparelhos = await this.prisma.pushSubscription.findMany({
      where: { tenantId: user.tenantId, userId: user.sub },
      select: {
        endpoint: true,
        deviceLabel: true,
        lastSuccessAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    return { devices: aparelhos };
  }
}
