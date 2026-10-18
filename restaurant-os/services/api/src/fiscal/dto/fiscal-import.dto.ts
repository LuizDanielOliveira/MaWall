import { IsOptional, IsString } from 'class-validator';

/**
 * O CORPO DA PREVIA E DA IMPORTACAO do CSV do contador.
 *
 * `csv` e o arquivo inteiro, como texto, dentro do JSON — mesmo formato do
 * import do relatorio de liberacoes, pelo mesmo motivo: o recibo de
 * idempotencia canonicaliza um JSON com uma string sem caminho novo.
 *
 * Sem `@MaxLength`, `@MinLength` nem formato aqui, de proposito: o validador
 * recusaria antes com um 400 sem codigo FISCAL_*. O texto vazio e o grande
 * demais sao do parser (`CSV_EMPTY`, `CSV_TOO_LARGE`, com a frase da tela), e
 * o hash que nao e o desta previa sai `FISCAL_CSV_CHANGED`. O corpo so abre
 * nestas duas rotas, com limite proprio (`fiscal-import-body-parser.ts`).
 *
 * `expectedSha256` e o hash que a previa devolveu. Na importacao, quando vem,
 * o servico confere que o texto e o MESMO que o operador viu na previa.
 */
export class FiscalCodesImportDto {
  @IsString()
  csv!: string;

  @IsOptional()
  @IsString()
  expectedSha256?: string;
}
