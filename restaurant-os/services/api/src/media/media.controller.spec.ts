import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { validateSync } from 'class-validator';
import type { UsersService } from '../users/users.service';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { MediaController } from './media.controller';
import { CreateMediaUploadDto } from './dto/media-upload.dto';

describe('media route permissions and request contract', () => {
  function allows(
    handler:
      | 'requestProductUpload'
      | 'confirmProductUpload'
      | 'requestUpload'
      | 'confirmUpload',
    permissions: string[],
  ) {
    const user = {
      sub: 'user-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      email: 'owner@example.test',
      authVersion: 1,
    };
    const authUser = { ...user, permissions };
    const request = { user, authUser };
    const context = {
      // Metadata reflection needs the original method; this reference is never invoked.
      // eslint-disable-next-line @typescript-eslint/unbound-method
      getHandler: () => MediaController.prototype[handler],
      getClass: () => MediaController,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const users = {
      findAuthUserById: () => Promise.resolve(authUser),
    } as unknown as UsersService;
    return new PermissionGuard(new Reflector(), users).canActivate(context);
  }

  it.each(['requestProductUpload', 'confirmProductUpload'] as const)(
    '%s uses the real permission guard and requires product.manage',
    async (handler) => {
      await expect(allows(handler, ['product.manage'])).resolves.toBe(true);
      await expect(allows(handler, ['branch.manage'])).rejects.toThrow(
        ForbiddenException,
      );
      await expect(allows(handler, ['product.view'])).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(['requestUpload', 'confirmUpload'] as const)(
    '%s retains branch.manage and does not admit a product editor',
    async (handler) => {
      await expect(allows(handler, ['branch.manage'])).resolves.toBe(true);
      await expect(allows(handler, ['product.manage'])).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it('accepts the new video declaration while rejecting invalid MIME and excessive size before the service', () => {
    const dto = Object.assign(new CreateMediaUploadDto(), {
      kind: 'PRODUCT_VIDEO',
      contentType: 'video/mp4',
      byteSize: 50 * 1024 * 1024,
    });
    expect(validateSync(dto)).toEqual([]);
    dto.byteSize++;
    expect(validateSync(dto).map((error) => error.property)).toContain(
      'byteSize',
    );
    dto.byteSize = 1000;
    dto.contentType = 'text/html' as never;
    expect(validateSync(dto).map((error) => error.property)).toContain(
      'contentType',
    );
  });
});
