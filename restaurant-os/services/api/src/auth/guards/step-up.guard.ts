import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AuthenticatedRequest } from '../auth.types';
import { MfaService } from '../mfa.service';

/**
 * Exige segundo fator RECENTE para ações sensíveis (mexer em gente, em dinheiro
 * e em configuração de segurança).
 *
 * A DISTINÇÃO ENTRE OS DOIS 403 NÃO É COSMÉTICA — ela é a diferença entre um
 * caminho e um beco. Quem tem segundo fator e não o confirmou há pouco precisa
 * apenas confirmar. Quem NUNCA cadastrou segundo fator não tem o que confirmar:
 * `amr` nunca conterá `mfa`, então toda ação de usuário devolvia 403 para
 * sempre, com uma mensagem mandando confirmar algo que não existia. Na prática
 * o dono da conta ficava trancado do lado de fora do próprio painel de
 * usuários — exatamente o oposto do controle que ele deveria ter.
 *
 * A leitura do banco só acontece no caminho de FALHA, e só para escolher qual
 * das duas verdades contar. O caminho feliz continua sendo puro JWT.
 */
@Injectable()
export class StepUpGuard implements CanActivate {
  constructor(
    private readonly configService: ConfigService,
    private readonly mfa: MfaService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const payload = request.user;
    if (!payload?.sub || !request.authUser) {
      throw new UnauthorizedException('Usuário não autenticado.');
    }

    const verifiedAt = payload.mfaVerifiedAt;
    const amr = payload.amr;
    const now = Math.floor(Date.now() / 1000);
    const ttl = this.configService.get<number>('MFA_STEP_UP_TTL_SECONDS', 300);
    const validTimestamp =
      typeof verifiedAt === 'number' &&
      Number.isInteger(verifiedAt) &&
      verifiedAt <= now + 30 &&
      verifiedAt > now - ttl;
    const usedMfa = Array.isArray(amr) && amr.includes('mfa');

    if (!validTimestamp || !usedMfa) {
      // Quem nunca cadastrou não tem o que confirmar. Mandá-lo confirmar é o
      // beco; mandá-lo cadastrar é a saída.
      const temSegundoFator = await this.mfa.isEnabled(payload.sub);
      if (!temSegundoFator) {
        throw new ForbiddenException({
          statusCode: 403,
          code: 'MFA_ENROLLMENT_REQUIRED',
          message:
            'Esta ação exige segundo fator, e você ainda não configurou o seu. ' +
            'Ative em Configurações › Segurança da conta e repita a ação.',
        });
      }
      throw new ForbiddenException({
        statusCode: 403,
        code: 'MFA_STEP_UP_REQUIRED',
        message: 'Confirme o segundo fator para realizar esta ação.',
      });
    }

    return true;
  }
}
