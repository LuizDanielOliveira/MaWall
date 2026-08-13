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
}
