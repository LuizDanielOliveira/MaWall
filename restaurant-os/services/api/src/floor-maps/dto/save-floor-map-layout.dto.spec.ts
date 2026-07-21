import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SaveFloorMapLayoutDto } from './save-floor-map-layout.dto';

describe('SaveFloorMapLayoutDto', () => {
  function dto(input: unknown) {
    return plainToInstance(SaveFloorMapLayoutDto, input);
  }

  it('accepts a bounded floor layout object', async () => {
    const errors = await validate(
      dto({
        expectedVersion: 3,
        data: { width: 900, height: 620 },
        objects: [
          {
            type: 'table',
            tableId: 'table-1',
            x: 100,
            y: 120,
            width: 80,
            height: 80,
            rotation: 0,
            zIndex: 1,
          },
        ],
      }),
    );

    expect(errors).toHaveLength(0);
  });

  it('rejects unsupported object types and out-of-range geometry', async () => {
    const errors = await validate(
      dto({
        expectedVersion: 3,
        objects: [
          {
            type: 'script',
            x: 1_000_000,
            y: 0,
            width: 0,
            height: 10_000,
            rotation: 720,
          },
        ],
      }),
    );

    expect(JSON.stringify(errors)).toContain('type');
    expect(JSON.stringify(errors)).toContain('x');
    expect(JSON.stringify(errors)).toContain('width');
    expect(JSON.stringify(errors)).toContain('height');
    expect(JSON.stringify(errors)).toContain('rotation');
  });

  it('rejects layouts with too many objects', async () => {
    const errors = await validate(
      dto({
        expectedVersion: 3,
        objects: Array.from({ length: 501 }, (_, index) => ({
          type: 'text',
          x: index,
          y: index,
          width: 10,
          height: 10,
        })),
      }),
    );

    expect(JSON.stringify(errors)).toContain('objects');
  });

  it('requires a positive expected version for optimistic concurrency', async () => {
    const missing = await validate(dto({ objects: [] }));
    const invalid = await validate(dto({ expectedVersion: 0, objects: [] }));

    expect(JSON.stringify(missing)).toContain('expectedVersion');
    expect(JSON.stringify(invalid)).toContain('expectedVersion');
  });
});
