import type { Server } from 'node:http';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { SignupAttemptStatus } from '@prisma/client';
import request from 'supertest';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import { MailService } from '../mail/mail.service';
import { TenantsService } from '../tenants/tenants.service';
import { SelfSignupController } from './self-signup.controller';
import { SelfSignupGuard } from './self-signup.guard';
import {
  SelfSignupService,
  type SelfSignupReceipt,
} from './self-signup.service';

/**
 * ONB-SELF-001 — a isca provada NO CAMINHO HTTP REAL, nao chamando o service
 * por dentro. O servidor de producao aplica um ValidationPipe global
 * (`whitelist + forbidNonWhitelisted + transform`, api.bootstrap.ts) que roda
 * ANTES do handler: qualquer validator no campo-isca (`@MaxLength(0)` era o
 * caso) responderia 400 nomeando o campo — resposta distinguivel de sucesso
 * que ensina o autor do robo a omitir a isca, e o branch do service viraria
 * codigo morto. Este spec monta o mesmo pipe do bootstrap e prende:
 *
 *  1. isca preenchida atravessa a pipe e devolve 202 IDENTICO ao de sucesso
 *     (mesmo status, mesmo corpo modulo clientRequestId), persistindo NADA;
 *  2. nenhum valor de isca — string longa, numero, objeto — consegue arrancar
 *     da pipe um 400 que a nomeie (regressao direta do achado);
 *  3. o hidden input vazio de um navegador real ('' e falsy) segue o caminho
 *     REAL de signup, entao gente nao cai na armadilha;
 *  4. a pipe esta VIVA no teste (campo desconhecido e e-mail invalido = 400),
 *     senao o 202 da isca seria um verde de mentira;
 *  5. funil desligado: 404 antes da pipe, ate para corpo invalido — um 400 de
 *     validacao numa rota "inexistente" confirmaria que ela existe.
 */

type PrismaMock = {
  signupAttempt: {
    create: jest.Mock;
    findUnique: jest.Mock;
    update: jest.Mock;
  };
};

const RECEIPT_MESSAGE =
  'Recebido. Se os dados estiverem corretos, o convite de ativacao chega no e-mail informado.';

function validBody(clientRequestId: string) {
  return {
    clientRequestId,
    restaurantName: 'Cantina da Prova',
    ownerName: 'Dona Fundadora',
    email: 'dona@exemplo.invalid',
  };
}

function createdRow(clientRequestId: string) {
  return {
    id: 'attempt-1',
    clientRequestId,
    operationFingerprint: 'f'.repeat(64),
    status: SignupAttemptStatus.RECEIVED,
    email: 'dona@exemplo.invalid',
    restaurantName: 'Cantina da Prova',
    ownerName: 'Dona Fundadora',
    onboardingRunId: 'self-signup-run',
    journal: [],
    provisionedAt: null,
  };
}

