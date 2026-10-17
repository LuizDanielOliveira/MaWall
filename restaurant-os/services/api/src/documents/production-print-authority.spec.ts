import type { ExecutionContext, INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Server } from 'node:http';
import request from 'supertest';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UsersService } from '../users/users.service';
import { ProductionPrintController } from './production-print.controller';
import { ProductionPrintService } from './production-print.service';

describe('Production print reprint HTTP authority', () => {
  let app: INestApplication;
  let permissions: string[];
  const reprint = jest.fn().mockResolvedValue({ claimed: true });

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [ProductionPrintController],
      providers: [
        { provide: ProductionPrintService, useValue: { reprint } },
        { provide: UsersService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate(context: ExecutionContext) {
          const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
          req.user = {
            sub: 'operator',
            email: 'operator@example.invalid',
            tenantId: 'tenant',
            branchId: 'branch',
            authVersion: 1,
          };
          req.authUser = {
            id: req.user.sub,
            email: req.user.email,
            tenantId: req.user.tenantId,
            branchId: req.user.branchId,
            authVersion: req.user.authVersion,
            permissions,
          } as AuthenticatedRequest['authUser'];
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  beforeEach(() => reprint.mockClear());
  afterAll(async () => app?.close());

  for (const [route, destinationPermission] of [
    ['kitchen-ticket', 'document.print_kitchen'],
    ['bar-ticket', 'document.print_bar'],
    ['order-receipt', 'document.print_bill'],
  ]) {
    it(`${route}: printing authority alone cannot repeat a physical dispatch`, async () => {
      permissions = [destinationPermission];
      await request(app.getHttpServer() as Server)
        .post(`/documents/${route}/target/dispatch/reprint`)
        .send({})
        .expect(403);
      expect(reprint).not.toHaveBeenCalled();
    });

    it(`${route}: reprint authority cannot cross the destination boundary`, async () => {
      permissions = ['document.reprint'];
      await request(app.getHttpServer() as Server)
        .post(`/documents/${route}/target/dispatch/reprint`)
        .send({})
        .expect(403);
      expect(reprint).not.toHaveBeenCalled();
    });

    it(`${route}: both permissions reach the reprint protocol`, async () => {
      permissions = [destinationPermission, 'document.reprint'];
      await request(app.getHttpServer() as Server)
        .post(`/documents/${route}/target/dispatch/reprint`)
        .send({})
        .expect(201);
      expect(reprint).toHaveBeenCalledTimes(1);
    });
  }
});
