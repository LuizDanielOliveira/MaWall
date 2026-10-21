import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA, HEADERS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import {
  ReleaseCapabilityGuard,
  REQUIRED_RELEASE_CAPABILITY,
} from '../config/release-capability.guard';
import { handlerOf } from '../testing/controller-metadata';
import { ChannelFinanceController } from './channel-finance.controller';
import { PermissionGuard } from '../auth/guards/permission.guard';

/**
 * O DEFEITO QUE ESTE SPEC PRENDE (29/08/2026).
 *
 * `@RequireReleaseCapability('INTEGRATION_WRITES_ENABLED')` estava na CLASSE, e
 * a capability nasce `false` — ela exige `INTEGRATION_WRITES_ENABLED=true` E
 * `INTEGRATION_SYNC_ENABLED='true'` (`config/release-capabilities.ts`). Efeito:
 * os OITO GETs de relatorio financeiro respondiam 404 em qualquer ambiente sem
 * escrita de integracao ligada. Bloqueante da homologacao do modulo Financial,
 * que e demonstrada PELA TELA — e a tela e leitura.
 *
 * As provas abaixo sao de COMPORTAMENTO: rodam o guard de verdade contra o
 * handler de verdade, com um ConfigService que responde o ambiente. Um teste de
 * metadado ("o decorator esta no metodo X") passaria mesmo com o guard preso na
 * classe, que e exatamente o caso que produziu o 404.
 */

/** Ambiente onde a escrita de integracao esta DESLIGADA (o default do repo). */
const ESCRITA_DESLIGADA: Record<string, unknown> = {};

/** O unico par que liga `INTEGRATION_WRITES_ENABLED` (as duas chaves contam). */
const ESCRITA_LIGADA: Record<string, unknown> = {
  INTEGRATION_WRITES_ENABLED: 'true',
  INTEGRATION_SYNC_ENABLED: 'true',
};

function guardWith(env: Record<string, unknown>) {
  const config = { get: (key: string) => env[key] };
  return new ReleaseCapabilityGuard(config as never, new Reflector());
}

function contextFor(method: keyof ChannelFinanceController): ExecutionContext {
  return {
    getHandler: () => handlerOf(ChannelFinanceController.prototype, method),
    getClass: () => ChannelFinanceController,
  } as unknown as ExecutionContext;
}

/** Guards que o Nest aplicaria a esta rota: os da classe + os do metodo. */
function guardChain(method: keyof ChannelFinanceController): unknown[] {
  const classe =
    (Reflect.getMetadata(
      GUARDS_METADATA,
      ChannelFinanceController,
    ) as unknown[]) ?? [];
  const metodo =
    (Reflect.getMetadata(
      GUARDS_METADATA,
      handlerOf(ChannelFinanceController.prototype, method),
    ) as unknown[]) ?? [];
  return [...classe, ...metodo];
}

const LEITURAS = [
  'sales',
  'events',
  'settlements',
  'anticipations',
  'reconciliation',
  'listOnDemand',
  'onDemandStatus',
  'exportSales',
] as const;