describe('POST /public/v1/signup — isca atravessa o ValidationPipe real', () => {
  let app: INestApplication;
  let appOff: INestApplication;
  let server: Server;
  let serverOff: Server;
  const prisma: PrismaMock = {
    signupAttempt: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue(undefined),
    },
    branch: {
      // MONEY-01: o convite resolve locale/fuso na primeira filial do tenant.
      findFirst: jest.fn().mockResolvedValue({
        locale: 'pt-BR',
        timezone: 'America/Sao_Paulo',
      }),
    },
  };
  const provision = jest.fn();
  const mailSend = jest.fn();

  function configWith(flag: string | undefined): ConfigService {
    return {
      get: jest.fn((key: string, fallback?: unknown) => {
        if (
          key === 'SELF_SERVICE_ONBOARDING' ||
          key === 'SELF_SIGNUP_ENABLED'
        ) {
          return flag ?? fallback;
        }
        return fallback;
      }),
    } as unknown as ConfigService;
  }

  async function bootApp(flag: string | undefined): Promise<INestApplication> {
    const moduleRef = await Test.createTestingModule({
      controllers: [SelfSignupController],
      providers: [
        SelfSignupService,
        SelfSignupGuard,
        { provide: ConfigService, useValue: configWith(flag) },
        { provide: PrismaService, useValue: prisma },
        TenantContextService,
        { provide: TenantsService, useValue: { provision } },
        { provide: MailService, useValue: { send: mailSend } },
      ],
    }).compile();
    const application = moduleRef.createNestApplication();
    // MESMA configuracao do bootstrap de producao (api.bootstrap.ts) — medir
    // com outra pipe seria medir um servidor que nao existe.
    application.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await application.init();
    return application;
  }

  beforeAll(async () => {
    app = await bootApp('true');
    appOff = await bootApp(undefined);
    server = app.getHttpServer() as Server;
    serverOff = appOff.getHttpServer() as Server;
  });

  afterAll(async () => {
    await app?.close();
    await appOff?.close();
  });

  beforeEach(() => {
    prisma.signupAttempt.create.mockReset();
    prisma.signupAttempt.findUnique.mockReset();
    prisma.signupAttempt.update.mockReset().mockResolvedValue(undefined);
    provision.mockReset().mockResolvedValue({
      id: 'tenant-1',
      name: 'Cantina da Prova',
      slug: 'cantina-da-prova',
      ownerEmail: 'dona@exemplo.invalid',
      onboardingRunId: 'self-signup-run',
      replayed: false,
      activation: {
        expiresAt: new Date('2026-08-08T12:00:00.000Z'),
        actionUrl: 'http://localhost:5173/conta/ativar?token=segredo',
      },
    });
    mailSend.mockReset().mockResolvedValue({
      status: 'SKIPPED_DISABLED',
      attemptId: 'mail-attempt-1',
      idempotencyKey: 'k'.repeat(64),
      providerMessageId: null,
    });
  });

  function assertNothingPersisted() {
    expect(prisma.signupAttempt.create).not.toHaveBeenCalled();
    expect(prisma.signupAttempt.update).not.toHaveBeenCalled();
    expect(prisma.signupAttempt.findUnique).not.toHaveBeenCalled();
    expect(provision).not.toHaveBeenCalled();
    expect(mailSend).not.toHaveBeenCalled();
  }

  it('isca preenchida: 202 IDENTICO ao de sucesso (corpo e cabecalhos), NADA persistido', async () => {
    // Caminho feliz primeiro, para ter o recibo canonico de comparacao.
    const successKey = 'chave-sucesso-01';
    prisma.signupAttempt.create.mockResolvedValue(createdRow(successKey));
    const success = await request(server)
      .post('/public/v1/signup')
      .send(validBody(successKey))
      .expect(202);
    expect(prisma.signupAttempt.create).toHaveBeenCalledTimes(1);
    const successReceipt = success.body as SelfSignupReceipt;
    expect(successReceipt).toEqual({
      status: 'RECEIVED',
      clientRequestId: successKey,
      message: RECEIPT_MESSAGE,
    });

    // Zera tudo: a partir daqui, QUALQUER toque em banco/provision/mail e furo.
    prisma.signupAttempt.create.mockReset();
    prisma.signupAttempt.findUnique.mockReset();
    prisma.signupAttempt.update.mockReset();
    provision.mockClear();
    mailSend.mockClear();

    const trapKey = 'chave-robo-00001';
    const trapped = await request(server)
      .post('/public/v1/signup')
      .send({ ...validBody(trapKey), website: 'http://spam.tld' })
      .expect(202);

    // Recibo identico ao de sucesso, modulo o eco da chave do cliente.
    expect(trapped.body).toEqual({
      ...successReceipt,
      clientRequestId: trapKey,
    });
    expect(trapped.headers['content-type']).toBe(
      success.headers['content-type'],
    );
    expect(trapped.headers['cache-control']).toBe(
      success.headers['cache-control'],
    );
    assertNothingPersisted();
  });

  it('nenhum valor de isca arranca da pipe um 400 que nomeie o campo (string longa, numero, objeto)', async () => {
    const payloads: unknown[] = [
      `http://spam.tld/${'x'.repeat(5000)}`,
      12345,
      { injected: true },
    ];
    for (const website of payloads) {
      const response = await request(server)
        .post('/public/v1/signup')
        .send({ ...validBody('chave-robo-00002'), website })
        .expect(202);
      expect((response.body as SelfSignupReceipt).status).toBe('RECEIVED');
      expect(JSON.stringify(response.body)).not.toContain('website');
    }
    assertNothingPersisted();
  });

  it('hidden input vazio de navegador real ("" e falsy) segue o caminho REAL de signup', async () => {
    const key = 'chave-humana-001';
    prisma.signupAttempt.create.mockResolvedValue(createdRow(key));

    const response = await request(server)
      .post('/public/v1/signup')
      .send({ ...validBody(key), website: '' })
      .expect(202);

    expect((response.body as SelfSignupReceipt).clientRequestId).toBe(key);
    expect(prisma.signupAttempt.create).toHaveBeenCalledTimes(1);
    expect(provision).toHaveBeenCalledTimes(1);
    expect(mailSend).toHaveBeenCalledTimes(1);
  });

  it('a pipe esta viva: campo desconhecido e e-mail invalido morrem em 400 antes do service', async () => {
    await request(server)
      .post('/public/v1/signup')
      .send({ ...validBody('chave-valida-001'), campoDesconhecido: true })
      .expect(400);
    await request(server)
      .post('/public/v1/signup')
      .send({ ...validBody('chave-valida-002'), email: 'nao-e-email' })
      .expect(400);
    assertNothingPersisted();
  });

  it('funil desligado: 404 antes da pipe, ate para corpo invalido ou isca preenchida', async () => {
    // Guard roda ANTES da pipe: se um corpo invalido devolvesse 400 aqui, a
    // validacao confirmaria a existencia da rota que o 404 tenta esconder.
    await request(serverOff)
      .post('/public/v1/signup')
      .send(validBody('chave-valida-003'))
      .expect(404);
    await request(serverOff)
      .post('/public/v1/signup')
      .send({ ...validBody('chave-robo-00003'), website: 'http://spam.tld' })
      .expect(404);
    await request(serverOff)
      .post('/public/v1/signup')
      .send({ lixo: 'total' })
      .expect(404);
    assertNothingPersisted();
  });
});
