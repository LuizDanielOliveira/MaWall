import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  MAX_MONEY_INPUT_CENTS,
  MAX_PUBLIC_ORDER_CENTS,
} from '@restaurant-os/money-core';

export class UpdateStorefrontDto {
  /*
   * OS BOOLEANOS DA OPERACAO usam `@ValidateIf`, e nao `@IsOptional()`, pelo
   * mesmo motivo escrito nos blocos de `theme` e `acceptsVoucher` abaixo: o
   * segundo pula a validacao para `undefined` E para `null`, e `null` nao
   * significa nada em nenhum destes cinco — nao existe "sem entrega" nem "sem
   * autoaceite", so ligado e desligado.
   *
   * Aqui isso ja era 500 em producao, e nao apenas ambiguidade. `enabled`,
   * `autoAccept`, `acceptsDelivery` e `acceptsPickup` sao gravados com
   * `input.X !== undefined` no servico, entao `null` passava pelo validador,
   * satisfazia a condicao e chegava ao Prisma numa coluna `Boolean NOT NULL` —
   * um erro de servidor por um corpo que a fronteira tinha aceitado, quando a
   * resposta certa era 400. `defensiveMode` so e lido como `=== true` e por
   * isso nao quebrava, mas carregava a mesma ambiguidade e nao ha razao para
   * ele ser o unico com regra diferente.
   *
   * Ausente continua sendo "nao mexe".
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  enabled?: boolean;

  /**
   * Pedido do link entra direto na cozinha, ou espera alguém aceitar?
   * O padrão do sistema é aceite humano; ligar isto é uma escolha do dono que
   * só faz sentido com alguém olhando a tela.
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  autoAccept?: boolean;

  /**
   * As duas modalidades da loja. Existiam no banco desde o começo e nunca
   * tiveram caminho de escrita: a entrega nasce desligada, então o link público
   * inteiro — cotação, endereço, taxa, corrida — era código inalcançável, e a
   * retirada nasce ligada sem que o dono conseguisse desligá-la.
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  acceptsDelivery?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  acceptsPickup?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PUBLIC_ORDER_CENTS)
  minOrderCents?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(240)
  prepMinutesMin?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(240)
  prepMinutesMax?: number;

  /**
   * O TEMA DA VITRINE — claro, escuro, ou o do aparelho do cliente.
   *
   * Existia no CSS desde sempre e nunca teve caminho de escrita: o escuro
   * entrava sozinho por `prefers-color-scheme`, com os mesmos tokens do sistema
   * de gestão, e o dono não tinha como dizer que a loja dele é clara.
   *
   * `@IsIn` e não `@IsEnum` porque o que entra pela API é o vocabulário
   * MINÚSCULO da vitrine, o mesmo que sai no payload público — o enum do banco
   * é interno e pode ganhar valores sem quebrar quem já integrou.
   */
  /*
   * `@ValidateIf` e nao `@IsOptional()`: o segundo pula a validacao para
   * `undefined` E para `null`, e `null` aqui nao significa nada — nao existe
   * 'sem tema'. Pior, ele chegaria ao servico, que faz
   * `input.theme !== undefined` e entao `.toUpperCase()` — um 500 por um corpo
   * que o validador tinha aceitado. Ausente continua sendo 'nao mexe'.
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['light', 'dark', 'auto'])
  theme?: 'light' | 'dark' | 'auto';

  /**
   * PIX ONLINE — lido em quatro lugares do serviço de pedidos e sem NENHUM
   * caminho de escrita até aqui. O dono não conseguia ligar pré-pagamento pela
   * interface: só com SQL direto no banco.
   *
   * ATÉ 25/08/2026 este campo era inofensivo: `release-capabilities.ts` forçava
   * `PUBLIC_PIX_ONLINE=false` em produção, então o payload público devolvia
   * `pix: 'disabled'` mesmo com o modo gravado. Ligar aqui não anunciava nada.
   *
   * ISSO MUDOU, E É A COISA MAIS IMPORTANTE DESTE COMENTÁRIO. Com o canário do
   * Pix (motivo em `release-capabilities.ts`), a capacidade de release deixou
   * de ser a trava — e este campo passou a ser a ÚNICA chave entre o canário e
   * um cliente anônimo pagando pelo link público. A leitura em
   * `public-store.controller.ts` é literalmente
   * `release.PUBLIC_PIX_ONLINE ? (modo ?? 'DISABLED') : 'disabled'`.
   *
   * O default de coluna é `DISABLED` e continua sendo, de propósito: o canário
   * autorizado é UM pagamento de R$ 0,01 no PDV, do dono para a própria conta.
   * Abrir a vitrine é outra decisão, depois da conciliação D+1 — e agora ela
   * cabe inteira nesta linha, sem passar por deploy nenhum. Quem for mudar isto
   * para `OFFERED`/`REQUIRED` está expondo cliente real, não configurando.
   *
   * E NÃO É HIPOTÉTICO. Ao preparar o canário, a produção foi conferida: das 13
   * filiais, 12 estavam em `DISABLED` e UMA (filial `Mel`, conta
   * `resturante-da-melissa`, 2 links no ar, não pausada) estava em `OFFERED` —
   * configurada enquanto a capacidade de release ainda era parede, portanto sem
   * efeito nenhum e sem ninguém perceber. Ela foi devolvida a `DISABLED` antes
   * do merge, com o valor anterior anotado para reabrir depois da conciliação.
   * A lição que fica: configuração escrita atrás de uma parede não é inofensiva
   * — ela é uma decisão adiada, que vence sozinha no dia em que a parede cair.
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['DISABLED', 'OFFERED', 'REQUIRED'])
  onlinePixMode?: 'DISABLED' | 'OFFERED' | 'REQUIRED';

  /**
   * Acima de quanto o pré-pagamento é exigido. `0` = nunca por valor.
   * Só tem efeito com `onlinePixMode: 'REQUIRED'`.
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(MAX_PUBLIC_ORDER_CENTS)
  prepayAboveCents?: number;

  /**
   * VALE-REFEIÇÃO NA PORTA (Sodexo, Alelo, VR, Ticket).
   *
   * Booleano, e não um enum de três estados como `onlinePixMode`: não existe
   * "exigir vale". Exigir uma bandeira de benefício excluiria todo mundo que
   * não trabalha com carteira assinada, e aqui não há pré-pagamento a
   * orquestrar — a maquininha sai com o entregador de qualquer forma.
   *
   * Nasce `false` no schema e continua assim até a filial ligar: anunciar vale
   * sem credenciamento com a operadora manda o entregador até a porta para
   * descobrir lá que a maquininha recusa.
   *
   * `@ValidateIf` e não `@IsOptional()`, pelo motivo já escrito no bloco de
   * `theme` acima: o segundo pula a validação para `undefined` E para `null`, e
   * `null` aqui não significa nada — não existe "sem vale". Ele chegaria ao
   * serviço, passaria pelo `!== undefined` e viraria `publicOrderAcceptsVoucher:
   * null` numa coluna `NOT NULL` — um 500 por um corpo que o validador tinha
   * aceitado. Ausente continua sendo "não mexe".
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  acceptsVoucher?: boolean;

  /**
   * CARTÃO PAGO DENTRO DO LINK.
   *
   * Booleano e não um enum de três estados como `onlinePixMode`: não existe
   * "exigir cartão". Quem quer o dinheiro antes de produzir já tem o Pix, que
   * cai na conta na hora, sem taxa de adquirente e sem contestação; exigir
   * cartão seria escolher a forma mais cara para a loja e a única que pode
   * virar chargeback meses depois.
   *
   * Ligar aqui NÃO faz a loja anunciar cartão. A capability
   * `PUBLIC_CARD_ONLINE` continua por cima — hard-off em produção até
   * BLK-CARD-001 (provedor, KYC, 3DS, antifraude, escopo PCI) ser aprovado por
   * gente —, e o payload público devolve `card: null` enquanto ela estiver
   * fechada. A configuração fica pronta e a capacidade continua sendo decisão
   * de release, exatamente como no Pix.
   *
   * `@ValidateIf` e não `@IsOptional()` pelo motivo já escrito no topo da
   * classe: `null` chegaria ao serviço, passaria pelo `!== undefined` e viraria
   * um `null` numa coluna `NOT NULL` — 500 por um corpo que o validador tinha
   * aceitado.
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  acceptsOnlineCard?: boolean;

  /**
   * AS TRÊS FORMAS QUE SE PAGAM NA PORTA — dinheiro, cartão e Pix na entrega.
   *
   * Elas ganharam interruptor porque uma loja pode decidir que só recebe pago
   * dentro do link: sem troco na rua, sem maquininha com o entregador, sem
   * ninguém cobrando na porta. Antes disso a decisão não existia — as três eram
   * aceitas sempre, por construção, e a única forma de recusá-las era despublicar
   * a loja.
   *
   * ELAS NASCEM `true` NO SCHEMA, ao contrário do vale e do cartão acima. Não é
   * inconsistência: aquelas duas são formas NOVAS, que ninguém pode passar a
   * prometer sem ter combinado com uma operadora. Estas três já estavam
   * vendendo em toda filial desde o primeiro dia, e nascer desligadas fecharia
   * todas as lojas do sistema no dia do deploy.
   *
   * DESLIGAR AS QUATRO AO MESMO TEMPO SEM LIGAR NADA ONLINE é recusado pelo
   * serviço, não aqui: a regra olha o ESTADO FINAL da filial (o que já está
   * gravado mais o que este corpo muda), e um DTO só enxerga o corpo. Ver
   * `assertAlgumaFormaDePagamento`.
   *
   * `@ValidateIf` e não `@IsOptional()` pelo motivo já escrito no topo da
   * classe: `null` chegaria ao serviço, passaria pelo `!== undefined` e viraria
   * um `null` numa coluna `NOT NULL`.
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  acceptsCashOnDelivery?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  acceptsCardOnDelivery?: boolean;

  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  acceptsPixOnDelivery?: boolean;

  /**
   * O PEDIDO PAGO ONLINE SÓ CHEGA À LOJA DEPOIS QUE O DINHEIRO ENTRA.
   *
   * Ligado, o ticket de Pix ou cartão no link nasce RETIDO: fora da fila, sem
   * aviso em tempo real, sem aceite automático. A liquidação da cobrança é quem
   * o entrega à loja. Ele continua expirando no mesmo prazo — quem não pagou
   * não virou pedido.
   *
   * SÓ VALE PARA QUEM PAGA AGORA. Reter um pedido que vai ser pago na porta
   * seria segurar para sempre um pagamento que, por definição, só acontece na
   * entrega — por isso ligar isto sem ligar Pix ou cartão online não muda nada,
   * e não é erro: é uma loja preparando a configuração antes de vincular a
   * conta de recebimento.
   *
   * Booleano e não enum: ou a loja produz antes de receber, ou não produz. Não
   * há terceiro estado — "às vezes" já existe e chama-se
   * `publicOrderOnlinePixMode: REQUIRED` com `prepayAboveCents`, que decide
   * QUANDO exigir pagamento; este campo decide o que fazer com o pedido
   * ENQUANTO ele não foi pago.
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  paymentFirst?: boolean;

  /**
   * Teto de parcelas oferecido no link. `1` = só à vista.
   *
   * O máximo de 12 não é limite do provedor (ele aceita 24): é o ponto em que
   * "parcelar" deixa de ser decisão de venda e vira erro de digitação — 24x de
   * um almoço não é política, é um zero a mais. O mínimo é 1 e não 0 pelo
   * motivo escrito no bloco dos tetos: aqui zero não desligaria nada, ele
   * apagaria a única quantidade de parcelas que sempre existe (à vista).
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  cardMaxInstallments?: number;

  /**
   * Piso por parcela, em centavos. `0` desliga o piso.
   *
   * Diferente do teto acima, aqui o zero É uma política legítima ("parcele o
   * que quiser") — e é por isso que a tela diz isso com todas as letras em vez
   * de chamar de "desligado".
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PUBLIC_ORDER_CENTS)
  cardMinInstallmentCents?: number;

  /** `null` limpa o aviso; ausente mantém o que está lá. */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(200)
  notice?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(500)
  logoUrl?: string | null;

