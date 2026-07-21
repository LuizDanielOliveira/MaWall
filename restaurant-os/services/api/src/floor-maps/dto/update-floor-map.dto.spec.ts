import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateFloorMapDto } from './update-floor-map.dto';

describe('UpdateFloorMapDto', () => {
  it('rejects layout data so layout changes must use the versioned endpoint', async () => {
    const input = plainToInstance(UpdateFloorMapDto, {
      name: 'Sala principal',
      data: { width: 900, objects: [] },
    });

    const errors = await validate(input, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    expect(JSON.stringify(errors)).toContain('data');
  });
});
