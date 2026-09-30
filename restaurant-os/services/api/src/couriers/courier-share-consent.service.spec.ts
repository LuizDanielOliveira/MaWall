import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../database/prisma.service';
import { CourierShareConsentService } from './courier-share-consent.service';

/**
 * O consentimento e do TRABALHADOR e vale so para a propria ficha: o token da
 * corrida decide tenant, filial e entregador; aceitar grava versao + instante;
 * retirar limpa os DOIS (meio consentimento nao existe).
 */

const RUN = {
  linkId: 'link-1',
  tenantId: 't1',
  branchId: 'b1',
  courierId: 'c1',
};
const AGORA = new Date('2026-10-05T18:00:00.000Z');

type CourierRow = {
  id: string;
  tenantId: string;
  branchId: string;
  shareWithCustomersConsentVersion: string | null;
  shareWithCustomersConsentAt: Date | null;
};

function buildWorld(couriers: CourierRow[]) {
  const rows = couriers.map((c) => ({ ...c }));
  const find = (where: Record<string, unknown>) =>
    rows.find(
      (r) =>
        r.tenantId === where.tenantId &&
        r.branchId === where.branchId &&
        r.id === where.id,
    ) ?? null;
  const prisma = {
    courier: {
      findFirst: jest.fn((args: { where: Record<string, unknown> }) => {
        const hit = find(args.where);
        return Promise.resolve(
          hit
            ? {
                shareWithCustomersConsentVersion:
                  hit.shareWithCustomersConsentVersion,
                shareWithCustomersConsentAt: hit.shareWithCustomersConsentAt,
              }
            : null,
        );
      }),
      updateMany: jest.fn(
        (args: {
          where: Record<string, unknown>;
          data: Record<string, unknown>;
        }) => {
          const hit = find(args.where);
          if (!hit) return Promise.resolve({ count: 0 });
          Object.assign(hit, args.data);
          return Promise.resolve({ count: 1 });
        },
      ),
    },
  };
  return { prisma: prisma as unknown as PrismaService, rows, mocks: prisma };
}

describe('CourierShareConsentService', () => {
  it('aceitar grava versao + instante NA PROPRIA ficha e devolve o estado', async () => {
    const world = buildWorld([
      {
        id: 'c1',
        tenantId: 't1',
        branchId: 'b1',
        shareWithCustomersConsentVersion: null,
        shareWithCustomersConsentAt: null,
      },
    ]);
    const svc = new CourierShareConsentService(world.prisma);
    await expect(svc.read(RUN)).resolves.toEqual({
      accepted: false,
      consentVersion: null,
      consentAt: null,
    });
    const depois = await svc.record(
      RUN,
      { accepted: true, consentVersion: 'share-v1' },
      AGORA,
    );
    expect(depois).toEqual({
      accepted: true,
      consentVersion: 'share-v1',
      consentAt: AGORA.toISOString(),
    });
    expect(world.mocks.courier.updateMany).toHaveBeenCalledWith({
      where: { tenantId: 't1', branchId: 'b1', id: 'c1' },
      data: {
        shareWithCustomersConsentVersion: 'share-v1',
        shareWithCustomersConsentAt: AGORA,
      },
    });
  });

  it('retirar limpa as DUAS colunas', async () => {
    const world = buildWorld([
      {
        id: 'c1',
        tenantId: 't1',
        branchId: 'b1',
        shareWithCustomersConsentVersion: 'share-v1',
        shareWithCustomersConsentAt: AGORA,
      },
    ]);
    const svc = new CourierShareConsentService(world.prisma);
    await expect(
      svc.record(RUN, { accepted: false, consentVersion: 'share-v1' }, AGORA),
    ).resolves.toEqual({
      accepted: false,
      consentVersion: null,
      consentAt: null,
    });
    expect(world.rows[0]).toMatchObject({
      shareWithCustomersConsentVersion: null,
      shareWithCustomersConsentAt: null,
    });
  });

  it('versao sem data (ou data sem versao) NAO conta como consentimento', async () => {
    const world = buildWorld([
      {
        id: 'c1',
        tenantId: 't1',
        branchId: 'b1',
        shareWithCustomersConsentVersion: 'share-v1',
        shareWithCustomersConsentAt: null,
      },
    ]);
    await expect(
      new CourierShareConsentService(world.prisma).read(RUN),
    ).resolves.toEqual({
      accepted: false,
      consentVersion: null,
      consentAt: null,
    });
  });

  it('o token de outra filial nao alcanca esta ficha: 404 (que o filtro do portal uniformiza)', async () => {
    const world = buildWorld([
      {
        id: 'c1',
        tenantId: 't1',
        branchId: 'b2',
        shareWithCustomersConsentVersion: null,
        shareWithCustomersConsentAt: null,
      },
    ]);
    const svc = new CourierShareConsentService(world.prisma);
    await expect(svc.read(RUN)).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      svc.record(RUN, { accepted: true, consentVersion: 'v1' }, AGORA),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(world.rows[0].shareWithCustomersConsentVersion).toBeNull();
  });
});
