import { PublicOrderPaymentIntent } from '@prisma/client';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Max,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';

export class PublicOrderModifierDto {
  @IsString()
  @MaxLength(64)
  modifierId!: string;

  @IsInt()
  @Min(1)
  @Max(10)
  quantity!: number;
}

export class PublicOrderItemDto {
  @IsString()
  @MaxLength(64)
  productId!: string;

  /**
   * Complementos escolhidos. Só ids e quantidades — o PREÇO nunca vem daqui,
   * pelo mesmo motivo do troco e da taxa de entrega: quem calcula é o servidor.
   * O teto de 20 impede uma linha com centenas de escolhas inflar o ticket.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => PublicOrderModifierDto)
  modifiers?: PublicOrderModifierDto[];

  @IsInt()
  @Min(1)
  // Teto por linha. O teto do pedido inteiro é configurável por filial; este
  // existe para que uma única linha não consiga expressar 5.000 unidades.
  @Max(20)
  quantity!: number;

  @IsOptional()
  @IsString()
  @MaxLength(280)
  note?: string;
}

/**
 * O CARTÃO DEPOIS DE CIFRADO — e a fronteira do escopo PCI é a lista de campos
 * desta classe.
 *
 * NÃO HÁ `number`, `expMonth`, `expYear`, `cvv`, `holder` NEM `taxId` AQUI, e a
 * ausência é a feature: o número do cartão, a validade, o código de segurança,
 * o nome e o CPF do portador entram no cifrador do provedor DENTRO do navegador
 * (chave pública do PagBank) e o que chega neste servidor é `encrypted`, um
 * blob opaco que só o provedor abre. Enquanto isso for verdade, a empresa fica
 * FORA do escopo do PCI-DSS. Um campo a mais aqui — nem que fosse "só os quatro
 * últimos dígitos" — é um dado de portador a mais atravessando o nosso
 * processo, e o custo disso não é um bug: é uma auditoria.
 *
 * ELE NÃO É PERSISTIDO EM LUGAR NENHUM. `canonicalIdempotencyRequest` remove
 * este campo antes de o kernel gravar o `request` no journal — se não
 * removesse, o blob ficaria no banco, no backup e na réplica. E ele também sai
 * da identidade do pedido pelo motivo prático: é de uso único, então a
 * retentativa legítima traz um blob NOVO com o mesmo `clientRequestId`, e um
 * pedido que mudou de identidade a cada tentativa colidiria na idempotência.
 */
export class PublicOrderCardDto {
  /**
   * O blob. `@MaxLength` é defesa de recurso e não de fraude: sem teto, esta
   * rota anônima repassaria megabytes ao provedor a cada requisição. O piso de
   * 32 recusa o campo vazio ou preenchido com lixo curto antes de gastar uma
   * ida à rede — o SDK do PagBank produz algo bem maior que isso.
   */
  @IsString()
  @MinLength(32)
  @MaxLength(8_192)
  encrypted!: string;

  /**
   * Parcelas escolhidas. O teto REAL é a política da filial
   * (`publicOrderCardMaxInstallments`), conferida no serviço; o 12 daqui é o
   * limite do vocabulário, para um corpo montado à mão não pedir 900 parcelas
   * e fazer a divisão do piso por parcela virar zero.
   */
  @IsInt()
  @Min(1)
  @Max(12)
  installments!: number;

  /**
   * Identificador do 3-D Secure concluído no navegador — nunca a senha do
   * cliente, que só existe dentro do iframe do banco emissor.
   *
   * Opcional porque nem todo emissor participa do protocolo: o SDK devolve
   * `AUTH_NOT_SUPPORTED` e seguir sem autenticação é legítimo (o risco do
   * chargeback fica com a loja, e é por isso que a política de 3DS é uma
   * decisão declarada, não um default silencioso).
   */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  authenticationId?: string | null;
}

export class CreatePublicOrderDto {
  /**
   * Idempotência do duplo-toque, gerada pelo cliente.
   *
   * Deliberadamente FORA do `IdempotencyService`: aquele conta chaves ambíguas
   * por tenant sem separar origem anônima da origem do operador, e ao atingir o
   * teto TODO comando idempotente do tenant passa a receber 429 — inclusive
   * fluxo de pagamento. Aqui a colisão bate numa `@@unique` e devolve a linha
   * que já existe.
   */
  @IsUUID('4')
  clientRequestId!: string;

  @IsString()
  @MaxLength(80)
  customerName!: string;

  @IsString()
  @MaxLength(24)
  customerPhone!: string;

  @IsOptional()
  @IsString()
  @MaxLength(400)
  note?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => PublicOrderItemDto)
  items!: PublicOrderItemDto[];

  /**
   * Retirada ou entrega. O `channel` do pedido sai DAQUI — antes era
   * `TAKEAWAY` fixo, o que fazia todo pedido de entrega virar retirada em
   * silencio, mesmo com a entrega ligada na filial.
   */
  @IsIn(['PICKUP', 'DELIVERY'])
  fulfillment!: 'PICKUP' | 'DELIVERY';

