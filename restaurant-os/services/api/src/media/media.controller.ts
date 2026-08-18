import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import {
  ConfirmMediaUploadDto,
  CreateMediaUploadDto,
} from './dto/media-upload.dto';
import { MediaService } from './media.service';

/**
 * Envio de imagem da loja — logo, capa e foto de produto.
 *
 * `branch.manage` pelo mesmo motivo de `storefront-admin`: trocar a logo e a
 * capa e gerir a identidade PUBLICA da filial, nao ajustar uma preferencia. A
 * permissao ja existe com esse nivel de privilegio em todos os tenants, entao
 * nenhuma semente nova foi precisa.
 *
 * NENHUMA rota daqui e publica: as duas herdam `JwtAuthGuard` + `PermissionGuard`
 * e por isso nao entram em `EXPECTED_PUBLIC_ROUTES`.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('media')
@Controller('v1/media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  /**
   * Passo 1: a API assina, o navegador sobe.
   *
   * Teto apertado porque cada chamada mina uma credencial temporaria de
   * escrita no bucket. Um laco pedindo mil URLs nao consegue subir nada (a
   * assinatura prende o tipo e cada chave e unica), mas geraria mil objetos
   * orfaos pagos — 30 por 10 minutos cobre a troca de um cardapio inteiro.
   */
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RequirePermissions('branch.manage')
  @Post('uploads')
  requestUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateMediaUploadDto,
  ) {
    return this.media.requestUpload(user, dto);
  }

  /**
   * Passo 2: so agora a imagem passa a existir para o sistema.
   *
   * Separado do passo 1 porque um PUT direto ao R2 nao volta por aqui: sem
   * este segundo tempo a API nunca saberia se o byte chegou, e a linha do
   * banco poderia apontar para um endereco vazio.
   */
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RequirePermissions('branch.manage')
  @Post('uploads/confirm')
  confirmUpload(
    @CurrentUser() user: JwtPayload,
    @Body() dto: ConfirmMediaUploadDto,
  ) {
    return this.media.confirmUpload(user, dto);
  }
}
