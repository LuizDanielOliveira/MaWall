import 'reflect-metadata';
import {
  GUARDS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { REQUIRE_IDEMPOTENCY } from '../domain-events/require-idempotency.decorator';
import { FloorMapsController } from './floor-maps.controller';

describe('Studio controller uses the existing floor-map authorization and transaction contract', () => {
  it('requires authenticated identity and floor permission guards', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, FloorMapsController)).toEqual([
      JwtAuthGuard,
      PermissionGuard,
    ]);
  });
  it('exposes a read-only optional layout endpoint', () => {
    const handler = Reflect.get(
      FloorMapsController.prototype,
      'findStudio',
    ) as object;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(':id/studio');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler)).toEqual([
      'floor_map.view',
    ]);
    expect(Reflect.getMetadata(REQUIRE_IDEMPOTENCY, handler)).toBeUndefined();
  });
  it('requires edit permission and a transactional idempotency receipt for saves', () => {
    const handler = Reflect.get(
      FloorMapsController.prototype,
      'saveStudio',
    ) as object;
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(':id/studio');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.PUT,
    );
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler)).toEqual([
      'floor_map.edit',
    ]);
    expect(Reflect.getMetadata(REQUIRE_IDEMPOTENCY, handler)).toMatchObject({
      scope: 'floor-map.save-studio',
      execution: 'http',
      receiptVersion: 1,
    });
  });
});
