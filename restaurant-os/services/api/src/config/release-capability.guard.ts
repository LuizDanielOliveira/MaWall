import {
  CanActivate,
  ExecutionContext,
  Injectable,
  NotFoundException,
  SetMetadata,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import {
  type AiMode,
  resolveReleaseCapabilitiesFrom,
} from './release-capabilities';

export const REQUIRED_RELEASE_CAPABILITY = 'mawall:required-release-capability';

/**
 * O texto do 404 da capacidade desligada.
 *
 * Exportado para quem precisa RECONHECE-LO sem repetir a string: a fronteira
 * anonima do portal do entregador troca este corpo pelo dela, para que
 * "portal desligado" e "token ruim" sejam indistinguiveis de fora. O guard
 * continua respondendo isto para o resto do sistema.
 */
export const RELEASE_CAPABILITY_NOT_FOUND_MESSAGE = 'Recurso indisponivel';

export type RoutedReleaseCapability =
  | 'AI_MODE'
  | 'DELIVERY_ENABLED'
  | 'INTEGRATION_WRITES_ENABLED'
  | 'IFOOD_ORDERS_ENABLED'
  | 'IFOOD_MANAGEMENT_ENABLED'
  /** Configuration/authority shared by Orders and the three management modules. */
  | 'IFOOD_CONNECTION_MANAGEMENT'
  /** O portal do entregador por link e a emissao do link no painel. */
  | 'COURIER_LINK'
  /** Loja App v5: as rotas de conta do cliente (`/public/v1/.../auth/*`, `me`). */
  | 'PUBLIC_CUSTOMER_LOGIN'
  | 'PUBLIC_CUSTOMER_PASSWORD_LOGIN'
  | 'PUBLIC_CUSTOMER_ACCOUNT'
  /** Loja App v5: a leitura do QR da mesa e o pedido `TABLE`. */
  | 'PUBLIC_TABLE';

export type ReleaseCapabilityRequirement = {
  capability: RoutedReleaseCapability;
  aiModes?: readonly AiMode[];
};

/**
 * Declara que uma classe/rota inteira desaparece quando a capacidade efetiva
 * do release estiver desligada. Para IA, a lista explicita impede que o modo
 * `shadow` exponha UI ou endpoints interativos por acidente.
 */
export const RequireReleaseCapability = (
  capability: RoutedReleaseCapability,
  aiModes?: readonly AiMode[],
) =>
  SetMetadata(REQUIRED_RELEASE_CAPABILITY, {
    capability,
    aiModes,
  } satisfies ReleaseCapabilityRequirement);

@Injectable()
export class ReleaseCapabilityGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const requirement =
      this.reflector.getAllAndOverride<ReleaseCapabilityRequirement>(
        REQUIRED_RELEASE_CAPABILITY,
        [context.getHandler(), context.getClass()],
      );
    if (!requirement) {
      // Um guard registrado sem declarar qual parede protege e erro de
      // programacao. Falhar fechado evita que uma refatoracao remova apenas o
      // decorator e transforme a rota em disponivel.
      throw new NotFoundException(RELEASE_CAPABILITY_NOT_FOUND_MESSAGE);
    }

    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    const enabled =
      requirement.capability === 'AI_MODE'
        ? (requirement.aiModes ?? []).includes(release.AI_MODE)
        : requirement.capability === 'IFOOD_ORDERS_ENABLED'
          ? release.IFOOD_ORDERS_ENABLED || release.INTEGRATION_WRITES_ENABLED
          : requirement.capability === 'IFOOD_CONNECTION_MANAGEMENT'
            ? release.IFOOD_ORDERS_ENABLED ||
              release.IFOOD_MANAGEMENT_ENABLED ||
              release.INTEGRATION_WRITES_ENABLED
            : requirement.capability === 'IFOOD_MANAGEMENT_ENABLED'
              ? release.IFOOD_MANAGEMENT_ENABLED ||
                release.INTEGRATION_WRITES_ENABLED
              : requirement.capability === 'PUBLIC_CUSTOMER_ACCOUNT'
                ? release.PUBLIC_CUSTOMER_LOGIN ||
                  release.PUBLIC_CUSTOMER_PASSWORD_LOGIN
                : release[requirement.capability];

    if (!enabled) {
      // 404, e nao 403/503: a resposta nao revela se o recurso existe e esta
      // apenas desligado neste candidato.
      throw new NotFoundException(RELEASE_CAPABILITY_NOT_FOUND_MESSAGE);
    }
    return true;
  }
}
