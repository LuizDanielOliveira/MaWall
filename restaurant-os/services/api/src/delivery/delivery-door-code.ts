import { randomInt, timingSafeEqual } from 'node:crypto';

/**
 * O CODIGO DA PORTA — quando exigir, como sortear, como conferir.
 *
 * Modulo PURO de proposito: a decisao de exigir codigo e uma regra de
 * negocio do dono, nao um detalhe do Prisma, e uma regra que so existe
 * dentro de um `await` nao da para ler nem para provar caso a caso.
 *
 * O QUE O DONO DECIDIU, em 19/09/2026, e o que cada decisao virou aqui:
 *
 *   "exigido acima de R$ 100,00 do que o motoboy vai RECEBER na porta, em
 *   qualquer forma"  ->  `LIMITE_NA_PORTA_CENTS` sobre o `totalCents` de
 *   `stopPayment`, que e o que FALTA da conta (nao o total do pedido).
 *
 *   "so exigir onde o cliente PODE ler o numero"  ->  `clientePodeLer`, que
 *   e a guarda ZERO de `decidirCodigoDaPorta`. Ver o comentario dela: exigir
 *   prova de quem nao pode prova-la e pior do que nao exigir.
 *
 *   "onde o sistema nao sabe quanto vai receber, exigir"  ->  o motivo
 *   `VALOR_DESCONHECIDO`, que nasce de uma ausencia de dado e nao de um
 *   numero. Ele existe porque `stopPayment` responde com um valor afirmado
 *   mesmo quando nao ha conta nem ticket para sustenta-lo — e um predicado
 *   que so olhasse o numero decidiria por acidente, nao por decisao.
 */

/**
 * R$ 100,00. Acima disto, na porta, o codigo e exigido.
 *
 * Constante e nao configuracao de proposito, por ora: uma faixa por filial
 * precisaria de tela, de migracao e de uma conversa sobre o que acontece com
 * as corridas ja despachadas quando o numero muda. O dono deu UM numero; este
 * arquivo guarda UM numero, com o nome dele em voz alta.
 */
export const LIMITE_NA_PORTA_CENTS = 10_000;

/**
 * Quantos erros o motoboy pode cometer antes de precisar da loja.
 *
 * Cinco e o teto que separa "digitei errado no escuro, de luva" de "estou
 * adivinhando". Estourado, a unica saida e a liberacao da loja — que fica
 * registrada com motivo, o que e melhor do que um codigo que cede sozinho.
 */
export const MAX_TENTATIVAS = 5;

/** Seis digitos: 1.000.000 de possibilidades, e ainda ditavel na porta. */
const DIGITOS = 6;

export type MotivoDoCodigo = 'VALOR_ALTO' | 'VALOR_DESCONHECIDO';

/**
 * O que o sistema sabe sobre o dinheiro desta parada, para decidir o codigo.
 *
 * `totalCents` vem de `stopPayment`: o que FALTA da conta quando ela existe,
 * o total do pedido quando nao existe, e `null` quando nao ha nada a receber
 * (pago no aplicativo, cortesia).
 *
 * `temLastro` e a pergunta que `stopPayment` nao faz: existe conta ou ticket
 * sustentando esse numero? Sem nenhum dos dois — entrega sem pedido
 * vinculado, pedido de parceiro que nao informou pagamento, entrega de balcao
 * sem forma gravada — o numero e uma afirmacao sem prova.
 */
export type DinheiroDaParada = {
  totalCents: number | null;
  temLastro: boolean;
  /**
   * O CLIENTE TEM ONDE LER O CODIGO?
   *
   * Nao e uma pergunta sobre dinheiro, e por isso ela incomoda nesta struct —
   * mas e a pergunta que decide se a exigencia e uma PROVA ou uma ARMADILHA.
   * A unica superficie do codigo para o cliente e a tela de acompanhamento
   * (`public-order-tracking.ts`), alcancavel so por `GET /s/:loja/t/:token`,
   * que so existe quando ha `PublicOrderTicket`. Pedido de telefone digitado
   * no PDV tem conta e nao tem ticket: nao ha link, nao ha tela, nao ha
   * numero para o cliente ditar.
   */
  clientePodeLer: boolean;
};

