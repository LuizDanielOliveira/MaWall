import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { IsString, MaxLength, MinLength, Matches } from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { PaymentTerminalsService } from './payment-terminals.service';

export class PairTerminalDto {
  /**
   * O numero de serie do aparelho, como o provedor o nomeia. Nao e segredo.
   *
   * A restricao de forma e defesa de recurso e nao validacao: quem sabe se o
   * aparelho existe e o provedor. O que ela impede e esta rota repassar bytes
   * arbitrarios para dentro de uma URL montada com a credencial do lojista.
   */
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{4,128}$/)
  deviceId!: string;

  /**
   * O apelido. Uma casa com tres maquininhas iguais so sabe qual e qual por
   * ele — "Salao", "Balcao", "Delivery".
   */
  @IsString()
  @MinLength(1)
  @MaxLength(40)
  label!: string;
}

/**
 * A MAQUININHA PAREADA COM A FILIAL.
 *
 * Superficie de CONFIGURACAO, e por isso `settings.*` e nao `bill.payment.*`:
 * escolher qual aparelho cobra por esta filial e uma decisao do dono, e nao um
 * ato de caixa. Quem cobra usa as rotas de `payments.controller.ts`, com a
 * chave de quem recebe dinheiro.
 */
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('payments/terminals')
export class PaymentTerminalsController {
  constructor(private readonly terminals: PaymentTerminalsService) {}

  @RequirePermissions('settings.view')
  @Get()
  panel(@CurrentUser() user: JwtPayload) {
    return this.terminals.panel(user);
  }

  /**
   * PERGUNTA AO PROVEDOR quais aparelhos existem — e nao muda nada.
   *
   * POST por causa do custo, e nao por causa do efeito: ele abre credencial e
   * fala com a rede. Um GET convidaria a ser chamado a cada render da tela, e a
   * resposta so muda no dia em que alguem compra uma maquininha.
   */
  @RequirePermissions('settings.manage')
  @SkipHttpIdempotency({
    reason: 'READ_ONLY_POST',
    justification:
      'Le a lista de aparelhos da conta do lojista; nao escreve linha nenhuma e nao move dinheiro.',
  })
  @Post('discover')
  discover(@CurrentUser() user: JwtPayload) {
    return this.terminals.discover(user);
  }

  /**
   * RECIBO OBRIGATORIO, e `http` porque o handler TOCA a rede (para ligar o
   * modo integrado) mas nao segura transacao enquanto isso — a escrita local
   * acontece depois, numa transacao curta e propria.
   *
   * O recibo importa pelo replay: parear e trocar a maquininha ATIVA da filial,
   * e sem ele uma retentativa de rede poderia reativar um aparelho que alguem
   * ja trocou nos segundos seguintes.
   */
  @RequirePermissions('settings.manage')
  @RequireIdempotency({ scope: 'payment.terminal.pair', execution: 'http' })
  @Post('pair')
  pair(@CurrentUser() user: JwtPayload, @Body() body: PairTerminalDto) {
    return this.terminals.pair(user, body);
  }

  @RequirePermissions('settings.manage')
  @RequireIdempotency({ scope: 'payment.terminal.activate', execution: 'http' })
  @Post(':publicId/activate')
  activate(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    return this.terminals.activate(user, publicId);
  }

  @RequirePermissions('settings.manage')
  @RequireIdempotency({ scope: 'payment.terminal.unpair', execution: 'http' })
  @Delete(':publicId')
  unpair(@CurrentUser() user: JwtPayload, @Param('publicId') publicId: string) {
    return this.terminals.unpair(user, publicId);
  }
}
