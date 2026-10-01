import { Type } from 'class-transformer';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsLatitude,
  IsLongitude,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CUSTOMER_CONTEXT_SHAPE } from '../public-order-context';

/**
 * Quais modalidades exigem endereco na cotacao: so a ENTREGA. Retirada e
 * mesa nao tem para onde ir, e obrigar CEP nelas pediria um dado que ninguem
 * vai usar — a mensagem de erro falaria de geocodificacao para quem so quer
 * validar um cupom no balcao ou na mesa.
 */
function cotaEndereco(dto: { fulfillment?: string }): boolean {
  return dto.fulfillment !== 'PICKUP' && dto.fulfillment !== 'TABLE';
}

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

export class PublicQuoteItemDto {
  @IsUUID()
  productId!: string;

  @IsInt()
  @Min(1)
  @Max(100)
  quantity!: number;
}

export class PublicQuoteDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PublicQuoteItemDto)
  items?: PublicQuoteItemDto[];

  @IsOptional()
  @IsIn(['v5'])
  orderProtocol?: 'v5';

  @IsOptional()
  @IsString()
  @Matches(CUSTOMER_CONTEXT_SHAPE)
  @MaxLength(80)
  customerContextRef?: string;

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

  /**
   * A MODALIDADE desta cotacao (D1).
   *
   * Ausente significa `DELIVERY` — que e o que toda tela existente pede hoje, e
   * por isso a ausencia nao pode significar outra coisa. Ele existe para a
   * RETIRADA conseguir cotar: quem busca no balcao tambem digita cupom, e sem
   * esta chave a unica forma de precificar um desconto de retirada seria pedir
   * um CEP que ninguem vai usar.
   *
   * A consequencia de porta (§3 do plano) e vinculante: com `PICKUP` a rota NAO
   * pode gastar geocoder nem consumir o teto agregado da filial — preview de
   * retirada nao custa dinheiro de terceiro e nao pode gastar a cota de quem
   * esta cotando entrega de verdade.
   *
   * `TABLE` (Loja App v5, D5) cota EXATAMENTE como `PICKUP`: sem geocoder, sem
   * taxa, so o cupom. A mesa nao tem endereco para onde ir, e o token que sai
   * daqui e o mesmo envelope de retirada que o `POST /orders` com
   * `fulfillment: 'TABLE'` aceita — um so formato para as duas modalidades
   * sem endereco, em vez de dois tokens que a primeira correcao faz divergir.
   */
  @IsOptional()
  @IsIn(['PICKUP', 'DELIVERY', 'TABLE'])
  fulfillment?: 'PICKUP' | 'DELIVERY' | 'TABLE';

  /**
   * 8 digitos. Com ou sem hifen: `normalizePostalCode` limpa.
   *
   * Exigido em toda cotacao de ENTREGA e dispensado na de retirada. A condicao
   * e explicita em vez de `@IsOptional` solto: uma cotacao de entrega sem CEP
   * passaria pela validacao e falharia la dentro, com uma mensagem sobre
   * geocodificacao para um cliente que so esqueceu de digitar o CEP.
   */
  @ValidateIf((dto: PublicQuoteDto) => cotaEndereco(dto))
  @IsString()
  @MaxLength(16)
  postalCode!: string;

  @ValidateIf((dto: PublicQuoteDto) => cotaEndereco(dto))
  @IsString()
  @MaxLength(12)
  number!: string;

  /**
   * O CODIGO DIGITADO PELO CLIENTE. Cru — `normalizeCouponCode` limpa.
   *
   * O que ele NAO e: dinheiro. O cliente informa um codigo e o servidor decide
   * quanto ele vale, do mesmo jeito que o cliente informa um endereco e o
   * servidor decide quanto custa levar ate la. O valor sai daqui dentro do
   * token assinado e o `POST /orders` nao aceita desconto pelo corpo.
   *
   * 32 e folgado de proposito para um codigo promocional; o teto existe para
   * limitar o que atravessa a fronteira, nao para validar o formato — validar
   * formato aqui devolveria 400 para codigo malformado e 200 para codigo
   * inexistente, que e exatamente a distincao que esta frente nao pode dar.
   */
  @IsOptional()
  @IsString()
  @MaxLength(32)
  couponCode?: string;

  /**
   * O SUBTOTAL DA SACOLA COMO A TELA A SOMA. Previsao, nunca dinheiro.
   *
   * O servidor precisa dele para responder "quanto este cupom tira?" ANTES de
   * existir pedido — e nao ha pedido nenhum numa cotacao. O numero nao e
   * confiavel e nao precisa ser: nada e gravado aqui, e o desconto que vale e
   * recalculado no envio contra o cardapio, item a item. Quem informar um
   * subtotal inflado consegue exatamente uma coisa: uma previsao errada na
   * propria tela.
   *
   * O teto acompanha o do pedido (`publicOrderMaxTotalCents` chega a milhoes de
   * centavos nas lojas grandes); 100 milhoes e o ponto em que o numero deixa de
   * ser uma sacola e passa a ser um teste de estouro.
   */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(MAX_MONEY_INPUT_CENTS)
  subtotalCents?: number;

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