export type DecisaoDoCodigo = {
  exige: boolean;
  motivo: MotivoDoCodigo | null;
};

/**
 * EXIGE CODIGO NESTA PORTA?
 *
 * A ordem importa e nao e arbitraria:
 *
 * 0. SEM SUPERFICIE, SEM EXIGENCIA — e esta e a primeira pergunta de todas.
 *    Exigir prova de quem NAO PODE PROVA-LA e pior do que nao exigir nada:
 *    nao e uma prova, e uma armadilha. O codigo nasce sorteado no servidor e
 *    so chega a uma pessoa por um caminho — a tela publica de acompanhamento,
 *    que existe so onde existe `PublicOrderTicket`. Num pedido de telefone
 *    digitado no PDV nao ha essa tela: o operador nao ve o numero (por
 *    contrato deste modulo, ele nunca sai da consulta), o cliente nao tem
 *    link, e o motoboy chega na porta para conferir um segredo que NINGUEM NO
 *    MUNDO conhece. Ele queima as cinco tentativas, a entrega trava na rua, e
 *    a unica saida vira a liberacao de emergencia — que passou a ser a regra
 *    em vez da excecao. A exigencia so vale onde o cliente PODE ler.
 * 1. `totalCents === null` quer dizer "sei, e nao ha nada a receber" — o
 *    pedido de R$ 300 pago no aplicativo que o dono citou. Nao exige, e nao
 *    importa se ha lastro: quem nao recebe nada nao precisa provar nada.
 * 2. Sem lastro, exige por IGNORANCIA. Vem antes do valor de proposito: um
 *    numero sem conta nem ticket por tras nao merece ser comparado com nada,
 *    nem para cima nem para baixo.
 * 3. So entao o valor decide.
 */
export function decidirCodigoDaPorta(
  dinheiro: DinheiroDaParada,
): DecisaoDoCodigo {
  if (!dinheiro.clientePodeLer) return { exige: false, motivo: null };
  if (dinheiro.totalCents === null) return { exige: false, motivo: null };
  if (!dinheiro.temLastro) {
    return { exige: true, motivo: 'VALOR_DESCONHECIDO' };
  }
  return dinheiro.totalCents > LIMITE_NA_PORTA_CENTS
    ? { exige: true, motivo: 'VALOR_ALTO' }
    : { exige: false, motivo: null };
}

/**
 * HA CODIGO PENDENTE NESTA ENTREGA? — a unica resposta, para todo mundo.
 *
 * Mora aqui, e nao no servico, porque sao TRES telas fazendo a mesma pergunta
 * sobre a mesma linha: a Central de Rotas (`requiresCode` no cartao), o Portal
 * do Motoboy (a parada e o "Entreguei") e a liberacao da loja. Painel e portal
 * discordando sobre a mesma entrega e um defeito que so se descobre com o
 * motoboy parado na porta — entao a frase existe uma vez so.
 *
 * AS QUATRO CONDICOES, na ordem:
 *
 *   existe codigo (nulo quer dizer "nao exige"), ninguem conferiu, a loja nao
 *   liberou, E A ENTREGA AINDA NAO FOI BAIXADA.
 *
 * A QUARTA ENTROU EM 19/09/2026 e conserta um selo que nunca apagava. Nada
 * zera as colunas do codigo na baixa — e nem deve: elas sao o registro do que
 * aconteceu naquela porta. Sem `settledAt` aqui, a faixa "Entregues" do painel
 * (que desenha o mesmo cartao das ativas) ficava com o selo ambar de "espera o
 * codigo" para sempre, numa entrega ja acertada, com o dinheiro ja no caixa.
 *
 * Campo AUSENTE conta como nulo de proposito: linha de projecao antiga, que
 * nasceu antes destas colunas, nunca exigiu codigo nenhum.
 */
export function codigoPendente(d: {
  deliveryCode?: string | null;
  deliveryCodeVerifiedAt?: Date | null;
  deliveryCodeWaivedAt?: Date | null;
  settledAt?: Date | null;
}): boolean {
  return (
    (d.deliveryCode ?? null) !== null &&
    (d.deliveryCodeVerifiedAt ?? null) === null &&
    (d.deliveryCodeWaivedAt ?? null) === null &&
    (d.settledAt ?? null) === null
  );
}

