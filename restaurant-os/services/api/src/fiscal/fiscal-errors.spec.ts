import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  csvInvalid,
  rethrowFiscalCodesWriteError,
  rethrowFiscalStorageError,
} from './fiscal-errors';

/** O que o Postgres responde, como o Prisma embrulha. */
function storageError(message: string) {
  return new Prisma.PrismaClientUnknownRequestError(message, {
    clientVersion: 'test',
  });
}

function rethrown(error: unknown): unknown {
  try {
    rethrowFiscalStorageError(error);
  } catch (caught: unknown) {
    return caught;
  }
  throw new Error('rethrowFiscalStorageError devolveu sem lancar');
}

describe('as recusas do cadastro fiscal', () => {
  it('a CHECK fiscal e o NUL viram 400 com codigo, nunca 500', () => {
    for (const message of [
      'new row for relation "CategoryFiscalCode" violates check constraint "CategoryFiscalCode_ncm_check"',
      'ERROR: invalid byte sequence for encoding "UTF8": 0x00',
      'db error: ERROR: 22021',
    ]) {
      const error = rethrown(storageError(message));
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'FISCAL_STORAGE_REJECTED',
      });
    }
  });

  it('o resto do banco passa intacto (a CHECK de outra tabela e outro erro)', () => {
    const outraTabela = storageError(
      'new row for relation "Order" violates check constraint "Order_total_check"',
    );
    expect(rethrown(outraTabela)).toBe(outraTabela);
    const qualquer = new Error('connection reset');
    expect(rethrown(qualquer)).toBe(qualquer);
  });

  it('a corrida na gravacao dos codigos vira 409 com codigo, nunca 500', () => {
    const known = (code: string, meta?: Record<string, unknown>) =>
      new Prisma.PrismaClientKnownRequestError('corrida', {
        code,
        clientVersion: 'test',
        meta,
      });
    const caught = (error: unknown) => {
      try {
        rethrowFiscalCodesWriteError(error);
      } catch (thrown: unknown) {
        return thrown;
      }
      throw new Error('rethrowFiscalCodesWriteError devolveu sem lancar');
    };
    // Indice unico e FK pelo Prisma, e os mesmos pelo SQL cru (P2010).
    for (const error of [
      known('P2002'),
      known('P2003'),
      known('P2010', { code: '23505' }),
      known('P2010', { code: '23503' }),
    ]) {
      const conflict = caught(error);
      expect(conflict).toBeInstanceOf(ConflictException);
      expect((conflict as ConflictException).getResponse()).toMatchObject({
        code: 'FISCAL_CODES_CONFLICT',
      });
    }
    // A CHECK continua 400 com codigo; o resto passa intacto.
    expect(
      caught(
        storageError(
          'new row for relation "ProductFiscalCode" violates check constraint "ProductFiscalCode_cfop_check"',
        ),
      ),
    ).toBeInstanceOf(BadRequestException);
    const outroSql = known('P2010', { code: '40001' });
    expect(caught(outroSql)).toBe(outroSql);
  });

  it('a frase de reserva so fala de linha quando ha linha apontada', () => {
    const porLinha = csvInvalid(
      [{ line: 3, code: 'CSV_PRODUCT_NOT_FOUND', column: 'PRODUTO' }],
      1,
    ).getResponse();
    expect(porLinha).toMatchObject({
      code: 'FISCAL_CSV_INVALID',
      line: 3,
      message: 'O arquivo tem linhas para corrigir. Nada foi gravado.',
    });
    const arquivo = csvInvalid(
      [{ line: 0, code: 'CSV_TOO_LARGE' }],
      1,
    ).getResponse();
    expect(arquivo).toMatchObject({
      code: 'FISCAL_CSV_INVALID',
      message: 'O arquivo nao pode ser lido assim. Nada foi gravado.',
    });
    expect('line' in (arquivo as object)).toBe(false);
  });
});
