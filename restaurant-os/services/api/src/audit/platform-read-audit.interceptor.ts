import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Observable } from 'rxjs';
import { mergeMap } from 'rxjs/operators';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { httpRouteTemplate } from '../auth/route-template';
import {
  PLATFORM_PERSONAL_DATA_READ_KEY,
  type PlatformPersonalDataReadDeclaration,
} from './platform-personal-data-read.decorator';
import { PlatformReadAuditService } from './platform-read-audit.service';

/**
 * O PONTO UNICO POR ONDE PASSA TODA LEITURA DE DADO PESSOAL DE UM CLIENTE.
 *
 * POR QUE UM INTERCEPTOR GLOBAL, e nao uma chamada dentro de cada service. A
 * segunda opcao existiu por meio minuto e foi descartada pelo motivo escrito em
 * `audit-personal-data-redaction.ts`: pedir a cada chamador que se lembre e
 * pedir que ninguem esqueca, para sempre — e ali um chamador ja esqueceu, com
 * dado pessoal de cliente vazando para cinco anos de trilha sem purga.
 * Registrado como `APP_INTERCEPTOR`, nenhum controller precisa se inscrever, e
 * portanto nenhum controller pode deixar de se inscrever.
 *
 * O QUE ELE FAZ EM 99% DAS REQUISICOES: nada. Sem o metadado de
 * `@PlatformPersonalDataRead` ele devolve `next.handle()` sem tocar no fluxo —
 * as ~360 leituras cross-tenant por hora do console ocioso passam direto.
 *
 * DEPOIS DO HANDLER, ANTES DA RESPOSTA. O `mergeMap` recebe o payload ja
 * resolvido e so o repassa apos o registro. Duas consequencias, as duas
 * queridas: um 404 nunca vira registro de acesso (o handler lancou, nada foi
 * lido), e uma falha do registro impede a resposta de sair — o dado pessoal nao
 * atravessa o fio sem rastro.
 */
@Injectable()
export class PlatformReadAuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly register: PlatformReadAuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();

    const declaration =
      this.reflector.getAllAndOverride<PlatformPersonalDataReadDeclaration>(
        PLATFORM_PERSONAL_DATA_READ_KEY,
        [context.getHandler(), context.getClass()],
      );
    if (!declaration) return next.handle();

    const route = httpRouteTemplate(context);
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    return next.handle().pipe(
      mergeMap(async (payload: unknown) => {
        /*
         * NENHUM DOS DOIS "SE" ABAIXO PODE SER UM `return payload` SILENCIOSO.
         *
         * Ator irresolvivel ou id do cliente ausente na resposta significam que
         * a rota mudou de forma sem que a declaracao mudasse junto — renomear
         * um campo do `select`, por exemplo. Deixar passar transformaria um
         * refactor inocente em desligamento do registro, sem teste vermelho e
         * sem linha de log: exatamente o defeito que esta frente veio fechar.
         * Falhar e barulhento, e barulho aqui e barato: uma rota de plataforma
         * quebrada aparece no primeiro clique do dono.
         */
        const actor = request.authUser;
        if (!actor?.id) {
          throw new Error(
            `PLATFORM_READ_AUDIT_ACTOR_UNRESOLVED route=${route}`,
          );
        }

        const subjectTenantId = readPath(
          payload,
          declaration.subjectTenantPath,
        );
        if (typeof subjectTenantId !== 'string' || !subjectTenantId.trim()) {
          throw new Error(
            `PLATFORM_READ_AUDIT_SUBJECT_UNRESOLVED route=${route} path=${declaration.subjectTenantPath}`,
          );
        }

        await this.register.record({
          actorUserId: actor.id,
          actorTenantId: actor.tenantId ?? null,
          subjectTenantId: subjectTenantId.trim(),
          route,
          purpose: declaration.purpose,
          records: declaration.records,
        });

        return payload;
      }),
    );
  }
}

/** Caminho com pontos dentro do payload; `undefined` em qualquer desvio. */
function readPath(payload: unknown, path: string): unknown {
  let current: unknown = payload;
  for (const segment of path.split('.')) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}
