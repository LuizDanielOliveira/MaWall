import type { Server } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { CourierLinkGuard } from './courier-link.guard';
import { CourierLinkPublicController } from './courier-link-public.controller';
import { CourierLinkService } from './courier-link.service';

/**
 * O PORTAL DESLIGADO E O TOKEN RUIM RESPONDEM A MESMA COISA.
 *
 * Duas paredes recusam a fronteira anonima do motoboy e ate 18/09/2026 elas se
 * denunciavam pelo corpo: o `ReleaseCapabilityGuard` respondia "Recurso
 * indisponivel" quando `COURIER_LINK` estava desligada e o `CourierLinkGuard`
 * respondia "Link nao encontrado" quando o token nao valia. Um token inventado
 * bastava para perguntar, e a resposta dizia se aquele restaurante tem o portal
 * ligado — o oraculo que o 404 (em vez de 403/503) existia justamente para
 * fechar.
 *
 * Medido NO CAMINHO HTTP REAL, e nao chamando guard por dentro: o corpo que
 * vaza e o que sai pelo socket, e e ele que o teste compara — status, headers
 * de conteudo e JSON, byte a byte.
 */
describe('o 404 do portal do entregador e um so', () => {
  let ligado: INestApplication;
  let desligado: INestApplication;

  /** Um token com a FORMA certa: assim o guard chega ao banco e nao ao regex. */
  const TOKEN = 'a'.repeat(43);

  function config(courierLink: boolean): ConfigService {
    const values: Record<string, unknown> = {
      NODE_ENV: 'test',
      DELIVERY_ENABLED: 'true',
      COURIER_LINK: courierLink ? 'true' : 'false',
    };
    return {
      get: jest.fn((key: string, fallback?: unknown) =>
        key in values ? values[key] : fallback,
      ),
    } as unknown as ConfigService;
  }

  async function boot(courierLink: boolean): Promise<INestApplication> {
    const prisma = {
      // Nenhuma linha para este hash: o token nao vale.
      courierRunToken: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const moduleRef = await Test.createTestingModule({
      controllers: [CourierLinkPublicController],
      providers: [
        CourierLinkGuard,
        TenantContextService,
        { provide: ConfigService, useValue: config(courierLink) },
        { provide: PrismaService, useValue: prisma },
        // O service nao chega a ser chamado: as duas recusas sao de guard.
        { provide: CourierLinkService, useValue: {} },
      ],
    }).compile();
    const app = moduleRef.createNestApplication();
    await app.init();
    return app;
  }

  beforeAll(async () => {
    ligado = await boot(true);
    desligado = await boot(false);
  });

  afterAll(async () => {
    await ligado.close();
    await desligado.close();
  });

  it('o portal desligado responde exatamente o que o token ruim responde', async () => {
    const comToken = await request(ligado.getHttpServer() as Server).get(
      `/public/v1/run/${TOKEN}`,
    );
    const semPortal = await request(desligado.getHttpServer() as Server).get(
      `/public/v1/run/${TOKEN}`,
    );

    expect(comToken.status).toBe(404);
    expect(semPortal.status).toBe(404);
    expect(semPortal.body).toEqual(comToken.body);
    expect(semPortal.headers['content-type']).toBe(
      comToken.headers['content-type'],
    );
    // E o texto e o do link, nunca o do catalogo de capacidades: "Recurso
    // indisponivel" aqui seria a propria denuncia.
    expect(comToken.body).toMatchObject({ message: 'Link não encontrado' });
    expect(JSON.stringify(semPortal.body)).not.toContain('indisponivel');
  });

  it('as escritas do portal contam a mesma historia', async () => {
    for (const caminho of [
      `/public/v1/run/${TOKEN}/position`,
      `/public/v1/run/${TOKEN}/tracking`,
      `/public/v1/run/${TOKEN}/return`,
      `/public/v1/run/${TOKEN}/stops/qualquer/arrived`,
      `/public/v1/run/${TOKEN}/stops/qualquer/delivered`,
      `/public/v1/run/${TOKEN}/stops/qualquer/payment`,
      // As ocorrencias (Entregas V3 4.5): o mesmo 404, token ruim ou portal
      // desligado.
      `/public/v1/run/${TOKEN}/stops/qualquer/incidents`,
      `/public/v1/run/${TOKEN}/incidents`,
      `/public/v1/run/${TOKEN}/incidents/qualquer/ack`,
    ]) {
      const comToken = await request(ligado.getHttpServer() as Server)
        .post(caminho)
        .send({});
      const semPortal = await request(desligado.getHttpServer() as Server)
        .post(caminho)
        .send({});

      expect(comToken.status).toBe(404);
      expect(semPortal.status).toBe(404);
      expect(semPortal.body).toEqual(comToken.body);
    }
  });

  it('o canal de mudancas (3.6) responde o mesmo 404 que a vista', async () => {
    const path = `/public/v1/run/${TOKEN}/changes?after=0`;
    const enabled = await request(ligado.getHttpServer() as Server).get(path);
    const disabled = await request(desligado.getHttpServer() as Server).get(
      path,
    );
    const vista = await request(ligado.getHttpServer() as Server).get(
      `/public/v1/run/${TOKEN}`,
    );
    expect(enabled.status).toBe(404);
    expect(disabled.status).toBe(404);
    expect(enabled.body).toEqual(disabled.body);
    expect(enabled.body).toEqual(vista.body);
  });

  it('o recibo e as corridas do portal (6.6) respondem o mesmo 404 que a vista', async () => {
    const vista = await request(ligado.getHttpServer() as Server).get(
      `/public/v1/run/${TOKEN}`,
    );
    for (const caminho of [
      `/public/v1/run/${TOKEN}/runs`,
      `/public/v1/run/${TOKEN}/runs/qualquer/receipt`,
    ]) {
      const enabled = await request(ligado.getHttpServer() as Server).get(
        caminho,
      );
      const disabled = await request(desligado.getHttpServer() as Server).get(
        caminho,
      );
      expect(enabled.status).toBe(404);
      expect(disabled.status).toBe(404);
      expect(enabled.body).toEqual(disabled.body);
      expect(enabled.body).toEqual(vista.body);
    }
  });

  it('o mapa privado nao distingue token invalido de portal desligado', async () => {
    const path = `/public/v1/run/${TOKEN}/stops/qualquer/journey`;
    const enabled = await request(ligado.getHttpServer() as Server).get(path);
    const disabled = await request(desligado.getHttpServer() as Server).get(
      path,
    );
    expect(enabled.status).toBe(404);
    expect(disabled.status).toBe(404);
    expect(enabled.body).toEqual(disabled.body);
  });
});
