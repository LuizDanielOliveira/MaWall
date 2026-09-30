import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import type { CourierRunContext } from '../delivery/courier-link.guard';

/**
 * O CONSENTIMENTO DO ENTREGADOR para aparecer ao cliente (Loja App v5, D14).
 *
 * Duas colunas em `Courier` (`shareWithCustomersConsentVersion/At`), escritas
 * SO por aqui, SO pelo portal do proprio entregador (o token da corrida e a
 * credencial dele — `CourierLinkGuard`). O dono nao tem botao para isto de
 * proposito: o consentimento e do TRABALHADOR, e um flag que o patrao liga
 * nao e consentimento (S-04 (3)).
 *
 * O que ele libera do outro lado: `courier {firstName, vehicle}`,
 * `courierPosition` e `mapImageUrl` no `GET /t/:token` do cliente — e SO
 * quando a filial tambem ligou `publicTrackingShowsCourier`. Sem as duas
 * vontades, nada do entregador atravessa.
 *
 * `updateMany` com `tenantId + branchId + id` no `where`: o entregador de
 * outra filial nunca e alcancado por um token que nao e dele.
 */

export type CourierShareConsentView = {
  accepted: boolean;
  consentVersion: string | null;
  /** ISO. */
  consentAt: string | null;
};

@Injectable()
export class CourierShareConsentService {
  constructor(private readonly prisma: PrismaService) {}

  async read(run: CourierRunContext): Promise<CourierShareConsentView> {
    const courier = await this.prisma.courier.findFirst({
      where: {
        tenantId: run.tenantId,
        branchId: run.branchId,
        id: run.courierId,
      },
      select: {
        shareWithCustomersConsentVersion: true,
        shareWithCustomersConsentAt: true,
      },
    });
    if (!courier) throw new NotFoundException();
    return view(courier);
  }

  async record(
    run: CourierRunContext,
    input: { accepted: boolean; consentVersion: string },
    now: Date = new Date(),
  ): Promise<CourierShareConsentView> {
    const updated = await this.prisma.courier.updateMany({
      where: {
        tenantId: run.tenantId,
        branchId: run.branchId,
        id: run.courierId,
      },
      // Retirar limpa as DUAS colunas: `null`/`null` e o unico estado que a
      // tela do cliente le como "nao consentiu" — versao sem data, ou data
      // sem versao, seria meio consentimento.
      data: input.accepted
        ? {
            shareWithCustomersConsentVersion: input.consentVersion,
            shareWithCustomersConsentAt: now,
          }
        : {
            shareWithCustomersConsentVersion: null,
            shareWithCustomersConsentAt: null,
          },
    });
    if (updated.count !== 1) throw new NotFoundException();
    return this.read(run);
  }
}

function view(courier: {
  shareWithCustomersConsentVersion: string | null;
  shareWithCustomersConsentAt: Date | null;
}): CourierShareConsentView {
  const accepted = Boolean(
    courier.shareWithCustomersConsentVersion &&
    courier.shareWithCustomersConsentAt,
  );
  return {
    accepted,
    consentVersion: accepted ? courier.shareWithCustomersConsentVersion : null,
    consentAt: accepted
      ? (courier.shareWithCustomersConsentAt?.toISOString() ?? null)
      : null,
  };
}