  /*
   * IDENTIDADE DA LOJA. `null` limpa o campo; ausente nao mexe — a mesma
   * semantica de `notice`, para a tela nao precisar aprender duas regras.
   */
  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(500)
  coverUrl?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(280)
  description?: string | null;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(24)
  contactPhone?: string | null;

  /*
   * OS TETOS, AGORA GRAVAVEIS.
   *
   * O MAXIMO de cada campo impede que um erro de digitacao vire um limite que
   * nunca dispara: um teto de 1.000.000 pedidos/hora e indistinguivel de teto
   * nenhum, e ninguem descobre que digitou um zero a mais ate o dia do ataque.
   *
   * O `0` NAO TEM A MESMA SEMANTICA NOS OITO, e uma versao anterior deste
   * comentario afirmava que sim ("semantica ja uniforme neste modulo"). Estava
   * errado, e a mentira era perigosa em duas direcoes:
   *
   *  - `hourlyCap`, `hourlyValueCapCents`, `changeHourlyCapCents`,
   *    `quoteHourlyCap` e `autoAcceptHourlyCap` sao lidos como `if (teto > 0)`.
   *    Ali `0` DESLIGA mesmo.
   *  - `maxOrderCents` e comparado como `subtotal > teto`
   *    (`public-order.service.ts`). Com `0`, NENHUMA sacola passa: o campo nao
   *    desliga, ele FECHA A LOJA. Por isso o minimo aqui e 1 — quem quiser
   *    parar de vender despublica o link, que e explicito e reversivel.
   *  - `maxChangeCents` e comparado como `troco > teto` (`payment-intent.ts`).
   *    Com `0` a loja passa a nao levar troco nenhum. Isso e uma politica real
   *    ("so valor exato ou cartao"), entao `0` continua valendo — mas nao como
   *    "desligado", e a tela diz isso com todas as letras.
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  hourlyCap?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  hourlyValueCapCents?: number;

  /** `1` e nao `0`: ver o bloco acima — zero aqui fecha a loja, nao desliga. */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_PUBLIC_ORDER_CENTS)
  maxOrderCents?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  maxItems?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  maxChangeCents?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_PUBLIC_ORDER_CENTS)
  changeHourlyCapCents?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  quoteHourlyCap?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  autoAcceptHourlyCap?: number;

  /**
   * MODO DEFENSIVO: um gesto que aplica o conjunto conservador inteiro.
   *
   * Nao e um estado guardado — e um atalho de escrita. Guardar "estou em modo
   * defensivo" criaria uma segunda verdade sobre os mesmos tetos, e as duas
   * divergiriam na primeira vez que alguem ajustasse um campo direto.
   *
   * `@ValidateIf` e nao `@IsOptional()`: ver o bloco no topo da classe.
   */
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  defensiveMode?: boolean;
}
