import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import type { JwtPayload } from '../auth/auth.types';
import { StorefrontAdminService } from '../public-store/storefront-admin.service';
import { StorefrontBrandsService } from '../public-store/storefront-brands.service';
import { StorefrontStoresService } from '../public-store/storefront-stores.service';

/**
 * A PORTA DO APP DO DONO PARA AS PAUSAS DA LOJA ONLINE.
 *
 * As tres escritas ja existem e continuam sendo as unicas: a pausa da marca
 * (`StorefrontBrandsService.pauseBrand`), a da loja sem marca
 * (`StorefrontStoresService.pauseAll` com `target: 'main'`) e a de todas as
 * lojas online juntas (`StorefrontAdminService.pausePublicStore`). O app do
 * dono SEMPRE as chama com `partner: false`: o parceiro e operado canal a
 * canal pelo `ChannelMerchantService`, e so nos canais que o dono escolheu
 * (D1 do diagnostico).
 *
 * POR QUE `ModuleRef` E NAO INJECAO. O `PublicStoreModule` nao exporta esses
 * servicos, e o modulo e de outra area (Fatia 0). Montar copias aqui exigiria
 * repetir a arvore de dependencias deles (resolvedor de loja, cota, funil).
 * `ModuleRef.get(..., { strict: false })` devolve a MESMA instancia que o
 * `PublicStoreModule` montou, uma vez, na primeira chamada. Quando o modulo
 * exportar os tres, esta classe vira injecao direta sem mudar quem a usa.
 */
@Injectable()
export class OwnerPublicStorePort {
  private resolved: {
    stores: StorefrontStoresService;
    brands: StorefrontBrandsService;
    admin: StorefrontAdminService;
  } | null = null;

  constructor(private readonly moduleRef: ModuleRef) {}

  private services() {
    if (!this.resolved) {
      this.resolved = {
        stores: this.moduleRef.get(StorefrontStoresService, { strict: false }),
        brands: this.moduleRef.get(StorefrontBrandsService, { strict: false }),
        admin: this.moduleRef.get(StorefrontAdminService, { strict: false }),
      };
    }
    return this.resolved;
  }

  /** Loja online de UMA marca; `minutes: 0` reabre. Nunca o parceiro. */
  async pauseBrandOnline(user: JwtPayload, brandId: string, minutes: number) {
    const outcome = await this.services().brands.pauseBrand(user, brandId, {
      minutes,
      partner: false,
      publicStore: true,
    });
    return { pausedUntil: outcome.pausedUntil };
  }

  /** Loja online da loja sem marca; `minutes: 0` reabre. Nunca o parceiro. */
  async pauseMainOnline(user: JwtPayload, minutes: number) {
    const outcome = await this.services().stores.pauseAll(user, {
      minutes,
      target: 'main',
      publicStore: true,
      partner: false,
    });
    return { pausedUntil: outcome.stores[0]?.pausedUntil ?? null };
  }

  /** A pausa de TODAS as lojas online juntas; aqui so o reabrir (`0`). */
  async reopenAllOnline(user: JwtPayload) {
    await this.services().admin.pausePublicStore(user, 0);
  }
}
