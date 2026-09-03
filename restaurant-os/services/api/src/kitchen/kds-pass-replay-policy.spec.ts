import { REQUIRE_IDEMPOTENCY } from '../domain-events/require-idempotency.decorator';
import { SKIP_HTTP_IDEMPOTENCY } from '../domain-events/skip-http-idempotency.decorator';
import { handlerMetadata } from '../testing/controller-metadata';
import { BarController } from '../bar/bar.controller';
import { KitchenController } from './kitchen.controller';

/**
 * CONTRATO DA POLITICA DE REPLAY DO PASSE (02/09/2026).
 *
 * A fila offline do KDS (apps/web/src/kds/offline-queue.ts e
 * offline-queue-schema.ts) explica ao leitor POR QUE reenviar um toque do
 * passe e seguro. Ate 02/09/2026 essa explicacao afirmava que as quatro rotas
 * do passe carregavam `@SkipHttpIdempotency` e que "o interceptor nem le o
 * cabecalho". Nao carregavam: `KitchenController` e `BarController` tem
 * `@RequireTransactionalMutations` na classe e nenhum metodo isento, entao
 * toda batida do passe passa pelo kernel HTTP de idempotencia.
 *
 * A justificativa errada e pior do que a ausencia dela: quem for mexer no
 * cliente offline decide com base num contrato que o servidor nao cumpre. Este
 * spec e a catraca — se alguem trocar a politica das rotas (isentar, mudar a
 * execucao, renomear o escopo), ele falha e obriga a atualizar o texto do
 * cliente junto.
 */

const ROTAS_DO_PASSE = ['start', 'ready', 'readyItem', 'deliver'] as const;

describe('politica de idempotencia das rotas do passe (KDS)', () => {
  it.each(ROTAS_DO_PASSE)(
    'kitchen.%s exige o cabecalho e roda sob o kernel HTTP',
    (metodo) => {
      expect(
        handlerMetadata(
          SKIP_HTTP_IDEMPOTENCY,
          KitchenController.prototype,
          metodo,
        ),
      ).toBeUndefined();
      expect(
        handlerMetadata(
          REQUIRE_IDEMPOTENCY,
          KitchenController.prototype,
          metodo,
        ),
      ).toMatchObject({ execution: 'http', receiptVersion: 1 });
    },
  );

  it.each(ROTAS_DO_PASSE)(
    'bar.%s exige o cabecalho e roda sob o kernel HTTP',
    (metodo) => {
      expect(
        handlerMetadata(SKIP_HTTP_IDEMPOTENCY, BarController.prototype, metodo),
      ).toBeUndefined();
      expect(
        handlerMetadata(REQUIRE_IDEMPOTENCY, BarController.prototype, metodo),
      ).toMatchObject({ execution: 'http', receiptVersion: 1 });
    },
  );

  it('escopos do passe sao estaveis e separados por praca', () => {
    const escopo = (prototipo: object, metodo: never) =>
      (
        handlerMetadata(REQUIRE_IDEMPOTENCY, prototipo, metodo) as {
          scope: string;
        }
      ).scope;
    expect(
      ROTAS_DO_PASSE.map((metodo) =>
        escopo(KitchenController.prototype, metodo as never),
      ),
    ).toEqual([
      'kitchen-ticket.start',
      'kitchen-ticket.ready',
      'kitchen-ticket.ready-item',
      'kitchen-ticket.deliver',
    ]);
    expect(
      ROTAS_DO_PASSE.map((metodo) =>
        escopo(BarController.prototype, metodo as never),
      ),
    ).toEqual([
      'bar-ticket.start',
      'bar-ticket.ready',
      'bar-ticket.ready-item',
      'bar-ticket.deliver',
    ]);
  });
});
