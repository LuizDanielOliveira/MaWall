/* eslint-disable no-console */
/**
 * Sonda do modulo Financial v3 do iFood contra a loja de teste (sandbox).
 *
 * Existe porque a doc publica esta atras de um desafio anti-bot e o shape de
 * Sales / Reconciliation / Settlement / Anticipation nunca foi lido por aqui:
 * em 31/07/2026 os 4 endpoints responderam 404 SEM o header
 * `x-request-homologation: true`, que a doc manda usar no sandbox. A sonda
 * chama cada endpoint com e sem o header e imprime SO status + forma do corpo
 * (chaves, primeiro elemento truncado) — nunca o token, nunca a credencial.
 *
 * Uso (na pasta services/api, com Postgres/Redis/Kafka locais de pe):
 *   INTEGRATION_SYNC_ENABLED=false pnpm exec tsx scripts/probe-ifood-financial.ts <prefixo-do-id-da-conexao>
 */
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { IntegrationConnectionsService } from '../src/integrations/integration-connections.service';
import { AdapterRegistryService } from '../src/integrations/adapter-registry.service';
import { TenantContextService } from '../src/database/tenant-context.service';

const BASE = 'https://merchant-api.ifood.com.br';

function shape(value: unknown, depth = 0): unknown {
  if (depth > 4) return '…';
  if (Array.isArray(value)) {
    return value.length === 0
      ? []
      : [shape(value[0], depth + 1), `(+${value.length - 1} itens)`];
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = shape(entry, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string') return value.length > 60 ? `${value.slice(0, 60)}…` : value;
  return value;
}

async function main() {
  const [prefix, tenantId, branchId] = process.argv.slice(2);
  if (!prefix || !tenantId || !branchId) {
    throw new Error('uso: <prefixo-da-conexao> <tenantId> <branchId>');
  }
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error'],
  });
  try {
    const prisma = app.get(PrismaService);
    const connections = app.get(IntegrationConnectionsService);
    const registry = app.get(AdapterRegistryService);
    const tenantContext = app.get(TenantContextService);
    const connection = await tenantContext.runWithTenantScope(
      { tenantId, branchId, source: 'internal' },
      () =>
        prisma.integrationConnection.findFirst({
      where: { id: { startsWith: prefix }, tenantId, branchId },
      select: {
        id: true,
        tenantId: true,
        branchId: true,
        provider: true,
        adapterVersion: true,
        mode: true,
        secretRef: true,
        config: true,
        status: true,
      },
    }),
    );
    if (!connection) throw new Error('conexao nao encontrada');
    console.log(`conexao ${connection.id.slice(0, 8)} status=${connection.status}`);
    const adapter = registry.get(connection.provider, connection.adapterVersion) as unknown as {
      merchantId(context: unknown): string;
      accessToken(context: unknown): Promise<string>;
      http(): { request(input: { method: string; url: string; headers: Record<string, string>; body?: string }): Promise<{ status: number; body: unknown }> };
    };
    const context = connections.context(connection);
    const merchantId = adapter.merchantId(context);
    const token = await adapter.accessToken(context);
    console.log(`merchantId=${merchantId} token=${token ? 'ok' : 'vazio'}`);

    const today = new Date();
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const daysAgo = (n: number) => new Date(today.getTime() - n * 86_400_000);
    const begin = iso(daysAgo(20));
    const end = iso(today);
    const competence = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}`;
    const m = `/financial/v3.0/merchants/${merchantId}`;
    const probes: Array<{ name: string; method: string; path: string }> = [
      { name: 'sales', method: 'GET', path: `${m}/sales?beginSalesDate=${begin}&endSalesDate=${end}&page=1` },
      { name: 'financial-events', method: 'GET', path: `${m}/financial-events?beginDate=${begin}&endDate=${end}&page=1&size=50` },
      { name: 'reconciliation', method: 'GET', path: `${m}/reconciliation?competence=${competence}` },
      { name: 'settlements', method: 'GET', path: `${m}/settlements?beginPaymentDate=${begin}&endPaymentDate=${end}` },
      { name: 'anticipations', method: 'GET', path: `${m}/anticipations?beginDate=${begin}&endDate=${end}` },
    ];
    for (const homologation of [false, true]) {
      console.log(`\n=== x-request-homologation: ${homologation} ===`);
      for (const probe of probes) {
        const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
        if (homologation) headers['x-request-homologation'] = 'true';
        try {
          const response = await adapter.http().request({ method: probe.method, url: `${BASE}${probe.path}`, headers });
          console.log(`\n[${probe.name}] ${probe.method} ${probe.path.replace(merchantId, '{m}')} -> ${response.status}`);
          console.log(JSON.stringify(shape(response.body), null, 1).slice(0, 2500));
        } catch (error) {
          console.log(`\n[${probe.name}] ERRO ${(error as Error).message}`);
        }
      }
    }
    // On-demand: so com o header (e um POST; no sandbox nao gera custo).
    const onDemand = `${m}/reconciliation/on-demand?beginDate=${iso(daysAgo(7))}&endDate=${end}`;
    try {
      const response = await adapter.http().request({
        method: 'POST',
        url: `${BASE}${onDemand}`,
        headers: { Authorization: `Bearer ${token}`, 'x-request-homologation': 'true', 'Content-Type': 'application/json' },
      });
      console.log(`\n[on-demand POST] -> ${response.status}`);
      console.log(JSON.stringify(shape(response.body), null, 1).slice(0, 1500));
      const requestId = (response.body as Record<string, unknown> | null)?.requestId;
      if (typeof requestId === 'string') {
        const status = await adapter.http().request({
          method: 'GET',
          url: `${BASE}${m}/reconciliation/on-demand/${requestId}`,
          headers: { Authorization: `Bearer ${token}`, 'x-request-homologation': 'true' },
        });
        console.log(`\n[on-demand GET status] -> ${status.status}`);
        console.log(JSON.stringify(shape(status.body), null, 1).slice(0, 1500));
      }
    } catch (error) {
      console.log(`\n[on-demand] ERRO ${(error as Error).message}`);
    }
  } finally {
    await app.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
