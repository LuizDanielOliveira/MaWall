import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { BrainController } from './brain.controller';

describe('BrainController governance permissions', () => {
  it('does not allow report-only users to change Initiative governance', () => {
    const handler = Object.getOwnPropertyDescriptor(
      BrainController.prototype,
      'setInitiativeConfig',
    )?.value as object | undefined;
    expect(handler).toBeDefined();
    const permissions = Reflect.getMetadata(
      REQUIRED_PERMISSIONS_KEY,
      handler as object,
    ) as string[] | undefined;

    expect(permissions).toEqual(['settings.manage']);
    expect(permissions).not.toContain('report.view');
  });
});

describe('BrainController read/command HTTP contract', () => {
  function route(
    method:
      | 'councilDeliberation'
      | 'createCouncilDeliberation'
      | 'dailySummary'
      | 'refreshDailySummary',
  ) {
    const handler = Object.getOwnPropertyDescriptor(
      BrainController.prototype,
      method,
    )?.value as object | undefined;
    expect(handler).toBeDefined();
    return {
      path: Reflect.getMetadata(PATH_METADATA, handler as object) as string,
      method: Reflect.getMetadata(METHOD_METADATA, handler as object) as number,
    };
  }

  it('keeps council reads on GET and generation on an explicit POST', () => {
    expect(route('councilDeliberation')).toEqual({
      path: 'council',
      method: RequestMethod.GET,
    });
    expect(route('createCouncilDeliberation')).toEqual({
      path: 'council/deliberations',
      method: RequestMethod.POST,
    });
  });

  it('keeps daily reads on GET and refresh on an explicit POST', () => {
    expect(route('dailySummary')).toEqual({
      path: 'daily',
      method: RequestMethod.GET,
    });
    expect(route('refreshDailySummary')).toEqual({
      path: 'daily/summaries',
      method: RequestMethod.POST,
    });
  });
});