  /**
   * A cotacao de entrega, assinada e congelada por `POST /quote`.
   *
   * OBRIGATORIO quando `fulfillment === "DELIVERY"` — a validacao vive no
   * servico, e nao aqui, porque depende de outro campo e porque a mensagem
   * precisa dizer o que fazer ("confirme o endereco"), nao apenas que faltou.
   *
   * Endereco, coordenada, precisao, distancia e TAXA saem daqui de dentro.
   * Nenhum deles tem campo proprio no corpo: se tivesse, o cliente escolheria
   * quanto pagar de entrega, que e a mesma falha que o troco calculado no
   * servidor evita do outro lado.
   */
  @IsOptional()
  @IsString()
  @MaxLength(4_096)
  quoteToken?: string;

  /**
   * Como o cliente vai pagar. OBRIGATORIO e sem default: sem isso o pedido
   * chega na cozinha e alguem descobre na porta que ninguem sabe como receber.
   */
  @IsEnum(PublicOrderPaymentIntent)
  paymentIntent!: PublicOrderPaymentIntent;

  /**
   * Com quanto o cliente vai pagar em dinheiro. O TROCO nao vem daqui — ele e
   * calculado pelo servidor. Se viesse do corpo, bastaria declarar "paguei com
   * 200, devolva 195" num pedido de R$ 5 para transformar o entregador num
   * caixa eletronico.
   *
   * Ausente ou `null` significa "levo contado", que e resposta legitima.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_MONEY_INPUT_CENTS)
  cashTenderedCents?: number;

  /** Ex.: "vou pagar com nota de 100". Texto livre, sanitizado. */
  @IsOptional()
  @IsString()
  @MaxLength(140)
  paymentIntentNote?: string;

  /**
   * PARA QUANDO. Ausente significa "para agora", que e o comportamento de todo
   * pedido que existe hoje.
   *
   * ISO com fuso, e nao "HH:MM": o cliente pode estar em outro fuso que o da
   * loja (viajando, ou com o aparelho errado), e um horario sem fuso obrigaria
   * o servidor a adivinhar de quem e o relogio. As tres travas — antecedencia
   * minima, teto de dias e a agenda da filial — vivem no servico, porque
   * dependem de dados da loja que o DTO nao conhece.
   */
  @IsOptional()
  @IsISO8601()
  scheduledFor?: string;

  /**
   * Isca. Campo invisível no formulário: gente não preenche, robô preenche
   * tudo. Preenchido, a resposta é indistinguível de sucesso e nada é gravado —
   * responder com erro ensinaria o autor do robô a contornar.
   */
  @IsOptional()
  @IsString()
  @MaxLength(0)
  website?: string;

  /**
   * Milissegundos desde a abertura da tela, medido no cliente.
   *
   * É uma barreira de custo, não uma prova: dá para forjar. Vale porque robô de
   * formulário genérico envia em menos de um segundo, e três segundos não
   * atrapalham ninguém que realmente escolheu comida.
   *
   * CONTINUA `@IsOptional` NO DTO, E ISSO É PROPOSITAL. Recusar aqui devolveria
   * 400 com a lista de campos faltando — que é um mapa de como passar. A
   * ausência é tratada em `looksAutomated`, onde a resposta é indistinguível
   * de sucesso. A validação diz o formato; a decisão é do serviço.
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  elapsedMs?: number;

  /**
   * Token do captcha, quando a instalação tiver captcha configurado.
   *
   * `@IsOptional` PELO MESMO MOTIVO DO `elapsedMs`: recusar aqui devolveria 400
   * com a lista de campos faltando, que é um mapa de como passar. Quem decide é
   * `CaptchaService` + `captchaAdmission`, onde a ausência tem o mesmo destino
   * de um token inválido — e onde a política sabe distinguir "o provedor disse
   * não" de "o provedor não respondeu".
   *
   * O TAMANHO É A ÚNICA COISA VALIDADA AQUI, e é uma defesa de recurso, não de
   * fraude: sem teto, esta rota anônima viraria um amplificador que repassa
   * megabytes para o `siteverify` do provedor a cada requisição.
   *
   * NÃO ENTRA NA IDENTIDADE DO PEDIDO. `canonicalIdempotencyRequest` remove
   * este campo junto com `elapsedMs`: o token é de uso único e muda a cada
   * tentativa, então mantê-lo faria a retentativa legítima (mesmo
   * `clientRequestId`, token novo) ser lida como OUTRO pedido e colidir na
   * idempotência. Ele mede a sessão, não a comida.
   */
  @IsOptional()
  @IsString()
  @MaxLength(4_096)
  captchaToken?: string;

  /**
   * O CARTÃO — já cifrado pelo navegador, e SÓ isso.
   *
   * Ver `PublicOrderCardDto`. Ausente em todo pedido que não é `CARD_ONLINE`;
   * obrigatório quando é (a exigência mora no serviço, que conhece a política
   * da filial, e não aqui).
   */
  @IsOptional()
  @ValidateNested()
  @Type(() => PublicOrderCardDto)
  card?: PublicOrderCardDto;
}
