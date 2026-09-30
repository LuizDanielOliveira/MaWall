import {
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Res,
  UseGuards,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiExcludeController } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { PublicRoute } from '../auth/decorators/public-route.decorator';
import { resolveReleaseCapabilitiesFrom } from '../config/release-capabilities';
import { CurrentStore } from './decorators/current-store.decorator';
import { PublicBranchesService } from './public-branches.service';
import type { ResolvedStore } from './public-store-resolver.service';
import { PublicStoreGuard } from './public-store.guard';

/**
 * O CATALOGO DA VITRINE (Loja App v5, plano §3.2 / D24): filiais irmas,
 * cupons publicos e a mesa do QR. Tres rotas de LEITURA, todas anonimas e
 * todas atras do `PublicStoreGuard` — a mesma porta do cardapio.
 *
 * Controller NOVO, e nao tres metodos a mais em `PublicStoreController`, pela
 * regra do plano: aquele arquivo carrega o trilho de pagamento congelado, e
 * cada linha nova nele e uma linha a mais no diff que o revisor do trilho
 * precisa ler. Aqui nada fala de dinheiro que entra.
 *
 * As tres entram em `EXPECTED_PUBLIC_ROUTES` e no inventario de autoridade; uma
 * quarta rota anonima aqui deixa o CI vermelho ate alguem a declarar.
 */
@PublicRoute(
  'Catalogo anonimo da vitrine do consumidor final, sem conta no sistema. ' +
    'Autorizado pelo PublicStoreGuard (slug unico e ativo de loja publicada, ' +
    'tenant vinculado ao contexto, isolamento estrito). So leitura: lista as ' +
    'filiais irmas que publicam, os cupons que o dono marcou como publicos e o ' +
    'rotulo da mesa de um token opaco impresso no QR, com 404 uniforme.',
)
@ApiExcludeController()
@UseGuards(PublicStoreGuard)
@Controller('public/v1')
export class PublicCatalogController {
  constructor(
    private readonly branches: PublicBranchesService,
    private readonly config: ConfigService,
  ) {}

  /**
   * AS FILIAIS IRMAS (D13): as da MESMA rede que publicam a loja. Cacheavel e
   * revalidavel como o cardapio — o corpo e o mesmo para todo visitante — e
   * calculado por tenant com o frescor do `/status` (ver o servico).
   */
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Header('Cache-Control', 'public, max-age=0, must-revalidate')
  @Get('s/:storeSlug/branches')
  async branchesOf(
    @CurrentStore() store: ResolvedStore,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const payload = await this.branches.siblings(store);
    response?.setHeader('ETag', `"${payload.etag}"`);
    return { branches: payload.branches };
  }

  /**
   * OS CUPONS PUBLICOS (linha 111). Projecao fechada: nunca id, teto, contador
   * ou cota por telefone. `PUBLIC_COUPON` desligada devolve a lista vazia em
   * vez de 404 — a tela some com a aba sozinha, e um 404 aqui faria o app
   * antigo tratar a loja inteira como indisponivel.
   */
  @Throttle({ default: { limit: 120, ttl: 60_000 } })
  @Header('Cache-Control', 'public, max-age=0, must-revalidate')
  @Get('s/:storeSlug/coupons')
  async couponsOf(
    @CurrentStore() store: ResolvedStore,
    @Res({ passthrough: true }) response?: Response,
  ) {
    const release = this.releaseCapabilities();
    const payload = release.PUBLIC_COUPON
      ? await this.branches.publicCoupons(store)
      : { etag: 'sem-cupom', coupons: [] };
    response?.setHeader('ETag', `"${payload.etag}"`);
    return { coupons: payload.coupons };
  }

  /**
   * A MESA DO QR (D5/D28). `no-store` porque a resposta depende de um token
   * que e credencial de presenca; 404 uniforme para tudo que nao e uma mesa
   * desta loja com QR ativo. Atras de `PUBLIC_TABLE` (safeDefault false) e da
   * chave da filial (`publicOrderAcceptsTable`).
   */
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow, noarchive')
  @Get('s/:storeSlug/table/:tableToken')
  async tableOf(
    @CurrentStore() store: ResolvedStore,
    @Param('tableToken') tableToken: string,
    @Headers('x-public-order-protocol') protocol?: string,
  ) {
    const release = this.releaseCapabilities();
    return this.branches.resolveTable(
      store,
      tableToken,
      release.PUBLIC_TABLE,
      protocol === 'v5',
    );
  }

  private releaseCapabilities() {
    return resolveReleaseCapabilitiesFrom((key) => this.config.get(key));
  }
}
