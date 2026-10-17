import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermissions } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { RequireTransactionalMutations } from '../domain-events/require-transactional-mutations.decorator';
import { SkipHttpIdempotency } from '../domain-events/skip-http-idempotency.decorator';
import { FiscalNumberVoidDto } from './dto/fiscal-number-void.dto';
import { FiscalNumberVoidsService } from './fiscal-number-voids.service';

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequireTransactionalMutations('fiscal-number-voids')
@Controller('fiscal/number-voids')
export class FiscalNumberVoidsController {
  constructor(private readonly service: FiscalNumberVoidsService) {}

  @Get()
  @RequirePermissions('settings.view')
  @Header('Cache-Control', 'no-store')
  list(@CurrentUser() user: JwtPayload) {
    return this.service.list(user);
  }

  @Post()
  @RequirePermissions('settings.manage')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @SkipHttpIdempotency({
    reason: 'PROVIDER_CONVERGENCE',
    justification:
      'Faixa unica duravel por tenant, filial, CNPJ, ambiente, ano e serie. Lock de perfil serializa sobreposicao, lease unico envia uma vez; resultado incerto exige consulta, nunca novo POST.',
  })
  request(@CurrentUser() user: JwtPayload, @Body() body: FiscalNumberVoidDto) {
    return this.service.request(user, body);
  }

  @Post(':id/reconcile')
  @RequirePermissions('settings.manage')
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @SkipHttpIdempotency({
    reason: 'PROVIDER_CONVERGENCE',
    justification:
      'Reconsulta por faixa duravel desta filial com lease atomico; nao reenvia inutilizacao. XML e ano sao conferidos antes de convergir para autorizada, sem replay de resposta HTTP antiga.',
  })
  reconcile(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.reconcile(user, id);
  }

  @Post(':id/retry')
  @RequirePermissions('settings.manage')
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @SkipHttpIdempotency({
    reason: 'PROVIDER_CONVERGENCE',
    justification:
      'Reenvio explicito somente apos recusa definitiva, mesma faixa duravel e mesmo ano; lease atomico com estado REJECTED impede concorrencia. UNKNOWN nunca reenvia. Perfil, teto e numeros usados sao revalidados.',
  })
  retry(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.service.retry(user, id);
  }

  @Get(':id/xml')
  @RequirePermissions('settings.view')
  @Header('Cache-Control', 'no-store')
  async xml(
    @CurrentUser() user: JwtPayload,
    @Param('id', ParseUUIDPipe) id: string,
    @Res() res: Response,
  ) {
    const file = await this.service.xml(user, id);
    res
      .type('application/xml')
      .setHeader(
        'Content-Disposition',
        `attachment; filename="${file.filename}"`,
      );
    res.send(file.content);
  }
}
