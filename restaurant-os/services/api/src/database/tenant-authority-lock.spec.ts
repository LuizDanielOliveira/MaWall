import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  lockTenantAuthorityWithin,
  tenantAuthorityLockIdentity,
} from './tenant-authority-lock';

describe('tenant authority lock protocol', () => {
  it('usa identidade versionada unica e recusa tenant vazio', () => {
    expect(tenantAuthorityLockIdentity(' tenant-a ')).toBe(
      'tenant-authority:v1:tenant-a',
    );
    expect(() => tenantAuthorityLockIdentity('   ')).toThrow(
      'tenantId is required for authority lock',
    );
  });

  it('adquire advisory xact lock pelo hash da identidade canonica', async () => {
    const queryRaw = jest.fn().mockResolvedValue([{ locked: true }]);

    await lockTenantAuthorityWithin(
      { $queryRaw: queryRaw } as never,
      'tenant-a',
    );

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const [statement] = queryRaw.mock.calls[0] as [
      { strings: readonly string[]; values: readonly unknown[] },
    ];
    expect(statement.strings.join('?')).toContain(
      'pg_advisory_xact_lock(hashtextextended(',
    );
    expect(statement.values).toEqual(['tenant-authority:v1:tenant-a']);
  });

  it('CLI adquire o lock comum antes de row locks e revogacao', () => {
    const source = sourceAt('../../prisma/segregate-cash-duty.ts');
    const block = between(
      source,
      'async function applyRevocations(',
      'async function lockCashAuthorityRows(',
    );
    expectOrder(block, [
      'lockTenantAuthorityWithin(tx, tenantPlan.tenantId)',
      'lockCashAuthorityRows(tx, tenantPlan.tenantId)',
      'tx.rolePermission.deleteMany(',
    ]);
  });

  it('Users.update/setStatus/setRoles travam common antes de autoridade', () => {
    const source = sourceAt('../users/users.service.ts');
    const update = between(
      source,
      'async update(actor:',
      'private async resolveStreetVendorGrant(',
    );
    expectOrder(update, [
      'lockTenantAuthorityWithin(tx, user.tenantId)',
      'tx.user.update(',
      'this.syncStreetVendorRole(',
    ]);

    const status = between(source, 'async setStatus(', 'async setPassword(');
    expectOrder(status, [
      'lockTenantAuthorityWithin(tx, actor.tenantId)',
      'this.lockLastActiveOwnerInvariantWithin(',
      'tx.user.update(',
    ]);

    const roles = between(source, 'async setRoles(', 'private async getUser(');
    expectOrder(roles, [
      'lockTenantAuthorityWithin(tx, actor.tenantId)',
      'this.lockLastActiveOwnerInvariantWithin(',
      'tx.userRole.deleteMany(',
      'tx.userRole.createMany(',
      'tx.user.update(',
    ]);
  });

  it('Roles.setPermissions trava common antes do replace e do bump', () => {
    const source = sourceAt('../roles/roles.service.ts');
    const block = between(
      source,
      'async setPermissions(',
      'private async getRole(',
    );
    expectOrder(block, [
      'lockTenantAuthorityWithin(tx, actor.tenantId)',
      'tx.rolePermission.deleteMany(',
      'tx.rolePermission.createMany(',
      'tx.user.updateMany(',
    ]);
  });

  it('rollback mantem provision-run -> common -> delete de User/Tenant', () => {
    const source = sourceAt('../tenants/tenants.service.ts');
    const block = between(
      source,
      'async rollbackProvision(',
      'private findAttempt(',
    );
    expectOrder(block, [
      'lockProvisionRun(tx, onboardingRunId)',
      'lockTenantAuthorityWithin(tx, attempt.tenantId)',
      'tx.user.deleteMany(',
      'tx.tenant.delete(',
    ]);
  });
});

function sourceAt(relativePath: string): string {
  return readFileSync(join(__dirname, relativePath), 'utf8');
}

function between(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  if (from < 0 || to < 0) {
    throw new Error(`Contract boundary missing: ${start} -> ${end}`);
  }
  return source.slice(from, to);
}

function expectOrder(source: string, tokens: readonly string[]): void {
  let previous = -1;
  for (const token of tokens) {
    const current = source.indexOf(token);
    expect(current).toBeGreaterThan(previous);
    previous = current;
  }
}
