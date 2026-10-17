import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { FiscalFieldError } from './fiscal-codes';
import type { FiscalCsvIssue } from './fiscal-codes-csv';
import type { ProfileFieldError } from './fiscal-profile-rules';

/**
 * AS RECUSAS DO CADASTRO FISCAL, sempre com CODIGO estruturado.
 *
 * A tela traduz pelo codigo (`operatorErrors.codes.<CODIGO>` em
 * `apps/web/src/lib/operator-error.ts`) e explica em portugues simples; a
 * `message` e so a frase de reserva, curta, para quem le o corpo cru. Erro do
 * provedor nunca vira 500: o CEP fora do ar e 503 com codigo proprio.
 *
 * `fields` (perfil e codigos) e `errors` (CSV) dizem ONDE: campo e motivo, ou
 * linha, coluna e motivo. `line` e a primeira linha recusada do CSV, inteira,
 * para a tela ler com `serverErrorInteger`.
 */
export const FISCAL_ERROR = {
  ACTIVE_BRANCH_REQUIRED: 'ACTIVE_BRANCH_REQUIRED',
  PROFILE_INVALID: 'FISCAL_PROFILE_INVALID',
  PRODUCTION_CLOSED: 'FISCAL_PRODUCTION_CLOSED',
  ENABLED_PROFILE_LOCKED: 'FISCAL_ENABLED_PROFILE_LOCKED',
  CODES_INVALID: 'FISCAL_CODES_INVALID',
  CATEGORY_NOT_FOUND: 'FISCAL_CATEGORY_NOT_FOUND',
  PRODUCT_NOT_FOUND: 'FISCAL_PRODUCT_NOT_FOUND',
  POSTAL_CODE_INVALID: 'FISCAL_POSTAL_CODE_INVALID',
  POSTAL_CODE_NOT_FOUND: 'FISCAL_POSTAL_CODE_NOT_FOUND',
  POSTAL_CODE_UNAVAILABLE: 'FISCAL_POSTAL_CODE_UNAVAILABLE',
  CSV_INVALID: 'FISCAL_CSV_INVALID',
  CSV_CHANGED: 'FISCAL_CSV_CHANGED',
  CODES_CONFLICT: 'FISCAL_CODES_CONFLICT',
  STORAGE_REJECTED: 'FISCAL_STORAGE_REJECTED',
} as const;

export function activeBranchRequired() {
  return new BadRequestException({
    code: FISCAL_ERROR.ACTIVE_BRANCH_REQUIRED,
    message: 'Escolha uma filial para cuidar da nota fiscal.',
  });
}

export function profileInvalid(fields: ProfileFieldError[]) {
  return new BadRequestException({
    code: FISCAL_ERROR.PROFILE_INVALID,
    message: 'Confira os campos marcados do emitente.',
    fields,
  });
}

export function productionClosed() {
  return new ConflictException({
    code: FISCAL_ERROR.PRODUCTION_CLOSED,
    message: 'Producao ainda nao liberada. A filial segue em homologacao.',
  });
}

export function enabledProfileLocked(fields: string[]) {
  return new ConflictException({
    code: FISCAL_ERROR.ENABLED_PROFILE_LOCKED,
    message: 'Nota ligada: estes dados nao podem ficar vazios nem mudar.',
    fields,
  });
}

export function codesInvalid(fields: FiscalFieldError[]) {
  return new BadRequestException({
    code: FISCAL_ERROR.CODES_INVALID,
    message: 'Confira os codigos fiscais marcados.',
    fields,
  });
}

export function categoryNotFound() {
  return new NotFoundException({
    code: FISCAL_ERROR.CATEGORY_NOT_FOUND,
    message: 'Categoria nao encontrada nesta filial.',
  });
}

export function productNotFound() {
  return new NotFoundException({
    code: FISCAL_ERROR.PRODUCT_NOT_FOUND,
    message: 'Produto nao encontrado nesta filial.',
  });
}

export function postalCodeInvalid() {
  return new BadRequestException({
    code: FISCAL_ERROR.POSTAL_CODE_INVALID,
    message: 'O CEP tem 8 numeros.',
  });
}

