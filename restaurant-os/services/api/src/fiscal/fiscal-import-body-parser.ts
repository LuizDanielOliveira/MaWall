import { json, type RequestHandler } from 'express';
import { FISCAL_CSV_MAX_TEXT_BYTES } from './fiscal-codes-csv';
import { csvInvalid } from './fiscal-errors';

/**
 * LIMITE DE CORPO PROPRIO para o CSV do contador (nota fiscal, passo F1).
 *
 * O parser do Nest fica em 100 KB, e o CSV inteiro viaja como texto dentro do
 * JSON. Um cardapio comum cabe nisso; o de uma casa grande, com GTIN e nome
 * longo, nao. O resto da API continua com o limite original.
 *
 * O limite cobre o teto do parser (512 KiB de texto) no PIOR escape do JSON:
 * um caractere de controle vira `\uXXXX` (1 byte vira 6), mais o envelope
 * `{"csv":...,"sha256":...}`. Assim todo texto ate o teto chega inteiro ao
 * servico, e o texto acima dele recebe o `CSV_TOO_LARGE` do parser, com
 * codigo e frase. So o corpo maior que este limite e recusado aqui, e mesmo assim
 * com o MESMO codigo, nunca com o 413 cru do express.
 *
 * Mesmo mecanismo de `payments/settlement/settlement-body-parser.ts`: casa
 * metodo e caminho (a previa e a importacao), e so entao troca o parser.
 */
const WORST_JSON_ESCAPE_FACTOR = 6;
const ENVELOPE_BYTES = 64 * 1024;

export const FISCAL_IMPORT_BODY_LIMIT_BYTES =
  FISCAL_CSV_MAX_TEXT_BYTES * WORST_JSON_ESCAPE_FACTOR + ENVELOPE_BYTES;

const parseFiscalImportJson = json({ limit: FISCAL_IMPORT_BODY_LIMIT_BYTES });

export const fiscalImportBodyParser: RequestHandler = (
  request,
  response,
  next,
) => {
  if (
    request.method === 'POST' &&
    /^\/api\/fiscal\/codes\/import(?:\/preview)?\/?$/u.test(request.path)
  ) {
    return parseFiscalImportJson(request, response, (error?: unknown) => {
      if (isTooLarge(error)) {
        const refusal = csvInvalid([{ line: 0, code: 'CSV_TOO_LARGE' }], 1);
        response
          .status(413)
          .json({ ...(refusal.getResponse() as object), statusCode: 413 });
        return;
      }
      next(error);
    });
  }
  next();
};

function isTooLarge(error: unknown) {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { type?: unknown }).type === 'entity.too.large'
  );
}
