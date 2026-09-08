import express from 'express';
import request from 'supertest';
import { studioLayoutBodyParser } from './studio-layout-body-parser';

describe('Scoped 3D HTTP body limit', () => {
  function server() {
    const app = express();
    app.use(studioLayoutBodyParser);
    app.use(express.json({ limit: '100kb' }));
    app.put('/api/floor-maps/:id/studio', (_req, res) => res.sendStatus(200));
    app.put('/api/floor-maps/:id/layout', (_req, res) => res.sendStatus(200));
    app.post('/api/floor-maps/:id/studio', (_req, res) => res.sendStatus(200));
    return app;
  }
  it('accepts a realistic 500-object payload above the classic 100KB boundary', async () => {
    await request(server())
      .put('/api/floor-maps/map-1/studio')
      .send({
        layout: {
          objects: Array.from({ length: 500 }, (_, id) => ({
            id,
            appearance: 'graphic'.repeat(80),
          })),
        },
      })
      .expect(200);
  });
  it('rejects oversized studio bodies before the controller', async () => {
    await request(server())
      .put('/api/floor-maps/map-1/studio')
      .send({ layout: 'x'.repeat(801 * 1024) })
      .expect(413);
  });
  it('retains the original limit on classic routes and unrelated methods', async () => {
    const body = { data: 'x'.repeat(110 * 1024) };
    await request(server())
      .put('/api/floor-maps/map-1/layout')
      .send(body)
      .expect(413);
    await request(server())
      .post('/api/floor-maps/map-1/studio')
      .send(body)
      .expect(413);
  });
});