/**
 * Sorteia o codigo, com `randomInt` e nao com aritmetica sobre bytes.
 *
 * `crypto.randomInt` e o unico sorteio UNIFORME da biblioteca padrao: ele
 * reamostra internamente ate cair na faixa. O atalho que parece igual —
 * `randomBytes(4).readUInt32BE() % 1_000_000` — NAO e uniforme, porque
 * 2^32 nao e multiplo de 10^6: os primeiros 967.296 codigos saem um pouco
 * mais vezes que o resto. O vies e pequeno e seria invisivel em revisao; e
 * exatamente por isso que ele precisa estar escrito aqui.
 *
 * Nao havia um unico `randomInt` neste repositorio antes desta frente. O
 * molde de onde ele vem e `generateRecoveryCodes` do MFA (CSPRNG + formato
 * legivel por gente); o que muda e o alfabeto, porque hex agrupado de cinco
 * em cinco nao se dita na porta de um predio.
 */
export function sortearCodigoDaPorta(): string {
  return String(randomInt(0, 10 ** DIGITOS)).padStart(DIGITOS, '0');
}

/**
 * O que o motoboy digitou, reduzido ao que importa.
 *
 * Ele digita de luva, no sol, com o celular na mao errada: espaco, hifen e
 * ponto entram sem querer, e recusar por causa deles seria culpar a pessoa
 * por um defeito da tela. So os digitos contam.
 */
export function normalizarCodigoDigitado(bruto: string): string {
  return bruto.replace(/\D/g, '');
}

/**
 * Compara em TEMPO CONSTANTE.
 *
 * Um `===` vaza, pelo tempo de resposta, quantos digitos iniciais estao
 * certos — e um codigo de seis digitos cai em poucas dezenas de tentativas
 * quando se pode medir prefixo. Com o contador por entrega isso ja seria
 * dificil de explorar, mas as duas guardas custam a mesma linha.
 *
 * Tamanhos diferentes sao recusados ANTES, porque `timingSafeEqual` exige
 * buffers do mesmo tamanho e lanca quando nao sao. Comparar o tamanho nao
 * vaza nada util: o tamanho do codigo e publico, esta escrito aqui em cima.
 */
export function codigoConfere(digitado: string, gravado: string): boolean {
  const a = Buffer.from(normalizarCodigoDigitado(digitado), 'utf8');
  const b = Buffer.from(gravado, 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * O codigo como o CLIENTE le na tela: "482 915".
 *
 * Um bloco de seis digitos e lido em voz alta com erro; dois de tres nao. A
 * quebra e so de exibicao — o que viaja e o que se compara continua sendo a
 * sequencia crua, e `normalizarCodigoDigitado` devolve o motoboy a ela.
 */
export function codigoParaLer(codigo: string): string {
  return `${codigo.slice(0, 3)} ${codigo.slice(3)}`;
}

/**
 * A ENTREGA SEM O CODIGO DA PORTA, para quem le a entrega pelo PEDIDO ou pela
 * CONTA (09/11/2026, correcao urgente).
 *
 * `include: { delivery: true }` na lista, no cursor e no detalhe de pedidos (e
 * na conta, e na resposta do pedido direto) devolvia a linha inteira de
 * `DeliveryOrder` — com `deliveryCode`, o numero que so o CLIENTE deve ter —
 * a todo mundo com `order.view` ou `bill.view`: dono, gerente, garcom,
 * cozinha, bar e caixa. Com ele, alguem da casa podia ajudar o motoboy a
 * marcar "Entreguei" sem estar na porta. O painel nunca leu o numero: o que
 * ele mostra do codigo (exige? sobrou quantas tentativas?) vem do modulo de
 * entregas, que ja reduz o numero a um booleano (`requiresCode`).
 *
 * `omit` e nao uma lista de colunas: a tela do pedido le dezenas de colunas
 * da entrega (endereco, rota, taxa, prazos, acerto), e uma lista escrita a
 * mao que esquecesse uma quebraria a tela calada. Quem PRECISA do numero
 * (conferir o que o motoboy digitou, mostrar ao cliente no acompanhamento)
 * le por `select` explicito no proprio modulo.
 */
export const DELIVERY_WITHOUT_DOOR_CODE = {
  omit: { deliveryCode: true },
} as const;
