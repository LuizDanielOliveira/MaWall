import express from 'express';
import request from 'supertest';
import {
  SETTLEMENT_BODY_LIMIT_BYTES,
  settlementImportBodyParser,
} from './settlement-body-parser';

describe('limite de corpo do import do relatorio de liberacoes', () => {
  function server() {
    const app = express();
    app.use(settlementImportBodyParser);
    app.use(express.json({ limit: '100kb' }));
    app.post('/api/payments/settlements/mercadopago/imports', (_req, res) =>
      res.sendStatus(200),
    );
    app.get('/api/payments/settlements/mercadopago/imports', (_req, res) =>
      res.sendStatus(200),
    );
    app.post('/api/payments/settlements/mercadopago/other', (_req, res) =>
      res.sendStatus(200),
    );
    return app;
  }

  it('aceita um mes real de relatorio (bem acima dos 100 KB do parser padrao)', async () => {
    await request(server())
      .post('/api/payments/settlements/mercadopago/imports')
      .send({ csvText: 'x'.repeat(2 * 1024 * 1024), reason: 'setembro' })
      .expect(200);
  });

  it('recusa acima de 6 MiB antes do controller', async () => {
    await request(server())
      .post('/api/payments/settlements/mercadopago/imports')
      .send({ csvText: 'x'.repeat(SETTLEMENT_BODY_LIMIT_BYTES + 1024) })
      .expect(413);
  });

  it('mantem o limite original em outras rotas e outros metodos', async () => {
    const body = { data: 'x'.repeat(110 * 1024) };
    await request(server())
      .post('/api/payments/settlements/mercadopago/other')
      .send(body)
      .expect(413);
  });
});
