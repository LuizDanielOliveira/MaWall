import type { ReleaseCapabilities } from '../config/release-capabilities';
import type { OwnerCan } from './owner.types';

/**
 * O QUE O DONO PODE, DECIDIDO NO SERVIDOR. O cliente nunca interpreta
 * permissao crua: recebe `can.*` pronto.
 *
 * As chaves sao as mesmas que a v1 lia, uma a uma:
 *  - `sales` (vendido, ticket, mais pedidos): `report.view`, a autoridade do
 *    extrato e do `GET /reports/sales-pace`;
 *  - `orders` (pedidos em andamento): `order.view`;
 *  - `menu` / `menuEdit`: `product.view` / `product.manage`;
 *  - `stores` (ver lojas e canais): `settings.view`, a mesma do
 *    `GET /v1/storefront/stores/overview`;
 *  - `storesPause` (pausar a loja online): `branch.manage`, a mesma de
 *    `POST /v1/storefront/brands/:id/pause` e de `POST /v1/storefront/stores/pause`;
 *  - `partnerPause` (pausar iFood/99Food canal a canal): `branch.manage` E
 *    `settings.manage` (a das rotas de pausa do parceiro) E a capacidade
 *    `IFOOD_MANAGEMENT_ENABLED` (ou escrita de integracao ligada), a mesma
 *    regra do `ReleaseCapabilityGuard` dessas rotas;
 *  - `alerts` / `alertsAct`: `alert.view` / `alert.manage`;
 *  - `settings`: `settings.view`.
 */
export function ownerCan(
  permissions: readonly string[],
  release: Pick<
    ReleaseCapabilities,
    'IFOOD_MANAGEMENT_ENABLED' | 'INTEGRATION_WRITES_ENABLED'
  >,
): OwnerCan {
  const has = (key: string) => permissions.includes(key);
  const partnerCapability =
    release.IFOOD_MANAGEMENT_ENABLED || release.INTEGRATION_WRITES_ENABLED;
  return {
    sales: has('report.view'),
    orders: has('order.view'),
    menu: has('product.view'),
    menuEdit: has('product.manage'),
    stores: has('settings.view'),
    storesPause: has('branch.manage'),
    partnerPause:
      has('branch.manage') && has('settings.manage') && partnerCapability,
    alerts: has('alert.view'),
    alertsAct: has('alert.manage'),
    settings: has('settings.view'),
  };
}

/** Chave curta do que a resposta pode carregar (entra na chave do cache). */
export function canMask(can: OwnerCan): string {
  return Object.values(can)
    .map((value) => (value ? '1' : '0'))
    .join('');
}
