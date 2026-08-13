import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { TenantContextService } from '../database/tenant-context.service';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import {
  PublicStoreResolverService,
  type ResolvedStore,
} from './public-store-resolver.service';

export type StoreRequest = Request & { store?: ResolvedStore };

/**
 * Porta de entrada da superfície anônima. Faz três coisas, nessa ordem:
 *
 *   1. Recusa tudo se o storefront não estiver habilitado no ambiente.
 *   2. Resolve o slug e VINCULA tenant+filial ao contexto da requisição. Sem
 *      `bindPublicStoreTenant`, o guard de isolamento do Prisma retorna cedo e fica
 *      INERTE — não em modo log, inerte. Todas as consultas seguintes
 *      passariam sem nenhuma verificação.
 *   3. Exige isolamento ESTRITO nesta requisição pela fonte server-authoritative
 *      `public-store`, inclusive para a coorte de controle em `canary` e no modo
 *      local `log`. O caller não recebe um override booleano da policy.
 */
@Injectable()
export class PublicStoreGuard implements CanActivate {
  constructor(
    private readonly resolver: PublicStoreResolverService,
    private readonly tenantContext: TenantContextService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const release = resolveReleaseCapabilitiesFrom((key) =>
      this.config.get(key),
    );
    if (!release.PUBLIC_STOREFRONT) {
      // Mesma resposta de slug inexistente: um 503 diria ao mundo que o recurso
      // existe e está desligado.
      throw new NotFoundException('Loja nao encontrada');
    }

    const request = context.switchToHttp().getRequest<StoreRequest>();
    // Express tipa parametro de rota como `string | string[]`; o resolvedor
    // recusa qualquer coisa que nao case com a forma canonica de slug, entao um
    // array vira 404 em vez de erro de tipo.
    const slug = String(request.params?.storeSlug ?? '');

    const resolution = await this.resolver.resolve(slug);

    if (resolution.kind === 'moved') {
      // 308 e nao 301/302: preserva metodo e corpo, entao um POST de pedido
      // enviado para o link antigo chega inteiro no novo endereco em vez de
      // virar GET e sumir.
      const response = context.switchToHttp().getResponse<Response>();
      const target = request.originalUrl.replace(
        encodeURIComponent(slug),
        encodeURIComponent(resolution.slug),
      );
      response.setHeader('Location', target);
      throw new HttpException(
        { movedTo: resolution.slug },
        HttpStatus.PERMANENT_REDIRECT,
      );
    }

    request.store = resolution.store;
    this.tenantContext.bindPublicStoreTenant(
      resolution.store.tenantId,
      resolution.store.branchId,
    );

    return true;
  }
}
