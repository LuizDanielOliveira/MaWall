import {
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../../auth/auth.types';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../../domain-events/require-transactional-mutations.decorator';
import { SkipHttpIdempotency } from '../../domain-events/skip-http-idempotency.decorator';
import { TableQrAdminService } from './table-qr-admin.service';

/**
 * QR das mesas para o pedido pelo link (Loja App v5, §2.6 / §3.3) — lado do
 * dono.
 *
 * DUAS PERMISSOES EM SERIE, e nao uma. `branch.manage` porque publicar a mesa
 * na internet e identidade publica da filial (a mesma permissao do resto da
 * aba "Loja publica"); `table.manage` porque o QR e um recurso DA MESA, e o
 * catalogo RBAC (`rbac-catalog.ts`) ja exige essa chave para mexer em mesa —
 * uma rota que emitisse QR so com `branch.manage` seria a primeira porta de
 * escrita em mesa fora dessa regra. A leitura pede `table.view`, como o
 * `GET /tables`.
 *
 * `Cache-Control: no-store` nas duas: a resposta do `POST` carrega o token em
 * claro (a unica vez em que ele existe fora do navegador — S-24), e a lista
 * carrega hashes que nao precisam ficar em cache nenhum.
 *
 * `@RequireTransactionalMutations` fica na classe para toda mutacao FUTURA
 * daqui nascer com recibo — mas a emissao do QR e a excecao `ONE_TIME_SECRET`
 * (ver o metodo). O recibo HTTP guardava a resposta INTEIRA em
 * `IdempotencyKey.response`, com `expiresAt` em 9999: o token em claro de toda
 * mesa, de todo tenant, vivo ate a proxima rotacao, legivel por quem le o
 * journal, uma replica ou um backup (revisao da onda 1c, M1 — medido na
 * integracao). A protecao contra o duplo clique passou a ser a TRAVA DA MESA
 * no servico: duas emissoes simultaneas se serializam e sobra um QR ativo.
 *
 * Nenhuma rota daqui e anonima: quem le o QR e o `GET /public/v1/s/:slug/table/:token`.
 * E nenhuma esta atras de `PUBLIC_TABLE`: o dono precisa imprimir os QRs ANTES
 * de ligar a modalidade (a configuracao exige um QR ativo para aceitar mesa).
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('storefront-tables')
@Controller('v1/storefront/tables')
export class TableQrAdminController {
  constructor(private readonly qr: TableQrAdminService) {}

  @RequirePermissions('branch.manage', 'table.view')
  @Header('Cache-Control', 'no-store')
  @Get('qr')
  list(@CurrentUser() user: JwtPayload) {
    return this.qr.list(user);
  }

  /**
   * Teto apertado: emitir QR e uma acao de configuracao rara (uma vez por mesa
   * e a cada folha perdida), e rajada aqui e script — ou um operador que nao
   * percebeu que cada clique invalida a folha anterior.
   */
  @Throttle({ default: { limit: 30, ttl: 600_000 } })
  @RequirePermissions('branch.manage', 'table.manage')
  /*
   * SEM RECIBO, como as outras rotas que revelam um segredo uma unica vez
   * (`webhook-endpoints`, `mfa/enrollment`, `partner-applications`): o recibo
   * comum persistiria o token em claro (S-24). Repetir a chamada ROTACIONA de
   * novo — que e o desfecho certo para uma folha que nao chegou a imprimir.
   */
  @SkipHttpIdempotency({
    reason: 'ONE_TIME_SECRET',
    justification:
      'A resposta revela o token do QR da mesa uma unica vez e nao pode ser persistida em recibo comum (S-24).',
  })
  @Header('Cache-Control', 'no-store')
  @Header('Pragma', 'no-cache')
  @Post(':tableId/qr')
  issue(
    @CurrentUser() user: JwtPayload,
    @Param('tableId', new ParseUUIDPipe()) tableId: string,
  ) {
    return this.qr.issue(user, tableId);
  }
}
