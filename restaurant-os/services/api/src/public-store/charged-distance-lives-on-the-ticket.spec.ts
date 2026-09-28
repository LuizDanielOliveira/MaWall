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
 * Continua sendo um teste de ESTRUTURA (le o fonte, nao roda o servico) porque
 * o comportamento ja tem prova propria com banco de verdade, em
 * `delivery/delivery-charged-distance.integration.spec.ts`. O que este arquivo
 * guarda e o leitor de amanha: quem for escrever a conferencia de taxa esbarra
 * aqui antes de escolher a coluna errada.
 */
describe('a distancia cobrada e a de planejamento sao campos diferentes', () => {
  const raiz = join(__dirname, '..', '..');
  const ler = (caminho: string) => readFileSync(join(raiz, caminho), 'utf8');

  const schema = ler(join('prisma', 'schema.prisma'));
  const inbox = ler(
    join('src', 'public-store', 'public-order-inbox.service.ts'),
  );
  const delivery = ler(join('src', 'delivery', 'delivery.service.ts'));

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

  it('o planejamento escreve na coluna de planejamento, nunca na cobrada', () => {
    /*
     * O OTIMIZADOR EM DOIS TEMPOS (Entregas V3 5.2): o metodo le e delega a
     * `planQueueOrder` (puro) e a `persistQueueOrder` (a escrita), que moram
     * em `courier-queue-order.ts`. A pergunta e a mesma sobre o conjunto: o
     * metodo mais o modulo que ele chama.
     */
    const metodo = delivery.slice(
      delivery.indexOf('async optimizeCourierRoute'),
      delivery.indexOf('async location'),
    );
    expect(metodo).toContain('planQueueOrder(');
    expect(metodo).toContain('persistQueueOrder(');
    const otimizador =
      metodo + ler(join('src', 'delivery', 'courier-queue-order.ts'));
    // Guarda contra fatia vazia: sem o metodo, os `not.toMatch` passariam a
    // aprovar um arquivo que nem contem o codigo em questao.
    expect(otimizador).toContain('optimizeRoute(');
    expect(otimizador).toMatch(/plannedLegMeters/);
    expect(otimizador).not.toMatch(/\bdistanceMeters:/);
    expect(otimizador).not.toMatch(/\betaMinutes:/);
  });

  it('o despacho so preenche a cobrada quando ela ainda nao existe', () => {
    /*
     * O NUCLEO CANONICO DA SAIDA (Entregas V3 8.7): o despacho manual e a
     * aplicacao do plano da Sinapse montam as escritas das paradas pela MESMA
     * funcao pura, `buildDispatchWrites`, no fim do arquivo. A pergunta e a
     * mesma sobre o conjunto: o metodo (que mede e delega) mais a funcao.
     */
    const metodo = delivery.slice(
      delivery.indexOf('async dispatch('),
      delivery.indexOf('async routeOptions('),
    );
    expect(metodo).toContain('buildDispatchWrites(');
    const construtor = delivery.slice(
      delivery.indexOf('export function buildDispatchWrites('),
    );
    const despacho = metodo + construtor;
    expect(despacho).toContain('this.routing.routes(');
    /*
     * ESTAS DUAS ASSERCOES ERAM FOTOGRAFIA DE NOME (19/09/2026).
     *
     * Elas casavam `route.distanceMeters` e `delivery.distanceMeters == null`
     * — e o docblock deste arquivo, dez linhas acima, jura que as assercoes
     * sao "pela INVARIANTE, e nao pelo nome da variavel". Quando o despacho
     * passou a ENCADEAR as pernas, `route` virou `perna` e `delivery` virou
     * `parada`: a regra nao mudou uma virgula, e o teste ficou vermelho pelo
     * motivo errado. Um teste que reprova em renomeacao e aprova quando
     * alguem reintroduz o defeito por outro caminho nao esta guardando nada.
     *
     * Agora sao TRES perguntas sobre a forma, e nenhuma sobre o nome — e
     * juntas elas pegam mais do que as duas antigas pegavam.
     */
    // (a) A medicao do roteirizador sempre vai para a coluna de planejamento.
    expect(despacho).toMatch(/plannedLegMeters:\s*\w+\.distanceMeters/);
    /*
     * (b) O PAYLOAD DA ESCRITA NAO TOCA NA COLUNA COBRADA, NUNCA. Ele so
     * espalha um objeto montado sob condicao — e e por isso que nao existe
     * caminho no despacho que sobrescreva a prova do preco. Esta e a
     * assercao que a versao antiga NAO fazia: ela conferia que existia uma
     * guarda em algum lugar, nao que a escrita direta tinha sumido.
     */
    // O payload e o das escritas por parada, montado pela funcao pura.
    const payload = construtor.slice(
      construtor.indexOf('data: {'),
      construtor.indexOf('} satisfies Prisma.DeliveryOrderUpdateInput'),
    );
    expect(payload).toContain('routeGeometry:');
    expect(payload).not.toMatch(/(?<![A-Za-z])distanceMeters:/);
    /*
     * (c) E a coluna cobrada so e escrita LOGO DEPOIS de uma pergunta sobre
     * ela estar nula. E esta condicao que impede o pedido do link de perder a
     * prova do preco um clique depois da atribuicao.
     */
    expect(despacho).toMatch(
      /\w+\.distanceMeters == null[\s\S]{0,240}\{\s*distanceMeters:/,
    );
  });

  it('o aceite copia a distancia da cotacao para a corrida', () => {
    // O ticket continua sendo o registro do que o cliente aceitou; a corrida
    // recebe uma copia que, agora, ninguem reescreve.
    expect(inbox).toMatch(/distanceMeters:\s*ticket\.distanceMeters/);
  });
});
