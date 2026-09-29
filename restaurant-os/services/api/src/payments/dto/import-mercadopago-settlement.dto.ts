import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { SETTLEMENT_MAX_TEXT_BYTES } from '../settlement/mercadopago-released-money.parser';

/**
 * O CORPO DO IMPORT DO RELATORIO DE LIBERACOES.
 *
 * `csvText` e o arquivo inteiro, como texto, dentro do JSON — e nao multipart.
 * O interceptor de idempotencia canonicaliza o corpo para o fingerprint do
 * recibo, e um JSON com uma string e o formato que ele ja sabe canonicalizar;
 * multipart exigiria um caminho novo de recibo so para esta rota. O teto vem
 * do parser (5 MiB) e o parser de corpo por rota abre 6 MiB para o envelope.
 *
 * `reason` tem piso de 8 caracteres pela mesma licao de
 * `refund-dead-letter.dto.ts`: este campo e o que sobra para o proximo humano,
 * e um campo que aceita "t" nao cobra nada.
 *
 * `expectedSha256` e o hash que a TELA calculou do arquivo antes de enviar.
 * Quando vem, o servico o compara com o hash do texto recebido: se um proxy,
 * uma normalizacao de fim de linha ou um corte no caminho mudar um byte, a
 * importacao e recusada em vez de gravar um relatorio que nao e o que o
 * operador viu.
 *
 * A validacao mora aqui E no servico, regra escrita da casa.
 */
export class ImportMercadoPagoSettlementDto {
  @IsString()
  @MinLength(20)
  @MaxLength(SETTLEMENT_MAX_TEXT_BYTES)
  csvText!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  @Matches(/^[\w .()-]+\.csv$/iu)
  fileName?: string;

  @IsString()
  @MinLength(8)
  @MaxLength(200)
  reason!: string;

  @IsOptional()
  @IsString()
  @Matches(/^[0-9a-f]{64}$/u)
  expectedSha256?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/u;

/** Janela de dias (`YYYY-MM-DD`, inclusiva) da leitura por dia. */
export class SettlementDaysQueryDto {
  @IsString()
  @Matches(DAY)
  from!: string;

  @IsString()
  @Matches(DAY)
  to!: string;
}

export class SettlementImportsQueryDto {
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class SettlementEntriesQueryDto {
  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(500)
  limit = 100;
}
