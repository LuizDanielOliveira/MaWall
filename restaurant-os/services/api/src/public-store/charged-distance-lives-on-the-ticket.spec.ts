import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * ONDE MORA A DISTANCIA QUE SUSTENTOU O PRECO.
 *
 * O aceite de um pedido do link publico copia `ticket.distanceMeters` para
 * `DeliveryOrder.distanceMeters`, e um comentario ali dizia que esse campo era
 * "o que foi COBRADO". Nao e: ele e SOBRESCRITO na primeira atribuicao de rota
 * — `optimizeCourierRoute` grava `leg.legMeters`, e o despacho grava a
 * distancia do provedor. Dali em diante o campo e distancia de PLANEJAMENTO, e
 * o resumo do entregador o soma como tal.
 *
 * Nada se perde: a distancia da cotacao continua no `PublicOrderTicket`, ao
 * lado do `deliveryFeeCents` que ela gerou. O risco nao e perda de dado, e
 * LEITURA ERRADA — quem for construir conferencia de taxa amanha vai olhar o
 * campo do `DeliveryOrder`, achar que e o cobrado, e a conferencia vai acusar
 * diferenca em toda entrega que passou pelo otimizador.
 *
 * Este teste nao roda o servico: ele fixa a ESTRUTURA que torna a leitura
 * errada possivel, para que a proxima pessoa esbarre nele antes de escrever a
 * conferencia. Testar comportamento aqui exigiria banco e nao provaria mais:
 * o que precisa ser verdade e "existem dois campos, e um deles muda".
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

  it('o campo do DeliveryOrder e mesmo reescrito depois do aceite', () => {
    // Se um dia PARAR de ser reescrito, este teste falha — e ai a separacao
    // deixou de ser necessaria e o comentario do inbox precisa mudar junto.
    expect(delivery).toMatch(/distanceMeters:\s*leg\.legMeters/);
    expect(delivery).toMatch(/distanceMeters:\s*route\.distanceMeters/);
  });

  it('o aceite nao promete que o campo copiado e o valor cobrado', () => {
    const trecho = inbox.slice(
      Math.max(
        0,
        inbox.indexOf('distanceMeters: ticket.distanceMeters') - 1400,
      ),
      inbox.indexOf('distanceMeters: ticket.distanceMeters'),
    );
    expect(trecho.length).toBeGreaterThan(100);
    /*
     * A checagem e pelo que o comentario AFIRMA, e nao pela ausencia da frase
     * antiga: o comentario novo cita a frase antiga entre aspas para explicar
     * o que estava errado, e uma busca por ausencia reprovaria justamente a
     * explicacao. Foi o primeiro resultado deste teste.
     */
    expect(trecho).toMatch(/SOBRESCRITO/);
    expect(trecho).toMatch(/PublicOrderTicket/);
    expect(trecho).toMatch(/PLANEJAMENTO/);
  });
});