export function postalCodeNotFound() {
  return new NotFoundException({
    code: FISCAL_ERROR.POSTAL_CODE_NOT_FOUND,
    message: 'CEP nao encontrado. Confira ou preencha a mao.',
  });
}

export function postalCodeUnavailable() {
  return new ServiceUnavailableException({
    code: FISCAL_ERROR.POSTAL_CODE_UNAVAILABLE,
    message: 'CEP sem resposta agora. Tente de novo ou preencha a mao.',
  });
}

export function csvInvalid(errors: FiscalCsvIssue[], total: number) {
  const first = errors.find((issue) => issue.line > 0);
  return new BadRequestException({
    code: FISCAL_ERROR.CSV_INVALID,
    // Sem linha apontada, o problema e o arquivo inteiro (vazio, grande
    // demais, sem a coluna TIPO): a frase nao fala de linha.
    message: first
      ? 'O arquivo tem linhas para corrigir. Nada foi gravado.'
      : 'O arquivo nao pode ser lido assim. Nada foi gravado.',
    ...(first ? { line: first.line } : {}),
    errorCount: total,
    errors,
  });
}

export function csvChanged() {
  return new ConflictException({
    code: FISCAL_ERROR.CSV_CHANGED,
    message: 'O arquivo mudou desde a previa. Escolha o arquivo de novo.',
  });
}

/**
 * Outra gravacao mudou os codigos entre o plano e a escrita. O cadastro de
 * codigos e serializado por filial (`lockBranchFiscalCodes`), entao isto so
 * sobra para quem escreve fora dessa trava: a categoria ou o produto apagado
 * pelo cardapio no meio da importacao. Nunca 500: a tela pede para reabrir.
 */
export function codesConflict() {
  return new ConflictException({
    code: FISCAL_ERROR.CODES_CONFLICT,
    message: 'Outra pessoa mudou os codigos agora. Abra de novo.',
  });
}

/** Chave unica (23505) e chave estrangeira (23503), pelo Prisma ou cru. */
const CONFLICT_PRISMA_CODES = new Set(['P2002', 'P2003', 'P2025']);
const CONFLICT_SQLSTATES = new Set(['23505', '23503']);

/**
 * A gravacao dos codigos (tela ou CSV): a corrida vira 409 com codigo, e o
 * resto segue para `rethrowFiscalStorageError`. So embrulha escrita nas
 * tabelas de codigos, entao toda chave violada aqui e delas.
 */
export function rethrowFiscalCodesWriteError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const sqlState = (error.meta as { code?: unknown } | undefined)?.code;
    if (
      CONFLICT_PRISMA_CODES.has(error.code) ||
      (error.code === 'P2010' &&
        typeof sqlState === 'string' &&
        CONFLICT_SQLSTATES.has(sqlState))
    ) {
      throw codesConflict();
    }
  }
  return rethrowFiscalStorageError(error);
}

/**
 * A CHECK do banco recusou (23514), ou o texto trouxe um byte que o Postgres
 * nao guarda (22021, o NUL). O servico confere tudo antes, entao isto so
 * acontece se as duas regras divergirem; mesmo assim a tela recebe 400 com
 * codigo, nunca 500. So as CHECKs das tres tabelas fiscais contam; o 22021
 * conta porque esta funcao so embrulha gravacao nas tabelas fiscais.
 */
const FISCAL_CHECK_VIOLATION =
  /violates check constraint\W{0,4}(?:BranchFiscalProfile|CategoryFiscalCode|ProductFiscalCode)_\w+/u;
const INVALID_TEXT_BYTE =
  /\b22021\b|invalid byte sequence for encoding\W{0,4}UTF8\W{0,4}: 0x00/u;

export function rethrowFiscalStorageError(error: unknown): never {
  if (
    (error instanceof Prisma.PrismaClientKnownRequestError ||
      error instanceof Prisma.PrismaClientUnknownRequestError) &&
    (FISCAL_CHECK_VIOLATION.test(error.message) ||
      INVALID_TEXT_BYTE.test(error.message))
  ) {
    throw new BadRequestException({
      code: FISCAL_ERROR.STORAGE_REJECTED,
      message: 'Algum dado fiscal esta fora do formato. Confira e salve.',
    });
  }
  throw error;
}