describe('ChannelFinanceController — authoritative export permissions', () => {
  function setup(permissions: string[]) {
    const user = {
      sub: 'user',
      tenantId: 'tenant',
      branchId: 'branch',
      email: 'user@example.test',
      authVersion: 1,
    };
    const authUser = { ...user, id: user.sub, permissions };
    const request = { user, authUser };
    const context = {
      ...contextFor('exportSales'),
      switchToHttp: () => ({ getRequest: () => request }),
    } as ExecutionContext;
    return {
      context,
      authUser,
      guard: new PermissionGuard(new Reflector(), {} as never),
    };
  }

  it.each(
    [[], ['report.view'], ['report.export']].map((permissions) => ({
      permissions,
    })),
  )('rejects incomplete permissions: $permissions', async ({ permissions }) => {
    const { guard, context } = setup(permissions);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('permits view + export and rejects the same live session after export is revoked', async () => {
    const { guard, context, authUser } = setup([
      'report.view',
      'report.export',
    ]);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    authUser.permissions = ['report.view'];
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(guardChain('exportSales')).toContain(PermissionGuard);
  });
});

describe('partner financial downloads use the authoritative export permission', () => {
  const fileUrl = 'https://files.example.test/finance.csv.gz?signature=fixture';
  const monthly = Object.freeze({
    file: Object.freeze({ downloadPath: fileUrl }),
    summary: { rows: 1 },
  });
  const status = Object.freeze({
    requestId: 'request',
    status: 'ready',
    downloadPath: fileUrl,
    summary: { rows: 1 },
  });
  const pending = Object.freeze({
    requestId: 'pending',
    status: 'pending',
    downloadPath: null,
  });
  const finance = {
    reconciliation: () => Promise.resolve(monthly),
    requestOnDemand: () => Promise.resolve(status),
    onDemandStatus: () => Promise.resolve(status),
    listOnDemand: () => Promise.resolve({ items: [status, pending] }),
  };
  const controller = new ChannelFinanceController(finance as never);

  async function readAll(permissions: string[]) {
    // JWT claims never supply permissions; only the guard's current user does.
    const request = {
      user: { permissions: ['report.view', 'report.export'] },
      authUser: { permissions },
    } as never;
    const user = {} as never;
    const reconciliation = await controller.reconciliation(
      user,
      'connection',
      request,
      '2026-10',
    );
    const created = await controller.requestOnDemand(
      user,
      'connection',
      { beginDate: '2026-10-01', endDate: '2026-10-02' },
      request,
    );
    const read = await controller.onDemandStatus(
      user,
      'connection',
      'request',
      request,
    );
    const list = await controller.listOnDemand(user, 'connection', request);
    if (
      'unavailable' in reconciliation ||
      'unavailable' in created ||
      'unavailable' in read
    )
      throw new Error('Expected fixtures');
    return [reconciliation.file, created, read, ...list.items];
  }

  it.each(
    [['report.view'], ['report.export'], ['settings.manage'], []].map(
      (permissions) => ({ permissions }),
    ),
  )(
    'redacts cached URLs for $permissions and preserves ready/pending metadata',
    async ({ permissions }) => {
      const results = await readAll(permissions);
      expect(results.map((row) => row.downloadPath)).toEqual([
        null,
        null,
        null,
        null,
        null,
      ]);
      expect(results.map((row) => row.downloadAvailable)).toEqual([
        true,
        true,
        true,
        true,
        false,
      ]);
      expect(monthly.file.downloadPath).toBe(fileUrl);
      expect(status.downloadPath).toBe(fileUrl);
    },
  );

  it('does not reuse an authorized cached response after permission is revoked', async () => {
    const authorized = await readAll(['report.view', 'report.export']);
    expect(
      authorized.slice(0, 4).every((row) => row.downloadPath === fileUrl),
    ).toBe(true);
    const revoked = await readAll(['report.view']);
    expect(revoked.every((row) => row.downloadPath === null)).toBe(true);
  });

  it.each([
    'reconciliation',
    'requestOnDemand',
    'listOnDemand',
    'onDemandStatus',
  ] as const)('%s disables HTTP caching of signed URLs', (method) => {
    const headers: unknown = Reflect.getMetadata(
      HEADERS_METADATA,
      handlerOf(ChannelFinanceController.prototype, method),
    );
    expect(headers).toContainEqual({
      name: 'Cache-Control',
      value: 'no-store',
    });
  });
});

describe('ChannelFinanceController — leitura financeira sem a trava de escrita', () => {
  it.each(LEITURAS)(
    '%s nao passa pelo ReleaseCapabilityGuard: a leitura existe com a escrita desligada',
    (method) => {
      expect(guardChain(method)).not.toContain(ReleaseCapabilityGuard);
      // E nao sobrou a exigencia orfa em lugar nenhum da rota: com metadado e
      // sem guard, uma reintroducao do guard na classe voltaria a 404.
      expect(
        new Reflector().getAllAndOverride(REQUIRED_RELEASE_CAPABILITY, [
          handlerOf(ChannelFinanceController.prototype, method),
          ChannelFinanceController,
        ]),
      ).toBeUndefined();
    },
  );

  it('sao OITO leituras — o painel inteiro, nao uma amostra', () => {
    expect(LEITURAS).toHaveLength(8);
  });
});

describe('ChannelFinanceController — a ESCRITA continua trancada', () => {
  const ESCRITA = 'requestOnDemand' as const;

  it('o POST de conciliacao sob demanda passa pelo guard', () => {
    expect(guardChain(ESCRITA)).toContain(ReleaseCapabilityGuard);
  });

  it('com a escrita DESLIGADA o POST e recusado (404, nao 403)', () => {
    // 404 de proposito: a resposta nao revela que o recurso existe e esta
    // apenas desligado neste candidato.
    expect(() =>
      guardWith(ESCRITA_DESLIGADA).canActivate(contextFor(ESCRITA)),
    ).toThrow(NotFoundException);
  });

  it('com a escrita LIGADA o POST passa', () => {
    expect(guardWith(ESCRITA_LIGADA).canActivate(contextFor(ESCRITA))).toBe(
      true,
    );
  });

  it('as DUAS chaves contam: writes sem sync nao liga a capability', () => {
    expect(() =>
      guardWith({ INTEGRATION_WRITES_ENABLED: 'true' }).canActivate(
        contextFor(ESCRITA),
      ),
    ).toThrow(NotFoundException);
  });
});

describe('a armadilha de mover SO o decorator', () => {
  it('o guard falha FECHADO: rota sob ele sem exigencia declarada vira 404', () => {
    // Por que o guard teve de sair da classe junto com o decorator. Se tivesse
    // ficado, os GETs cairiam aqui: `canActivate` sem requirement lanca
    // NotFoundException mesmo com a capability LIGADA — os relatorios teriam
    // trocado um 404 por outro, e o spec do POST continuaria verde.
    const semExigencia = {
      getHandler: () => handlerOf(ChannelFinanceController.prototype, 'sales'),
      getClass: () => ChannelFinanceController,
    } as unknown as ExecutionContext;
    expect(() => guardWith(ESCRITA_LIGADA).canActivate(semExigencia)).toThrow(
      NotFoundException,
    );
  });
});
