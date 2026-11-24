import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module';
import { PrismaService } from '../database/prisma.service';
import { ChannelMerchantService } from '../integrations/channel-merchant.service';
import { StorefrontAdminService } from '../public-store/storefront-admin.service';
import { StorefrontBrandsService } from '../public-store/storefront-brands.service';
import { StorefrontStoresService } from '../public-store/storefront-stores.service';
import { OwnerPublicStorePort } from './owner-public-store.port';
import { OwnerStoresReader } from './owner-stores.reader';
import { OwnerWriteService } from './owner-write.service';

/**
 * O MODULO DO DONO MONTA NO APP DE VERDADE, com as dependencias que importam.
 *
 * `compile()` prova que os tokens resolvem. O resto prova o que um `@Optional()`
 * ou o `ModuleRef` esconderiam: o parceiro injetado de fato (sem ele toda loja
 * vira "nao respondeu" e nenhuma pausa sai) e a porta da loja online achando
 * as MESMAS instancias que o `PublicStoreModule` montou, sem exportacao.
 */
const prismaFalso = {
  $connect: () => Promise.resolve(undefined),
  $disconnect: () => Promise.resolve(undefined),
  onModuleInit: () => Promise.resolve(undefined),
  onModuleDestroy: () => Promise.resolve(undefined),
  $on: () => undefined,
  $transaction: () => Promise.resolve(undefined),
  $queryRaw: () => Promise.resolve([]),
  $executeRaw: () => Promise.resolve(0),
};

describe('modulo do app do dono no grafo do AppModule', () => {
  it('injeta o parceiro e acha as pausas da loja online', async () => {
    const app = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prismaFalso)
      .compile();
    const merchant = app.get(ChannelMerchantService, { strict: false });

    const writes = app.get(OwnerWriteService, { strict: false });
    expect((writes as unknown as { merchant: unknown }).merchant).toBe(
      merchant,
    );
    const reader = app.get(OwnerStoresReader, { strict: false });
    expect((reader as unknown as { merchant: unknown }).merchant).toBe(
      merchant,
    );

    const port = app.get(OwnerPublicStorePort, { strict: false });
    const resolved = (
      port as unknown as {
        services: () => Record<string, unknown>;
      }
    ).services();
    expect(resolved.stores).toBe(
      app.get(StorefrontStoresService, { strict: false }),
    );
    expect(resolved.brands).toBe(
      app.get(StorefrontBrandsService, { strict: false }),
    );
    expect(resolved.admin).toBe(
      app.get(StorefrontAdminService, { strict: false }),
    );
    expect(resolved.stores).toBeInstanceOf(StorefrontStoresService);
    await app.close();
  }, 60_000);
});
