import {
  CallHandler,
  ExecutionContext,
  Injectable,
  HttpException,
  NestInterceptor,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import { tap } from 'rxjs/operators';
import type { JwtPayload } from '../auth/auth.types';
import { RealtimeService } from './realtime.service';

/**
 * Emite UMA batida por requisição autenticada para a sala `platform` (super-admin),
 * alimentando o console "rede neural" — o super-admin vê os dados passando a cada
 * coisa que cada cliente (tenant) faz, em tempo real.
 *
 * Observação: é só telemetria leve (tenant/rota/status/latência). Não bloqueia
 * nem altera nenhuma resposta; ignora silenciosamente se o realtime não estiver
 * disponível. Pula as próprias rotas do super-admin (/platform) e o ruído de auth.
 */
@Injectable()
export class PlatformActivityInterceptor implements NestInterceptor {
  constructor(private readonly realtime: RealtimeService) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }

    const req = context.switchToHttp().getRequest<{
      method?: string;
      originalUrl?: string;
      url?: string;
      user?: JwtPayload;
    }>();
    const startedAt = Date.now();

    return next.handle().pipe(
      tap({
        next: () => this.emit(context, req, startedAt),
        error: (error: unknown) =>
          this.emit(context, req, startedAt, { error }),
      }),
    );
  }

  private emit(
    context: ExecutionContext,
    req: {
      method?: string;
      originalUrl?: string;
      url?: string;
      user?: JwtPayload;
    },
    startedAt: number,
    failure?: { error: unknown },
  ) {
    try {
      const user = req.user;
      if (!user?.tenantId) return; // só requisições autenticadas com tenant

      const rawPath = (req.originalUrl ?? req.url ?? '').split('?')[0];
      const path = rawPath.replace(/^\/api/, '') || '/';

      // Não reemitir o ruído do próprio super-admin / renovação de sessão.
      if (path.startsWith('/platform') || path.startsWith('/auth/refresh')) {
        return;
      }

      const res = context.switchToHttp().getResponse<{ statusCode?: number }>();

      this.realtime.emitToPlatform('platform.activity', {
        tenantId: user.tenantId,
        branchId: user.branchId ?? null,
        userId: user.sub,
        email: user.email,
        method: (req.method ?? 'GET').toUpperCase(),
        path,
        status: failure
          ? failure.error instanceof HttpException
            ? failure.error.getStatus()
            : 500
          : (res?.statusCode ?? 200),
        durationMs: Date.now() - startedAt,
        ts: new Date().toISOString(),
      });
    } catch {
      // telemetria nunca pode derrubar a requisição
    }
  }
}
