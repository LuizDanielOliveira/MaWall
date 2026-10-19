import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { PUBLIC_ROUTE_KEY } from '../auth/decorators/public-route.decorator';

/**
 * A chave de metadado que `@Throttle({ default: ... })` grava na rota
 * (`THROTTLER_LIMIT + name` em `@nestjs/throttler`, que nao a exporta pelo
 * indice do pacote).
 */
const ROUTE_THROTTLE_LIMIT_KEY = 'THROTTLER:LIMITdefault';

type TrackedRequest = {
  headers?: Record<string, string | string[] | undefined>;
  cookies?: Record<string, unknown>;
};

/**
 * O BALDE POR APARELHO das rotas da equipe (medido em 19/10/2026).
 *
 * O teto global (100/min por rota) contava so por IP. Num restaurante todas as
 * telas saem pelo MESMO IP (o NAT do Wi-Fi da casa), entao as telas dividiam
 * um balde so: com seis quiosques da cozinha consultando a cada 3 s — o ritmo
 * do KDS quando o tempo real cai —, 23% das consultas voltaram 429 depois de
 * 50 s e as telas pararam de atualizar exatamente quando o fallback era o que
 * as mantinha vivas. Com quatro telas, zero 429.
 *
 * Agora uma rota DA EQUIPE (sem `@Public`) chamada com um token de acesso de
 * assinatura valida conta por sessao: `staff:` + sha256 do token. Cada
 * aparelho logado tem o proprio token, entao tem o proprio balde; o refresh
 * troca o token e comeca um balde novo, nunca soma dois.
 *
 * O QUE CONTINUA POR IP, de proposito:
 *   - rota `@Public` (login, link publico, rastreio): o token da equipe nao
 *     vale ali, e aceitar o balde dele deixaria quem tem uma conta multiplicar
 *     o teto do link publico logando de novo;
 *   - rota com `@Throttle` proprio (MFA, troca de senha...): esses tetos sao
 *     apertados por desenho e foram escritos pensando em IP;
 *   - token ausente, expirado ou com assinatura invalida: um token forjado
 *     nunca compra balde novo.
 *
 * A assinatura e conferida aqui; status, tenant e permissoes continuam sendo
 * do `JwtAuthGuard`, que roda depois e recusa o que precisar recusar.
 */
export function staffSessionTracker(
  req: TrackedRequest,
  context: ExecutionContext | undefined,
  reflector: Pick<Reflector, 'getAllAndOverride'>,
  verifies: (token: string) => boolean,
): string | null {
  if (!context) return null;
  const targets = [context.getHandler(), context.getClass()];
  const publicReason = reflector.getAllAndOverride<unknown>(
    PUBLIC_ROUTE_KEY,
    targets,
  );
  if (typeof publicReason === 'string' && publicReason.length > 0) return null;
  if (reflector.getAllAndOverride<unknown>(ROUTE_THROTTLE_LIMIT_KEY, targets)) {
    return null;
  }

  const token = accessTokenOf(req);
  if (!token || !verifies(token)) return null;
  return `staff:${createHash('sha256').update(token).digest('hex')}`;
}

/** A mesma ordem do `JwtAuthGuard`: cookie httpOnly primeiro, depois Bearer. */
function accessTokenOf(req: TrackedRequest): string | null {
  const cookie = req.cookies?.access_token;
  if (typeof cookie === 'string' && cookie.length > 0) return cookie;
  const header = req.headers?.authorization;
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return null;
  const [type, token] = value.split(' ');
  return type === 'Bearer' && token ? token : null;
}
