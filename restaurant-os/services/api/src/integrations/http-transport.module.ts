import { Module } from '@nestjs/common';
import { CircuitBreakerHttpTransport } from './adapters/circuit-breaker-http.transport';
import { FetchHttpTransport } from './adapters/fetch-http.transport';
import { RateLimitedHttpTransport } from './adapters/rate-limited-http.transport';
import { INTEGRATION_HTTP_TRANSPORT } from './contracts/integration-adapter';

/**
 * O TRANSPORTE HTTP DE SAIDA, num modulo proprio.
 *
 * Ele morava dentro de `IntegrationsModule` e era invisivel de fora — nao
 * estava nem no `exports`. Isso bastou enquanto so os adapters de canal o
 * usavam. Em 26/08/2026 o trilho de pagamento passou a precisar dele, e a
 * tentativa obvia — `PaymentsModule` importar `IntegrationsModule` — FECHA UM
 * CICLO: IntegrationsModule -> DeliveryModule -> PaymentsModule.
 *
 * A saida nao e `forwardRef`, e sim a mesma que este repositorio ja usou para
 * `IfoodMisuseMetricsModule`: quando duas partes distantes precisam da mesma
 * peca, a peca vira um modulo, e nao um motivo para uma importar a outra
 * inteira.
 *
 * UMA INSTANCIA POR PROCESSO, e isso e o ponto. O limiter decide se a chamada
 * CABE no orcamento do provedor e o disjuntor decide SE ela sai com o host de
 * pe — os dois so funcionam se todos os adapters do mesmo host compartilharem
 * o estado. Dar ao pagamento um transporte proprio criaria um segundo
 * orcamento e um segundo circuito para os MESMOS hosts, e cada um acharia que
 * esta sozinho: dois disjuntores meio abertos, nenhum protegendo nada.
 *
 * O motivo de o boot ter quebrado: `MercadoPagoProviderRegistry` e
 * `MercadoPagoOAuthService` injetam este token, `PaymentsModule` nao tinha como
 * resolve-lo, e o Nest falha ANTES de qualquer log — `node dist/main` saiu com
 * codigo 1 sem uma linha de erro, em cinco servicos ao mesmo tempo.
 */
@Module({
  providers: [
    {
      provide: INTEGRATION_HTTP_TRANSPORT,
      // Decorators, nao substitutos: o transporte real continua sendo o mesmo.
      // O limiter fica POR FORA para que um bloqueio local nunca conte como
      // falha no disjuntor.
      useFactory: () =>
        new RateLimitedHttpTransport(
          new CircuitBreakerHttpTransport(new FetchHttpTransport()),
        ),
    },
  ],
  exports: [INTEGRATION_HTTP_TRANSPORT],
})
export class HttpTransportModule {}
