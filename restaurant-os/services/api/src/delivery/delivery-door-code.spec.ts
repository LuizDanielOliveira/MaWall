import {
  codigoConfere,
  codigoParaLer,
  codigoPendente,
  decidirCodigoDaPorta,
  LIMITE_NA_PORTA_CENTS,
  normalizarCodigoDigitado,
  sortearCodigoDaPorta,
} from './delivery-door-code';

/**
 * O CODIGO DA PORTA — a regra do dono, caso a caso.
 *
 * O dono deu dois exemplos com numero, e os dois estao aqui como teste
 * porque exemplo que vira caso nao se perde na proxima refatoracao:
 * "um pedido de R$ 300 ja pago no aplicativo nao exige codigo; um de R$ 120
 * em dinheiro exige".
 */

/**
 * O caso comum: pedido da loja publica, com ticket (logo, com tela onde o
 * cliente le o numero) e com conta por tras do valor.
 */
const comLastro = (totalCents: number | null) => ({
  totalCents,
  temLastro: true,
  clientePodeLer: true,
});

describe('quando o codigo da porta e exigido', () => {
  it('os dois exemplos do dono, com os numeros dele', () => {
    // R$ 300 pago no aplicativo: `stopPayment` devolve `totalCents: null`,
    // que quer dizer "sei, e nao ha nada a receber".
    expect(decidirCodigoDaPorta(comLastro(null))).toEqual({
      exige: false,
      motivo: null,
    });
    // R$ 120,00 em dinheiro na porta.
    expect(decidirCodigoDaPorta(comLastro(12_000))).toEqual({
      exige: true,
      motivo: 'VALOR_ALTO',
    });
  });

  it('a regra e o que FALTA da conta, e a borda e exatamente em R$ 100,00', () => {
    // Exatos R$ 100,00 NAO exigem: o dono disse "acima de".
    expect(decidirCodigoDaPorta(comLastro(LIMITE_NA_PORTA_CENTS)).exige).toBe(
      false,
    );
    expect(
      decidirCodigoDaPorta(comLastro(LIMITE_NA_PORTA_CENTS + 1)).exige,
    ).toBe(true);
    /*
     * O CASO QUE A REGRA ERRADA ERRARIA. Pedido de R$ 120,00 com R$ 50,00 ja
     * pagos: o motoboy recebe R$ 70,00 na porta. `stopPayment` ja devolve 7000
     * (o que falta da conta) e nao 12000 — se a regra olhasse o total do
     * pedido, exigiria codigo de uma entrega de setenta reais.
     */
    expect(decidirCodigoDaPorta(comLastro(7_000)).exige).toBe(false);
  });

  it('sem lastro, exige por IGNORANCIA — e o motivo diz isso', () => {
    /*
     * Decisao do dono: onde o sistema esta cego, ele protege. Sao tres casos
     * reais — entrega sem pedido vinculado, pedido de parceiro em que o
     * marketplace nao informou pagamento, e entrega de balcao sem forma
     * gravada. Em todos eles `stopPayment` devolve um numero AFIRMADO que
     * nenhuma conta nem ticket sustenta.
     */
    expect(
      decidirCodigoDaPorta({
        totalCents: 3_000,
        temLastro: false,
        clientePodeLer: true,
      }),
    ).toEqual({ exige: true, motivo: 'VALOR_DESCONHECIDO' });
    // A ignorancia vence o valor nos DOIS sentidos: nem o numero baixo
    // dispensa, nem o alto muda o motivo que a tela vai mostrar.
    expect(
      decidirCodigoDaPorta({
        totalCents: 90_000,
        temLastro: false,
        clientePodeLer: true,
      }).motivo,
    ).toBe('VALOR_DESCONHECIDO');
  });

  it('quem nao recebe nada nao prova nada, mesmo sem lastro', () => {
    // `null` e uma afirmacao ("nao ha o que receber"), nao uma duvida: pedido
    // pago no aplicativo e cortesia. Exigir codigo aqui seria atrito puro.
    expect(
      decidirCodigoDaPorta({
        totalCents: null,
        temLastro: false,
        clientePodeLer: true,
      }),
    ).toEqual({ exige: false, motivo: null });
  });
});

describe('quem nao tem onde ler nao recebe codigo', () => {
  /**
   * O CASO DO PEDIDO DE TELEFONE, que e o motivo desta guarda existir.
   *
   * R$ 150,00 em dinheiro, digitado no PDV: tem `Bill` (logo, lastro) e NAO
   * tem `PublicOrderTicket` (logo, nao ha `GET /s/:loja/t/:token`, nao ha tela
   * de acompanhamento, nao ha numero para o cliente ler). Pelo valor a regra
   * exigiria; sem superficie ela nao pode. Um codigo que ninguem no mundo
   * conhece nao e prova, e armadilha: o motoboy queima as cinco tentativas na
   * porta e a entrega so sai pela liberacao de emergencia.
   */
  it('pedido acima de R$ 100,00 sem ticket NAO recebe codigo', () => {
    expect(
      decidirCodigoDaPorta({
        totalCents: 15_000,
        temLastro: true,
        clientePodeLer: false,
      }),
    ).toEqual({ exige: false, motivo: null });
  });

  it('nem mesmo sem lastro, que e a exigencia mais forte da regra', () => {
    /*
     * A GUARDA E A ZERO, e este caso prova a ordem. "Nao sei quanto vou
     * receber" exigiria codigo por ignorancia — mas exigir prova de quem nao
     * pode prova-la e PIOR do que nao exigir: a ignorancia continua, e agora
     * a entrega tambem esta presa.
     */
    expect(
      decidirCodigoDaPorta({
        totalCents: 3_000,
        temLastro: false,
        clientePodeLer: false,
      }),
    ).toEqual({ exige: false, motivo: null });
  });
});

