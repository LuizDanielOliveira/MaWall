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
