import { CanActivate, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';

/**
 * ONB-SELF-001 — kill switch do funil publico de signup.
 *
 * DEFAULT-OFF: `SELF_SIGNUP_ENABLED` nasce `false` e, desligado, a rota
 * responde o MESMO 404 de rota inexistente — um 503 ou 403 diria ao mundo que
 * o recurso existe e esta desligado, e a superficie publica nao deve nem
 * confirmar isso. Em producao a camada de config e quem fecha a porta antes:
 * o superRefine de `env.schema.ts` recusa `SELF_SIGNUP_ENABLED=true` com
 * `NODE_ENV=production` (BLK-EMAIL-001/BLK-BILLING-001), entao la o boot nem
 * acontece com o funil ligado e este guard so conhece o estado `false`.
 *
 * Nao ha `bindTenant` aqui de proposito: o signup e PRE-tenant. Toda escrita
 * do fluxo em modelo tenant-scoped acontece dentro do provisionamento
 * assistido (`TenantsService.provision`), que ja carrega o proprio journal.
 */
@Injectable()
export class SelfSignupGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(): boolean {
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    if (!release.SELF_SERVICE_ONBOARDING) {
      throw new NotFoundException('Nao encontrado');
    }
    return true;
  }
}
