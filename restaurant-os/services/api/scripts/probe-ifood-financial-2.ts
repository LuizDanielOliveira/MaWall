/* eslint-disable no-console */
/**
 * Sonda 2 do Financial v3 (sandbox, sempre com `x-request-homologation: true`):
 * shapes COMPLETOS de uma venda e de eventos, parametros de antecipacao e de
 * liquidacao num periodo com dados (o sandbox devolve 2025-08), estados do
 * on-demand e o cabecalho do CSV de conciliacao. Nunca imprime token nem
 * credencial; documentos do merchant sao mascarados.
 *
 * Uso: INTEGRATION_SYNC_ENABLED=false pnpm exec ts-node --transpile-only -P tsconfig.json scripts/probe-ifood-financial-2.ts <prefixo> <tenantId> <branchId>
 */
import { gunzipSync } from 'node:zlib';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/database/prisma.service';
import { IntegrationConnectionsService } from '../src/integrations/integration-connections.service';
import { AdapterRegistryService } from '../src/integrations/adapter-registry.service';
import { TenantContextService } from '../src/database/tenant-context.service';

const BASE = 'https://merchant-api.ifood.com.br';

function mask(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(mask);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = /document|cpf|cnpj|account|agency|bank/i.test(key) ? '***' : mask(entry);
    }
    return out;
  }
  return value;
}

async function main() {
  const [prefix, tenantId, branchId] = process.argv.slice(2);
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  const prisma = app.get(PrismaService);
  const connections = app.get(IntegrationConnectionsService);
  const registry = app.get(AdapterRegistryService);
  const tenantContext = app.get(TenantContextService);
  const connection = await tenantContext.runWithTenantScope(
    { tenantId, branchId, source: 'internal' },
    () =>
      prisma.integrationConnection.findFirst({
        where: { id: { startsWith: prefix }, tenantId, branchId },
        select: { id: true, tenantId: true, branchId: true, provider: true, adapterVersion: true, mode: true, secretRef: true, config: true },
      }),
  );
  if (!connection) throw new Error('conexao nao encontrada');
  const adapter = registry.get(connection.provider, connection.adapterVersion) as unknown as {
    merchantId(context: unknown): string;
    accessToken(context: unknown): Promise<string>;
    http(): { request(input: { method: string; url: string; headers: Record<string, string>; body?: string }): Promise<{ status: number; body: unknown }> };
  };
  const context = connections.context(connection);
  const merchantId = adapter.merchantId(context);
  const token = await adapter.accessToken(context);
  const m = `/financial/v3.0/merchants/${merchantId}`;
  const H = { Authorization: `Bearer ${token}`, 'x-request-homologation': 'true' };
  const get = async (path: string) => {
    const r = await adapter.http().request({ method: 'GET', url: `${BASE}${path}`, headers: H });
    console.log(`\nGET ${path.replace(merchantId, '{m}')} -> ${r.status}`);
    return r;
  };
  const show = (v: unknown, max = 6000) => console.log(JSON.stringify(mask(v), null, 1).slice(0, max));

  // 1) venda completa (sandbox devolve 2025-08-01)
  const sales = await get(`${m}/sales?beginSalesDate=2025-08-01&endSalesDate=2025-08-08&page=1`);
  const body = sales.body as Record<string, unknown>;
  show((body.sales as unknown[])?.[0]);
  console.log('sales keys:', Object.keys(body));

  // 2) eventos: 3 primeiros completos + vocabulario
  const events = await get(`${m}/financial-events?beginDate=2025-08-01&endDate=2025-08-31&page=1&size=100`);
  const list = ((events.body as Record<string, unknown>).financialEvents ?? []) as Array<Record<string, unknown>>;
  show(list.slice(0, 3));
  const vocab = new Map<string, number>();
  for (const e of list) {
    const ref = (e.reference ?? {}) as Record<string, unknown>;
    const key = `${e.name} | trigger=${e.trigger} | ref.type=${ref.type ?? '-'} | impact=${e.hasTransferImpact} | liability=${((e.payment ?? {}) as Record<string, unknown>).liability ?? '-'}`;
    vocab.set(key, (vocab.get(key) ?? 0) + 1);
  }
  console.log('\nvocabulario de eventos:');
  for (const [k, n] of vocab) console.log(` ${n}x ${k}`);

  // 3) liquidacoes num periodo com dados
  const settlements = await get(`${m}/settlements?beginPaymentDate=2025-08-01&endPaymentDate=2025-09-30`);
  show(settlements.body, 4000);

  // 4) antecipacoes: dois nomes de parametro
  for (const q of ['beginCalculationDate=2025-08-01&endCalculationDate=2025-09-30', 'beginPaymentDate=2025-08-01&endPaymentDate=2025-09-30']) {
    const r = await get(`${m}/anticipations?${q}`);
    show(r.body, 3000);
  }

  // 5) on-demand: re-POST (409?) e status
  const post = await adapter.http().request({ method: 'POST', url: `${BASE}${m}/reconciliation/on-demand?beginDate=2026-08-15&endDate=2026-08-22`, headers: { ...H, 'Content-Type': 'application/json' } });
  console.log(`\nPOST on-demand (repetido) -> ${post.status}`); show(post.body);
  const rid = (post.body as Record<string, unknown>)?.requestId;
  if (typeof rid === 'string') { const st = await get(`${m}/reconciliation/on-demand/${rid}`); show(st.body); }

  // 6) CSV de conciliacao: cabecalho
  const rec = await get(`${m}/reconciliation?competence=2025-08`);
  const url = (rec.body as Record<string, unknown>)?.downloadPath;
  if (typeof url === 'string') {
    const file = await fetch(url);
    console.log(`\ndownload -> ${file.status} ${file.headers.get('content-type')} ${file.headers.get('content-length')}`);
    const buf = Buffer.from(await file.arrayBuffer());
    let text: string;
    try { text = gunzipSync(buf).toString('utf8'); } catch { text = buf.toString('utf8'); }
    const lines = text.split(/\r?\n/);
    console.log('linhas:', lines.length);
    console.log('cabecalho:', lines[0]);
    console.log('linha 1:', (lines[1] ?? '').replace(/\d{11,14}/g, '***'));
  }
  console.log('\nFIM');
  process.exit(0);
}

main().catch((error) => { console.error(error); process.exit(1); });
