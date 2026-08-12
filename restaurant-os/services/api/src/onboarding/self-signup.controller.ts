import {
  Body,
  Controller,
  Header,
  HttpCode,
  Ip,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { SelfSignupRequestDto } from './dto/self-signup-request.dto';
import { SelfSignupGuard } from './self-signup.guard';
import { SelfSignupService } from './self-signup.service';

/**
 * ONB-SELF-001 — a UNICA rota do funil publico de signup, declarada em
 * `EXPECTED_PUBLIC_ROUTES` do contrato de inventario. DEFAULT-OFF: o
 * `SelfSignupGuard` responde 404 enquanto `SELF_SIGNUP_ENABLED` nao for true,
 * e o env.schema recusa liga-la em producao (o boot nem acontece), entao em
 * producao este endpoint e indistinguivel de rota inexistente.
 */
@PublicRoute(
  'Funil publico de signup self-service, DEFAULT-OFF: o SelfSignupGuard devolve ' +
    '404 enquanto SELF_SIGNUP_ENABLED nao for true e o env.schema recusa ligar em ' +
    'producao. O POST nao cria sessao nem credencial: registra a tentativa com ' +
    'isca contra robo, teto de 5 por 10 minutos por IP e uso unico por ' +
    'clientRequestId, e o handoff e o provisionamento assistido idempotente — a ' +
    'conta so vira utilizavel quando o titular consome o token de convite ' +
    'enviado ao proprio e-mail.',
)
@ApiExcludeController()
@UseGuards(SelfSignupGuard)
@Controller('public/v1')
export class SelfSignupController {
  constructor(private readonly signup: SelfSignupService) {}

  /**
   * Teto apertado: signup e a escrita publica mais cara do sistema (provisiona
   * tenant + trial + cargos). Cinco tentativas em dez minutos cobrem qualquer
   * pessoa real corrigindo o proprio formulario.
   */
  @Throttle({ default: { limit: 5, ttl: 600_000 } })
  @SkipHttpIdempotency({
    reason: 'CANONICAL_DEFAULT_OFF',
    capability: 'SELF_SIGNUP_ENABLED',
    justification:
      'SELF_SIGNUP_ENABLED permanece fail-closed e o servico deduplica o fluxo pelo clientRequestId do cliente.',
  })
  @Header('Cache-Control', 'no-store')
  @HttpCode(202)
  @Post('signup')
  create(@Body() dto: SelfSignupRequestDto, @Ip() ip: string) {
    return this.signup.signup(dto, ip);
  }
}