describe('ha codigo pendente nesta entrega?', () => {
  const PENDENTE = {
    deliveryCode: '482915',
    deliveryCodeVerifiedAt: null,
    deliveryCodeWaivedAt: null,
    settledAt: null,
  };

  it('pendente e: existe, ninguem conferiu, ninguem liberou, nao foi baixada', () => {
    expect(codigoPendente(PENDENTE)).toBe(true);
    // Nunca exigiu.
    expect(codigoPendente({ ...PENDENTE, deliveryCode: null })).toBe(false);
    // O motoboy acertou na porta.
    expect(
      codigoPendente({ ...PENDENTE, deliveryCodeVerifiedAt: new Date() }),
    ).toBe(false);
    // A loja liberou, com motivo escrito.
    expect(
      codigoPendente({ ...PENDENTE, deliveryCodeWaivedAt: new Date() }),
    ).toBe(false);
  });

  it('a entrega ja baixada nao espera mais nada — o selo ambar apaga', () => {
    /*
     * NADA ZERA AS COLUNAS DO CODIGO NA BAIXA, e nem deve: elas sao o registro
     * do que aconteceu naquela porta. Sem esta quarta condicao, a faixa
     * "Entregues" do painel — que desenha o mesmo cartao das ativas — ficava
     * com "espera o codigo" para sempre numa entrega ja acertada, com o
     * dinheiro ja no caixa.
     */
    expect(codigoPendente({ ...PENDENTE, settledAt: new Date() })).toBe(false);
  });

  it('coluna ausente conta como nula: linha de projecao antiga nao exige nada', () => {
    expect(codigoPendente({})).toBe(false);
    // Ausencia de `settledAt` numa linha com codigo continua sendo pendente:
    // "nao sei se baixou" nao pode apagar uma exigencia viva.
    expect(codigoPendente({ deliveryCode: '482915' })).toBe(true);
  });
});

describe('o sorteio, a leitura e a conferencia', () => {
  it('seis digitos, sempre — inclusive quando o sorteio da um numero pequeno', () => {
    for (let i = 0; i < 200; i += 1) {
      const codigo = sortearCodigoDaPorta();
      expect(codigo).toMatch(/^\d{6}$/);
    }
  });

  it('o sorteio cobre a faixa inteira, inclusive a metade de cima', () => {
    /*
     * A PROVA QUE PEGA O ATALHO ERRADO. `randomBytes(2).readUInt16BE() %
     * 1_000_000` nunca passa de 65.535 — um bug que produz codigos validos,
     * de seis digitos, e que revisao nenhuma enxerga olhando a saida. Duzentos
     * sorteios sem um unico codigo acima de 100.000 seriam 10^-200 de azar.
     */
    const sorteios = Array.from({ length: 200 }, () =>
      Number(sortearCodigoDaPorta()),
    );
    expect(Math.max(...sorteios)).toBeGreaterThan(100_000);
    // E nao e uma constante disfarcada de sorteio.
    expect(new Set(sorteios).size).toBeGreaterThan(150);
  });

  it('o que o motoboy digita de luva ainda vale', () => {
    expect(normalizarCodigoDigitado(' 482-915 ')).toBe('482915');
    expect(normalizarCodigoDigitado('482 915')).toBe('482915');
    expect(codigoConfere('482 915', '482915')).toBe(true);
    expect(codigoConfere('482-915', '482915')).toBe(true);
  });

  it('errado e errado, e vazio nunca passa', () => {
    expect(codigoConfere('482916', '482915')).toBe(false);
    // Tamanho diferente sai antes, porque `timingSafeEqual` lanca com
    // buffers de tamanhos diferentes — recusar e a resposta, nao a excecao.
    expect(codigoConfere('48291', '482915')).toBe(false);
    expect(codigoConfere('4829155', '482915')).toBe(false);
    /*
     * O CASO QUE ABRIRIA A PORTA SOZINHO: campo em branco, ou so pontuacao,
     * normaliza para string vazia. Sem a guarda de comprimento zero, dois
     * buffers vazios sao "iguais" e qualquer toque passaria.
     */
    expect(codigoConfere('', '482915')).toBe(false);
    expect(codigoConfere('---', '482915')).toBe(false);
  });

  it('o cliente le em dois blocos, e o que viaja continua cru', () => {
    expect(codigoParaLer('482915')).toBe('482 915');
    // A quebra e so de exibicao: o que a tela mostra volta a ser o que o
    // servidor guardou depois de normalizar.
    expect(normalizarCodigoDigitado(codigoParaLer('482915'))).toBe('482915');
  });
});
