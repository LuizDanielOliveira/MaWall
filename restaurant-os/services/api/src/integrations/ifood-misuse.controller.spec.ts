import { BadRequestException, RequestMethod } from '@nestjs/common';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import {
  REQUIRED_RELEASE_CAPABILITY,
  ReleaseCapabilityGuard,
} from '../config/release-capability.guard';
import { handlerOf } from '../testing/controller-metadata';
import { IfoodMisuseController } from './ifood-misuse.controller';
import { IfoodMisuseMetricsService } from './ifood-misuse-metrics.service';
import { toIfoodMisuseMetricSnapshot } from './integration-observability.service';
import { MetricsService } from '../observability/metrics.service';

/**
 * O que este spec prende:
 * 1. a ROTA e a permissao sao contrato com a tela (`settings.view`: ver que
 *    o polling esta rapido demais nao e reconfigurar integracao);
 * 2. a conexao e lida ESCOPADA por tenant e filial (findScoped) — nunca por
 *    publicId solto;
 * 3. provedor que nao e iFood responde `supported: false` em vez de inventar
 *    um retrato;
 * 4. o retrato vira serie Prometheus com o rotulo da conexao.
 */
describe('IfoodMisuseController', () => {
  const handler = handlerOf(IfoodMisuseController.prototype, 'misuseReport');

  it('serves GET integrations/connections/:publicId/misuse with settings.view', () => {
    expect(Reflect.getMetadata(PATH_METADATA, IfoodMisuseController)).toBe(
      'integrations',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(
      'connections/:publicId/misuse',
    );
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler)).toEqual([
      'settings.view',
    ]);
    expect(Reflect.getMetadata(GUARDS_METADATA, IfoodMisuseController)).toEqual(
      [JwtAuthGuard, PermissionGuard, ReleaseCapabilityGuard],
    );
    expect(
      Reflect.getMetadata(REQUIRED_RELEASE_CAPABILITY, IfoodMisuseController),
    ).toMatchObject({ capability: 'INTEGRATION_WRITES_ENABLED' });
  });

  /** O que a rota precisa enxergar do argumento da consulta de aplicacao. */
  type ConsultaComEscopo = { where: Record<string, unknown> };

  function build(
    connection: Record<string, unknown>,
    peers: Array<{
      id: string;
      config: unknown;
      secretRef: string | null;
    }> = [],
  ) {
    const findScoped = jest.fn().mockResolvedValue(connection);
    const findMany = jest
      .fn<Promise<typeof peers>, [ConsultaComEscopo]>()
      .mockResolvedValue(peers);
    const misuse = new IfoodMisuseMetricsService();
    const controller = new IfoodMisuseController(
      { findScoped } as never,
      misuse,
      { integrationConnection: { findMany } } as never,
    );
    return { controller, findScoped, findMany, misuse };
  }

  const user = { tenantId: 't1', branchId: 'b1', sub: 'u1' } as never;
  const ifood = {
    id: 'conn-1',
    publicId: 'pub-1',
    provider: 'ifood',
    displayName: 'iFood Centro',
    status: 'ACTIVE',
    lastSuccessfulSyncAt: new Date('2026-08-22T11:00:00Z'),
  };

  it('reads the connection scoped by tenant and branch and returns the report', async () => {
    const { controller, findScoped, misuse } = build(ifood);
    misuse.record({
      connectionId: 'conn-1',
      method: 'GET',
      url: 'https://merchant-api.ifood.com.br/events/v1.0/events:polling',
      status: 204,
    });
    const response = await controller.misuseReport(user, 'pub-1');
    expect(findScoped).toHaveBeenCalledWith('t1', 'b1', 'pub-1');
    expect(response.supported).toBe(true);
    expect(response.connection).toEqual({
      publicId: 'pub-1',
      provider: 'ifood',
      displayName: 'iFood Centro',
      status: 'ACTIVE',
      lastSuccessfulSyncAt: '2026-08-22T11:00:00.000Z',
    });
    expect(response.report?.families.polling.requests).toBe(1);
    expect(response.report?.mirror).toEqual({
      configured: false,
      processes: 1,
      error: null,
    });
    expect(response.report?.violations).toEqual([]);
  });

  it('flags INACTIVITY from the last sync when there is no sample', async () => {
    const { controller } = build({
      ...ifood,
      lastSuccessfulSyncAt: new Date(Date.now() - 100 * 24 * 60 * 60 * 1000),
    });
    const response = await controller.misuseReport(user, 'pub-1');
    expect(response.report?.sampled).toBe(false);
    expect(response.report?.violations.map((v) => v.type)).toEqual([
      'INACTIVITY',
    ]);
  });

  it('adds the APPLICATION total when the Client ID is shared, scoped by tenant', async () => {
    // O furo que este bloco fecha: o iFood soma por Client ID. Duas filiais
    // com a mesma credencial podem aparecer em 0,8% cada com o aplicativo em
    // 1,6%, e o bloqueio de nivel III derruba TODAS as lojas do aplicativo.
    const peers = [
      { id: 'conn-1', config: { clientId: 'cid-A' }, secretRef: 'sealed:v1:x' },
      { id: 'conn-2', config: { clientId: 'cid-A' }, secretRef: 'sealed:v1:y' },
      { id: 'conn-3', config: { clientId: 'cid-B' }, secretRef: 'sealed:v1:z' },
    ];
    const { controller, findMany, misuse } = build(ifood, peers);
    for (const connectionId of ['conn-1', 'conn-2', 'conn-3']) {
      misuse.record({
        connectionId,
        method: 'GET',
        url: 'https://merchant-api.ifood.com.br/events/v1.0/events:polling',
        status: 204,
      });
    }
    const response = await controller.misuseReport(user, 'pub-1');
    // A consulta leva o tenant literal (a catraca de escopo le o argumento).
    expect(findMany.mock.calls[0][0].where).toMatchObject({
      tenantId: 't1',
      provider: 'ifood',
    });
    expect(response.application?.connections).toBe(2);
    // Duas conexoes do MESMO Client ID somadas; a terceira ficou de fora.
    expect(response.application?.report.families.polling.requests).toBe(2);
    expect(response.report?.families.polling.requests).toBe(1);
    // A referencia e impressao digital: o Client ID nao aparece em lugar
    // nenhum da resposta.
    expect(response.application?.ref).toMatch(/^app-[0-9a-f]{24}$/);
    expect(JSON.stringify(response)).not.toContain('cid-A');
  });

  it('omits the application block when the Client ID is not shared', async () => {
    const { controller } = build(ifood, [
      { id: 'conn-1', config: { clientId: 'cid-A' }, secretRef: null },
    ]);
    // Com uma conexao so o agregado seria a copia do retrato da conexao.
    expect(
      (await controller.misuseReport(user, 'pub-1')).application,
    ).toBeNull();
  });

  it('omits the application block when no credential material identifies it', async () => {
    const { controller } = build(ifood, [
      { id: 'conn-1', config: null, secretRef: null },
      { id: 'conn-2', config: null, secretRef: null },
    ]);
    expect(
      (await controller.misuseReport(user, 'pub-1')).application,
    ).toBeNull();
  });

  it('answers supported:false for a provider without a misuse policy', async () => {
    const { controller } = build({ ...ifood, provider: 'nuvem-fiscal' });
    const response = await controller.misuseReport(user, 'pub-1');
    expect(response).toMatchObject({ supported: false, report: null });
  });

  it('refuses a user without an active branch before touching the database', async () => {
    const { controller, findScoped } = build(ifood);
    await expect(
      controller.misuseReport({ tenantId: 't1', branchId: null } as never, 'x'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(findScoped).not.toHaveBeenCalled();
  });

  it('renders the report as Prometheus series labelled by connection', async () => {
    const misuse = new IfoodMisuseMetricsService();
    for (let i = 0; i < 12; i += 1) {
      misuse.record({
        connectionId: 'conn-9',
        method: 'GET',
        url: 'https://merchant-api.ifood.com.br/order/v1.0/orders/hot',
        status: 200,
      });
    }
    const metrics = new MetricsService();
    metrics.observeIfoodMisuse(
      toIfoodMisuseMetricSnapshot(await misuse.snapshotAll()),
    );
    const text = metrics.renderPrometheus();
    expect(text).toContain(
      'restaurant_os_ifood_api_requests_24h{connection="conn-9",family="order-detail"} 12',
    );
    expect(text).toContain(
      'restaurant_os_ifood_order_detail_overread_orders{connection="conn-9"} 1',
    );
    expect(text).toContain(
      'restaurant_os_ifood_misuse_violation{connection="conn-9",type="ORDER_DETAIL_OVERREAD"} 1',
    );
    expect(text).toContain(
      'restaurant_os_ifood_misuse_violation{connection="conn-9",type="ACK_RATIO_LOW"} 0',
    );
    expect(text).toContain(
      'restaurant_os_ifood_ack_ratio_pct{connection="conn-9"} -1.00',
    );
  });
});
