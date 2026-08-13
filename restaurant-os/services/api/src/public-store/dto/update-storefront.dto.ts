import {
  IsBoolean,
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
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  /**
   * Pedido do link entra direto na cozinha, ou espera alguém aceitar?
   * O padrão do sistema é aceite humano; ligar isto é uma escolha do dono que
   * só faz sentido com alguém olhando a tela.
   */
  @IsOptional()
  @IsBoolean()
  autoAccept?: boolean;

  /**
   * As duas modalidades da loja. Existiam no banco desde o começo e nunca
   * tiveram caminho de escrita: a entrega nasce desligada, então o link público
   * inteiro — cotação, endereço, taxa, corrida — era código inalcançável, e a
   * retirada nasce ligada sem que o dono conseguisse desligá-la.
   */
  @IsOptional()
  @IsBoolean()
  acceptsDelivery?: boolean;

  @IsOptional()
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
   */
  @IsOptional()
  @IsBoolean()
  defensiveMode?: boolean;
}
