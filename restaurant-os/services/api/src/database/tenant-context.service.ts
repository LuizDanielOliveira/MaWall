import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';

export type TenantContext = {
  /** Tenant autenticado da requisição; null até o JwtAuthGuard vincular. */
  tenantId: string | null;
  /** Cross-tenant legítimo (super-admin de plataforma, auditado nas rotas). */
  bypass: boolean;
};

/**
 * Storage em nível de módulo DE PROPÓSITO: o guard de runtime do Prisma só
 * funciona se o middleware HTTP, o JwtAuthGuard e o PrismaService enxergarem
 * o MESMO AsyncLocalStorage — mesmo quando specs/worker constroem instâncias
 * manualmente fora do container de DI.
 */
const storage = new AsyncLocalStorage<TenantContext>();

@Injectable()
export class TenantContextService {
  /** Abre um contexto vazio para a requisição (middleware, antes dos guards). */
  open<T>(callback: () => T): T {
    return storage.run({ tenantId: null, bypass: false }, callback);
  }

  /** Executa um bloco já com tenant fixo (jobs, testes). */
  runWithTenant<T>(tenantId: string, callback: () => T): T {
    return storage.run({ tenantId, bypass: false }, callback);
  }

  /** Vincula o tenant autenticado ao contexto aberto (JwtAuthGuard). */
  bindTenant(tenantId: string) {
    const store = storage.getStore();
    if (store) store.tenantId = tenantId;
  }

  /** Marca a requisição como cross-tenant legítima (SuperAdminGuard). */
  elevateToPlatform() {
    const store = storage.getStore();
    if (store) store.bypass = true;
  }

  current(): TenantContext | undefined {
    return storage.getStore();
  }
}
