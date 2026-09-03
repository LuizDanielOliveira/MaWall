import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsString, MaxLength, MinLength, Matches } from 'class-validator';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireIdempotency } from '../domain-events/require-idempotency.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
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
  constructor(
    private readonly terminals: PaymentTerminalsService,
    private readonly config: ConfigService,
  ) {}

  /**
   * A PAREDE DE RELEASE NESTA SUPERFICIE, e por que ela faltava sem parecer que
   * faltava.
   *
   * `TERMINAL_PAYMENTS` esta atras de BLK-TEF-001 e em producao resolve `false`
   * mesmo configurada `true`. A rota que COBRA ja respeitava isso. Estas aqui
   * nao respeitavam nenhuma — e sao piores, porque tocam o aparelho.
   *
   * `pair` e `activate` chamam `enableRemoteOrders`, que e um PATCH no
   * dispositivo: ele troca o modo de operacao de uma maquininha FISICA para
   * "recebe ordem pela rede". Com a capacidade desligada, o efeito e uma
   * maquininha que parou de funcionar do jeito normal para o lojista e que o
   * nosso sistema tambem nao pode usar. O desfazer remoto e o `unpair`, que
   * devolve o aparelho ao modo autonomo (`disableRemoteOrders`) antes de
   * apagar a linha — e por isso ele fica FORA desta parede, logo abaixo.
   *
   * A regra que isto viola ja estava escrita, sobre o INT-01: "mesmo com
   * credencial e sync configurados, producao deve continuar sem efeito
   * externo". Bloqueio que deixa escapar efeito externo nao e bloqueio.
   *
   * 404 E NAO 403, pelo mesmo motivo do webhook do PagBank: superficie que a
   * instalacao nao tem nao anuncia que existe. E o que fica DE FORA desta
   * parede e tao deliberado quanto o que fica dentro — `panel` e `unpair`
   * continuam abertos, porque quem pareou um aparelho ANTES da parede subir
   * precisa conseguir ver e desfazer. Uma parede que tranca a porta de saida
   * junto e como se cria um estado do qual ninguem sai.
   */
  private exigirTrilhoLigado(): void {
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    if (!release.TERMINAL_PAYMENTS) throw new NotFoundException();
  }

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
    this.exigirTrilhoLigado();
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
    this.exigirTrilhoLigado();
    return this.terminals.pair(user, body);
  }

  @RequirePermissions('settings.manage')
  @RequireIdempotency({ scope: 'payment.terminal.activate', execution: 'http' })
  @Post(':publicId/activate')
  activate(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ) {
    this.exigirTrilhoLigado();
    return this.terminals.activate(user, publicId);
  }

  @RequirePermissions('settings.manage')
  @RequireIdempotency({ scope: 'payment.terminal.unpair', execution: 'http' })
  @Delete(':publicId')
  unpair(@CurrentUser() user: JwtPayload, @Param('publicId') publicId: string) {
    return this.terminals.unpair(user, publicId);
  }
}
