import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * A DISTANCIA QUE SUSTENTOU O PRECO NAO E SOBRESCRITA POR ESTIMATIVA.
 *
 * Este spec nascia afirmando o contrario, e estava certo na epoca: o aceite do
 * link publico copiava `ticket.distanceMeters` para `DeliveryOrder`, e o campo
 * era REESCRITO na primeira atribuicao (`optimizeCourierRoute` gravava
 * `leg.legMeters`, haversine puro) e de novo no despacho. Quem fosse construir
 * conferencia de taxa leria o campo achando que era o cobrado e acharia
 * diferenca em toda entrega otimizada.
 *
 * F4/K1 fechou isso: `distanceMeters` passou a ser IMUTAVEL depois da criacao —
 * so e escrito quando esta nulo (pedido nascido sem cotacao previa) — e o
 * planejamento ganhou coluna propria, `plannedLegMeters`.
 *
 * POR QUE AS ASSERCOES SAO PELA INVARIANTE, e nao pelo nome da variavel. A
 * versao anterior casava `/distanceMeters:\s*leg\.legMeters/`: um `expect` que
 * fotografa uma linha de codigo reprova quando alguem renomeia uma variavel e
 * aprova quando alguem reintroduz o defeito escrevendo o mesmo valor por outro
 * caminho. O que precisa continuar verdade e a REGRA: planejamento escreve na
 * coluna de planejamento, e a coluna do que foi cobrado so aceita escrita
 * quando esta nula.
 *
 * O CODIGO SAIU DAQUI (auditoria de testes, item 12, fase 2, continuacao):
 * as escritas do despacho sao executadas em
 * `delivery/dispatch-writes-charged-distance.spec.ts` (a funcao pura
 * `buildDispatchWrites`, campo a campo), o otimizador da fila em
 * `delivery/courier-queue-order.spec.ts` e o aceite do link em
 * `public-store/public-order-inbox-delivery-run.spec.ts`; com banco de
 * verdade, `delivery/delivery-charged-distance.integration.spec.ts`. Fica so
 * o SCHEMA: a nulidade das colunas nao existe em tempo de execucao (o DMMF do
 * cliente gerado nao a carrega), e e ela que diz "pedido nascido sem
 * cotacao" — quem for escrever a conferencia de taxa esbarra aqui antes de
 * escolher a coluna errada.
 */
describe('a distancia cobrada e a de planejamento sao campos diferentes', () => {
  const raiz = join(__dirname, '..', '..');
  const ler = (caminho: string) => readFileSync(join(raiz, caminho), 'utf8');

  const schema = ler(join('prisma', 'schema.prisma'));

  it('o ticket guarda a distancia e a taxa que ela gerou', () => {
    const bloco = schema.slice(
      schema.indexOf('model PublicOrderTicket'),
      schema.indexOf('model PublicOrderTicket') + 3000,
    );
    // Guarda contra teste vazio: se o modelo sumir, o slice acima seria lixo.
    expect(bloco).toContain('model PublicOrderTicket');
    expect(bloco).toMatch(/distanceMeters\s+Int\?/);
    expect(bloco).toMatch(/deliveryFeeCents\s+Int/);
  });

  it('a corrida tem duas colunas: a cobrada e a planejada', () => {
    const bloco = schema.slice(
      schema.indexOf('model DeliveryOrder'),
      schema.indexOf('model DeliveryOrder') + 6000,
    );
    expect(bloco).toContain('model DeliveryOrder');
    expect(bloco).toMatch(/distanceMeters\s+Int\?/);
    expect(bloco).toMatch(/plannedLegMeters\s+Int\?/);
  });
});
