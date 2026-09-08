import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { SaveFloorMapStudioDto } from './save-floor-map-studio.dto';

describe('SaveFloorMapStudioDto HTTP envelope', () => {
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const validate = (body: unknown) =>
    pipe.transform(body, { type: 'body', metatype: SaveFloorMapStudioDto });

  it('accepts the explicit version and graphic layout', async () => {
    await expect(validate({ expectedVersion: 7, layout: {} })).resolves.toEqual(
      { expectedVersion: 7, layout: {} },
    );
  });
  it.each([
    { layout: {} },
    { expectedVersion: 0, layout: {} },
    { expectedVersion: 1.5, layout: {} },
    { expectedVersion: 2_147_483_647, layout: {} },
    { expectedVersion: '7', layout: {} },
    { expectedVersion: 7, layout: null },
    { expectedVersion: 7, layout: [] },
    { expectedVersion: 7, layout: {}, tenantId: 'foreign' },
  ])(
    'rejects invalid version/layout or unauthorized envelope fields',
    async (body) => {
      await expect(validate(body)).rejects.toThrow();
    },
  );
});
