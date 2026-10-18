import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { FISCAL_CSV_MAX_TEXT_BYTES } from './fiscal-codes-csv';
import {
  FISCAL_IMPORT_BODY_LIMIT_BYTES,
  fiscalImportBodyParser,
} from './fiscal-import-body-parser';

describe('limite de corpo do CSV do contador', () => {
  function server() {
    const app = express();
    app.use(fiscalImportBodyParser);
    app.use(express.json({ limit: '100kb' }));
    for (const path of [
      '/api/fiscal/codes/import',
      '/api/fiscal/codes/import/preview',
      '/api/fiscal/profile',
    ]) {
      app.post(path, (req, res) =>
        res.json({
          size: String((req.body as { csv?: string }).csv ?? '').length,
        }),
      );
    }
    return app;
  }

  it('aceita na previa e na importacao um CSV bem acima dos 100 KB do parser padrao', async () => {
    for (const path of [
      '/api/fiscal/codes/import',
      '/api/fiscal/codes/import/preview',
    ]) {
      const response = await request(server())
        .post(path)
        .send({ csv: 'x'.repeat(400 * 1024) })
        .expect(200);
      expect(response.body).toEqual({ size: 400 * 1024 });
    }
  });

  it('o texto no teto do parser chega inteiro mesmo no pior escape do JSON', async () => {
    // Caractere de controle vira \uXXXX: 512 KiB de texto viram 3 MiB de
    // corpo. Chegando inteiro, quem recusa o que passa do teto e o parser,
    // com CSV_TOO_LARGE, nunca o 413 cru.
    const csv = String.fromCharCode(1).repeat(FISCAL_CSV_MAX_TEXT_BYTES);
    expect(Buffer.byteLength(JSON.stringify({ csv }))).toBeGreaterThan(
      FISCAL_CSV_MAX_TEXT_BYTES * 6,
    );
    const response = await request(server())
      .post('/api/fiscal/codes/import/preview')
      .send({ csv })
      .expect(200);
    expect(response.body).toEqual({ size: FISCAL_CSV_MAX_TEXT_BYTES });
  });

  it('acima do limite recusa antes do controller com o mesmo codigo do CSV grande', async () => {
    const response = await request(server())
      .post('/api/fiscal/codes/import')
      .send({ csv: 'x'.repeat(FISCAL_IMPORT_BODY_LIMIT_BYTES + 1024) })
      .expect(413);
    expect(response.body).toEqual({
      statusCode: 413,
      code: 'FISCAL_CSV_INVALID',
      message: 'O arquivo nao pode ser lido assim. Nada foi gravado.',
      errorCount: 1,
      errors: [{ line: 0, code: 'CSV_TOO_LARGE' }],
    });
  });

  it('mantem o limite original nas outras rotas fiscais', async () => {
    await request(server())
      .post('/api/fiscal/profile')
      .send({ csv: 'x'.repeat(110 * 1024) })
      .expect(413);
  });

  it('esta ligado no bootstrap da API, antes do parser do Nest e das rotas', () => {
    // Sem a ligacao, a previa e a importacao reais respondem 413 sem codigo
    // FISCAL_* acima de 100 KB, e este middleware nao protege nada.
    const bootstrap = readFileSync(
      join(__dirname, '..', 'api.bootstrap.ts'),
      'utf8',
    );
    const wired = bootstrap.indexOf('app.use(fiscalImportBodyParser);');
    expect(wired).toBeGreaterThan(-1);
    expect(wired).toBeLessThan(bootstrap.indexOf('app.useGlobalPipes('));
    expect(wired).toBeLessThan(bootstrap.indexOf('await app.listen('));
  });
});
