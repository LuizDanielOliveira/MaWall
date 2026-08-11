import { Type } from 'class-transformer';
import {
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class PublicQuotePinDto {
  @IsLatitude()
  latitude!: number;

  @IsLongitude()
  longitude!: number;
}

export class PublicQuoteGpsDto {
  @IsLatitude()
  latitude!: number;

  @IsLongitude()
  longitude!: number;

  /**
   * O raio de erro que o PROPRIO aparelho declara.
   *
   * Obrigatorio de proposito: sem ele, uma leitura de antena de celular chega
   * indistinguivel de uma leitura de satelite, e a hierarquia de precisao
   * (`pickCoordinate`) confiaria num ponto a quilometros da casa.
   */
  @IsNumber()
  @Min(0)
  @Max(100_000)
  accuracyMeters!: number;
}

export class PublicQuoteDto {
  /**
   * SESSAO DE CARRINHO emitida pelo payload da loja (`GET /s/:slug`).
   *
   * `@IsOptional` de proposito, e por DUAS razoes distintas:
   *
   *  1. Uma aba ja aberta (ou uma tela em cache) nao conhece o campo. Exigi-lo
   *     de uma vez quebraria a cotacao de entrega de quem esta escolhendo comida
   *     agora — o defeito seria nosso, e o cliente veria uma loja que parou de
   *     entregar sem motivo.
   *  2. Recusar aqui devolveria 400 nomeando o campo que falta, que e um mapa
   *     de como passar. Quem decide e o servico, que trata ausencia e forjadura
   *     de formas diferentes.
   *
   * Ausente e tolerado e CONTADO; invalido ou de outra loja e recusado. A
   * troca para obrigatorio e uma medicao, nao um palpite: quando o contador de
   * "sem sessao" zerar, o `@IsOptional` sai.
   */
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  cartSession?: string;

  /** 8 digitos. Com ou sem hifen: `normalizePostalCode` limpa. */
  @IsString()
  @MaxLength(16)
  postalCode!: string;

  @IsString()
  @MaxLength(12)
  number!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  complement?: string;

  /** "Portao verde ao lado da farmacia" — o que salva quando o mapa erra a porta. */
  @IsOptional()
  @IsString()
  @MaxLength(140)
  reference?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => PublicQuotePinDto)
  pin?: PublicQuotePinDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => PublicQuoteGpsDto)
  gps?: PublicQuoteGpsDto;

  /**
   * A cotacao ANTERIOR desta mesma tela, quando existe.
   *
   * Nao muda nada no caminho normal — ele continua consultando o provedor e
   * emitindo token novo. Serve ao caminho degradado: se o teto agregado da
   * filial estourou, `DeliveryQuoteService.reuse` devolve esta cotacao quando
   * os insumos que decidem a taxa sao os mesmos, e o cliente termina o pedido
   * em vez de bater numa porta fechada. Token invalido, de outra loja, vencido
   * ou de outro endereco simplesmente nao e reaproveitado.
   *
   * O limite acompanha `verifyQuoteToken`, que recusa acima de 4.096.
   */
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  quoteToken?: string;
}
