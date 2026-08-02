import { Injectable } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';

export type TenantContext = {
  /** Tenant autenticado da requisição; null até o JwtAuthGuard vincular. */
  tenantId: string | null;
  /** Cross-tenant legítimo (super-admin de plataforma, auditado nas rotas). */
  bypass: boolean;
  /**
   * Violações de isolamento observadas NESTA requisição.
   *
   * O `tenant-guard.extension.ts` também conta, mas num `Map` de nível de
   * módulo — de processo inteiro, sem escopo. Aquele contador serve para
   * alimentar métrica; não serve para decidir nada sobre uma requisição:
   * sob concorrência ele soma a violação de outra requisição e perde a sua, e
   * o teto de séries silencia rótulos novos. Aqui a contagem vive no
   * `AsyncLocalStorage`, então pertence a quem a causou.
   */
  isolationViolations: number;
  /**
   * Bloqueia violação de isolamento NESTA requisição, mesmo com o guard global
   * em modo `log`.
   *
   * `TENANT_GUARD_MODE` é `log` em produção por causa da dívida de consultas
   * sem escopo acumulada nas rotas autenticadas — ligar `enforce` global às
   * cegas lançaria exceção em qualquer uma delas. Código novo não tem essa
   * dívida e não deveria herdar a tolerância dela.
   *
   * Isto é um flag de CONTEXTO e não um segundo `PrismaClient` de propósito:
   * um client dedicado traria um segundo pool de conexões (o principal tem 10),
   * duplicaria `statement_timeout` e `search_path`, e não valeria dentro de uma
   * `$transaction` aberta pelo client principal.
   */
  strictIsolation: boolean;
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
    return storage.run(
      {
        tenantId: null,
        bypass: false,
        isolationViolations: 0,
        strictIsolation: false,
      },
      callback,
    );
  }

  /** Executa um bloco já com tenant fixo (jobs, testes). */
  runWithTenant<T>(tenantId: string, callback: () => T): T {
    return storage.run(
      {
        tenantId,
        bypass: false,
        isolationViolations: 0,
        strictIsolation: false,
      },
      callback,
    );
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

  /**
   * Exige isolamento estrito nesta requisição: violação passa a LANÇAR mesmo
   * com o guard global em `log`. Usado pela superfície pública anônima, onde o
   * tenant vem de entrada do visitante.
   *
   * Só aperta, nunca afrouxa — não existe caminho para desligar.
   */
  enforceStrictIsolation() {
    const store = storage.getStore();
    if (store) store.strictIsolation = true;
  }

  /**
   * Registra uma violação na requisição corrente. Chamado pelo guard do Prisma
   * em QUALQUER modo — inclusive `log`, porque contar não é bloquear.
   */
  recordIsolationViolation() {
    const store = storage.getStore();
    if (store) store.isolationViolations += 1;
  }

  /** Violações desta requisição. Zero quando não há contexto aberto. */
  isolationViolations() {
    return storage.getStore()?.isolationViolations ?? 0;
  }

  current(): TenantContext | undefined {
    return storage.getStore();
  }
}
