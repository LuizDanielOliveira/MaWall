import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * "HH:MM" em 24 h. O MESMO formato que o banco exige por CHECK
 * (`BranchOpeningHours_opensAt_format`).
 *
 * A validacao existe nos DOIS lugares de proposito: aqui ela produz a mensagem
 * que o humano le e aponta o campo; la ela vale para qualquer caminho que
 * escape do DTO (script de migracao, console do Prisma, integracao futura). Um
 * "25:00" gravado nao quebra nada na hora — quebra na noite em que a loja nao
 * abre.
 */
const HHMM = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

export class OpeningWindowDto {
  /** 0 = domingo ... 6 = sabado, igual a `Date.getDay()`. */
  @IsInt()
  @Min(0)
  @Max(6)
  weekday!: number;

  @IsString()
  @Matches(HHMM, { message: 'Use HH:MM entre 00:00 e 23:59' })
  opensAt!: string;

  @IsString()
  @Matches(HHMM, { message: 'Use HH:MM entre 00:00 e 23:59' })
  closesAt!: string;
}

/**
 * A semana INTEIRA de uma vez, e nao uma faixa por requisicao.
 *
 * A tela edita a grade toda; salvar faixa a faixa deixaria a filial com meia
 * grade se a rede caisse no meio — e meia grade e uma loja que fecha na hora
 * errada, nao um erro visivel. Aqui a substituicao e atomica: ou a semana nova
 * inteira vale, ou a antiga continua valendo.
 *
 * O teto de 21 e tres faixas por dia: cafe, almoco e jantar. Acima disso nao e
 * horario de funcionamento, e outra coisa.
 */
export class ReplaceOpeningHoursDto {
  @IsArray()
  @ArrayMaxSize(21)
  @ValidateNested({ each: true })
  @Type(() => OpeningWindowDto)
  windows!: OpeningWindowDto[];
}

export class OpeningExceptionDto {
  /** "AAAA-MM-DD" no fuso da filial. */
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Use AAAA-MM-DD' })
  date!: string;

  @IsBoolean()
  closed!: boolean;

  /** Obrigatorios quando `closed = false` — o banco tambem recusa sem eles. */
  @IsOptional()
  @IsString()
  @Matches(HHMM, { message: 'Use HH:MM entre 00:00 e 23:59' })
  opensAt?: string;

  @IsOptional()
  @IsString()
  @Matches(HHMM, { message: 'Use HH:MM entre 00:00 e 23:59' })
  closesAt?: string;

  /** "Feriado", "Confraternizacao da equipe". */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  note?: string;
}

/**
 * A pausa manual: "estamos lotados, volto em 40 min".
 *
 * MINUTOS, e nao um instante: o gerente pensa em "quarenta minutos", nao em
 * "20:47". Receber o instante obrigaria a tela a calcular com o relogio do
 * aparelho, e um celular com a hora errada pausaria a loja ate ontem — ou seja,
 * nao pausaria nada.
 *
 * O teto de 480 min (8 h) existe porque acima disso nao e pausa: e a loja
 * fechada, e para isso ha excecao por data, que a tela do cliente sabe
 * explicar.
 */
export class PauseStorefrontDto {
  @IsInt()
  @Min(0)
  @Max(480)
  minutes!: number;

  @IsOptional()
  @IsString()
  @MaxLength(140)
  reason?: string;
}
